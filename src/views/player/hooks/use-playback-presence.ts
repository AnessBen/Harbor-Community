import { useEffect, useState } from "react";
import {
  setPlaybackPresence,
  simklUrl,
  tmdbEpisodeUrl,
  tmdbTitleUrl,
} from "@/lib/discord/presence";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import type { PlayerSrc } from "@/lib/view";
import { resolvePreferredAnimeTitle } from "@/lib/anime-title";
import { meta as cinemetaMeta } from "@/lib/cinemeta";
import { imdbEpisodeId } from "@/lib/episode-reviews";
import { harborImdbEpisodes, harborImdbEpisodesCached } from "@/lib/providers/harbor-imdb";
import { useSettings } from "@/lib/settings";
import { tmdbFromImdbCached, tmdbIdFromImdb } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import { effectiveTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import { tmdbLiteMeta, tmdbMetadataOverview } from "@/lib/providers/tmdb/tmdb-lite";
import { get as tmdbGet } from "@/lib/providers/tmdb/tmdb-client";
import { tmdbPosterUrl } from "@/lib/providers/tmdb/tmdb-image-rungs";

const POSITION_REFRESH_MS = 30000;
const SEEK_DRIFT_SEC = 5;
const ANIME_META_ID = /^(kitsu|mal|anilist):/;

export function usePlaybackPresence(params: {
  src: PlayerSrc;
  snap: PlayerSnapshot;
  season: number | undefined;
  episode: number | undefined;
  liveGuideOpen: boolean;
}) {
  const { src, snap, season, episode, liveGuideOpen } = params;
  const { settings } = useSettings();
  const [preferredTitle, setPreferredTitle] = useState<string | null>(null);
  const [fetchedOverview, setFetchedOverview] = useState<string | null>(null);
  const [localizedTitle, setLocalizedTitle] = useState<string | null>(null);
  const [localizedOverview, setLocalizedOverview] = useState<string | null>(null);
  const [seasonPosterUrl, setSeasonPosterUrl] = useState<string | null>(null);

  const [lookedUpEpisodeId, setLookedUpEpisodeId] = useState<string | null>(null);
  const [episodeRating, setEpisodeRating] = useState<number | null>(null);
  const [tmdbId, setTmdbId] = useState<string | null>(null);

  // These lookups only fill the Discord card, so nothing is asked while it shows no title.
  const cardOn = settings.discordRichPresence && !settings.discordHideTitle;
  const wantsDescription =
    cardOn &&
    (settings.discordShowDescription ||
      (settings.discordTitleProfilesEnabled &&
        settings.discordTitleProfiles.some((profile) => profile.showDescription)));

  // Playing from Home carries an English title and overview. Resolve the localized
  // ones from TMDB so the card matches the detail page when a non-English
  // metadata language is selected.
  useEffect(() => {
    setLocalizedTitle(null);
    setLocalizedOverview(null);
    const id = tmdbId;
    if (!cardOn || !id || !settings.tmdbKey) return;
    const base = (effectiveTmdbLanguage() || "en").split("-")[0]?.toLowerCase() ?? "en";
    if (base === "en") return;
    let cancelled = false;
    void tmdbLiteMeta(settings.tmdbKey, id)
      .then((m) => {
        if (!cancelled && m?.name) setLocalizedTitle(m.name);
      })
      .catch(() => {});
    void tmdbMetadataOverview(settings.tmdbKey, id)
      .then((ov) => {
        if (!cancelled && ov?.trim()) setLocalizedOverview(ov.trim());
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cardOn, tmdbId, settings.tmdbKey, src.meta.type]);

  // Presence shows one title for the whole session, but the meta a launch
  // carries depends on where it came from: a Kitsu addon meta is the Kitsu
  // canonical title (often romaji), while the detail page resolves an English
  // one. Resolve it the same way the cards do so both agree.
  useEffect(() => {
    const id = src.meta.id ?? "";
    const wanted = settings.discordRichPresence || settings.shareWatchPresence;
    if (!wanted || !ANIME_META_ID.test(id)) {
      setPreferredTitle(null);
      return;
    }
    let cancelled = false;
    void resolvePreferredAnimeTitle(id, settings.animeTitleLanguage)
      .then((title) => {
        if (!cancelled) setPreferredTitle(title?.trim() || null);
      })
      .catch(() => {
        if (!cancelled) setPreferredTitle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    src.meta.id,
    settings.animeTitleLanguage,
    settings.discordRichPresence,
    settings.shareWatchPresence,
  ]);

  // Playing straight from Home can carry an episode without its description. Ask the
  // cached metadata for that episode's overview so the second Discord line still fills.
  useEffect(() => {
    const metaId = src.meta.id ?? "";
    const s = src.episode?.imdbSeason ?? season;
    const e = src.episode?.imdbEpisode ?? episode;
    setFetchedOverview(null);
    if (!wantsDescription) return;
    if (s == null || e == null) return;
    if (src.episode?.overview?.trim()) return;
    if (!metaId.startsWith("tt")) return;
    let cancelled = false;
    void cinemetaMeta(src.meta.type === "movie" ? "movie" : "series", metaId)
      .then((m) => {
        if (cancelled || !m?.videos) return;
        const video = m.videos.find((v) => v.season === s && v.episode === e);
        const overview = (video?.overview || video?.description)?.trim();
        if (overview) setFetchedOverview(overview);
      })
      .catch(() => {
        /* no metadata: the presence falls back to the year */
      });
    return () => {
      cancelled = true;
    };
  }, [
    wantsDescription,
    src.meta.id,
    src.meta.type,
    src.episode?.overview,
    src.episode?.imdbSeason,
    src.episode?.imdbEpisode,
    season,
    episode,
  ]);

  // A show's Discord card carries the score of the episode that plays, never the series'
  // average, so read it from the episode ratings Harbor already caches.
  useEffect(() => {
    const metaId = src.meta.id ?? "";
    const seriesId = metaId.startsWith("tt") ? metaId.split(":")[0] : undefined;
    const s = src.episode?.imdbSeason ?? season;
    const e = src.episode?.imdbEpisode ?? episode;
    setEpisodeRating(null);
    if (!cardOn || !seriesId || s == null || e == null) return;
    const key = `${s}:${e}`;
    const cached = harborImdbEpisodesCached(seriesId)?.get(key);
    if (cached != null) {
      setEpisodeRating(cached);
      return;
    }
    let cancelled = false;
    void harborImdbEpisodes(seriesId)
      .then((map) => {
        if (!cancelled) setEpisodeRating(map.get(key) ?? null);
      })
      .catch(() => {
        /* no score: the card keeps its other lines */
      });
    return () => {
      cancelled = true;
    };
  }, [cardOn, src.meta.id, src.episode?.imdbSeason, src.episode?.imdbEpisode, season, episode]);

  // The Discord "View episode on IMDb" button should open that one episode, not the
  // season list, so resolve its own IMDb id from the series id.
  useEffect(() => {
    const metaId = src.meta.id ?? "";
    const seriesId = metaId.startsWith("tt") ? metaId.split(":")[0] : undefined;
    const s = src.episode?.imdbSeason ?? season;
    const e = src.episode?.imdbEpisode ?? episode;
    setLookedUpEpisodeId(null);
    if (src.episode?.imdbId?.startsWith("tt")) return;
    if (!cardOn || !seriesId || s == null || e == null) return;
    let cancelled = false;
    void imdbEpisodeId(seriesId, s, e)
      .then((id) => {
        if (!cancelled && id) setLookedUpEpisodeId(id);
      })
      .catch(() => {
        /* keep the season link */
      });
    return () => {
      cancelled = true;
    };
  }, [
    cardOn,
    src.meta.id,
    src.episode?.imdbId,
    src.episode?.imdbSeason,
    src.episode?.imdbEpisode,
    season,
    episode,
  ]);

  // A TMDB button needs the title's TMDB id, which a Cinemeta meta does not carry.
  useEffect(() => {
    const metaId = src.meta.id ?? "";
    setTmdbId(metaId.startsWith("tmdb:") ? metaId : null);
    if (!cardOn) return;
    if (metaId.startsWith("tmdb:") || !metaId.startsWith("tt") || !settings.tmdbKey) return;
    const baseImdb = metaId.split(":")[0];
    const cached = tmdbFromImdbCached(baseImdb);
    if (cached !== undefined) {
      setTmdbId(cached);
      return;
    }
    let cancelled = false;
    void tmdbIdFromImdb(settings.tmdbKey, baseImdb, src.meta.type === "series" ? "series" : "movie")
      .then((id) => {
        if (!cancelled && id) setTmdbId(id);
      })
      .catch(() => {
        /* no TMDB id: the button falls back to the other site */
      });
    return () => {
      cancelled = true;
    };
  }, [cardOn, src.meta.id, src.meta.type, settings.tmdbKey]);

  // Each season can carry its own poster. Fetch it from TMDB so the Discord
  // cover changes when the season changes, instead of keeping the show poster.
  useEffect(() => {
    setSeasonPosterUrl(null);
    const s = src.episode?.imdbSeason ?? season;
    if (!cardOn || s == null || !tmdbId || !settings.tmdbKey) return;
    if (src.meta.type === "movie") return;
    const numeric = String(tmdbId).split(":").pop();
    if (!numeric || !/^\d+$/.test(numeric)) return;
    let cancelled = false;
    void tmdbGet<any>(settings.tmdbKey, `tv/${numeric}`)
      .then((data) => {
        if (cancelled || !data?.seasons) return;
        const match = data.seasons.find((x: any) => x.season_number === s);
        const url = tmdbPosterUrl(match?.poster_path ?? null);
        if (url) setSeasonPosterUrl(url);
      })
      .catch(() => {
        /* keep the show poster */
      });
    return () => {
      cancelled = true;
    };
  }, [cardOn, tmdbId, season, src.episode?.imdbSeason, src.meta.type, settings.tmdbKey]);

  useEffect(() => {
    if (snap.status !== "playing" && snap.status !== "paused") {
      setPlaybackPresence(null);
      return;
    }
    if (src.meta.id?.startsWith("iptv:")) return;
    const year =
      typeof src.meta.releaseInfo === "string" ? src.meta.releaseInfo.slice(0, 4) : undefined;
    const epLabel =
      season != null && episode != null
        ? `S${src.episode?.imdbSeason ?? season} E${src.episode?.imdbEpisode ?? episode}`
        : undefined;
    const epTitle = src.episode?.name?.trim();
    const epLine = epLabel && epTitle ? `${epLabel} · ${epTitle}` : epLabel;
    const title = localizedTitle ?? preferredTitle ?? src.meta.name ?? "Untitled";
    // Addon IMDb ids can carry a season:episode suffix (tt0460649:3:8); keep the base id.
    const showImdbSource = src.meta.id?.startsWith("tt") ? src.meta.id : src.imdbId;
    const showImdbId = showImdbSource?.startsWith("tt") ? showImdbSource.split(":")[0] : undefined;
    const epSeason = src.episode?.imdbSeason ?? season;
    const epNumber = src.episode?.imdbEpisode ?? episode;
    // Most series carry no IMDb id for a single episode; the looked-up one arrives a
    // moment later. Until then the button opens IMDb's episode list for that season.
    const epImdbId =
      src.episode?.imdbId && src.episode.imdbId.startsWith("tt")
        ? src.episode.imdbId.split(":")[0]
        : (lookedUpEpisodeId ?? undefined);
    const episodeImdbUrl = epImdbId
      ? `https://www.imdb.com/title/${epImdbId}/`
      : showImdbId && epSeason != null && epNumber != null
        ? `https://www.imdb.com/title/${showImdbId}/episodes/?season=${epSeason}&episode=${epNumber}`
        : undefined;
    const publish = () =>
      setPlaybackPresence({
        title,
        subtitle: epLine || year,
        metaId: src.meta.id ?? undefined,
        metaType: src.meta.type ?? undefined,
        posterUrl:
          (src.meta.seasonPosters ?? src.meta.app_extras?.seasonPosters)?.[
            src.episode?.imdbSeason ?? season ?? 0
          ] ??
          seasonPosterUrl ??
          src.meta.poster ??
          src.episode?.still ??
          undefined,
        smallImageUrl: src.episode?.still ?? undefined,
        year,
        season: src.episode?.imdbSeason ?? season,
        episode: src.episode?.imdbEpisode ?? episode,
        episodeTitle: epTitle,
        episodeDescription:
          src.episode?.overview?.trim() ||
          // TMDB's text here is the whole show's, which must not pose as the episode's.
          (epNumber != null ? fetchedOverview : localizedOverview) ||
          undefined,
        imdbUrl: showImdbId ? `https://www.imdb.com/title/${showImdbId}/` : undefined,
        episodeImdbUrl,
        simklUrl: simklUrl(showImdbId),
        episodeSimklUrl:
          showImdbId && epSeason != null && epNumber != null
            ? simklUrl(showImdbId, epSeason, epNumber)
            : undefined,
        tmdbUrl: tmdbTitleUrl(tmdbId ?? undefined, src.meta.type === "movie" ? "movie" : "tv"),
        episodeTmdbUrl: tmdbEpisodeUrl(
          tmdbId ?? undefined,
          src.episode?.imdbSeason ?? season,
          src.episode?.imdbEpisode ?? episode,
        ),
        // An episode shows its own score. A movie, or a show with no episode number,
        // shows the title's score.
        rating:
          epSeason != null && epNumber != null ? (episodeRating ?? undefined) : src.meta.imdbRating,
        paused: snap.status === "paused",
        positionSec: getPlaybackPosition(),
        durationSec: snap.durationSec,
      });
    publish();
    // A resume is applied as a seek after the file loads, so the first publish
    // above can land while the position is still 0 — Discord would then show
    // 0:00 until the slow refresh. Re-publish as soon as the position jumps away
    // from where playback was heading.
    let basePos = getPlaybackPosition();
    let baseAt = Date.now();
    const offClock = subscribePlaybackClock(() => {
      const pos = getPlaybackPosition();
      const at = Date.now();
      if (Math.abs(pos - (basePos + (at - baseAt) / 1000)) <= SEEK_DRIFT_SEC) return;
      basePos = pos;
      baseAt = at;
      publish();
    });
    if (snap.status !== "playing") return offClock;
    const tick = window.setInterval(publish, POSITION_REFRESH_MS);
    return () => {
      window.clearInterval(tick);
      offClock();
    };
  }, [
    snap.status,
    snap.durationSec,
    src.meta.id,
    src.meta.name,
    src.meta.poster,
    src.meta.releaseInfo,
    src.meta.imdbRating,
    src.imdbId,
    src.episode?.name,
    src.episode?.still,
    src.episode?.overview,
    src.episode?.imdbId,
    src.episode?.imdbSeason,
    src.episode?.imdbEpisode,
    fetchedOverview,
    tmdbId,
    lookedUpEpisodeId,
    episodeRating,
    src.liveProgram,
    season,
    episode,
    preferredTitle,
    localizedTitle,
    localizedOverview,
    seasonPosterUrl,
    src.meta.seasonPosters,
    src.meta.app_extras,
  ]);

  useEffect(() => {
    if (!(src.meta.id?.startsWith("iptv:") ?? false)) return;
    if (snap.status !== "playing" && snap.status !== "paused") {
      setPlaybackPresence(null);
      return;
    }
    if (liveGuideOpen) {
      setPlaybackPresence({
        title: "Browsing the TV guide",
        subtitle: "Live TV",
        paused: false,
        positionSec: 0,
        durationSec: 0,
      });
      return;
    }
    const lead = src.liveProgram || src.meta.name || "Live TV";
    setPlaybackPresence({
      title: `Live · ${lead}`,
      subtitle: src.liveProgram ? src.meta.name : undefined,
      posterUrl: src.meta.poster ?? undefined,
      paused: snap.status === "paused",
      positionSec: 0,
      durationSec: 0,
    });
  }, [liveGuideOpen, snap.status, src.meta.id, src.meta.name, src.meta.poster, src.liveProgram]);

  useEffect(() => () => setPlaybackPresence(null), []);
}
