import { ChevronDown, Crown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { durableSetItem } from "@/lib/durable-store";
import { useT, useUiLanguage } from "@/lib/i18n";
import { imdbapiEpisodeRuntimes } from "@/lib/providers/imdbapi/imdbapi-details";
import {
  cachedTmdbEpisodeRuntime,
  subscribeTmdbEpisodeRuntimes,
  tmdbSeasonEpisodes,
} from "@/lib/providers/tmdb/tmdb-details";
import { EpisodeReviewsDialog } from "./episode-reviews-dialog";
import {
  renderedEpisodeRuntime,
  subscribeRenderedEpisodeRuntimes,
} from "./episode-runtime-registry";

const ALWAYS_OPEN_KEY = "harbor.episodeHeatmap.alwaysOpen";
const OPEN_WHEN_WATCHED_COMPLETE_KEY = "harbor.episodeHeatmap.openWhenWatchedComplete";
const OPEN_MODE_KEY = "harbor.episodeHeatmap.openMode";
const SCROLL_TO_EPISODE_KEY = "harbor.episodeHeatmap.scrollToEpisode";
const SORT_KEY = "harbor.episodeHeatmap.sort";
const TMDB_RUNTIME_CONCURRENCY = 3;
const MAX_RUNTIME_CACHE_TITLES = 100;

type TmdbRuntimeCache = { runtimes: Map<string, number>; loadedSeasons: Set<number> };
const tmdbRuntimeCache = new Map<string, TmdbRuntimeCache>();
const tmdbRuntimeRequests = new Map<string, Promise<void>>();
const imdbRuntimeCache = new Map<string, ReadonlyMap<string, number>>();
const imdbRuntimeRequests = new Map<string, Promise<ReadonlyMap<string, number>>>();

function touchRuntimeCache<T>(cache: Map<string, T>, key: string, value: T): T {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > MAX_RUNTIME_CACHE_TITLES) cache.delete(cache.keys().next().value!);
  return value;
}

function cachedTmdbRuntimes(key: string): TmdbRuntimeCache {
  const existing = tmdbRuntimeCache.get(key);
  if (existing) return touchRuntimeCache(tmdbRuntimeCache, key, existing);
  return touchRuntimeCache(tmdbRuntimeCache, key, {
    runtimes: new Map(),
    loadedSeasons: new Set(),
  });
}

async function loadTmdbRuntimes(
  cacheKey: string,
  tmdbKey: string,
  tvId: number,
  seasons: readonly number[],
): Promise<ReadonlyMap<string, number>> {
  const cached = cachedTmdbRuntimes(cacheKey);
  const pending = seasons.filter((season) => !cached.loadedSeasons.has(season));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(TMDB_RUNTIME_CONCURRENCY, pending.length) }, async () => {
      while (cursor < pending.length) {
        const season = pending[cursor++];
        const requestKey = `${cacheKey}:${season}`;
        let request = tmdbRuntimeRequests.get(requestKey);
        if (!request) {
          request = tmdbSeasonEpisodes(tmdbKey, tvId, season)
            .then((episodes) => {
              for (const episode of episodes) {
                if (episode.runtime && episode.runtime > 0) {
                  cached.runtimes.set(`${episode.seasonNumber}:${episode.episodeNumber}`, episode.runtime);
                }
              }
              cached.loadedSeasons.add(season);
            })
            .catch(() => undefined)
            .finally(() => tmdbRuntimeRequests.delete(requestKey));
          tmdbRuntimeRequests.set(requestKey, request);
        }
        await request;
      }
    }),
  );
  return new Map(cached.runtimes);
}

function loadImdbRuntimes(imdbId: string): Promise<ReadonlyMap<string, number>> {
  const cached = imdbRuntimeCache.get(imdbId);
  if (cached) return Promise.resolve(touchRuntimeCache(imdbRuntimeCache, imdbId, cached));
  const existing = imdbRuntimeRequests.get(imdbId);
  if (existing) return existing;
  const request = imdbapiEpisodeRuntimes(imdbId)
    .then((runtimes) => {
      const cachedRuntimes = new Map(runtimes);
      touchRuntimeCache(imdbRuntimeCache, imdbId, cachedRuntimes);
      return cachedRuntimes;
    })
    .catch(() => new Map<string, number>())
    .finally(() => imdbRuntimeRequests.delete(imdbId));
  imdbRuntimeRequests.set(imdbId, request);
  return request;
}

