import { flushPromises, hookHarness } from "./helpers/hook-harness";
import assert from "node:assert/strict";
import test from "node:test";
import "./_indexeddb-stub";
import {
  bpHomeCacheSave,
  bpHomeCacheLoad,
  peekBpHomeCache,
  warmBpHomeCache,
} from "../src/views/big-picture/bp-home-cache";

test("Big Picture primes only the matching launch shelves, then releases the snapshot", async () => {
  const sample = {
    rows: [
      {
        key: "example",
        name: "Example",
        type: "movie" as const,
        page: 1,
        hasMore: true,
        metas: [],
      },
    ],
    hero: [],
  };
  await bpHomeCacheSave("first:en", sample);
  await warmBpHomeCache();
  assert.equal(peekBpHomeCache("second:en"), null);
  assert.equal(peekBpHomeCache("first:de"), null);
  assert.deepEqual(peekBpHomeCache("first:en"), sample);
  assert.deepEqual(await bpHomeCacheLoad("first:en"), sample);
  assert.equal(peekBpHomeCache("first:en"), null);

  await warmBpHomeCache();
  await bpHomeCacheSave("second:en", sample);
  assert.equal(peekBpHomeCache("first:en"), null);
  assert.equal(await bpHomeCacheLoad("first:en"), null);
  assert.deepEqual(await bpHomeCacheLoad("second:en"), sample);
});

test("paginated shelves persist data without the live callback", async () => {
  const row = {
    key: "trending",
    type: "movie" as const,
    name: "Example",
    metas: [],
    page: 1,
    hasMore: true,
  };
  await bpHomeCacheSave("with-pages", { rows: [{ ...row, fetcher: async () => [] }], hero: [] });
  const snapshot = await bpHomeCacheLoad("with-pages");
  assert.deepEqual(structuredClone(snapshot?.rows), [row]);
});

test("Big Picture drops old shelves immediately when policy or authentication changes", async () => {
  const settings = { hideContent: { adult: false } };
  let authKey = "first";
  const keys: string[] = [];
  const snapshot = { rows: [{ key: "startup", metas: [] }], hero: [] };
  const h = hookHarness("src/views/big-picture/use-bp-catalog.ts", "useBpCatalog", {
    "@/lib/active-profile-id": { activeProfileId: () => "profile" },
    "@/lib/providers/tmdb/tmdb-client": { effectiveTmdbLanguage: () => "en" },
    "@/lib/auth": { useAuth: () => ({ authKey }) },
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "@/views/home/home-rows": {
      buildCinemetaRows: async () => ({ rows: [{ key: "live", metas: [] }], hero: [] }),
      mergeRows: (rows: unknown[]) => rows,
    },
    "@/views/anime": {},
    "@/lib/addons": { loadAddonRows: async () => [] },
    "@/lib/home-customization": { applyHomeRowCustomization: (rows: unknown[]) => rows },
    "@/lib/anime-hide": { useHideAnimeRows: (rows: unknown[]) => rows },
    "./use-bp-extra-rows": { useBpExtraRows: () => ({ before: [], after: [] }) },
    "./bp-top10-feed": { useBpTop10Base() {} },
    "./bp-home-cache": {
      peekBpHomeCache: () => snapshot,
      bpHomeCacheLoad: async (key: string) => {
        keys.push(key);
        return null;
      },
      bpHomeCacheSave: async () => {},
    },
  });
  assert.equal(h.render().rows[0].key, "startup");
  await flushPromises();
  assert.equal(h.render().rows[0].key, "live");
  settings.hideContent.adult = true;
  assert.deepEqual(h.render().rows, []);
  assert.notEqual(keys[0], keys[1]);
  await flushPromises();
  assert.equal(h.render().rows[0].key, "live");
  authKey = "second";
  assert.deepEqual(h.render().rows, []);
  assert.equal(keys[1], keys[2]);
  h.unmount();
});
