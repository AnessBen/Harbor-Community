import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { BOOT_HINTS_KEY, readBootHints, updateBootHints } from "../src/lib/boot-splash/hints.ts";
import {
  LAUNCH_ANIMATION_KEY,
  readLaunchAnimation,
  subscribeLaunchAnimation,
  writeLaunchAnimation,
} from "../src/lib/boot-splash/preference.ts";

// The stub's window events are no-ops; give this file real ones so subscriptions can be heard.
const events = new EventTarget();
const scope = globalThis as unknown as EventTarget;
scope.addEventListener = events.addEventListener.bind(events);
scope.removeEventListener = events.removeEventListener.bind(events);
scope.dispatchEvent = events.dispatchEvent.bind(events);

function withThrowingStorage(run: () => void) {
  const { getItem, setItem, removeItem } = localStorage;
  const fail = () => {
    throw new Error("QuotaExceededError");
  };
  Object.assign(localStorage, { getItem: fail, setItem: fail, removeItem: fail });
  try {
    run();
  } finally {
    Object.assign(localStorage, { getItem, setItem, removeItem });
  }
}

test("hints merge and survive a reload", () => {
  localStorage.clear();
  updateBootHints({ canvas: "#fdefe0", ink: "#3b2a20" });
  updateBootHints({ uiScale: 1.25, bigPicture: false });
  assert.deepEqual(readBootHints(), {
    canvas: "#fdefe0",
    ink: "#3b2a20",
    uiScale: 1.25,
    bigPicture: false,
  });
  updateBootHints({ ink: "#2a1d16" });
  assert.equal(readBootHints().ink, "#2a1d16");
  assert.equal(readBootHints().canvas, "#fdefe0");
});

test("an unchanged hint is not written again", () => {
  localStorage.clear();
  updateBootHints({ uiScale: 1.1 });
  let writes = 0;
  const setItem = localStorage.setItem;
  localStorage.setItem = (key: string, value: string) => {
    writes += 1;
    setItem(key, value);
  };
  try {
    updateBootHints({ uiScale: 1.1 });
    assert.equal(writes, 0);
    updateBootHints({ uiScale: 1.2 });
    assert.equal(writes, 1);
  } finally {
    localStorage.setItem = setItem;
  }
});

test("bad stored JSON reads as empty", () => {
  localStorage.setItem(BOOT_HINTS_KEY, "{");
  assert.deepEqual(readBootHints(), {});
  localStorage.setItem(BOOT_HINTS_KEY, "[1,2]");
  assert.deepEqual(readBootHints(), {});
  localStorage.setItem(BOOT_HINTS_KEY, "null");
  assert.deepEqual(readBootHints(), {});
});

test("fields of the wrong type are left out", () => {
  localStorage.setItem(
    BOOT_HINTS_KEY,
    JSON.stringify({
      canvas: 12,
      ink: "#fff",
      uiScale: "big",
      bigPicture: "yes",
      extra: 1,
    }),
  );
  assert.deepEqual(readBootHints(), { ink: "#fff" });
  // JSON has no Infinity, but a number too large for a double parses as one.
  localStorage.setItem(BOOT_HINTS_KEY, '{"uiScale":1e999,"ink":"#fff"}');
  assert.deepEqual(readBootHints(), { ink: "#fff" });
});

test("a throwing localStorage never breaks boot", () => {
  localStorage.clear();
  withThrowingStorage(() => {
    assert.doesNotThrow(() => updateBootHints({ ink: "#000" }));
    assert.deepEqual(readBootHints(), {});
    assert.doesNotThrow(() => writeLaunchAnimation(false));
    assert.equal(readLaunchAnimation(), true);
  });
});

test("the switch is on by default and off is stored as off", () => {
  localStorage.clear();
  assert.equal(readLaunchAnimation(), true);
  writeLaunchAnimation(false);
  assert.equal(localStorage.getItem(LAUNCH_ANIMATION_KEY), "off");
  assert.equal(readLaunchAnimation(), false);
  writeLaunchAnimation(true);
  assert.equal(localStorage.getItem(LAUNCH_ANIMATION_KEY), null);
  assert.equal(readLaunchAnimation(), true);
});

test("a subscriber hears each change once, and another window's change too", () => {
  localStorage.clear();
  let calls = 0;
  const stop = subscribeLaunchAnimation(() => {
    calls += 1;
  });
  writeLaunchAnimation(false);
  assert.equal(calls, 1);
  writeLaunchAnimation(false);
  assert.equal(calls, 1, "writing the same value again is not a change");
  writeLaunchAnimation(true);
  assert.equal(calls, 2);
  dispatchEvent(Object.assign(new Event("storage"), { key: LAUNCH_ANIMATION_KEY }));
  assert.equal(calls, 3);
  dispatchEvent(Object.assign(new Event("storage"), { key: "harbor.other" }));
  assert.equal(calls, 3);
  stop();
  writeLaunchAnimation(false);
  assert.equal(calls, 3);
  dispatchEvent(Object.assign(new Event("storage"), { key: LAUNCH_ANIMATION_KEY }));
  assert.equal(calls, 3, "another window's change is no longer heard either");
});
