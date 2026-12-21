import { addonResourceUrl } from "@/lib/addon-url";
import { useEffect, useMemo, useRef, useState } from "react";
import { createAddonCatalogFetcher, type AddonCatalogCursor, type CatalogDef } from "@/lib/addons";
import { fetchManifestAt, loadInstalled } from "@/lib/addon-store";
import type { Meta } from "@/lib/cinemeta";
import { useBpEntryState } from "../bp-view-state";
import { bpAddonBase, bpCursorFor, bpUsableCatalogs } from "./bp-addon-entries";

export type BpAddonCatalog = {
  key: string;
  name: string;
  type: string;
  cursor: AddonCatalogCursor;
};

function toCatalogs(base: string, defs: CatalogDef[]): BpAddonCatalog[] {
  const out: BpAddonCatalog[] = [];
  for (const def of defs) {
    const cursor = bpCursorFor(base, [def]);
    if (!cursor) continue;
    out.push({ key: `${def.type}:${def.id}`, name: def.name, type: def.type, cursor });
  }
  return out;
}

function localCatalogs(base: string): BpAddonCatalog[] {
  try {
    const hit = loadInstalled().find((a) => bpAddonBase(a.transportUrl) === base);
    return hit ? toCatalogs(base, bpUsableCatalogs(hit.manifest)) : [];
  } catch {
    return [];
  }
}

/**
 * The install list is a synchronous localStorage read, so a normal open paints
 * its chips in frame 0. The fetch is only for the case slimManifest already
 * documents: a quota strip leaves the entry with no manifest at all, and
 * without it this page would be permanently empty rather than one GET slow.
 */
export function useBpAddonCatalogs(base: string): {
  catalogs: BpAddonCatalog[];
  loading: boolean;
} {
  const seed = useMemo(() => localCatalogs(base), [base]);
  const [fetched, setFetched] = useState<BpAddonCatalog[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setFetched(null);
    if (seed.length > 0) return;
    let alive = true;
    setLoading(true);
    void fetchManifestAt(addonResourceUrl(base, "manifest.json"))
      .then((manifest) => {
        if (alive) setFetched(toCatalogs(base, bpUsableCatalogs(manifest)));
      })
      .catch(() => {
        if (alive) setFetched([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [base, seed]);

  return { catalogs: seed.length > 0 ? seed : (fetched ?? []), loading };
}

type CatalogPage = {
  key: string;
  metas: Meta[];
  next: ReturnType<typeof createAddonCatalogFetcher>;
  offset: number;
  done: boolean;
};

export function useBpAddonFeed(cursor: AddonCatalogCursor | undefined): {
  metas: Meta[];
  loading: boolean;
  done: boolean;
  loadMore: () => void;
} {
  const key = cursor ? `${cursor.base}|${cursor.type}|${cursor.id}` : "";
  // Keep the current feed and its learned page size together when a title
  // is opened. A new catalog replaces this snapshot, including its cursor.
  const [saved, setSaved] = useBpEntryState<CatalogPage | null>("addonFeed", null);
  const page = saved?.key === key ? saved : null;
  const busy = useRef<CatalogPage | null>(null);
  useEffect(() => {
    if (!cursor || page) return;
    let alive = true;
    const next = createAddonCatalogFetcher(cursor);
    void next(1, 0)
      .catch(() => [])
      .then((metas) => {
        if (alive) setSaved({ key, next, metas, offset: metas.length, done: metas.length === 0 });
      });
    return () => {
      alive = false;
    };
  }, [key, !!page, setSaved]);

  const loadMore = () => {
    if (!page || busy.current === page || page.done) return;
    busy.current = page;
    void page
      .next(2, page.offset)
      .then((items) => {
        setSaved((current) => {
          if (current !== page) return current;
          const seen = new Set(page.metas.map((m) => m.id));
          const added = items.filter((m) => {
            if (!m.id || seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
          });
          return {
            ...page,
            metas: page.metas.concat(added),
            offset: page.offset + items.length,
            done: !added.length,
          };
        });
      })
      .catch(() => {
        setSaved((current) => (current === page ? { ...page, done: true } : current));
      })
      .finally(() => {
        if (busy.current === page) busy.current = null;
      });
  };

  return { metas: page?.metas ?? [], loading: !!cursor && !page, done: !!page?.done, loadMore };
}
