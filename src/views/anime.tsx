import { catalogRuns } from "@/components/catalog/catalog-runs";
import { initialAnimeRows, loadAnimeRows } from "@/views/anime/load-anime-rows";
import { CatalogScene, type CatalogRow } from "@/components/catalog/catalog-rows";
import { sceneHomeEnabled } from "./home/scene-home";
import { usePinnedCatalogRows } from "./home/hooks/use-pinned-rows";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AnimeGenrePicker } from "@/components/anime-genre-picker";
import { preloadAnimeGenreArt } from "@/lib/anime-genre-art-map";
import { AnimeHero, AnimeHeroSkeleton } from "@/components/anime-hero";
import { BackToTop } from "@/components/back-to-top";
import { LazyMount } from "@/components/lazy-mount";
import { ContinueCard } from "@/components/continue-card";
import { dismissCw, withoutDismissed, useCwDismissVersion } from "@/lib/cw-dismiss";
import { PickCard } from "@/components/pick-card";
import { FeedShelf, FeedSurfaces } from "@/components/feed-shelf";
import { Row, ScrollRootContext } from "@/components/row";
import { AnimeRankCard } from "@/components/top-rank-card";
import { useAuth } from "@/lib/auth";
import { anyProfileSharesStremioWith, useProfiles } from "@/lib/profiles";
import {
  createAddonCatalogFetcher,
  isCollectionCatalog,
  loadAddonRows,
  normalizeName,
  type AddonRow,
} from "@/lib/addons";
import type { Meta } from "@/lib/cinemeta";
import { uniqueWinnerFranchisesAcrossSources } from "@/lib/anime-awards";
import { publishResumeStates } from "@/lib/hover-preview/store";
import { PencilOutlineIcon } from "@/components/icons/pencil-outline";
import { useT } from "@/lib/i18n";
import { useAnimeTopPicks } from "@/lib/use-anime-top-picks";
import { useCrunchyrollAwardMetas } from "@/lib/use-crunchyroll-award-metas";
import { useWatchHistoryRecommendations } from "@/lib/use-watch-history-recs";
import { AnilistRows } from "./anime/anilist-rows";
import { MalRows } from "./anime/mal-rows";
import { AnimeRowStatus } from "./anime/anime-row-status";
import { useCwAdvance } from "./home/hooks/use-cw-advance";
import { detectAnimeForCw, useDetectedAnimeVersion } from "@/lib/anime-detect";
import { useExternalCw } from "@/lib/feed/external-cw";
import { RowControls } from "./home/row-controls";
import {
  applyAnimeRowCustomization,
  animeEffectiveOrder,
  animeHasCustomization,
  animeMoveRow,
  animeRenameRow,
  animeToggleHidden,
} from "@/lib/anime-customization";
import { AnilistTopRow, AnilistTrendingRow, AnilistTitle } from "./anime/anilist-top-row";
import {
  EMPTY_ROW,
  ROW_MAX_PAGES,
  ROW_MIN_VISIBLE,
  RowSkeleton,
  SPECS,
  TOP_PICKS_KEY,
  isAnimeRow,
} from "./anime/anime-rows";
import { awardKey, cleanMeta, filterSpecRows } from "./anime/catalog-items";
import { animeCwIdsVersion, subscribeAnimeCwIds } from "@/lib/anime-cw-ids";
import { dedupeAnimeCw, warmCwAnimeIdentities } from "@/lib/cw-anime-identity";
import { sortCwFinal } from "@/lib/cw-order";
import { useVisibleAnimePicks } from "./anime/use-visible-anime-picks";
import type { AnimeFilterOpts } from "@/lib/anime-filter";
import { heroSourceLabel, type HeroBuilt } from "./anime/hero-build";
import { useAnimeHeroSelection } from "./anime/use-anime-hero-selection";
import { useAnimeHeroSlides } from "./anime/use-anime-hero-slides";
import { useAnnouncement } from "@/lib/announcements";
import { AnnouncementHero } from "@/components/announcement-hero";
import { useAnilistBrowseState } from "@/lib/use-anilist-top";
import { useSettings } from "@/lib/settings";
import { useCollectionRowsForPage } from "@/lib/page-collection-rows";
import { useContentDrag } from "@/lib/window-drag";
import { isAdultAnime } from "@/lib/addons-store/adult-filter";
import { absorbCloudAnimeCw } from "@/lib/anime-cw-absorb";
import {
  ANIME_CLOUD_ID,
  createCwScan,
  sortCwCandidates,
  isAnimeCwItem,
  isCwAdvanceSource,
  isCwMember,
  library,
  type LibraryItem,
} from "@/lib/stremio";
import {
  clearLocalCw,
  listLocalCwMerged,
  localCwSourceEnabled,
  localCwVersion,
  subscribeLocalCw,
} from "@/lib/local-cw";
import {
  dismissManualWatched,
  manualWatchedLibraryItems,
  manualWatchedVersion,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { fetchSimklPlaybackItems } from "@/lib/simkl/playback";
import {
  loadSimklWatchedMap,
  loadSimklStatusMap,
  simklWatchedForId,
  statusForId,
  type WatchlistStatus,
} from "@/lib/simkl/list-status";
import { useAnilistWatchedMap } from "@/lib/anilist/use-watched-map";
import { useSimkl } from "@/lib/simkl/provider";
import { useScrollMemory, useViewActions } from "@/lib/view";

export { isAnimeRow } from "./anime/anime-rows";

// Artwork and rotation updates do not change the catalog beneath the hero.
const AnimeBillboard = memo(function AnimeBillboard({
  active,
  hero,
  filters,
  topPicks,
}: {
  active: boolean;
  hero: HeroBuilt;
  filters: AnimeFilterOpts;
  topPicks: Meta[];
}) {
  const heroSlides = useAnimeHeroSlides(hero.metas, filters, active);
  return (
    <AnimeHero
      slides={heroSlides}
      topPicks={topPicks}
      trendingSource={(meta) =>
        hero.trending[meta.id] ?? heroSourceLabel((meta as { source?: string }).source)
      }
    />
  );
});

export function AnimeView({ active = true }: { active?: boolean }) {
  const t = useT();
  const { settings, update } = useSettings();
  const { activeProfile, profiles } = useProfiles();
  const hideSharedCw =
    settings.cwPerProfile && anyProfileSharesStremioWith(activeProfile, profiles);
  const [editMode, setEditMode] = useState(false);
  const contentDrag = useContentDrag();
  const useScene = sceneHomeEnabled();
  const [rowsByKey, setRowsByKey] = useState(() => initialAnimeRows(SPECS, useScene && active));
  const rowsRef = useRef(rowsByKey);
  const loadingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    rowsRef.current = rowsByKey;
  }, [rowsByKey]);

  const loadCatalog = !useScene || active;
  useEffect(() => {
    if (!loadCatalog) return;
    return loadAnimeRows(
      SPECS.filter((s) => !rowsRef.current[s.key]?.ready),
      (incoming) => startTransition(() => setRowsByKey((prev) => ({ ...prev, ...incoming }))),
      useScene ? "scene" : "stagger",
    );
  }, [loadCatalog, useScene]);

  const loadMore = useCallback((key: string) => {
    if (loadingRef.current.has(key)) return;
    const spec = SPECS.find((s) => s.key === key);
    const row = rowsRef.current[key];
    if (!spec || !row || !row.hasMore || row.metas.length >= 80) return;
    loadingRef.current.add(key);
    const next = row.page + 1;
    spec
      .fetcher(next)
      .then((more) => {
        setRowsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          const ids = new Set(cur.metas.map((m) => m.id));
          const fresh = more.filter((m) => !ids.has(m.id));
          return {
            ...prev,
            [key]: {
              ...cur,
              metas: [...cur.metas, ...fresh],
              page: next,
              failed: false,
              hasMore: more.length >= ROW_MIN_VISIBLE && cur.metas.length + fresh.length < 80,
            },
          };
        });
      })
      .catch(() => setRowsByKey((prev) => ({ ...prev, [key]: { ...prev[key], failed: true } })))
      .finally(() => {
        loadingRef.current.delete(key);
      });
  }, []);

  const retryRow = useCallback(
    (key: string) => {
      if (loadingRef.current.has(key)) return;
      const spec = SPECS.find((s) => s.key === key);
      const row = rowsRef.current[key];
      if (!spec || !row) return;
      if (row.metas.length > 0) {
        loadMore(key);
        return;
      }
      loadingRef.current.add(key);
      setRowsByKey((prev) => ({ ...prev, [key]: { ...prev[key], ready: false, failed: false } }));
      spec
        .fetcher(1)
        .then((metas) => {
          setRowsByKey((prev) => ({
            ...prev,
            [key]: { metas, page: 1, hasMore: metas.length >= ROW_MIN_VISIBLE, ready: true },
          }));
        })
        .catch(() => {
          setRowsByKey((prev) => ({ ...prev, [key]: { ...prev[key], ready: true, failed: true } }));
        })
        .finally(() => loadingRef.current.delete(key));
    },
    [loadMore],
  );

  const trendingBrowse = useAnilistBrowseState("trending", active);
  const topBrowse = useAnilistBrowseState("top", active && useScene && !editMode);
  const anilistTrending = useMemo(() => trendingBrowse.metas.slice(0, 30), [trendingBrowse.metas]);
  const heroFilters = useMemo(
    () => ({
      excludeOrigins: settings.animeExcludeOrigins,
      hideWatched: settings.animeHideWatchedPicks,
    }),
    [settings.animeExcludeOrigins, settings.animeHideWatchedPicks],
  );
  const { hero, hosted: hostedHero } = useAnimeHeroSelection(
    rowsByKey,
    anilistTrending,
    heroFilters,
    settings.tmdbKey,
    active,
  );
  const heroMetas = hero.metas;

  const { openGrid } = useViewActions();

  const favoriteGenres = settings.animeFavoriteGenres;
  const [showPicker, setShowPicker] = useState(false);
  const { authKey } = useAuth();
  const cwVersion = useCwDismissVersion();
  const { isConnected: simklConnected } = useSimkl();
  const [libItems, setLibItems] = useState<LibraryItem[]>([]);
  const [simklCw, setSimklCw] = useState<LibraryItem[]>([]);
  const [simklWatchedMap, setSimklWatchedMap] = useState<Map<string, Set<string>>>(() => new Map());
  const [simklStatusMap, setSimklStatusMap] = useState<Map<string, WatchlistStatus>>(
    () => new Map(),
  );
  const [addonRows, setAddonRows] = useState<AddonRow[]>([]);
  useEffect(() => {
    if (!authKey) {
      setLibItems((prev) => (prev.length ? [] : prev));
      setAddonRows((prev) => (prev.length ? [] : prev));
      return;
    }
    const load = () => {
      library(authKey)
        .then((li) => {
          setLibItems(li);
          if (!hideSharedCw) absorbCloudAnimeCw(li);
        })
        .catch(() => setLibItems((prev) => (prev.length ? [] : prev)));
    };
    load();
    loadAddonRows(authKey)
      .then((rows) => setAddonRows(rows.filter(isAnimeRow)))
      .catch(() => setAddonRows((prev) => (prev.length ? [] : prev)));
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [authKey, hideSharedCw]);

  useEffect(() => {
    if (!simklConnected || !settings.cwSources.simkl || hideSharedCw) {
      setSimklCw((prev) => (prev.length ? [] : prev));
      return;
    }
    let cancelled = false;
    fetchSimklPlaybackItems()
      .then(({ items }) => {
        if (!cancelled) setSimklCw(items.filter(isAnimeCwItem));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [simklConnected, settings.cwSources.simkl, hideSharedCw]);

  const animeDetectVer = useDetectedAnimeVersion();
  const trackerCw = useExternalCw(
    !hideSharedCw && (settings.cwSources.trakt || settings.cwSources.publicmetadb),
  );
  const animeIdsVersion = useSyncExternalStore(subscribeAnimeCwIds, animeCwIdsVersion);
  const localCwVer = useSyncExternalStore(subscribeLocalCw, localCwVersion);
  const localAnimeCw = useMemo<LibraryItem[]>(() => {
    void localCwVer;
    return listLocalCwMerged(hideSharedCw)
      .filter((e) => localCwSourceEnabled(e, settings.cwSources))
      .filter((e) => ANIME_CLOUD_ID.test(e.id) || e.isAnime)
      .map((e) => ({
        _id: e.id,
        type: e.type,
        name: e.name,
        poster: e.poster,
        background: e.background,
        isAnime: true,
        state: {
          timeOffset: e.positionMs,
          duration: e.durationMs,
          season: e.season,
          episode: e.episode,
          video_id: e.videoId,
          flaggedWatched: e.durationMs > 0 && e.positionMs / e.durationMs >= 0.9 ? 1 : 0,
          lastWatched: new Date(e.t).toISOString(),
        },
        removed: false,
        temp: false,
        _ctime: new Date(e.t).toISOString(),
        _mtime: new Date(e.t).toISOString(),
        local: true,
      }));
  }, [localCwVer, hideSharedCw, activeProfile?.id, settings.cwSources]);
  const continueWatching = useMemo(() => {
    const scan = createCwScan();
    return sortCwFinal(
      dedupeAnimeCw(
        sortCwCandidates(
          withoutDismissed(
            [
              ...localAnimeCw,
              ...(hideSharedCw || !settings.cwSources.library
                ? []
                : libItems.filter((i) => !ANIME_CLOUD_ID.test(i._id))),
              ...(hideSharedCw || !settings.cwSources.simkl ? [] : simklCw),
              ...(hideSharedCw
                ? []
                : trackerCw.filter(
                    (i) =>
                      (i.external === "trakt" && settings.cwSources.trakt) ||
                      (i.external === "publicmetadb" && settings.cwSources.publicmetadb),
                  )),
            ].filter(
              (i) => (scan.isMember(i) || isCwAdvanceSource(i)) && (i.local || isAnimeCwItem(i)),
            ),
          ),
          scan.resume,
        ),
      ),
    ).slice(0, 20);
  }, [
    localAnimeCw,
    libItems,
    simklCw,
    trackerCw,
    cwVersion,
    animeDetectVer,
    animeIdsVersion,
    hideSharedCw,
    localCwVer,
    settings.cwSources,
  ]);

  useEffect(() => {
    void warmCwAnimeIdentities(continueWatching);
  }, [continueWatching]);

  useEffect(() => {
    publishResumeStates(continueWatching);
  }, [continueWatching]);

  const manualWatchedVer = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const resurfaceLibrary = useMemo(() => {
    const library = hideSharedCw || !settings.cwSources.library ? [] : libItems;
    const manual = manualWatchedLibraryItems().filter(isAnimeCwItem);
    if (manual.length === 0) return library;
    const cwMemberIds = new Set(library.filter(isCwMember).map((i) => i._id));
    const usable = manual.filter((i) => !cwMemberIds.has(i._id));
    if (usable.length === 0) return library;
    const overrideIds = new Set(usable.map((i) => i._id));
    return [...library.filter((i) => !overrideIds.has(i._id)), ...usable];
  }, [libItems, manualWatchedVer, hideSharedCw, settings.cwSources.library]);
  useEffect(() => {
    if (!simklConnected) {
      setSimklWatchedMap((prev) => (prev.size ? new Map() : prev));
      setSimklStatusMap((prev) => (prev.size ? new Map() : prev));
      return;
    }
    let cancelled = false;
    loadSimklWatchedMap()
      .then((m) => {
        if (!cancelled) setSimklWatchedMap(m);
      })
      .catch(() => {});
    loadSimklStatusMap()
      .then((m) => {
        if (!cancelled) setSimklStatusMap(m);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [simklConnected]);
  const watchHistoryRecs = useWatchHistoryRecommendations(continueWatching);

  const topPicksRaw = useAnimeTopPicks({
    libItems,
    continueWatching,
    heroMetas,
    watchHistoryRecs,
    favoriteGenres,
  });
  const animeIds = useMemo(() => {
    const isId = (id: string) => /^(kitsu|mal|anilist):/.test(id);
    const ids: string[] = [];
    for (const i of continueWatching) if (isId(i._id)) ids.push(i._id);
    for (const m of topPicksRaw) if (isId(m.id)) ids.push(m.id);
    for (const m of heroMetas) if (isId(m.id)) ids.push(m.id);
    for (const m of anilistTrending) if (isId(m.id)) ids.push(m.id);
    for (const m of hostedHero ?? []) if (isId(m.id)) ids.push(m.id);
    return ids;
  }, [continueWatching, topPicksRaw, heroMetas, anilistTrending, hostedHero]);
  const anilistWatchedMap = useAnilistWatchedMap(animeIds);
  const isAnimeWatched = useCallback(
    (id: string): boolean =>
      statusForId(simklStatusMap, id) === "completed" ||
      simklWatchedForId(simklWatchedMap, id).size > 0 ||
      (anilistWatchedMap.get(id)?.size ?? 0) > 0,
    [simklStatusMap, simklWatchedMap, anilistWatchedMap],
  );
  const emptyTrakt = useMemo(() => new Set<string>(), []);
  const cwProgressPool = useMemo(
    () => [...libItems, ...localAnimeCw, ...simklCw, ...trackerCw],
    [libItems, localAnimeCw, simklCw, trackerCw],
  );
  const cwItems = useCwAdvance(
    continueWatching,
    settings.tmdbKey,
    settings.cwAdvanceNext,
    resurfaceLibrary,
    "only",
    manualWatchedVer,
    emptyTrakt,
    simklWatchedMap,
    anilistWatchedMap,
    simklStatusMap,
    animeDetectVer,
    settings.episodeHiding,
    settings.animeCwEnd,
    cwProgressPool,
  );

  const onDismissCw = useCallback(
    (it: LibraryItem) => {
      if (it.cwMembers?.length) return dismissCw(it, authKey, { acknowledged: true });
      if (it.manualWatched) {
        dismissManualWatched(it._id, { acknowledged: true });
        return;
      }
      // The cloud feed re-absorbs a local entry unless the local
      // store is purged too, so both copies drop in one step.
      if (it.local) clearLocalCw(it._id, { acknowledged: true });
      return dismissCw(it, authKey, { acknowledged: true });
    },
    [authKey],
  );

  const cwSig = cwItems
    .map((i) => `${i._id}:${i.state?.season ?? ""}:${i.state?.episode ?? ""}`)
    .join("|");
  const [cwReady, setCwReady] = useState(false);
  useEffect(() => {
    if (cwReady) return;
    const settle = window.setTimeout(() => setCwReady(true), 150);
    return () => window.clearTimeout(settle);
  }, [cwSig, cwReady]);
  useEffect(() => {
    const cap = window.setTimeout(() => setCwReady(true), 650);
    return () => window.clearTimeout(cap);
  }, []);

  useEffect(() => {
    void detectAnimeForCw(libItems);
  }, [libItems]);

  useEffect(() => {
    // On TV the genre picker has its own set of full-size backgrounds.
    // Give the visible recommendations priority until Tune is approached.
    if (!active || useScene) return;
    const timer = window.setTimeout(preloadAnimeGenreArt, 1500);
    return () => window.clearTimeout(timer);
  }, [active, useScene]);
  const slideFilters = useMemo(
    () => ({
      excludeOrigins: settings.animeExcludeOrigins,
      hideWatched: settings.animeHideWatchedPicks,
      isWatched: isAnimeWatched,
    }),
    [settings.animeExcludeOrigins, settings.animeHideWatchedPicks, isAnimeWatched],
  );
  const topPicks = useVisibleAnimePicks(topPicksRaw, heroMetas, hostedHero, slideFilters);
  const { announcement, seen: announcementSeen, dismiss: announcementDismiss } = useAnnouncement();

  const awardWinnerEntries = useCrunchyrollAwardMetas();
  const awardWinnersRaw = useMemo(() => {
    const winByKey = uniqueWinnerFranchisesAcrossSources();
    const resolvedByFk = new Map<string, Meta>();
    for (const e of awardWinnerEntries) resolvedByFk.set(awardKey(e.meta), e.meta);
    const seen = new Set<string>();
    const out: Array<{ meta: Meta; year: number; lookupName: string }> = [];

    for (const spec of SPECS) {
      const r = rowsByKey[spec.key];
      if (!r?.ready) continue;
      for (const m of r.metas) {
        const fk = awardKey(m);
        if (seen.has(fk)) continue;
        const win = winByKey.get(fk);
        if (!win) continue;
        seen.add(fk);
        const rootMeta = resolvedByFk.get(fk) ?? m;
        out.push({ meta: cleanMeta(rootMeta), year: win.year, lookupName: win.title });
      }
    }

    for (const e of awardWinnerEntries) {
      const fk = awardKey(e.meta);
      if (seen.has(fk)) continue;
      seen.add(fk);
      out.push({ meta: cleanMeta(e.meta), year: e.win.year, lookupName: e.win.title });
    }

    out.sort((a, b) => b.year - a.year);
    return out;
  }, [rowsByKey, awardWinnerEntries]);
  const awardWinnerMetas = useMemo<Meta[]>(
    () => awardWinnersRaw.map((x) => x.meta),
    [awardWinnersRaw],
  );
  const awardLookupByMetaId = useMemo(() => {
    const out: Record<string, string> = {};
    for (const x of awardWinnersRaw) out[x.meta.id] = x.lookupName;
    return out;
  }, [awardWinnersRaw]);

  const filteredRowsByKey = useMemo(
    () => filterSpecRows(rowsByKey, topPicks, heroMetas),
    [rowsByKey, heroMetas, topPicks],
  );

  useEffect(() => {
    if (!active) return;
    for (const spec of SPECS) {
      const raw = rowsByKey[spec.key];
      if (!raw?.ready || raw.failed || !raw.hasMore || raw.page >= ROW_MAX_PAGES) continue;
      const shown = filteredRowsByKey[spec.key];
      if (!shown || shown.metas.length >= ROW_MIN_VISIBLE) continue;
      loadMore(spec.key);
    }
  }, [active, rowsByKey, filteredRowsByKey, loadMore]);

  const dedupedAddonRows = useMemo(() => {
    if (!addonRows.length) return addonRows;
    const seen = new Set<string>();
    for (const s of SPECS) seen.add(normalizeName(s.title, "anime"));
    const out: AddonRow[] = [];
    for (const r of addonRows) {
      const key = normalizeName(r.name, "anime");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(
        settings.hideContent.adult ? { ...r, metas: r.metas.filter((m) => !isAdultAnime(m)) } : r,
      );
    }
    return out;
  }, [addonRows, settings.hideContent.adult]);

  const scrollRef = useRef<HTMLElement>(null);
  useScrollMemory("anime", scrollRef, active);
  const animeCollections = useCollectionRowsForPage("anime");
  const pinnedRows = usePinnedCatalogRows("anime");

  const prevActiveRef = useRef(active);
  useEffect(() => {
    if (active && !prevActiveRef.current) {
      const fire = () =>
        window.dispatchEvent(
          new CustomEvent("harbor:reset-row-scrolls", { detail: { prefix: "anime:" } }),
        );
      fire();
      const r1 = requestAnimationFrame(fire);
      const r2 = window.setTimeout(fire, 80);
      prevActiveRef.current = active;
      return () => {
        cancelAnimationFrame(r1);
        window.clearTimeout(r2);
      };
    }
    prevActiveRef.current = active;
  }, [active]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ anchor: string }>).detail;
      const anchor = detail?.anchor;
      if (!anchor) return;
      const root = scrollRef.current;
      if (!root) return;
      const tryScroll = () => {
        const el = root.querySelector<HTMLElement>(`[data-scroll-anchor="${anchor}"]`);
        if (!el && anchor.startsWith("row:")) {
          for (const scene of root.querySelectorAll<HTMLElement>(
            '[data-scene-catalog="standard-anime"]',
          )) {
            if (
              !scene.dispatchEvent(
                new CustomEvent("harbor:scene-jump", { cancelable: true, detail: anchor.slice(4) }),
              )
            ) {
              scene.scrollIntoView({ behavior: "smooth", block: "end" });
              return true;
            }
          }
        }
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          return true;
        }
        return false;
      };
      if (tryScroll()) return;
      let attempts = 0;
      const id = window.setInterval(() => {
        attempts += 1;
        if (tryScroll() || attempts > 20) window.clearInterval(id);
      }, 150);
    };
    window.addEventListener("harbor:anime-focus-row", handler as EventListener);
    return () => window.removeEventListener("harbor:anime-focus-row", handler as EventListener);
  }, []);

  return (
    <main
      data-catalog-page
      ref={scrollRef}
      className={`flex-1 overflow-y-auto overflow-x-hidden px-12 pb-14 ${useScene ? "" : "pt-28"}`}
    >
      <ScrollRootContext.Provider value={scrollRef}>
        <FeedSurfaces enabled={useScene} anime>
          <div {...contentDrag} className={`flex flex-col gap-12 ${useScene ? "pt-28" : ""}`}>
            {announcement ? (
              <AnnouncementHero
                announcement={announcement}
                onSeen={announcementSeen}
                onDismiss={announcementDismiss}
              />
            ) : heroMetas.length > 0 ? (
              <div data-scroll-anchor="hero" className="relative harbor-anime-hero hero-reveal">
                <AnimeBillboard
                  active={active}
                  hero={hero}
                  filters={slideFilters}
                  topPicks={topPicks}
                />
                <button
                  type="button"
                  onPointerEnter={useScene ? preloadAnimeGenreArt : undefined}
                  onFocus={useScene ? preloadAnimeGenreArt : undefined}
                  onClick={() => setShowPicker(true)}
                  title={t("Tune anime")}
                  aria-label={t("Tune anime")}
                  style={{ top: "min(22%, 200px)" }}
                  className="group absolute end-[-3rem] z-20 flex flex-col items-center gap-2.5 rounded-s-xl border border-e-0 border-edge-soft/40 bg-canvas/55 py-4 pe-2 ps-2 text-ink-subtle opacity-45 backdrop-blur-md transition-all duration-300 hover:bg-canvas/85 hover:text-ink hover:opacity-100 hover:ps-3"
                >
                  <SlidersHorizontal
                    size={15}
                    strokeWidth={2}
                    className="text-ink-muted transition-colors group-hover:text-accent"
                  />
                  <span className="text-[10px] font-semibold uppercase tracking-[0.22em] [writing-mode:vertical-rl]">
                    {t("Tune")}
                  </span>
                  {favoriteGenres.length > 0 && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-accent/20 text-[9px] font-bold leading-none text-accent">
                      {favoriteGenres.length}
                    </span>
                  )}
                </button>
              </div>
            ) : (
              <div className="harbor-anime-hero">
                <AnimeHeroSkeleton />
              </div>
            )}
            <div className="-mb-6 -mt-6 flex items-center justify-end gap-2">
              {editMode && animeHasCustomization(settings.animeRows) && (
                <button
                  onClick={() => update({ animeRows: { order: [], hidden: [], renamed: {} } })}
                  className="flex h-8 items-center gap-1.5 rounded-md border border-edge-soft/40 bg-canvas/80 px-2.5 text-[12px] font-medium text-ink-muted backdrop-blur-md transition-colors hover:bg-canvas hover:text-ink"
                >
                  <RotateCcw size={12} strokeWidth={2.2} />
                  {t("Reset")}
                </button>
              )}
              <button
                onClick={() => setEditMode((v) => !v)}
                className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium backdrop-blur-md transition-colors ${
                  editMode
                    ? "border-ink bg-ink text-canvas hover:opacity-90"
                    : "border-edge-soft/40 bg-canvas/80 text-ink-muted hover:bg-canvas hover:text-ink"
                }`}
              >
                <PencilOutlineIcon size={12} />
                {editMode ? t("Done editing") : t("Customize anime")}
              </button>
            </div>
            {(() => {
              const rd: {
                key: string;
                name: string;
                node: ReactNode | (() => ReactNode);
                catalog?: {
                  metas: Meta[];
                  variant?: CatalogRow["variant"];
                  header?: ReactNode;
                  anchor?: string;
                  lookupNames?: Record<string, string>;
                  viewAll?: () => void;
                  onEndReached?: () => void;
                };
                defer?: boolean;
              }[] = [];
              const nameOf = (key: string, fallback: string) =>
                settings.animeRows.renamed[key] ?? fallback;
              if (cwItems.length > 0) {
                const nm = nameOf("continueWatching", t("Continue Watching"));
                rd.push({
                  key: "continueWatching",
                  name: nm,
                  node: cwReady ? (
                    <Row
                      title={nm}
                      min={260}
                      shape="landscape"
                      retainWindow={useScene && active && !editMode}
                      scrollAnchorKey={cwItems[0]?._id ?? ""}
                    >
                      {cwItems.map((item) => (
                        <ContinueCard
                          key={item._id}
                          item={item}
                          animeRevision={animeIdsVersion}
                          onDismiss={onDismissCw}
                        />
                      ))}
                    </Row>
                  ) : (
                    <RowSkeleton title={nm} shape="landscape" />
                  ),
                });
              }
              rd.push({
                key: "yourMalLists",
                name: nameOf("yourMalLists", t("Your MAL Lists")),
                node: <MalRows />,
              });
              rd.push({
                key: "yourAnilistLists",
                name: nameOf("yourAnilistLists", t("Your Lists")),
                node: <AnilistRows />,
              });
              rd.push({
                key: "anilistTrending",
                catalog:
                  useScene && trendingBrowse.metas.length
                    ? {
                        metas: trendingBrowse.metas,
                        anchor: "anilist-trending",
                        header: <AnilistTitle list="trending" />,
                      }
                    : undefined,
                defer: useScene && !editMode,
                name: nameOf("anilistTrending", t("Trending")),
                node: <AnilistTrendingRow browse={trendingBrowse} />,
              });
              rd.push({
                key: "anilistTop100",
                catalog:
                  useScene && topBrowse.metas.length
                    ? {
                        metas: topBrowse.metas,
                        anchor: "anilist-top",
                        header: <AnilistTitle list="top100" />,
                      }
                    : undefined,
                defer: useScene && !editMode,
                name: nameOf("anilistTop100", t("Top 100")),
                node: <AnilistTopRow />,
              });
              if (awardWinnerMetas.length > 0) {
                const nm = nameOf("awards", t("Award Winning Anime"));
                rd.push({
                  key: "awards",
                  catalog:
                    useScene && settings.cardAwardDisplay !== "tabs"
                      ? { metas: awardWinnerMetas, lookupNames: awardLookupByMetaId }
                      : undefined,
                  defer: useScene && !editMode,
                  name: nm,
                  node: (
                    <Row title={nm} scrollKey="anime:awards">
                      {awardWinnerMetas.map((m) => (
                        <PickCard key={m.id} meta={m} awardLookupName={awardLookupByMetaId[m.id]} />
                      ))}
                    </Row>
                  ),
                });
              }
              for (const spec of SPECS) {
                if (spec.key === TOP_PICKS_KEY) continue;
                const r = filteredRowsByKey[spec.key] ?? EMPTY_ROW;
                const raw = rowsByKey[spec.key];
                // Franchise dedupe can strip a freshly loaded page down to a couple of cards while
                // the next page is already on its way. Showing that stub makes the row visibly pop
                // as it fills, so it stays a skeleton until it has settled.
                const settling =
                  r.ready &&
                  !r.failed &&
                  r.metas.length < ROW_MIN_VISIBLE &&
                  !!raw?.hasMore &&
                  (raw?.page ?? 1) < ROW_MAX_PAGES;
                if (r.ready && !r.failed && !settling && r.metas.length === 0) continue;
                const specName = nameOf(spec.key, t(spec.title));
                const rankName = t("Top 10 {name}", { name: specName.replace(/^Top\s*/i, "") });
                const ranked = spec.rank && r.metas.length >= 10;
                const viewAll = () =>
                  openGrid({
                    title: t(spec.title),
                    fetcher: (p) => spec.fetcher(p).then((ms) => ms.map(cleanMeta)),
                    initial: r.metas,
                  });
                rd.push({
                  key: spec.key,
                  name: spec.rank ? rankName : specName,
                  defer: true,
                  catalog: r.failed
                    ? undefined
                    : {
                        metas: r.ready && !settling ? r.metas : [],
                        variant: ranked ? "rank" : undefined,
                        viewAll,
                        onEndReached: !ranked && r.hasMore ? () => loadMore(spec.key) : undefined,
                      },
                  node: () =>
                    r.failed ? (
                      <>
                        <AnimeRowStatus title={specName} onRetry={() => retryRow(spec.key)} />
                        {r.metas.length > 0 && (
                          <Row title="" scrollKey={`anime:${spec.key}`} onViewAll={viewAll}>
                            {r.metas.map((m, i) => (
                              <PickCard key={`${m.id}-${i}`} meta={m} />
                            ))}
                          </Row>
                        )}
                      </>
                    ) : !r.ready || settling ? (
                      <RowSkeleton title={spec.rank ? rankName : specName} />
                    ) : spec.rank && r.metas.length >= 10 ? (
                      <Row
                        title={rankName}
                        min={180}
                        shape="rank"
                        scrollKey={`anime:${spec.key}`}
                        onViewAll={viewAll}
                      >
                        {r.metas.slice(0, 10).map((m, i) => (
                          <AnimeRankCard key={m.id} meta={m} rank={i + 1} />
                        ))}
                      </Row>
                    ) : (
                      <Row
                        title={specName}
                        scrollKey={`anime:${spec.key}`}
                        onEndReached={r.hasMore ? () => loadMore(spec.key) : undefined}
                        onViewAll={viewAll}
                      >
                        {r.metas.map((m, i) => (
                          <PickCard key={`${m.id}-${i}`} meta={m} />
                        ))}
                      </Row>
                    ),
                });
              }
              for (const row of dedupedAddonRows) {
                const addonName = nameOf(`addon:${row.key}`, row.name);
                const viewAll =
                  row.more && row.metas.length > 0
                    ? () => {
                        const collection = isCollectionCatalog({
                          type: row.type,
                          id: row.more?.id,
                          name: row.name,
                        });
                        const origin = row.metas[0]?.addonOrigin;
                        const map =
                          collection || origin
                            ? (m: Meta) => ({
                                ...cleanMeta(m),
                                ...(origin ? { addonOrigin: origin } : null),
                                ...(collection ? { isCollection: true } : null),
                              })
                            : cleanMeta;
                        openGrid({
                          title: row.name,
                          fetcher: createAddonCatalogFetcher(row.more!, {
                            initialPageSize: row.metas.length,
                            mapMeta: map,
                          }),
                          initial: row.metas.map(map),
                        });
                      }
                    : undefined;
                rd.push({
                  key: `addon:${row.key}`,
                  name: addonName,
                  defer: true,
                  catalog: useScene ? { metas: row.metas.map(cleanMeta), viewAll } : undefined,
                  node: () => (
                    <Row title={addonName} scrollKey={`anime:addon:${row.key}`} onViewAll={viewAll}>
                      {row.metas.map((m, i) => (
                        <PickCard key={`${m.id}-${i}`} meta={cleanMeta(m)} />
                      ))}
                    </Row>
                  ),
                });
              }
              for (const row of pinnedRows) {
                const nm = nameOf(row.key, row.name);
                const viewAll = row.fetcher
                  ? () => openGrid({ title: nm, fetcher: row.fetcher!, initial: row.metas })
                  : undefined;
                rd.push({
                  key: row.key,
                  name: nm,
                  defer: true,
                  catalog: { metas: row.metas, viewAll },
                  node: () => (
                    <Row title={nm} onViewAll={viewAll}>
                      {row.metas.map((meta, i) => (
                        <PickCard key={`${meta.id}-${i}`} meta={meta} />
                      ))}
                    </Row>
                  ),
                });
              }
              for (const c of animeCollections) {
                if (c.items.length === 0) continue;
                const key = `collection-${c.id}`;
                const nm = nameOf(key, c.name);
                rd.push({
                  key,
                  name: nm,
                  defer: true,
                  catalog: useScene
                    ? {
                        metas: c.items.map((it) => ({
                          id: it.id,
                          type: it.type,
                          name: it.name,
                          poster: it.poster,
                        })),
                      }
                    : undefined,
                  node: () => (
                    <Row title={nm}>
                      {c.items.map((it, i) => (
                        <PickCard
                          key={`${it.id}-${i}`}
                          meta={{ id: it.id, type: it.type, name: it.name, poster: it.poster }}
                        />
                      ))}
                    </Row>
                  ),
                });
              }
              const orderKeys = animeEffectiveOrder(rd, settings.animeRows);
              const shown = applyAnimeRowCustomization(rd, settings.animeRows, editMode);
              const renderRow = (d: (typeof shown)[number], index: number, split = false) => {
                const native = () => (typeof d.node === "function" ? d.node() : d.node);
                const c = d.catalog;
                // A retry, list control or custom ordering can split the catalog.
                // Keep ready strips on the page canvas on both sides of that break.
                const strip = split && c?.metas.length && !c.variant && !c.lookupNames;
                const track = strip ? (
                  <FeedShelf
                    shelf={{ id: d.key, title: d.name }}
                    items={c.metas}
                    heading={c.header ?? d.name}
                    scrollKey={"anime:" + (c.anchor ?? d.key)}
                    onEndReached={c.onEndReached}
                    onViewAll={c.viewAll}
                    fallback={native}
                  />
                ) : (
                  native()
                );
                const node =
                  strip && c.anchor ? (
                    <div data-scroll-anchor={"row:" + c.anchor}>{track}</div>
                  ) : (
                    track
                  );
                const rowHidden = settings.animeRows.hidden.includes(d.key);
                const idx = orderKeys.indexOf(d.key);
                return (
                  <div key={d.key} data-scroll-anchor={`row:${d.key}`} className="empty:hidden">
                    {editMode && (
                      <RowControls
                        name={d.name}
                        hidden={rowHidden}
                        canMoveUp={idx > 0}
                        canMoveDown={idx >= 0 && idx < orderKeys.length - 1}
                        onMoveUp={() =>
                          update({ animeRows: animeMoveRow(settings.animeRows, rd, d.key, -1) })
                        }
                        onMoveDown={() =>
                          update({ animeRows: animeMoveRow(settings.animeRows, rd, d.key, 1) })
                        }
                        onToggleHidden={() =>
                          update({ animeRows: animeToggleHidden(settings.animeRows, d.key) })
                        }
                        onRename={(label) =>
                          update({ animeRows: animeRenameRow(settings.animeRows, d.key, label) })
                        }
                        onResetName={() =>
                          update({ animeRows: animeRenameRow(settings.animeRows, d.key, "") })
                        }
                        isRenamed={d.key in settings.animeRows.renamed}
                      />
                    )}
                    {!rowHidden &&
                      (d.defer && index >= 2 ? (
                        <LazyMount minHeight={340} rootMargin={useScene ? "900px 0px" : undefined}>
                          {node}
                        </LazyMount>
                      ) : (
                        node
                      ))}
                  </div>
                );
              };
              if (!useScene || editMode) return shown.map((d, i) => renderRow(d, i));
              const content: ReactNode[] = [];
              let index = 0;
              for (const { start, end, scope } of catalogRuns(shown)) {
                for (; index < start; index++) content.push(renderRow(shown[index], index, true));
                const shelves = shown.slice(start, end);
                const rows = shelves.flatMap(({ key, name, catalog }) =>
                  catalog?.metas.length
                    ? [
                        {
                          row: { key, title: name, metas: catalog.metas, variant: catalog.variant },
                          title: name,
                          header: catalog.header,
                          lookupNames: catalog.lookupNames,
                          viewAll: catalog.viewAll,
                          onEndReached: catalog.onEndReached,
                        },
                      ]
                    : [],
                );
                content.push(
                  <CatalogScene
                    key={"catalog:" + (scope ?? "")}
                    scope={scope && "standard-anime:" + scope}
                    catalog="standard-anime"
                    rows={rows}
                    fallback={() => shelves.map((d, i) => renderRow(d, i + start))}
                  />,
                );
                index = end;
              }
              for (; index < shown.length; index++)
                content.push(renderRow(shown[index], index, true));
              return content;
            })()}
          </div>
        </FeedSurfaces>
      </ScrollRootContext.Provider>
      <BackToTop scrollRef={scrollRef} />
      {showPicker && (
        <AnimeGenrePicker
          initial={favoriteGenres}
          onSave={(g) => update({ animeFavoriteGenres: g, animePicksDismissedAt: Date.now() })}
          onClose={() => {
            setShowPicker(false);
            update({ animePicksDismissedAt: Date.now() });
          }}
        />
      )}
    </main>
  );
}
