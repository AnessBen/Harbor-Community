import { activeProfileId } from "@/lib/active-profile-id";
import { effectiveTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import { useEffect, useMemo, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { HomeRow } from "@/views/home/home-types";
import {
  buildCinemetaRows,
  buildTmdbRows,
  buildTmdbSpecs,
  isStreamingServiceRow,
  mergeRows,
} from "@/views/home/home-rows";
import { isAnimeRow } from "@/views/anime";
import { loadAddonRows, type AddonRow } from "@/lib/addons";
import { applyHomeRowCustomization } from "@/lib/home-customization";
import { bpHomeCacheLoad, bpHomeCacheSave, peekBpHomeCache } from "./bp-home-cache";
import { useBpExtraRows } from "./use-bp-extra-rows";
import { useBpTop10Base } from "./bp-top10-feed";
import { useAuth } from "@/lib/auth";
import { useSettings } from "@/lib/settings";
import { useHideAnimeRows } from "@/lib/anime-hide";

export type BpCatalog = { rows: HomeRow[]; hero: Meta[]; loading: boolean; failed: boolean };

type Built = { rows: HomeRow[]; hero: Meta[] };

const EMPTY: Built = { rows: [], hero: [] };
const NO_METAS: Meta[] = [];
let cache: {
  key: string;
  built: Built;
  baseRows: HomeRow[];
  authKey: ReturnType<typeof useAuth>["authKey"];
  scope: string;
  started: number;
} | null = null;

// Never persist this scope in the Home snapshot. It includes the TMDB
// credentials and is only used for the current session's live results.
export function bpTmdbScope(settings: ReturnType<typeof useSettings>["settings"]) {
  return JSON.stringify([
    activeProfileId(),
    settings.tmdbKey,
    settings.hideContent.adult,
    settings.region,
    settings.translateTitles,
    effectiveTmdbLanguage(),
  ]);
}

export function recentBpHomeRows(scope: string) {
  if (!cache || cache.scope !== scope || Date.now() - cache.started > 5 * 60_000) return [];
  return cache.baseRows;
}

export function useBpCatalog(): BpCatalog {
  const { authKey } = useAuth();
  const { settings } = useSettings();
  const extra = useBpExtraRows();

  const key = JSON.stringify([
    activeProfileId(),
    settings.tmdbKey ? "tmdb" : "cinemeta",
    settings.homeMode,
    settings.hideContent.adult,
    settings.homeShowAllAddonRows,
    settings.region,
    settings.translateTitles,
    effectiveTmdbLanguage(),
  ]);

  const primed = cache?.key === key && cache.authKey === authKey ? cache.built : null;
  const [result, setResult] = useState(() => ({
    key,
    authKey,
    built: primed ?? peekBpHomeCache(key),
  }));
  const current = result.key === key && result.authKey === authKey ? result.built : null;
  const built = current ?? EMPTY;
  const [loading, setLoading] = useState(!current);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const setBuilt = (built: Built) => setResult({ key, authKey, built });
    if (cache?.key === key && cache.authKey === authKey) {
      setBuilt(cache.built);
      setLoading(false);
      return;
    }
    const scope = bpTmdbScope(settings);
    const started = Date.now();
    let alive = true;
    let live = false;
    setLoading(!current);
    setFailed(false);

    // Last session's shelves, drawn while this session's are still in flight.
    // A television kills the process between sessions, so the module cache
    // above is always cold on the boot that matters and the viewer used to
    // watch an empty screen for twenty seconds. Never allowed to land on top
    // of a live build that already finished.
    void bpHomeCacheLoad(key).then((snap) => {
      if (!alive || live || !snap || current) return;
      setBuilt(snap);
      setLoading(false);
    });

    (async () => {
      try {
        const classic = settings.homeMode === "classic";
        let base: Built = EMPTY;
        if (!classic) {
          base = settings.tmdbKey
            ? await buildTmdbRows(settings).catch(() => EMPTY)
            : await buildCinemetaRows().catch(() => EMPTY);
        }
        if (base.rows.length === 0) base = await buildCinemetaRows().catch(() => EMPTY);
        if (!alive) return;

        const merged = { rows: mergeRows(base.rows, []), hero: base.hero };
        live = true;
        cache = { key, authKey, scope, started, baseRows: base.rows, built: merged };
        setBuilt(merged);
        setFailed(merged.rows.length === 0);
        setLoading(false);
        // Keep configured addon endpoints and account-specific rows in memory only.
        void bpHomeCacheSave(key, merged);

        const dedup = classic ? false : !settings.homeShowAllAddonRows;
        const addons = await loadAddonRows(authKey, { dedup }).catch(() => [] as AddonRow[]);
        if (!alive || addons.length === 0) return;
        const usable = classic
          ? addons
          : addons.filter((a) => !isAnimeRow(a) && !isStreamingServiceRow(a.name));
        const withAddons = { rows: mergeRows(base.rows, usable, { dedup }), hero: base.hero };
        cache = { key, authKey, scope, started, baseRows: base.rows, built: withAddons };
        setBuilt(withAddons);
      } catch {
        if (alive) {
          setFailed(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [key, authKey]);

  const specs = useMemo(
    () =>
      settings.tmdbKey
        ? new Map(buildTmdbSpecs(settings).map((spec) => [spec.key, spec.fetcher]))
        : null,
    [settings.tmdbKey, settings.region],
  );
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    const all: HomeRow[] = [];
    for (const row of [...extra.before, ...built.rows, ...extra.after]) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      const fetcher = !row.fetcher && row.hasMore ? specs?.get(row.key) : undefined;
      all.push(fetcher ? { ...row, fetcher } : row);
    }
    return applyHomeRowCustomization(all, settings.homeRows, false);
  }, [extra.before, extra.after, built.rows, settings.homeRows, specs]);

  const rows = useHideAnimeRows(ordered);
  // Desktop takes its top ten off the first home row (views/home.tsx). Nothing in
  // the TV shell ever did, so isTop10 was permanently false and the top-ten mark
  // could not appear on Home however the user had it set. Keyed on the ids so a
  // late addon merge does not hand the store a new array of the same titles.
  const lead = rows[0]?.metas.slice(0, 10) ?? NO_METAS;
  const leadKey = lead.map((m) => m.id).join("|");
  const top10 = useMemo(() => lead, [leadKey]);
  useBpTop10Base(top10);

  return { rows, hero: built.hero, loading, failed };
}
