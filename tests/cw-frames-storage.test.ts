import assert from "node:assert/strict";
import test from "node:test";
import { saveSnapshot, snapshotCount } from "../src/lib/snapshots.ts";
import { chars, quotaStorage, withStorage, type Seed } from "./helpers/quota-storage.ts";

const INDEX_KEY = "harbor.snap.index";
const MIRROR: [string, string] = ["harbor.nuvio.watched_items.account.slot.1", "w".repeat(20_000)];
const frame = (c: string, size = 8_000) => `data:image/jpeg;base64,${c.repeat(size)}`;
const indexIds = (raw: string | null) =>
  (JSON.parse(raw ?? "[]") as Array<{ id: string }>).map((e) => e.id);

/** Storage recovery deleted the `gone*` frames for another save and left the index as it was. */
function staleIndex(gone: number, kept: number) {
  const now = Date.now();
  return [
    ...Array.from({ length: gone }, (_, i) => ({ id: `gone${i}`, t: now - 100_000 + i })),
    ...Array.from({ length: kept }, (_, i) => ({ id: `kept${i}`, t: now - 1_000 + i })),
  ];
}

const keptFrames = (n: number, size?: number): Seed =>
  Array.from({ length: n }, (_, i): [string, string] => [`harbor.snap.kept${i}`, frame("f", size)]);

test("Settings counts only the frames that still exist", () => {
  const seed: Seed = [...keptFrames(2), [INDEX_KEY, JSON.stringify(staleIndex(3, 2))]];
  withStorage(quotaStorage(seed, Number.MAX_SAFE_INTEGER), () => {
    assert.equal(snapshotCount(), 2);
  });
});

test("index entries of deleted frames don't stop the next frame from saving", () => {
  const seed: Seed = [MIRROR, ...keptFrames(5), [INDEX_KEY, JSON.stringify(staleIndex(60, 5))]];
  const storage = quotaStorage(seed, chars(seed) + 2_000);
  withStorage(storage, () => {
    saveSnapshot("new", frame("g"));
    assert.ok(storage.getItem("harbor.snap.new") === frame("g"), "the new frame is saved");
    assert.equal(storage.getItem("harbor.snap.kept0"), null, "by evicting the oldest real frame");
    assert.deepEqual(indexIds(storage.getItem(INDEX_KEY)), [
      "kept1",
      "kept2",
      "kept3",
      "kept4",
      "new",
    ]);
    assert.equal(snapshotCount(), 5);
  });
});

test("an index that isn't a list of entries counts as empty", () => {
  for (const raw of ["{}", "5", '"x"', "[null]", '[{"id":1}]', "null"]) {
    withStorage(quotaStorage([[INDEX_KEY, raw]], Number.MAX_SAFE_INTEGER), () => {
      assert.equal(snapshotCount(), 0, raw);
    });
  }
});
