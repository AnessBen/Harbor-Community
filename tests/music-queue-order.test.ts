import assert from "node:assert/strict";
import test from "node:test";
import {
  MusicQueueOrder,
  queueTrackKey,
  type QueueOrderSnapshot,
} from "../src/lib/music/queue-order";
import type { MusicTrack } from "../src/lib/music/types";

const track = (id: string): MusicTrack =>
  ({ id, connectorId: "c", title: id, artist: "a" }) as unknown as MusicTrack;
const QUEUE = ["a", "b", "c", "d", "e", "f"].map(track);
const OFF = { shuffle: false, repeat: "off" as const };
const ON = { shuffle: true, repeat: "off" as const };
const ON_ALL = { shuffle: true, repeat: "all" as const };

/** Deterministic so a shuffled order can be asserted rather than merely observed. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

test("a single track ends under shuffle and repeats only with repeat all", () => {
  const order = new MusicQueueOrder();
  assert.equal(order.next([QUEUE[0]], 0, ON, true), null);
  assert.equal(order.next([QUEUE[0]], 0, ON_ALL, true), QUEUE[0]);
});

test("with shuffle off the preview is simply what comes next", () => {
  const order = new MusicQueueOrder();
  assert.deepEqual(
    order.upcoming(QUEUE, 0, OFF, 3).map((t) => t.id),
    ["b", "c", "d"],
  );
  assert.deepEqual(
    order.upcoming(QUEUE, 4, OFF, 3).map((t) => t.id),
    ["f"],
  );
});

test("repeat all wraps the preview round to the start", () => {
  const order = new MusicQueueOrder();
  const seen = order.upcoming(QUEUE, 4, { shuffle: false, repeat: "all" }, 3).map((t) => t.id);
  assert.deepEqual(seen, ["f", "a", "b"]);
});

test("with shuffle on the preview is NOT the stored order", () => {
  const order = new MusicQueueOrder();
  const seen = order.upcoming(QUEUE, 0, ON, 5, seeded(7)).map((t) => t.id);
  assert.notDeepEqual(seen, ["b", "c", "d", "e", "f"]);
  assert.equal(seen.length, 5);
  assert.equal(new Set(seen).size, 5);
  assert.equal(seen.includes("a"), false);
});

test("the shuffled preview is what actually plays next", () => {
  const order = new MusicQueueOrder();
  const preview = order.upcoming(QUEUE, 0, ON, 3, seeded(11)).map((t) => t.id);
  const played: string[] = [];
  let index = 0;
  for (let i = 0; i < 3; i += 1) {
    const next = order.next(QUEUE, index, ON, true, null, seeded(11));
    if (!next) break;
    played.push(next.id);
    index = QUEUE.findIndex((t) => queueTrackKey(t) === queueTrackKey(next));
  }
  assert.deepEqual(played, preview);
});

test("the preview is stable across repeated reads, it does not reshuffle on every render", () => {
  const order = new MusicQueueOrder();
  const first = order.upcoming(QUEUE, 0, ON, 4, seeded(3)).map((t) => t.id);
  const second = order.upcoming(QUEUE, 0, ON, 4, seeded(99)).map((t) => t.id);
  assert.deepEqual(second, first);
});

test("toggling shuffle deals a fresh order", () => {
  const order = new MusicQueueOrder();
  const before = order.upcoming(QUEUE, 0, ON, 5, seeded(3)).map((t) => t.id);
  order.reset();
  const after = order.upcoming(QUEUE, 0, ON, 5, seeded(4242)).map((t) => t.id);
  assert.equal(after.length, 5);
  assert.notDeepEqual(after, before);
});

test("Previous with no history goes nowhere", () => {
  const order = new MusicQueueOrder();
  order.upcoming(QUEUE, 0, ON, 3, seeded(5));
  const moved = order.previous(QUEUE, 2, true);
  assert.equal(moved, null);
});

test("repeat one has no up next, the same song follows itself", () => {
  const order = new MusicQueueOrder();
  assert.deepEqual(order.upcoming(QUEUE, 0, { shuffle: true, repeat: "one" }, 3), []);
});

test("shuffle still visits every track once before repeating", () => {
  const order = new MusicQueueOrder();
  const played = new Set<string>();
  let index = 0;
  for (let i = 0; i < QUEUE.length - 1; i += 1) {
    const next = order.next(QUEUE, index, ON, true, null, seeded(21));
    if (!next) break;
    assert.equal(played.has(next.id), false, `repeated ${next.id}`);
    played.add(next.id);
    index = QUEUE.findIndex((t) => queueTrackKey(t) === queueTrackKey(next));
  }
  assert.equal(played.size, QUEUE.length - 1);
});

test("an exhausted shuffle stops unless repeat all is on", () => {
  const order = new MusicQueueOrder();
  let index = 0;
  for (let i = 0; i < QUEUE.length * 2; i += 1) {
    const next = order.next(QUEUE, index, ON, true, null, seeded(31));
    if (!next) return;
    index = QUEUE.findIndex((t) => queueTrackKey(t) === queueTrackKey(next));
  }
  assert.fail("shuffle without repeat should have ended");
});

test("repeat all keeps going past the end of the order", () => {
  const order = new MusicQueueOrder();
  let index = 0;
  let plays = 0;
  for (let i = 0; i < QUEUE.length * 2; i += 1) {
    const next = order.next(QUEUE, index, ON_ALL, true, null, seeded(41));
    if (!next) break;
    plays += 1;
    index = QUEUE.findIndex((t) => queueTrackKey(t) === queueTrackKey(next));
  }
  assert.ok(plays > QUEUE.length, `only played ${plays}`);
});

test("peeking at the previous track does not consume the history", () => {
  const order = new MusicQueueOrder();
  const first = order.next(QUEUE, 0, ON, true, null, seeded(7));
  assert.ok(first);
  const at = QUEUE.findIndex((t) => queueTrackKey(t) === queueTrackKey(first!));

  const peeked = order.peekPrevious(QUEUE, at, true);
  assert.equal(peeked?.id, "a");
  assert.equal(order.peekPrevious(QUEUE, at, true)?.id, "a");
  assert.equal(order.previous(QUEUE, at, true)?.id, "a");
});

test("the warm preview matches the track shuffle actually advances to", () => {
  const warm = new MusicQueueOrder();
  const play = new MusicQueueOrder();
  let index = 0;
  for (let i = 0; i < QUEUE.length - 1; i += 1) {
    const predicted = warm.upcoming(QUEUE, index, ON, 3, seeded(19))[0];
    const actual = play.next(QUEUE, index, ON, true, null, seeded(19));
    assert.ok(actual, `advance stopped at step ${i}`);
    assert.equal(predicted?.id, actual!.id, `step ${i} warmed the wrong track`);
    index = QUEUE.findIndex((t) => queueTrackKey(t) === queueTrackKey(actual!));
  }
});

test("a play-next pick plays before the next track in order", () => {
  assert.equal(new MusicQueueOrder().next(QUEUE, 0, OFF, false, QUEUE[4]), QUEUE[4]);
  assert.equal(
    new MusicQueueOrder().next(QUEUE, 0, ON, false, QUEUE[4], () => 0),
    QUEUE[4],
  );
});

test("queue keys separate providers and follow the collection origin", () => {
  const local = { ...track("a"), connectorId: "local" };
  assert.notEqual(queueTrackKey(local), queueTrackKey({ ...local, connectorId: "soundcloud" }));
  const replacement = {
    id: "replacement",
    connectorId: "youtube",
    collectionOrigin: { id: "a", connectorId: "local" },
  } as unknown as MusicTrack;
  assert.equal(queueTrackKey(replacement), queueTrackKey(local));
});

const at = (queue: MusicTrack[], track: MusicTrack) =>
  queue.findIndex((t) => queueTrackKey(t) === queueTrackKey(track));

test("repeat one replays only on an automatic advance; Next still moves on", () => {
  const ONE = { shuffle: false, repeat: "one" as const };
  assert.equal(new MusicQueueOrder().next(QUEUE, 0, ONE, true), QUEUE[0]);
  assert.equal(new MusicQueueOrder().next(QUEUE, 0, ONE, false), QUEUE[1]);
  const shuffled = new MusicQueueOrder().next(
    QUEUE,
    0,
    { ...ONE, shuffle: true },
    false,
    null,
    seeded(7),
  );
  assert.notEqual(shuffled, QUEUE[0]);
});

test("Next after Previous replays the play-next pick that the preview shows first", () => {
  const order = new MusicQueueOrder();
  assert.equal(order.next(QUEUE, 0, ON, false, QUEUE[4], seeded(7)), QUEUE[4]);
  assert.equal(order.previous(QUEUE, 4, true), QUEUE[0]);
  assert.equal(order.upcoming(QUEUE, 0, ON, 1, seeded(7))[0], QUEUE[4]);
  assert.equal(order.next(QUEUE, 0, ON, false, null, seeded(7)), QUEUE[4]);
});

test("a new play-next pick drops the redo stack", () => {
  const order = new MusicQueueOrder();
  order.next(QUEUE, 0, ON, false, QUEUE[4], seeded(7));
  order.previous(QUEUE, 4, true);
  assert.equal(order.next(QUEUE, 0, ON, false, QUEUE[2], seeded(7)), QUEUE[2]);
  assert.notEqual(order.next(QUEUE, 2, ON, false, null, seeded(7)), QUEUE[4]);
});

test("Previous and its peek skip removed entries and land on the last one still queued", () => {
  const order = new MusicQueueOrder();
  const second = order.next(QUEUE, 0, ON, true, null, seeded(7))!;
  const third = order.next(QUEUE, at(QUEUE, second), ON, true, null, seeded(7))!;
  const without = QUEUE.filter((t) => t !== second);
  assert.equal(order.peekPrevious(without, at(without, third), true), QUEUE[0]);
  assert.equal(order.previous(without, at(without, third), true), QUEUE[0]);
});

test("a new play intent forgets the old history and what was already heard", () => {
  const order = new MusicQueueOrder();
  const first = order.next(QUEUE, 0, ON, true, null, seeded(7))!;
  order.reset();
  assert.equal(order.previous(QUEUE, at(QUEUE, first), true), null);
  let index = at(QUEUE, first);
  let plays = 0;
  for (let next = order.next(QUEUE, index, ON, true, null, seeded(3)); next; plays += 1) {
    index = at(QUEUE, next);
    next = order.next(QUEUE, index, ON, true, null, seeded(3));
  }
  assert.equal(plays, QUEUE.length - 1);
});

test("restore keeps only string keys that are still in the queue", () => {
  const order = new MusicQueueOrder();
  order.restore(
    {
      visited: ["c:a", 5, "x:gone"],
      history: ["c:b", "x:gone"],
      forward: [null, "c:c"],
      order: ["c:a", "x:gone"],
      signature: 3,
    } as unknown as QueueOrderSnapshot,
    QUEUE,
  );
  assert.deepEqual(order.snapshot(QUEUE, 0, false), {
    visited: ["c:a"],
    history: ["c:b"],
    forward: ["c:c"],
    order: ["c:a"],
    signature: "",
  });
});

test("shuffle history stays bounded on a long session", () => {
  const pair = QUEUE.slice(0, 2);
  const order = new MusicQueueOrder();
  let index = 0;
  for (let i = 0; i < 600; i += 1) {
    index = at(pair, order.next(pair, index, ON_ALL, true, null, seeded(5))!);
  }
  let steps = 0;
  for (let back = order.previous(pair, index, true); back; steps += 1) {
    back = order.previous(pair, at(pair, back), true);
  }
  assert.equal(steps, 500);
});
