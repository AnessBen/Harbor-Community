import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import ts from "typescript";
function load(file, deps) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8").replaceAll(
    "import.meta.env.DEV",
    "false",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const api = {};
  new Function("require", "exports", output)((name) => {
    assert.ok(name in deps, name);
    return deps[name];
  }, api);
  return api;
}
function setup() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  window.matchMedia = () => ({ matches: false });
  return { dom, root: createRoot(document.getElementById("root")) };
}
test("idle screensaver hides the DM dialog, disables thread reads and retains the mounted draft", async () => {
  const f = setup();
  const state = load("../src/lib/screensaver/state.ts", { react: React });
  let open;
  let mounts = 0;
  const noop = () => () => {};
  const deps = {
    react: React,
    "react/jsx-runtime": jsx,
    "react-dom": ReactDOM,
    "lucide-react": {
      Minus: () => null,
      SquarePen: () => null,
      Settings2: () => null,
      X: () => null,
    },
    "@/lib/social/dm-presence": { startDmPresence: noop },
    "@/lib/screensaver/state": state,
    "@/components/dm/dm-unread-badge": { DmUnreadBadge: () => null },
    "@/assets/harbor-logo-test.svg": { default: "" },
    "@/lib/i18n": { useT: () => (text) => text },
    "@/lib/theme-auth": { subscribeAuthor: noop, captureSessionScope: () => () => true },
    "@/lib/ambient-video": { isAmbientVideo: () => false },
    "@/lib/social/dm-store": {
      useDmState: () => ({ authed: true, conversations: [] }),
      startDmPolling: noop,
      refreshDm: async () => {},
      subscribeDmIncoming: noop,
      subscribeDmToastPreview: noop,
      subscribeOpenDm: (fn) => {
        open = fn;
        return () => {};
      },
    },
    "@/lib/social/dm-preferences": {
      hydrateDmPrefsFromServer: async () => {},
      currentDmSoundEnabled: () => false,
      currentDmToastEnabled: () => false,
    },
    "@/lib/social/presence": { currentStatus: () => "online" },
    "@/lib/social/dm-chime": {},
    "@/lib/social/dm-format": {},
    "./dm-avatar": {},
    "./dm-inbox": { DmInbox: () => null },
    "./dm-new-message": {},
    "./dm-thread": {
      DmThread: ({ visible }) => {
        const [draft] = React.useState("An unsent draft 😭");
        React.useEffect(() => {
          mounts++;
        }, []);
        return React.createElement("input", {
          value: draft,
          readOnly: true,
          "data-thread-visible": String(visible),
        });
      },
    },
    "./dm-settings": {},
    "@/lib/social/dm-appearance": { useDmAppearance: () => ({ width: 420, height: 560 }) },
  };
  const { DmLauncher } = load("../src/components/dm/dm-launcher.tsx", deps);
  try {
    await React.act(() => f.root.render(React.createElement(DmLauncher)));
    await React.act(() => open("thread"));
    assert.equal(document.querySelector("input").getAttribute("data-thread-visible"), "true");
    await React.act(() => state.setScreensaverActive(true));
    assert.equal(document.querySelector('[role="dialog"]').style.display, "none");
    assert.equal(document.querySelector("input").getAttribute("data-thread-visible"), "false");
    assert.ok(document.querySelector('[role="dialog"]').hasAttribute("inert"));
    await React.act(() =>
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" })),
    );
    assert.ok(
      document.querySelector('[role="dialog"]'),
      "dismissing idle must not close the hidden composer",
    );
    await React.act(() => state.setScreensaverActive(false));
    assert.equal(document.querySelector("input").value, "An unsent draft 😭");
    assert.equal(mounts, 1);
  } finally {
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});
test("the actual screensaver publishes its visible lifetime and clears it after dismissal", async () => {
  const f = setup();
  const state = load("../src/lib/screensaver/state.ts", { react: React });
  let idle = true;
  const deps = {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/screensaver/state": state,
    "@/lib/big-picture": { useBigPictureActive: () => false },
    "@/lib/settings": {
      useSettings: () => ({
        settings: { screensaver: true, screensaverStyle: "catBoat", screensaverDelayMin: 1 },
      }),
    },
    "@/lib/view": { useView: () => ({ player: null, picker: null, topKind: "home" }) },
    "@/lib/player/playback-clock": { usePlaybackStatus: () => "stopped" },
    "@/lib/screensaver/use-idle-screensaver": {
      useIdleScreensaver: () => ({ active: idle, dismiss: () => {} }),
    },
    "@/lib/screensaver/media": { onScreensaverPreview: () => () => {} },
    "./cat-boat-overlay": { CatBoatOverlay: () => null },
  };
  const { ScreensaverRoot } = load("../src/components/screensaver/screensaver-root.tsx", deps);
  try {
    await React.act(async () => f.root.render(React.createElement(ScreensaverRoot)));
    assert.equal(state.screensaverActive(), true);
    idle = false;
    await React.act(() => f.root.render(React.createElement(ScreensaverRoot)));
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    assert.equal(state.screensaverActive(), false);
  } finally {
    await React.act(() => f.root.unmount());
    assert.equal(state.screensaverActive(), false);
    f.dom.window.close();
  }
});

test("dark screensaver activates without custom media", async () => {
  const f = setup();
  const state = load("../src/lib/screensaver/state.ts", { react: React });
  const { ScreensaverRoot } = load("../src/components/screensaver/screensaver-root.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/screensaver/state": state,
    "@/lib/big-picture": { useBigPictureActive: () => false },
    "@/lib/settings": {
      useSettings: () => ({
        settings: {
          screensaver: true,
          screensaverStyle: "dark",
          screensaverDelayMin: 1,
          screensaverMedia: [],
        },
      }),
    },
    "@/lib/view": { useView: () => ({ player: null, picker: null, topKind: "home" }) },
    "@/lib/player/playback-clock": { usePlaybackStatus: () => "stopped" },
    "@/lib/screensaver/use-idle-screensaver": {
      useIdleScreensaver: () => ({ active: true, dismiss: () => {} }),
    },
    "@/lib/screensaver/media": {
      onScreensaverPreview: () => () => {},
      activeScreensaverMedia: () => null,
    },
    "./dark-overlay": { DarkOverlay: () => null },
  });
  try {
    await React.act(async () => f.root.render(React.createElement(ScreensaverRoot)));
    assert.equal(state.screensaverActive(), true);
  } finally {
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("custom screensaver excludes failed media and restores it on the next show", async () => {
  const f = setup();
  let idle = true;
  let overlay;
  let ambientRenders = 0;
  const state = load("../src/lib/screensaver/state.ts", { react: React });
  const one = { id: "one", path: "one.jpg", kind: "image", name: "One" };
  const two = { id: "two", path: "two.jpg", kind: "image", name: "Two" };
  const { ScreensaverRoot } = load("../src/components/screensaver/screensaver-root.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/screensaver/state": state,
    "@/lib/big-picture": { useBigPictureActive: () => false },
    "@/lib/settings": {
      useSettings: () => ({
        settings: {
          screensaver: true,
          screensaverStyle: "custom",
          screensaverDelayMin: 1,
          screensaverMedia: [one, two],
          screensaverMediaId: "one",
          screensaverRotationSec: 0,
        },
      }),
    },
    "@/lib/view": { useView: () => ({ player: null, picker: null, topKind: "home" }) },
    "@/lib/player/playback-clock": { usePlaybackStatus: () => "stopped" },
    "@/lib/screensaver/use-idle-screensaver": {
      useIdleScreensaver: () => ({ active: idle, dismiss: () => {} }),
    },
    "@/lib/screensaver/media": {
      onScreensaverPreview: () => () => {},
      activeScreensaverMedia: (list, id) => list.find((item) => item.id === id) ?? list[0] ?? null,
    },
    "./custom-media-overlay": {
      CustomMediaOverlay: (props) => {
        overlay = props;
        return null;
      },
    },
    "./ambient-overlay": {
      AmbientOverlay: () => {
        ambientRenders++;
        return null;
      },
    },
  });
  try {
    await React.act(async () => f.root.render(React.createElement(ScreensaverRoot)));
    await React.act(async () => overlay.onFail("one"));
    assert.deepEqual(
      overlay.playlist.map((item) => item.id),
      ["two"],
    );
    await React.act(async () => overlay.onFail("two"));
    idle = false;
    await React.act(async () => f.root.render(React.createElement(ScreensaverRoot)));
    ambientRenders = 0;
    idle = true;
    await React.act(async () => f.root.render(React.createElement(ScreensaverRoot)));
    await React.act(async () => f.root.render(React.createElement(ScreensaverRoot)));
    assert.equal(ambientRenders, 0);
    assert.deepEqual(
      overlay.playlist.map((item) => item.id),
      ["one", "two"],
    );
  } finally {
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("a failed custom screensaver item advances to its successor instead of restarting", async () => {
  const f = setup();
  const OriginalImage = globalThis.Image;
  class PreloadImage {
    set src(_) {
      queueMicrotask(() => this.onload?.());
    }
  }
  globalThis.Image = PreloadImage;
  const playlist = [
    { id: "a", path: "a.jpg", kind: "image", name: "A" },
    { id: "b", path: "b.jpg", kind: "image", name: "B" },
    { id: "c", path: "c.jpg", kind: "image", name: "C" },
    { id: "d", path: "d.jpg", kind: "image", name: "D" },
  ];
  const deps = {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
    "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
  };
  const { CustomMediaOverlay } = load(
    "../src/components/screensaver/custom-media-overlay.tsx",
    deps,
  );
  function Fixture() {
    const [items, setItems] = React.useState(playlist);
    return React.createElement(CustomMediaOverlay, {
      media: playlist[2],
      playlist: items,
      rotationSeconds: 0,
      visible: true,
      onDismiss: () => {},
      onFail: (id) => setItems((current) => current.filter((item) => item.id !== id)),
    });
  }
  try {
    await React.act(async () => f.root.render(React.createElement(Fixture)));
    const image = document.querySelector("img");
    await React.act(async () => {
      image.dispatchEvent(new window.Event("error", { bubbles: true }));
      await Promise.resolve();
    });
    assert.match(document.querySelector("img").src, /d\.jpg$/);
  } finally {
    await React.act(() => f.root.unmount());
    globalThis.Image = OriginalImage;
    f.dom.window.close();
  }
});

for (const scenario of ["refusal", "rotation", "dismissal"]) {
  test(`video screensaver keeps prepared elements and handles ${scenario}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = setup();
    const plays = [];
    let rejectPlay;
    window.HTMLMediaElement.prototype.play = function () {
      plays.push(this);
      return new Promise((_, reject) => {
        rejectPlay = reject;
      });
    };
    window.HTMLMediaElement.prototype.pause = () => {};
    window.HTMLMediaElement.prototype.load = () => {};
    const items = ["a", "b"].map((id) => ({ id, path: id + ".mp4", kind: "video", name: id }));
    const { CustomMediaOverlay } = load("../src/components/screensaver/custom-media-overlay.tsx", {
      react: React,
      "react/jsx-runtime": jsx,
      "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
      "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
    });
    const failures = [];
    function Fixture({ visible }) {
      const [playlist, setPlaylist] = React.useState(items);
      return React.createElement(CustomMediaOverlay, {
        media: playlist[0],
        playlist,
        rotationSeconds: 10,
        visible,
        onDismiss: () => {},
        onFail: (id) => {
          failures.push(id);
          setPlaylist((list) => list.filter((item) => item.id !== id));
        },
      });
    }
    const render = (visible) =>
      React.act(async () => f.root.render(React.createElement(Fixture, { visible })));
    const fire = (el, event) => React.act(async () => el.dispatchEvent(new window.Event(event)));
    try {
      await render(true);
      const first = document.querySelector("video");
      await fire(first, "loadeddata");
      if (scenario === "rotation") {
        await fire(first, "ended");
        await React.act(async () => t.mock.timers.tick(10000));
      } else {
        if (scenario === "dismissal") await render(false);
        await React.act(async () => rejectPlay(new Error("play refused")));
        if (scenario === "dismissal") {
          assert.deepEqual(failures, []);
          return;
        }
        assert.deepEqual(failures, ["a"]);
      }
      const next = document.querySelector('video[src="b.mp4"]');
      assert.ok(next);
      assert.equal(plays.length, 1);
      await fire(next, "canplay");
      assert.ok(first.isConnected && next.isConnected);
      assert.deepEqual(plays, [first, next]);
      await React.act(async () => t.mock.timers.tick(900));
      assert.equal(first.isConnected, false);
      assert.equal(document.querySelector("video"), next);
    } finally {
      await React.act(() => f.root.unmount());
      f.dom.window.close();
    }
  });
}

test("a custom screensaver video pauses when the overlay hides", async () => {
  const f = setup();
  let played = 0;
  let paused = 0;
  const play = window.HTMLMediaElement.prototype.play;
  const pause = window.HTMLMediaElement.prototype.pause;
  window.HTMLMediaElement.prototype.play = () => {
    played++;
    return Promise.resolve();
  };
  window.HTMLMediaElement.prototype.pause = () => {
    paused++;
  };
  const media = { id: "video", path: "video.mp4", kind: "video", name: "Video" };
  const { CustomMediaOverlay } = load("../src/components/screensaver/custom-media-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
    "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
  });
  try {
    await React.act(async () =>
      f.root.render(
        React.createElement(CustomMediaOverlay, {
          media,
          playlist: [media],
          rotationSeconds: 0,
          visible: true,
          onDismiss: () => {},
          onFail: () => {},
        }),
      ),
    );
    assert.ok(document.querySelector("video"));
    assert.equal(played, 1);
    assert.equal(paused, 0);
    await React.act(async () =>
      f.root.render(
        React.createElement(CustomMediaOverlay, {
          media,
          playlist: [media],
          rotationSeconds: 0,
          visible: false,
          onDismiss: () => {},
          onFail: () => {},
        }),
      ),
    );
    assert.equal(paused, 1);
  } finally {
    window.HTMLMediaElement.prototype.play = play;
    window.HTMLMediaElement.prototype.pause = pause;
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("dark screensaver renders its clock only when enabled", async () => {
  const f = setup();
  const { DarkOverlay } = load("../src/components/screensaver/dark-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "react-dom": ReactDOM,
    "./screensaver-clock": {
      ScreensaverClockFace: () => React.createElement("div", { "data-clock": "" }),
      useScreensaverClock: () => ({ time: "12:00", date: "Today" }),
    },
  });
  try {
    await React.act(async () =>
      f.root.render(
        React.createElement(DarkOverlay, { visible: true, showClock: false, onDismiss: () => {} }),
      ),
    );
    assert.equal(document.querySelector("[data-clock]"), null);
    await React.act(async () =>
      f.root.render(
        React.createElement(DarkOverlay, { visible: true, showClock: true, onDismiss: () => {} }),
      ),
    );
    assert.ok(document.querySelector("[data-clock]"));
  } finally {
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("dark clock and date dim together after ten minutes and reset on wake", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  let face;
  const { DarkOverlay } = load("../src/components/screensaver/dark-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "react-dom": ReactDOM,
    "./screensaver-clock": {
      ScreensaverClockFace: (props) => {
        face = props;
        return null;
      },
      useScreensaverClock: () => ({ time: "12:00", date: "Today" }),
    },
  });
  const show = (visible) =>
    React.act(async () =>
      f.root.render(
        React.createElement(DarkOverlay, { visible, showClock: true, onDismiss: () => {} }),
      ),
    );
  const bright = () => {
    assert.equal(face.timeClassName, "text-white/80");
    assert.equal(face.dateClassName, "text-white/55");
  };
  try {
    await show(true);
    bright();
    await React.act(async () => t.mock.timers.tick(599_999));
    bright();
    await React.act(async () => t.mock.timers.tick(1));
    const fade = "transition-colors duration-[5000ms] ease-in-out";
    assert.equal(face.timeClassName, `text-white/55 ${fade}`);
    assert.equal(face.dateClassName, `text-white/35 ${fade}`);
    await show(false);
    await show(true);
    bright();
  } finally {
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

function mediaManagerFixture(initial) {
  const f = setup();
  const first = { id: "one", path: "one.jpg", kind: "image", name: "One" };
  const second = { id: "two", path: "two.jpg", kind: "image", name: "Two" };
  const third = { id: "three", path: "three.jpg", kind: "image", name: "Three" };
  let settings = {
    screensaverMedia: initial ?? [first],
    screensaverMediaId: "one",
    screensaverRotationSec: 15,
  };
  const updates = [];
  const deps = {
    react: React,
    "react/jsx-runtime": jsx,
    "../icons": new Proxy({}, { get: () => () => null }),
    "@/lib/i18n": { useT: () => (text) => text },
    "@/components/dropdown": {
      Dropdown: ({ disabled }) => React.createElement("button", { "data-rotation": "", disabled }),
    },
    "@/lib/ambient-video": { ambientVideoProps: {} },
    "@/lib/settings": {
      useSettings: () => ({
        settings,
        update: (next) => {
          updates.push(next);
          settings = { ...settings, ...next };
        },
      }),
    },
    "@/lib/screensaver/media": {
      activeScreensaverMedia: (list, id) => list.find((item) => item.id === id) ?? list[0] ?? null,
      newScreensaverMedia: () => null,
      pickScreensaverFiles: async () => [],
      previewScreensaver: () => {},
      screensaverThumbnailSrc: (path) => path,
    },
    "@/lib/settings/types": { SCREENSAVER_ROTATION_OPTIONS: [0, 15] },
    "../kit": {
      ROW_ACTION: "",
      ROW_ACTION_DANGER: "",
      ROW_ACTION_PRIMARY: "",
      SettingRow: ({ children }) => React.createElement("div", null, children),
    },
  };
  const { ScreensaverMediaManager } = load(
    "../src/views/settings/theme-panel/screensaver-media.tsx",
    deps,
  );
  return {
    f,
    first,
    second,
    third,
    updates,
    get settings() {
      return settings;
    },
    set settings(next) {
      settings = next;
    },
    ScreensaverMediaManager,
  };
}

test("screensaver media controls swap only the selected adjacent rows and preserve boundaries", async () => {
  const x = mediaManagerFixture();
  try {
    x.settings = { ...x.settings, screensaverMedia: [x.first, x.second, x.third] };
    await React.act(async () => x.f.root.render(React.createElement(x.ScreensaverMediaManager)));
    const buttons = [...document.querySelectorAll("button")];
    const ups = buttons.filter((button) => button.getAttribute("aria-label") === "Move up");
    const downs = buttons.filter((button) => button.getAttribute("aria-label") === "Move down");
    assert.equal(ups[0].disabled, true);
    assert.equal(downs.at(-1).disabled, true);
    const beforeBoundaryClicks = x.updates.length;
    await React.act(async () => {
      ups[0].click();
      downs.at(-1).click();
    });
    assert.equal(x.updates.length, beforeBoundaryClicks);
    await React.act(async () => ups[1].click());
    assert.deepEqual(
      x.updates.at(-1).screensaverMedia.map((item) => item.id),
      ["two", "one", "three"],
    );
    x.settings = { ...x.settings, screensaverMedia: [x.first, x.second, x.third] };
    await React.act(async () => x.f.root.render(React.createElement(x.ScreensaverMediaManager)));
    assert.deepEqual(
      x.settings.screensaverMedia.map((item) => item.id),
      ["one", "two", "three"],
    );
    const firstDown = [...document.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Move down",
    );
    await React.act(async () => firstDown.click());
    assert.deepEqual(
      x.updates.at(-1).screensaverMedia.map((item) => item.id),
      ["two", "one", "three"],
    );
  } finally {
    await React.act(() => x.f.root.unmount());
    x.f.dom.window.close();
  }
});

test("screensaver rotation dropdown is disabled only until a second item exists", async () => {
  const x = mediaManagerFixture();
  try {
    await React.act(async () => x.f.root.render(React.createElement(x.ScreensaverMediaManager)));
    assert.equal(document.querySelector("[data-rotation]").disabled, true);
    x.settings = { ...x.settings, screensaverMedia: [x.first, x.second] };
    await React.act(async () => x.f.root.render(React.createElement(x.ScreensaverMediaManager)));
    assert.equal(document.querySelector("[data-rotation]").disabled, false);
  } finally {
    await React.act(() => x.f.root.unmount());
    x.f.dom.window.close();
  }
});

test("custom media rotation stays on the shown item when its interval is zero", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  const first = { id: "one", path: "one.jpg", kind: "image", name: "One" };
  const second = { id: "two", path: "two.jpg", kind: "image", name: "Two" };
  const { CustomMediaOverlay } = load("../src/components/screensaver/custom-media-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
    "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
  });
  try {
    await React.act(async () =>
      f.root.render(
        React.createElement(CustomMediaOverlay, {
          media: first,
          playlist: [first, second],
          rotationSeconds: 0,
          visible: true,
          onDismiss: () => {},
          onFail: () => {},
        }),
      ),
    );
    const image = document.querySelector("img");
    await React.act(async () => image.dispatchEvent(new window.Event("load")));
    t.mock.timers.tick(60_000);
    assert.match(document.querySelector("img").src, /one\.jpg$/);
  } finally {
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("custom media rotation advances after its configured interval", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  const OriginalImage = globalThis.Image;
  globalThis.Image = class {
    set src(_) {
      this.onload?.();
    }
  };
  const first = { id: "one", path: "one.jpg", kind: "image", name: "One" };
  const second = { id: "two", path: "two.jpg", kind: "image", name: "Two" };
  const { CustomMediaOverlay } = load("../src/components/screensaver/custom-media-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
    "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
  });
  try {
    await React.act(async () =>
      f.root.render(
        React.createElement(CustomMediaOverlay, {
          media: first,
          playlist: [first, second],
          rotationSeconds: 15,
          visible: true,
          onDismiss: () => {},
          onFail: () => {},
        }),
      ),
    );
    await React.act(async () =>
      document.querySelector("img").dispatchEvent(new window.Event("load")),
    );
    await React.act(async () => t.mock.timers.tick(15_000));
    assert.match(document.querySelector("img").src, /two\.jpg$/);
  } finally {
    globalThis.Image = OriginalImage;
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("custom media shuffle never repeats the current item", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  const originalRandom = Math.random;
  const OriginalImage = globalThis.Image;
  Math.random = () => 0.5;
  globalThis.Image = class {
    set src(_) {
      this.onload?.();
    }
  };
  const first = { id: "one", path: "one.jpg", kind: "image", name: "One" };
  const second = { id: "two", path: "two.jpg", kind: "image", name: "Two" };
  const third = { id: "three", path: "three.jpg", kind: "image", name: "Three" };
  const { CustomMediaOverlay } = load("../src/components/screensaver/custom-media-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
    "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
  });
  try {
    await React.act(async () =>
      f.root.render(
        React.createElement(CustomMediaOverlay, {
          media: first,
          playlist: [first, second, third],
          rotationSeconds: 15,
          shuffle: true,
          visible: true,
          onDismiss: () => {},
          onFail: () => {},
        }),
      ),
    );
    await React.act(async () =>
      document.querySelector("img").dispatchEvent(new window.Event("load")),
    );
    await React.act(async () => t.mock.timers.tick(15_000));
    assert.match(document.querySelector("img").src, /three\.jpg$/);
  } finally {
    Math.random = originalRandom;
    globalThis.Image = OriginalImage;
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

test("rotating videos wait for both their interval and ended event", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  const OriginalImage = globalThis.Image;
  const play = window.HTMLMediaElement.prototype.play;
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.HTMLMediaElement.prototype.pause = () => {};
  globalThis.Image = class {
    set src(_) {
      this.onload?.();
    }
  };
  const video = { id: "video", path: "video.mp4", kind: "video", name: "Video" };
  const image = { id: "image", path: "image.jpg", kind: "image", name: "Image" };
  const { CustomMediaOverlay } = load("../src/components/screensaver/custom-media-overlay.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
    "@/lib/screensaver/media": { screensaverMediaSrc: (path) => path },
  });
  try {
    await React.act(async () =>
      f.root.render(
        React.createElement(CustomMediaOverlay, {
          media: video,
          playlist: [video, image],
          rotationSeconds: 15,
          visible: true,
          onDismiss: () => {},
          onFail: () => {},
        }),
      ),
    );
    const element = document.querySelector("video");
    assert.equal(element.loop, false);
    await React.act(async () => element.dispatchEvent(new window.Event("loadeddata")));
    await React.act(async () => t.mock.timers.tick(15_000));
    assert.ok(document.querySelector("video"));
    await React.act(async () => element.dispatchEvent(new window.Event("ended")));
    assert.match(document.querySelector("img").src, /image\.jpg$/);
  } finally {
    window.HTMLMediaElement.prototype.play = play;
    globalThis.Image = OriginalImage;
    await React.act(() => f.root.unmount());
    f.dom.window.close();
  }
});

for (const kind of ["image", "video"]) {
  test(`Big Picture skips stalled ${kind}, then skips only the broken preload`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = setup();
    const original = globalThis.Image;
    const requests = [];
    globalThis.Image = class {
      set src(path) {
        requests.push(path);
        if (path === "c.jpg") this.onerror();
        else this.onload();
      }
    };
    window.HTMLMediaElement.prototype.play = () => Promise.resolve();
    window.HTMLMediaElement.prototype.pause = () => {};
    const settings = {
      controllerDeadzone: 0.1,
      screensaverStyle: "custom",
      screensaverMediaId: "a",
      screensaverMedia: ["a", "b", "c", "d", "e"].map((id) => ({
        id,
        kind: id === "a" ? kind : "image",
        path: id + ".jpg",
      })),
      screensaverRotationSec: 10,
    };
    const deps = {
      react: React,
      "react/jsx-runtime": jsx,
      "react-dom": ReactDOM,
      "@/lib/ambient-video": { ambientVideoProps: {}, markAmbientVideo: () => {} },
      "@/lib/screensaver/media": {
        screensaverMediaSrc: (path) => path,
        activeScreensaverMedia: (list) => list[0],
      },
      "@/lib/gamepad/live": { useLiveGamepad: () => ({ buttons: {}, axes: {} }) },
      "@/lib/settings": { useSettings: () => ({ settings }) },
      "./use-bp-screensaver": {
        useBpScreensaver: () => ({ active: true, items: [], wake: () => {} }),
      },
    };
    deps["@/components/screensaver/custom-media-overlay"] = load(
      "../src/components/screensaver/custom-media-overlay.tsx",
      deps,
    );
    const { BpScreensaver } = load("../src/views/big-picture/bp-screensaver.tsx", deps);
    const tick = (ms) => React.act(async () => t.mock.timers.tick(ms));
    try {
      await React.act(async () =>
        f.root.render(React.createElement(BpScreensaver, { blocked: false })),
      );
      await tick(0);
      assert.ok(document.querySelector("[data-bp-overlay]"));
      await tick(kind === "image" ? 2999 : 4999);
      assert.deepEqual(requests, []);
      await tick(1);
      assert.deepEqual(requests, ["b.jpg"]);
      await React.act(async () =>
        document.querySelector("img").dispatchEvent(new window.Event("load")),
      );
      await tick(10000);
      assert.deepEqual(requests, ["b.jpg", "c.jpg", "d.jpg"]);
      assert.match(document.querySelector("img").src, /d\.jpg$/);
    } finally {
      await React.act(() => f.root.unmount());
      globalThis.Image = original;
      f.dom.window.close();
    }
  });
}
