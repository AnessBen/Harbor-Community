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