function readAlwaysOpen(): boolean {
  try {
    return localStorage.getItem(ALWAYS_OPEN_KEY) === "true";
  } catch {
    return false;
  }
}

function readOpenWhenWatchedComplete(): boolean {
  try {
    return localStorage.getItem(OPEN_WHEN_WATCHED_COMPLETE_KEY) === "true";
  } catch {
    return false;
  }
}

function readScrollToEpisode(): boolean {
  try {
    return localStorage.getItem(SCROLL_TO_EPISODE_KEY) === "true";
  } catch {
    return false;
  }
}

function readOpenMode(): OpenMode {
  try {
    const saved = localStorage.getItem(OPEN_MODE_KEY);
    if (saved === "closed" || saved === "watched" || saved === "always" || saved === "watchedEpisodes")
      return saved;
  } catch {
    return "closed";
  }
  if (readAlwaysOpen()) return "always";
  return readOpenWhenWatchedComplete() ? "watched" : "closed";
}

function readSort(): HeatmapSort {
  try {
    const saved = localStorage.getItem(SORT_KEY);
    return saved === "highest" || saved === "lowest" ? saved : "episode";
  } catch {
    return "episode";
  }
}

type HeatmapEpisode = {
  season: number;
  episode: number;
  rating: number;
};

export type EpisodeHeatmapEpisodeInfo = {
  title?: string;
  thumbnail?: string | null;
  fallbackThumbnail?: string | null;
  released?: string | null;
  runtime?: number | string | null;
};

type HeatmapSort = "episode" | "highest" | "lowest";
type CellValue = "episode" | "rating";
type RatingFilter = "all" | "high" | "low";
type OpenMode = "closed" | "watched" | "always" | "watchedEpisodes";

const HEATMAP_COPY = {
  en: { title: "Episode Heatmap", high: "High ratings", low: "Low ratings", image: "No episode image" },
  ar: { title: "خريطة تقييمات الحلقات", high: "تقييمات عالية", low: "تقييمات منخفضة", image: "لا توجد صورة للحلقة" },
  de: { title: "Episoden-Heatmap", high: "Hohe Bewertungen", low: "Niedrige Bewertungen", image: "Kein Episodenbild" },
  es: { title: "Mapa de calor de episodios", high: "Calificaciones altas", low: "Calificaciones bajas", image: "Sin imagen del episodio" },
  fr: { title: "Carte thermique des épisodes", high: "Notes élevées", low: "Notes faibles", image: "Aucune image d’épisode" },
  hi: { title: "एपिसोड हीटमैप", high: "उच्च रेटिंग", low: "कम रेटिंग", image: "एपिसोड की छवि नहीं है" },
  id: { title: "Peta panas episode", high: "Rating tinggi", low: "Rating rendah", image: "Tidak ada gambar episode" },
  it: { title: "Mappa di calore degli episodi", high: "Valutazioni alte", low: "Valutazioni basse", image: "Nessuna immagine dell'episodio" },
  ja: { title: "エピソードのヒートマップ", high: "高評価", low: "低評価", image: "エピソード画像なし" },
  ko: { title: "에피소드 히트맵", high: "높은 평점", low: "낮은 평점", image: "에피소드 이미지 없음" },
  pl: { title: "Mapa ocen odcinków", high: "Wysokie oceny", low: "Niskie oceny", image: "Brak obrazu odcinka" },
  pt: { title: "Mapa de calor dos episódios", high: "Avaliações altas", low: "Avaliações baixas", image: "Sem imagem do episódio" },
  ru: { title: "Тепловая карта эпизодов", high: "Высокие оценки", low: "Низкие оценки", image: "Нет изображения эпизода" },
  tr: { title: "Bölüm ısı haritası", high: "Yüksek puanlar", low: "Düşük puanlar", image: "Bölüm görseli yok" },
  vi: { title: "Bản đồ nhiệt tập phim", high: "Điểm cao", low: "Điểm thấp", image: "Không có ảnh tập phim" },
  zh: { title: "剧集热力图", high: "高评分", low: "低评分", image: "没有剧集图片" },
} as const;

