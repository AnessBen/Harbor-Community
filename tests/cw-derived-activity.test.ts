import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LibraryItem } from "../src/lib/stremio";

(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ ??= {
  invoke: async () => null,
  transformCallback: () => 0,
};

const { dismissCw, cwDismissedAt, isCwDismissed } = await import("../src/lib/cw-dismiss.ts");
const { watchedEvidenceLiftsCwDismissal } = await import("../src/lib/nuvio/nuvio-sync.ts");
const { isDurableKey } = await import("../src/lib/durable-store.ts");

const item = (id = "tt-derived"): LibraryItem => ({
  _id: id,
  type: "series",
  name: "Derived",
  removed: false,
  external: "nuvio",
  _mtime: "2026-10-22T10:00:00Z",
  state: {
    season: 1,
    episode: 2,
    video_id: `${id}:1:2`,
    timeOffset: 0,
    duration: 2_640_000,
    lastWatched: "2026-10-22T10:00:00Z",
  },
});

test("dismissal keys are durable and exposed for content-level decisions", () => {
  localStorage.clear();
  assert.equal(isDurableKey("harbor.cw.dismissed.v1"), true);
  assert.equal(isDurableKey("harbor.cw.dismissed.private.v1.profile-a"), true);
  const value = item();
  dismissCw(value, null);
  assert.ok(cwDismissedAt(value._id) > 0);
});

test("Nuvio watched history lifts a dismissal only when it is genuinely newer", () => {
  localStorage.clear();
  const value = item("tt-watched-newer");
  dismissCw(value, null);
  const dismissedAt = cwDismissedAt(value._id);
  assert.equal(
    watchedEvidenceLiftsCwDismissal(value._id, dismissedAt - 1000),
    false,
    "hydrating older watched history must not lift the dismissal",
  );
  assert.equal(watchedEvidenceLiftsCwDismissal(value._id, dismissedAt + 1000), true);
  assert.equal(watchedEvidenceLiftsCwDismissal("tt-never-dismissed", dismissedAt - 1000), true);
});

test("grouped and far-future dismissals keep covering watched evidence", () => {
  localStorage.clear();
  const library = item("tt-grouped-lib");
  const future = new Date(Date.now() + 10 * 60_000).toISOString();
  const simkl: LibraryItem = {
    ...item("tt-grouped"),
    external: "simkl",
    state: { ...item().state!, lastWatched: future },
  };
  const grouped = { ...library, cwMembers: [library, simkl] } as LibraryItem & {
    cwMembers: LibraryItem[];
  };
  dismissCw(grouped, null);
  assert.equal(
    watchedEvidenceLiftsCwDismissal("tt-grouped", Date.now() - 1000),
    false,
    "a grouped source dismissal covers older watched history",
  );
  assert.equal(
    watchedEvidenceLiftsCwDismissal("tt-grouped", Date.parse(future)),
    false,
    "an already-recorded far-future stamp is not new playback evidence",
  );
  assert.equal(
    watchedEvidenceLiftsCwDismissal("tt-grouped", Date.now() + 11 * 60_000),
    true,
    "a genuinely newer event beyond the recorded skew still lifts it",
  );
});

test("a derived later-episode target without newer playback stays dismissed", () => {
  localStorage.clear();
  const value = item("tt-derived-later");
  dismissCw(value, null);
  const derivedLater: LibraryItem = {
    ...value,
    state: {
      ...value.state!,
      season: 1,
      episode: 4,
      video_id: "tt-derived-later:1:4",
      timeOffset: 0,
    },
  };
  assert.equal(isCwDismissed(derivedLater), true);
  assert.equal(
    isCwDismissed({
      ...derivedLater,
      state: {
        ...derivedLater.state!,
        lastWatched: new Date(Date.now() + 60_000).toISOString(),
      },
    }),
    false,
  );
});