function ratingClass(rating: number): string {
  if (rating >= 8.5) return "bg-emerald-400/95 text-emerald-950";
  if (rating >= 7.5) return "bg-emerald-500/65 text-emerald-50";
  if (rating >= 6.5) return "bg-lime-500/55 text-lime-50";
  if (rating >= 5.5) return "bg-amber-400/65 text-amber-950";
  if (rating >= 4.5) return "bg-orange-500/65 text-orange-50";
  return "bg-rose-500/70 text-rose-50";
}

function formatRating(rating: number): string {
  return rating.toFixed(1).replace(".", ",");
}

function formatReleaseDate(released: string | null | undefined): string | null {
  if (!released) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(released);
  if (iso) return `${iso[1]}/${iso[2]}/${iso[3]}`;
  const date = new Date(released);
  if (Number.isNaN(date.getTime())) return released;
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function formatRuntime(runtime: number | string | null | undefined): string | null {
  let minutes = typeof runtime === "number" ? runtime : NaN;
  if (typeof runtime === "string") {
    const hours = /(?:^|\s)(\d+)\s*h(?:\s|$)/i.exec(runtime)?.[1];
    const remainder = /(\d+)\s*m/i.exec(runtime)?.[1];
    minutes = (hours ? Number(hours) * 60 : 0) + (remainder ? Number(remainder) : 0);
    if (!hours && !remainder) minutes = Number.parseInt(runtime, 10);
  }
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const wholeMinutes = Math.round(minutes);
  const hours = Math.floor(wholeMinutes / 60);
  const remainingMinutes = wholeMinutes % 60;
  return hours > 0 ? `${hours}h ${remainingMinutes}m` : `${wholeMinutes}m`;
}

function firstKnownRuntime(
  ...candidates: Array<number | string | null | undefined>
): number | string | null {
  return candidates.find((candidate) => formatRuntime(candidate) !== null) ?? null;
}

function parseRatings(ratings: ReadonlyMap<string, number>): HeatmapEpisode[] {
  const entries: HeatmapEpisode[] = [];
  for (const [coordinate, rating] of ratings) {
    const [seasonText, episodeText] = coordinate.split(":");
    const season = Number(seasonText);
    const episode = Number(episodeText);
    if (
      !Number.isInteger(season) ||
      season < 0 ||
      !Number.isInteger(episode) ||
      episode < 1 ||
      !Number.isFinite(rating) ||
      rating <= 0 ||
      rating > 10
    ) {
      continue;
    }
    entries.push({ season, episode, rating });
  }
  return entries.sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export function EpisodeHeatmap({
  ratings,
  imdbId,
  showTitle,
  episodeInfo,
  watchedComplete,
  watchedEpisodes,
  tmdbKey,
  tvId,
  useTmdbRuntime,
  runtimeScope,
  onScrollToEpisode,
}: {
  ratings: ReadonlyMap<string, number>;
  imdbId: string | null;
  showTitle: string;
  episodeInfo?: ReadonlyMap<string, EpisodeHeatmapEpisodeInfo>;
  watchedComplete: boolean;
  watchedEpisodes?: ReadonlySet<string>;
  tmdbKey?: string;
  tvId?: number;
  /** TMDB coordinates are only safe when the active episode order is also TMDB-based. */
  useTmdbRuntime?: boolean;
  runtimeScope?: string;
  onScrollToEpisode?: (season: number, episode: number) => void;
}) {
  const t = useT();
  const language = useUiLanguage();
  const copy = HEATMAP_COPY[language];
  const [openMode, setOpenMode] = useState(readOpenMode);
  const [expanded, setExpanded] = useState(() => {
    const mode = readOpenMode();
    return mode === "always" || mode === "watchedEpisodes";
  });
  const [reviewTarget, setReviewTarget] = useState<{ season: number; episode: number } | null>(null);
  const [sort, setSort] = useState<HeatmapSort>(readSort);
  const [cellValue, setCellValue] = useState<CellValue>("episode");
  const [threshold, setThreshold] = useState<RatingFilter>("all");
  const [tmdbEpisodeRuntimes, setTmdbEpisodeRuntimes] = useState<ReadonlyMap<string, number>>(new Map());
  const [imdbEpisodeRuntimes, setImdbEpisodeRuntimes] = useState<ReadonlyMap<string, number>>(new Map());
  const [scrollToEpisode, setScrollToEpisode] = useState(readScrollToEpisode);
  const [contextTarget, setContextTarget] = useState<{
    season: number;
    episode: number;
  } | null>(null);
  const [, setSharedRuntimeVersion] = useState(0);

  useEffect(() => subscribeTmdbEpisodeRuntimes(() => setSharedRuntimeVersion((version) => version + 1)), []);
  useEffect(
    () =>
      runtimeScope
        ? subscribeRenderedEpisodeRuntimes(runtimeScope, () =>
            setSharedRuntimeVersion((version) => version + 1),
          )
        : undefined,
    [runtimeScope],
  );
  const seasons = useMemo(() => {
    const bySeason = new Map<number, HeatmapEpisode[]>();
    for (const entry of parseRatings(ratings)) {
      const episodes = bySeason.get(entry.season) ?? [];
      episodes.push(entry);
      bySeason.set(entry.season, episodes);
    }
    return [...bySeason.entries()];
  }, [ratings]);

  useEffect(() => {
    try {
      durableSetItem(OPEN_MODE_KEY, openMode);
    } catch {
      void 0;
    }
    if (
      openMode === "always" ||
      openMode === "watchedEpisodes" ||
      (openMode === "watched" && watchedComplete)
    ) {
      setExpanded(true);
    }
  }, [openMode, watchedComplete]);

  useEffect(() => {
    try {
      durableSetItem(SORT_KEY, sort);
    } catch {
      void 0;
    }
  }, [sort]);

  useEffect(() => {
    try {
      durableSetItem(SCROLL_TO_EPISODE_KEY, String(scrollToEpisode));
    } catch {
      void 0;
    }
  }, [scrollToEpisode]);

  useEffect(() => {
    if (!contextTarget) return;
    const close = () => setContextTarget(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [contextTarget]);

  const episodeCount = seasons.reduce((total, [, episodes]) => total + episodes.length, 0);
  const workAverage =
    episodeCount === 0
      ? null
      : seasons.reduce(
          (total, [, episodes]) => total + episodes.reduce((sum, episode) => sum + episode.rating, 0),
          0,
        ) / episodeCount;
  const watchedOnly = openMode === "watchedEpisodes";
  const displayedSeasons = useMemo(
    () =>
      seasons.map(([season, episodes]) => ({
        season,
        average: (() => {
          const rated = watchedOnly
            ? episodes.filter((episode) => watchedEpisodes?.has(`${season}:${episode.episode}`))
            : episodes;
          return rated.length > 0
            ? rated.reduce((total, episode) => total + episode.rating, 0) / rated.length
            : null;
        })(),
        episodes: [...episodes].sort((a, b) => {
          if (sort === "highest") return b.rating - a.rating || a.episode - b.episode;
          if (sort === "lowest") return a.rating - b.rating || a.episode - b.episode;
          return a.episode - b.episode;
        }),
      })),
    [seasons, sort, watchedEpisodes, watchedOnly],
  );
  const displayedEpisodeCount = watchedOnly
    ? seasons.reduce(
        (total, [season, episodes]) =>
          total + episodes.filter((episode) => watchedEpisodes?.has(`${season}:${episode.episode}`)).length,
        0,
      )
    : episodeCount;
  const displayedWorkAverage = watchedOnly
    ? (() => {
        const watchedRatings = seasons.flatMap(([season, episodes]) =>
          episodes.filter((episode) => watchedEpisodes?.has(`${season}:${episode.episode}`)),
        );
        return watchedRatings.length > 0
          ? watchedRatings.reduce((total, episode) => total + episode.rating, 0) / watchedRatings.length
          : null;
      })()
    : workAverage;
  const ratingValues = useMemo(
    () => seasons.flatMap(([, episodes]) => episodes.map((episode) => episode.rating)).sort((a, b) => a - b),
    [seasons],
  );
  const lowRating = ratingValues[Math.floor((ratingValues.length - 1) * 0.25)] ?? 0;
  const highRating = ratingValues[Math.ceil((ratingValues.length - 1) * 0.75)] ?? 10;

  useEffect(() => {
    if (!expanded || !useTmdbRuntime || !tmdbKey || !tvId || seasons.length === 0) {
      return;
    }
    let cancelled = false;
    const seasonNumbers = [...new Set(seasons.map(([season]) => season))];
    const cacheKey = String(tvId);
    setTmdbEpisodeRuntimes(new Map(cachedTmdbRuntimes(cacheKey).runtimes));
    void loadTmdbRuntimes(cacheKey, tmdbKey, tvId, seasonNumbers).then((runtimes) => {
      if (!cancelled) setTmdbEpisodeRuntimes(runtimes);
    });
    return () => {
      cancelled = true;
    };
  }, [expanded, seasons, tmdbKey, tvId, useTmdbRuntime]);

  useEffect(() => {
    let cancelled = false;
    if (!expanded || !imdbId) {
      return;
    }
    const cached = imdbRuntimeCache.get(imdbId);
    setImdbEpisodeRuntimes(cached ? new Map(cached) : new Map());
    void loadImdbRuntimes(imdbId)
      .then((runtimes) => {
        if (!cancelled) setImdbEpisodeRuntimes(runtimes);
      })
      .catch(() => {
        // Ratings are independent from runtimes. A failed optional request leaves the heatmap intact.
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, imdbId]);
  const seriesBest = useMemo(
    () =>
      seasons
        .flatMap(([, episodes]) => episodes)
        .sort((a, b) => b.rating - a.rating || a.season - b.season || a.episode - b.episode)[0] ?? null,
    [seasons],
  );

  return (
    <section
      aria-labelledby="episode-heatmap-title"
      className="rounded-xl border border-edge-soft bg-elevated/35"
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="episode-heatmap-content"
        onClick={() => setExpanded((value) => (openMode === "always" ? true : !value))}
        className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-raised/50"
      >
        <span className="min-w-0 flex-1">
          <span id="episode-heatmap-title" className="block text-sm font-semibold text-ink">
            {copy.title}
          </span>
          <span className="block text-xs text-ink-muted">
            {episodeCount > 0
              ? (
                  <span dir="ltr">
                    {t("{count} episodes / {rating}/10", {
                      count: displayedEpisodeCount,
                      rating: displayedWorkAverage ? formatRating(displayedWorkAverage) : "",
                    })}
                  </span>
                )
              : t("IMDb ratings")}
          </span>
        </span>
        <ChevronDown
          size={17}
          className={`shrink-0 text-ink-muted transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div id="episode-heatmap-content" className="border-t border-edge-soft px-4 pb-4 pt-3">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as HeatmapSort)}
              aria-label={t("Sort episodes")}
              className="rounded-md border border-edge-soft bg-canvas/60 px-2 py-1 text-[11px] text-ink-muted outline-none transition-colors hover:text-ink focus:border-ink-muted"
            >
              <option value="episode">{t("Episode order")}</option>
              <option value="highest">{t("Highest rated")}</option>
              <option value="lowest">{t("Lowest rated")}</option>
            </select>
            <button
              type="button"
              aria-pressed={cellValue === "rating"}
              onClick={() => setCellValue((value) => (value === "episode" ? "rating" : "episode"))}
              className="rounded-md bg-canvas/60 px-2 py-1 text-[11px] font-semibold text-ink-muted transition-colors hover:bg-raised hover:text-ink"
            >
              {cellValue === "episode" ? t("Show ratings") : t("Show episode numbers")}
            </button>
            <select
              value={openMode}
              onChange={(event) => setOpenMode(event.target.value as OpenMode)}
              aria-label={t("Section opening")}
              className="ms-auto rounded-md border border-edge-soft bg-canvas/60 px-2 py-1 text-[11px] text-ink-muted outline-none transition-colors hover:text-ink focus:border-ink-muted"
            >
              <option value="closed">{t("Keep closed")}</option>
              <option value="watched">{t("Open for watched-complete titles")}</option>
              <option value="always">{t("Keep this section open")}</option>
              <option value="watchedEpisodes">{t("Show watched episodes")}</option>
            </select>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-ink-subtle">{t("Highlight")}</span>
            {[
              { label: t("All"), value: "all" as const },
              { label: `${copy.high} ${formatRating(highRating)}+`, value: "high" as const },
              { label: `${copy.low} ${formatRating(lowRating)}-`, value: "low" as const },
            ].map(({ label, value }) => (
              <button
                key={label}
                type="button"
                aria-pressed={threshold === value}
                onClick={() => setThreshold(value)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  threshold === value
                    ? "bg-ink text-canvas"
                    : "bg-canvas/60 text-ink-muted hover:bg-raised hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
            <label className="ms-auto flex w-fit cursor-pointer items-center gap-2 text-xs text-ink-muted">
              <input
                type="checkbox"
                checked={scrollToEpisode}
                onChange={(event) => setScrollToEpisode(event.target.checked)}
                className="h-3.5 w-3.5 rounded border-edge accent-ink"
              />
              {t("Jump to episode on click")}
            </label>
          </div>
          {seasons.length === 0 ? (
            <p className="rounded-lg bg-canvas/40 px-3 py-3 text-xs text-ink-muted">
              {t("Episode ratings are not available yet.")}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {displayedSeasons.map(({ season, episodes, average }) => (
                <div key={season} className="flex items-start gap-3">
                  <span className="w-14 shrink-0 pt-1 text-center tabular-nums">
                    <span className="block text-[13px] font-bold text-ink-muted">
                      {season === 0 ? t("Specials") : t("Season {n}", { n: season })}
                    </span>
                    <span dir="ltr" className="mt-1 block text-[13px] font-semibold text-ink-subtle">
                      {average == null ? "—" : formatRating(average)}
                    </span>
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {episodes.map(({ episode, rating }) => {
                      const isWatched = watchedEpisodes?.has(`${season}:${episode}`) ?? false;
                      const info = episodeInfo?.get(`${season}:${episode}`);
                      const episodeImage = info?.thumbnail ?? info?.fallbackThumbnail;
                      const releaseDate = formatReleaseDate(info?.released);
                      const runtime = formatRuntime(
                        firstKnownRuntime(
                          info?.runtime,
                          runtimeScope ? renderedEpisodeRuntime(runtimeScope, season, episode) : null,
                          useTmdbRuntime && tvId
                            ? cachedTmdbEpisodeRuntime(tvId, season, episode)
                            : null,
                          useTmdbRuntime ? tmdbEpisodeRuntimes.get(`${season}:${episode}`) : null,
                          imdbEpisodeRuntimes.get(`${season}:${episode}`),
                        ),
                      );
                      const isSeriesBest =
                        !watchedOnly || isWatched
                          ? seriesBest?.season === season && seriesBest.episode === episode
                          : false;
                      const meetsThreshold =
                        threshold === "all" ||
                        (threshold === "high" && rating >= highRating) ||
                        (threshold === "low" && rating <= lowRating) ||
                        (typeof threshold === "number" && rating >= threshold);
                      return (
                        <div key={episode} className="relative">
                          <button
                            type="button"
                            disabled={!imdbId}
                            onClick={() => {
                              if (scrollToEpisode && onScrollToEpisode) {
                                onScrollToEpisode(season, episode);
                              } else {
                                setReviewTarget({ season, episode });
                              }
                            }}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              setContextTarget({ season, episode });
                            }}
                            aria-label={
                              watchedOnly && !isWatched
                                ? t("Season {season}, Episode {episode}", { season, episode })
                                : t("Season {season}, Episode {episode}: {rating}/10", {
                                    season,
                                    episode,
                                    rating: formatRating(rating),
                                  })
                            }
                            className={`group relative flex h-10 min-w-10 items-center justify-center rounded-md px-1 text-[11px] font-bold tabular-nums transition-all hover:z-50 hover:scale-105 focus-visible:z-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:cursor-default ${
                              !meetsThreshold
                                ? "after:absolute after:inset-0 after:z-10 after:rounded-md after:bg-canvas/65"
                                : ""
                            } ${watchedOnly && !isWatched ? "bg-ink-muted/20 text-ink-subtle" : ratingClass(rating)}`}
                          >
                          <span dir="ltr" className="relative z-20">
                            {cellValue === "episode" || (watchedOnly && !isWatched)
                              ? episode
                              : formatRating(rating)}
                          </span>
                          {isSeriesBest && (
                            <Crown
                              size={14}
                              strokeWidth={2.5}
                              aria-label={t("Highest rated episode")}
                              className="absolute -end-1.5 -top-1.5 z-20 fill-amber-300 text-amber-500 drop-shadow"
                            />
                          )}
                          <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden w-48 -translate-x-1/2 overflow-hidden rounded-lg border border-edge-soft bg-elevated text-start text-ink shadow-xl group-hover:block group-focus-visible:block">
                            <span className="relative block aspect-video bg-canvas/70">
                              {episodeImage ? (
                                <img
                                  src={episodeImage}
                                  alt=""
                                  className="h-full w-full object-cover"
                                  onError={(event) => {
                                    const fallback = info?.fallbackThumbnail;
                                    if (fallback && event.currentTarget.src !== fallback) {
                                      event.currentTarget.src = fallback;
                                    } else {
                                      event.currentTarget.style.display = "none";
                                    }
                                  }}
                                />
                              ) : (
                                <span className="flex h-full items-center justify-center text-[11px] text-ink-subtle">
                                  {copy.image}
                                </span>
                              )}
                              {(!watchedOnly || isWatched) && <span
                                dir="ltr"
                                className="absolute bottom-1 right-1 rounded bg-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-950 shadow"
                              >
                                {formatRating(rating)}/10
                              </span>}
                            </span>
                            <span className="block p-2">
                              <span dir="auto" className="block truncate text-[11px] font-semibold">
                                {info?.title || t("Episode {n}", { n: episode })}
                              </span>
                              <span dir="ltr" className="-mt-0.5 flex h-4 w-full items-center justify-between gap-2 text-[11px] font-medium text-ink-muted">
                                {releaseDate && <span>{releaseDate}</span>}
                                {runtime && <span className="mr-3">{runtime}</span>}
                              </span>
                            </span>
                          </span>
                          </button>
                          {contextTarget?.season === season && contextTarget.episode === episode && (
                            <button
                              type="button"
                              dir="auto"
                              onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (scrollToEpisode && onScrollToEpisode) {
                                  setReviewTarget({ season, episode });
                                } else {
                                  onScrollToEpisode?.(season, episode);
                                }
                                setContextTarget(null);
                              }}
                              onClick={(event) => event.preventDefault()}
                              className="absolute start-full top-1/2 z-[70] ms-2 -translate-y-1/2 whitespace-nowrap rounded-lg border border-edge bg-elevated px-3 py-2 text-[12px] font-semibold text-ink shadow-xl transition-colors hover:bg-canvas"
                            >
                              {scrollToEpisode && onScrollToEpisode ? t("Show comments") : t("Go to episode")}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {reviewTarget && imdbId && (
        <EpisodeReviewsDialog
          seriesImdbId={imdbId}
          season={reviewTarget.season}
          episode={reviewTarget.episode}
          showTitle={showTitle}
          onClose={() => setReviewTarget(null)}
        />
      )}
    </section>
  );
}
