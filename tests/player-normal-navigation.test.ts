import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as icons from "lucide-react";
import { createRoot } from "react-dom/client";
import * as leave from "../src/lib/player/leave-confirm";
import * as playbackEnd from "../src/lib/player/playback-end";
import * as back from "../src/lib/back-intercept";
import * as pickerReturn from "../src/lib/picker-return";
import * as phonePlayback from "../src/lib/remote/phone-playback";
import * as dockedNavigation from "../src/lib/player/docked-navigation";
import { isBackKey } from "../src/lib/keyboard-navigation/geometry";
import { findHotkeyMatch, shouldHandleGlobalKeyboardEvent } from "../src/lib/hotkeys";

function harness() {
  const dom = new JSDOM("<body><div id='app'></div>", {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    CustomEvent: dom.window.CustomEvent,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const calls: unknown[] = [];
  let fullscreen = false;
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": icons,
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/social/open-profile": {
      registerProfileDestination: () => () => {},
      subscribeOpenProfile: () => () => {},
    },
    "@/lib/social/user-discovery-open": { requestOpenUserDiscovery: () => calls.push("discovery") },
    "@/lib/social/open-group": { subscribeOpenGroup: () => () => {} },
    "./discover": { trackEvent: () => {}, profileFromMeta: () => ({}) },
    "./settings": { useSettings: () => ({ settings: {} }) },
    "./smooth-scroll": {},
    "./platform": { isWebOsTv: () => false, isTvBuild: () => false },
    "./scene/scene-page": { useScenePort: () => {} },
    "./scroll-activity": { noteScrollActivity: () => {} },
    "./together/provider": { useTogether: () => ({ snapshot: { state: "idle" } }) },
    "./fullscreen-state": { beginMarathonAdvance: () => calls.push("advance") },
    "./back-intercept": back,
    "./section-back": { useSectionBackActive: () => false },
    "@/lib/big-picture": { useBigPictureActive: () => false },
    "@/lib/profiles": { useProfiles: () => ({ activeProfile: { id: "fixture-profile" } }) },
    "./picker-return": pickerReturn,
    "./player/docked-navigation": dockedNavigation,
    "./remote/phone-playback": phonePlayback,
    "@/lib/keyboard-navigation": { captureFocusReturn: () => () => {} },
    "@/lib/keyboard-navigation/geometry": { isBackKey },
    // Navigation must remain independent of the player confirmation store.
    "./player/leave-confirm": new Proxy(
      {},
      {
        get: () => () => assert.fail("ordinary navigation invoked a player departure interceptor"),
      },
    ),
    "@/lib/player/leave-confirm": leave,
    "@/lib/picker-cache": { clearOnePickerCache: () => {} },
    "@/lib/playback-history": {
      clearPlayback: () => {},
      readPlayback: () => null,
      savePlayback: (...args: unknown[]) => calls.push(["playback", ...args]),
      streamMatchesEntry: () => false,
    },
    "@/lib/player/playback-clock": { getPlaybackPosition: () => 42 },
    "@/lib/player/playback-end": playbackEnd,
    "@/lib/resume": { saveResumeMs: (...args: unknown[]) => calls.push(["resume", ...args]) },
    "@/lib/fullscreen-state": {
      isAnyFullscreen: async () => fullscreen,
      exitAnyFullscreen: async () => calls.push("exit-fullscreen"),
      exitWindowFullscreenOnPlayerClose: async () => calls.push("fullscreen"),
    },
    "../player-utils": { MAX_AUTORETRY_ATTEMPTS: 3 },
    "@/lib/theme-auth": { authToken: () => null, currentAuthor: () => null },
    "@/lib/active-profile-id": { isNuvioProviderActive: () => false },
    "@/lib/settings": {
      useSettings: () => ({
        settings: { animeWatchedThreshold: 85, nonAnimeWatchedThreshold: 85 },
      }),
    },
    "@/lib/watched-threshold": { isAnimePlayback: () => false, watchedThreshold: () => 85 },
    "@/lib/nuvio/nuvio-client": {
      isNuvioSignedIn: () => false,
      isNuvioProviderActive: () => false,
      loadNuvioState: () => ({ profiles: [], activeProfileIndex: 1 }),
    },
  };
  const load = (path: string): any => {
    const module = { exports: {} };
    const output = ts.transpileModule(
      readFileSync(new URL(`../${path}`, import.meta.url), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText;
    new Function("require", "module", "exports", output)(
      (id: string) => {
        assert.ok(id in dependencies, `Unexpected dependency ${id}`);
        return dependencies[id];
      },
      module,
      module.exports,
    );
    return module.exports;
  };
  const root = createRoot(document.querySelector("#app")!);
  return {
    dom,
    root,
    calls,
    load,
    dependencies,
    setFullscreen: (value: boolean) => {
      fullscreen = value;
    },
    async dispose() {
      await React.act(() => leave.closeLeaveConfirm());
      await React.act(() => root.unmount());
      dom.window.close();
    },
  };
}

test("Settings and ordinary routes use the existing view stack without a player leave interceptor", async () => {
  const h = harness();
  const { ViewProvider, useView } = h.load("src/lib/view.tsx");
  let view: any;
  function Probe() {
    view = useView();
    return null;
  }
  try {
    await React.act(() => h.root.render(jsx.jsx(ViewProvider, { children: jsx.jsx(Probe, {}) })));
    const source = {
      url: "fixture://video",
      meta: { id: "fixture", name: "Fixture", type: "movie" },
    };
    await React.act(() => view.openPlayer(source));
    await React.act(() => view.openSettings("player"));
    assert.equal(view.topKind, "settings");
    assert.equal(leave.getLeaveConfirm().open, false);
    await React.act(() => view.goBack());
    assert.equal(view.player, source, "Settings retains the official return-to-player stack");
    await React.act(() => view.goForward());
    assert.equal(view.topKind, "settings");
    await React.act(() => view.goBack());
    await React.act(() => view.setView("library"));
    assert.equal(view.topKind, "library");
    await React.act(() => view.openPlayer(source));
    await React.act(() => view.openProfile("another-person"));
    assert.equal(view.topKind, "profile");
    assert.equal(leave.getLeaveConfirm().open, false);
    const stack = [...view.stackKinds];
    await React.act(() => view.openUserDiscovery());
    assert.deepEqual(view.stackKinds, stack, "discovery opens over the current page");
    assert.ok(h.calls.includes("discovery"));
  } finally {
    await h.dispose();
  }
});

test("handing visibility to the TV shell suspends the desktop idle timer and input handlers", async () => {
  const h = harness();
  try {
    const noop = () => {};
    h.dependencies["@/lib/player/playback-clock"] = {
      getSeekHovering: () => false,
      subscribeSeekHovering: () => noop,
    };
    h.dependencies["@/lib/player/jump-marks"] = {
      jumpMarksVisible: () => false,
      subscribeJumpMarks: () => noop,
    };
    h.dependencies["../player-utils"] = { CHROME_HIDE_MS_PLAYING: 2000 };
    const { useChromeVisibility } = h.load("src/views/player/hooks/use-chrome-visibility.ts");
    let changes = 0;
    let timers = 0;
    const setChromeHidden = () => {
      changes++;
    };
    window.setTimeout = () => ++timers;
    function Probe({ external }: { external: boolean }) {
      useChromeVisibility({
        external,
        phonePlayer: false,
        playing: true,
        drawMode: false,
        pipMode: false,
        setChromeHidden,
        keyboardPauseShowsControls: true,
      });
      return null;
    }
    const render = (external: boolean) =>
      React.act(() => h.root.render(React.createElement(Probe, { external })));
    await render(true);
    const root = document.documentElement;
    assert.equal(root.hasAttribute("data-player-chrome-mounted"), true);
    assert.equal(root.hasAttribute("data-player-chrome-visible"), false);
    await React.act(() => {
      window.dispatchEvent(new window.MouseEvent("mousemove"));
    });
    assert.equal(changes, 0);
    assert.equal(timers, 0);
    await render(false);
    assert.equal(root.hasAttribute("data-player-chrome-visible"), true);
    assert.ok(timers > 0);
    await render(true);
    const before = changes;
    await React.act(() => {
      window.dispatchEvent(new window.MouseEvent("mousemove"));
    });
    assert.equal(changes, before);
    assert.equal(root.hasAttribute("data-player-chrome-visible"), false);
  } finally {
    await h.dispose();
  }
});

test("HTML captions follow the transport without waking native subtitle styling", async () => {
  const h = harness();
  try {
    const { useReportPlayerControlsInset, useSubtitleLiftCover } = h.load(
      "src/lib/player/controls-inset.ts",
    );
    const bar = document.createElement("div");
    bar.getBoundingClientRect = () => new window.DOMRect(0, window.innerHeight * 0.8, 300, 100);
    const ref = { current: bar };
    const updates: number[] = [];
    let overlay = 0;
    const Media = React.memo(function Media({ native }: { native: boolean }) {
      updates.push(useSubtitleLiftCover(true, 10, native));
      return null;
    });
    function Overlay({ margin }: { margin: number }) {
      overlay = useSubtitleLiftCover(true, margin);
      return null;
    }
    function Report({ visible }: { visible: boolean }) {
      useReportPlayerControlsInset(ref, visible);
      return null;
    }
    const render = (visible: boolean, margin = 10, native = false) =>
      React.act(() =>
        h.root.render(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(Media, { native }),
            React.createElement(Overlay, { margin }),
            React.createElement(Report, { visible }),
          ),
        ),
      );
    await render(false);
    await render(true);
    assert.equal(overlay, 0.2);
    assert.deepEqual(updates, [0]);
    await render(true, 15);
    assert.equal(overlay, 0, "manual movement pauses the lift");
    await render(false, 15);
    await render(true, 15);
    assert.equal(overlay, 0.2);
    assert.deepEqual(updates, [0]);
    await render(true, 15, true);
    await render(false, 15, true);
    assert.deepEqual(updates, [0, 0.2, 0]);
  } finally {
    await h.dispose();
  }
});

test("player controls only wake navigation when they affect visible app chrome", async () => {
  for (const mode of ["big-picture", "webos", "desktop", "docked", "together"]) {
    const h = harness();
    try {
      h.dependencies["./platform"] = {
        isWebOsTv: () => mode !== "desktop",
        isTvBuild: () => mode !== "desktop",
      };
      h.dependencies["@/lib/big-picture"] = { useBigPictureActive: () => mode === "big-picture" };
      if (mode === "together") {
        h.dependencies["./together/provider"] = {
          useTogether: () => ({ snapshot: { state: "joined" } }),
        };
      }
      const { ViewProvider, useView } = h.load("src/lib/view.tsx");
      let view: any;
      let renders = 0;
      function Probe() {
        view = useView();
        renders++;
        return null;
      }
      await React.act(() => h.root.render(jsx.jsx(ViewProvider, { children: jsx.jsx(Probe, {}) })));
      const source = {
        url: "fixture://video",
        meta: { id: "fixture", name: "Fixture", type: "movie" },
        sportsDocked: mode === "docked",
      };
      await React.act(() => view.openPlayer(source));
      const hidden = mode === "big-picture" || mode === "webos";
      const before = renders;
      await React.act(() => view.setChromeHidden(true));
      assert.equal(view.chromeHidden, true, mode);
      await React.act(() => view.setChromeHidden(false));
      assert.equal(view.chromeHidden, hidden, mode);
      assert.equal(renders - before, hidden ? 0 : 2, mode);
      await React.act(() => view.goBack());
      assert.equal(view.chromeHidden, mode === "big-picture", mode);
    } finally {
      await h.dispose();
    }
  }
});

test("card and row actions stay stable across navigation while view consumers update", async () => {
  const h = harness();
  try {
    const { ViewProvider, useView, useViewActions } = h.load("src/lib/view.tsx");
    let view: any;
    let actions: any;
    let renders = 0;
    const RowConsumer = React.memo(function RowConsumer() {
      actions = useViewActions();
      renders++;
      return null;
    });
    function ViewConsumer() {
      view = useView();
      return null;
    }
    await React.act(() =>
      h.root.render(
        React.createElement(
          ViewProvider,
          null,
          React.createElement(RowConsumer),
          React.createElement(ViewConsumer),
        ),
      ),
    );
    const original = actions;
    const before = renders;
    actions.rememberRowScroll("fixture-row", 123);
    await React.act(() => view.setView("library"));
    assert.equal(view.topKind, "library");
    assert.equal(actions, original);
    assert.equal(renders, before, "navigation must not wake every card and row");
    actions.rememberRowScroll("fixture-row", 456);
    assert.equal(actions.recallRowScroll("fixture-row"), 456);
  } finally {
    await h.dispose();
  }
});

test("only slides playing trailers follow Home coverage by details, picker and player", async () => {
  const h = harness();
  try {
    const { ViewProvider, useView, useViewActions, useHomeTrailerAllowed } =
      h.load("src/lib/view.tsx");
    let view: any;
    const history: boolean[] = [];
    let inactive = 0;
    function Probe() {
      view = useView();
      return null;
    }
    function Slide({ play }: { play: boolean }) {
      useViewActions();
      const allowed = useHomeTrailerAllowed(play);
      if (play) history.push(allowed);
      else {
        assert.equal(allowed, false);
        inactive++;
      }
      return null;
    }
    await React.act(() =>
      h.root.render(
        React.createElement(
          ViewProvider,
          null,
          jsx.jsx(Probe, {}),
          jsx.jsx(Slide, { play: false }),
          jsx.jsx(Slide, { play: true }),
        ),
      ),
    );
    const before = inactive;
    const meta = { id: "tt10", name: "Fixture", type: "movie" };
    await React.act(() => view.openMeta(meta));
    await React.act(() => view.openPicker(meta));
    await React.act(() => view.openPlayer({ meta, url: "fixture://movie" }));
    assert.deepEqual(history, [true, false]);
    await React.act(() => view.setView("home"));
    await React.act(() => view.openPlayer({ meta, url: "fixture://movie" }));
    await React.act(() => view.setView("home"));
    await React.act(() => view.openPicker(meta));
    await React.act(() => view.setView("library"));
    assert.deepEqual(history, [true, false, true, false, true, false]);
    assert.equal(inactive, before);
  } finally {
    await h.dispose();
  }
});

test("push, Back, and Forward save scroll before changing the active view", async () => {
  const h = harness();
  const { ViewProvider, useView } = h.load("src/lib/view.tsx");
  let view: any;
  const savedFrom: string[] = [];
  function Probe() {
    view = useView();
    return null;
  }
  try {
    await React.act(() => h.root.render(jsx.jsx(ViewProvider, { children: jsx.jsx(Probe, {}) })));
    const unregister = view.registerScrollSave(() => savedFrom.push(view.topKind));
    await React.act(() => view.openMeta({ id: "tt1", name: "Fixture", type: "movie" }));
    await React.act(() => view.goBack());
    await React.act(() => view.goForward());
    assert.deepEqual(savedFrom, ["home", "meta", "home"]);
    assert.equal(view.topKind, "meta");
    unregister();
    await React.act(() => view.goBack());
    assert.equal(savedFrom.length, 3);
  } finally {
    await h.dispose();
  }
});

test("webOS tabs keep the current page selected until the next catalog commits", async () => {
  const h = harness();
  h.dependencies["./platform"] = { isWebOsTv: () => true, isTvBuild: () => true };
  const { ViewProvider, useView } = h.load("src/lib/view.tsx");
  let finish!: () => void;
  const loading = new Promise<void>((resolve) => {
    finish = resolve;
  });
  function Tabs() {
    const { view, setView } = useView();
    return jsx.jsx("nav", {
      "data-active": view,
      children: ["anime", "movies"].map((tab) =>
        jsx.jsx("button", { id: tab, onClick: () => setView(tab) }, tab),
      ),
    });
  }
  function Page() {
    const { view } = useView();
    if (view === "anime") React.use(loading);
    return jsx.jsx("main", { "data-page": view });
  }
  const state = () => [
    document.querySelector("nav")?.dataset.active,
    document.querySelector("main")?.dataset.page,
  ];
  try {
    await React.act(() =>
      h.root.render(
        jsx.jsx(ViewProvider, {
          children: jsx.jsxs(React.Fragment, { children: [jsx.jsx(Tabs, {}), jsx.jsx(Page, {})] }),
        }),
      ),
    );
    assert.deepEqual(state(), ["home", "home"]);
    const anime = document.getElementById("anime")!;
    anime.focus();
    assert.deepEqual(state(), ["home", "home"]);
    await React.act(() => anime.click());
    assert.deepEqual(state(), ["home", "home"]);
    assert.equal(document.activeElement, anime);
    await React.act(() => document.getElementById("movies")!.click());
    assert.deepEqual(state(), ["movies", "movies"]);
    await React.act(async () => finish());
    assert.deepEqual(state(), ["movies", "movies"]);
  } finally {
    await h.dispose();
  }
});

test("catalog stays mounted behind detail but unmounts on a sidebar root switch", async () => {
  const h = harness();
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const start = app.indexOf("function useIdleEvict(");
  const end = app.indexOf("\nexport function App(", start);
  const output = ts.transpileModule(app.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let pressure: ((value: boolean) => void) | undefined;
  const timers = new Map<number, () => void>();
  const CatalogLifetime = new Function(
    "useState",
    "useEffect",
    "subscribeMemoryPressure",
    "IDLE_EVICT_MS",
    "PRESSURE_EVICT_MS",
    "setTimeout",
    "clearTimeout",
    output + "\nreturn CatalogLifetime;",
  )(
    React.useState,
    React.useEffect,
    (listener: (value: boolean) => void) => {
      pressure = listener;
      listener(false);
      return () => {
        pressure = undefined;
      };
    },
    10000,
    1500,
    (callback: () => void, ms: number) => {
      timers.set(ms, callback);
      return ms;
    },
    (id: number) => timers.delete(id),
  );
  const { ViewProvider, useView } = h.load("src/lib/view.tsx");
  let view: any;
  let mounts = 0;
  let commits = 0;
  let renders = 0;
  function Catalog() {
    React.useEffect(() => {
      mounts++;
    }, []);
    return jsx.jsx("div", { id: "catalog" });
  }
  function Probe() {
    view = useView();
    renders++;
    React.useLayoutEffect(() => {
      commits++;
    });
    return jsx.jsx(CatalogLifetime, {
      active: view.topKind === "movies",
      keepInactive: view.stackKinds.includes("movies"),
      children: jsx.jsx(Catalog, {}),
    });
  }
  try {
    await React.act(() => h.root.render(jsx.jsx(ViewProvider, { children: jsx.jsx(Probe, {}) })));
    const before = commits;
    const initialRenders = renders;
    await React.act(() => view.setView("movies"));
    assert.equal(renders - initialRenders, 1, "tab activation should render the shell once");
    assert.equal(commits - before, 1, "tab activation should commit once");
    const original = document.querySelector("#catalog");
    assert.ok(original);
    await React.act(() => view.openMeta({ id: "tt1", name: "Fixture", type: "movie" }));
    assert.equal(document.querySelector("#catalog"), original);
    assert.deepEqual([...timers.keys()], [10000]);
    pressure?.(true);
    assert.deepEqual([...timers.keys()], [1500]);
    await React.act(() => view.goBack());
    assert.equal(timers.size, 0);
    assert.equal(pressure, undefined);
    assert.equal(document.querySelector("#catalog"), original);
    await React.act(() => view.setView("discover"));
    assert.equal(document.querySelector("#catalog"), null);
    await React.act(() => view.setView("movies"));
    assert.equal(mounts, 2);
    await React.act(() => view.openMeta({ id: "tt2", name: "Fixture", type: "movie" }));
    const beforeEviction = renders;
    await React.act(() => timers.get(10000)?.());
    assert.equal(renders, beforeEviction, "eviction should only render the catalog boundary");
    assert.equal(document.querySelector("#catalog"), null);
    assert.equal(timers.size, 0);
  } finally {
    await h.dispose();
  }
});

test("the original Settings shortcut ignores playback and respects remapping outside playback", async () => {
  const h = harness();
  document.body.tabIndex = -1;
  document.body.focus();
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const marker = app.indexOf('"globalSettingsOpen"');
  const effect = ts.transpileModule(
    app.slice(
      app.lastIndexOf("  useEffect(() => {", marker),
      app.indexOf("\n  useEffect(() => {", marker),
    ),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  let opens = 0;
  let dispose = () => {};
  const install = (player: unknown, hotkeys = {}) => {
    dispose();
    new Function(
      "useEffect",
      "window",
      "document",
      "settings",
      "player",
      "openSettings",
      "findHotkeyMatch",
      "shouldHandleGlobalKeyboardEvent",
      effect,
    )(
      (callback: () => () => void) => {
        dispose = callback();
      },
      window,
      document,
      { hotkeys },
      player,
      () => {
        opens++;
      },
      findHotkeyMatch,
      shouldHandleGlobalKeyboardEvent,
    );
  };
  const press = (key: string, extra = {}) => {
    const event = new h.dom.window.KeyboardEvent("keydown", {
      key,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      ...extra,
    });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    install({ url: "fixture://video" });
    assert.equal(press("s"), true, "native Save is consumed during playback");
    assert.equal(opens, 0);
    install(null);
    press("s");
    assert.equal(opens, 1);
    press("s", { repeat: true });
    assert.equal(opens, 1);
    install(null, { globalSettingsOpen: "alt+p" });
    assert.equal(press("s"), false);
    press("p", { ctrlKey: false, altKey: true });
    assert.equal(opens, 2);
  } finally {
    dispose();
    await h.dispose();
  }
});

test("cast browser retains its independent original details confirmation and remembered preference", async () => {
  const h = harness();
  const target = { id: "cast-target", name: "Cast target", type: "movie" };
  const opened: unknown[] = [];
  const empty = () => null;
  Object.assign(h.dependencies, {
    "@/components/icons/search-icon": { Search: empty },
    "@/components/ui-icon": { UiIcon: empty },
    "@/lib/queue": { useQueue: () => [] },
    "./cast-modal/episode-picker": { EpisodePicker: empty },
    "./cast-modal/genre-backdrop": { GenreBackdrop: empty },
    "./cast-modal/genre-panel": { GenrePanel: empty },
    "./cast-modal/person-panel": { PersonPanel: empty },
    "./cast-modal/queue-panel": { QueuePanel: empty },
    "./cast-modal/search-panel": { SearchPanel: empty },
    "./cast-modal/title-panel": {
      TitlePanel: ({ onOpenDetail }: any) =>
        jsx.jsx("button", {
          onClick: () => onOpenDetail(target),
          children: "Details",
        }),
    },
  });
  const confirmation = h.load("src/components/player/cast-modal/exit-confirm.tsx");
  h.dependencies["./cast-modal/exit-confirm"] = confirmation;
  const { CastModal } = h.load("src/components/player/cast-modal.tsx");
  const click = (text: string) =>
    React.act(() => {
      const button = [...document.querySelectorAll("button")].find(
        (item) => item.textContent === text,
      );
      assert.ok(button, `expected ${text}`);
      button.click();
    });
  try {
    await React.act(() =>
      h.root.render(
        jsx.jsx(CastModal, {
          open: true,
          onClose: empty,
          meta: target,
          tmdbKey: null,
          onOpenDetail: (meta: unknown) => opened.push(meta),
        }),
      ),
    );
    await click("Details");
    assert.equal(document.querySelector("h3")?.textContent, "Exit this video?");
    assert.deepEqual(opened, []);
    await click("Keep watching");
    assert.deepEqual(opened, []);
    await click("Details");
    await click("Don't ask me again");
    await click("Exit");
    assert.deepEqual(opened, [target]);
    assert.equal(localStorage.getItem(confirmation.SKIP_EXIT_CONFIRM_KEY), "1");
    await click("Details");
    assert.deepEqual(opened, [target, target]);
    assert.equal(document.querySelector("h3"), null);
    assert.equal(
      leave.getLeaveConfirm().open,
      false,
      "cast preference remains independent of Esc preference",
    );
  } finally {
    await h.dispose();
  }
});

test("the original close flow saves progress before PiP, casting, fullscreen and room cleanup", async () => {
  const h = harness();
  const { usePlayerExit } = h.load("src/views/player/hooks/use-player-exit.ts");
  let hook: any;
  function Probe() {
    hook = usePlayerExit({
      src: {
        url: "fixture://episode",
        historyUrl: "fixture://source",
        meta: { id: "show", name: "Show" },
      },
      season: 2,
      episode: 3,
      // A playable episode, not a finished close that should clear its resume.
      snap: { status: "playing", positionSec: 42, durationSec: 3600 },
      bridgeRef: { current: null },
      liveUrl: "fixture://episode",
      liveStreamRef: { title: "Episode" },
      inRoom: true,
      isHost: true,
      instantPlay: false,
      captureExitSnapshot: async () => h.calls.push("snapshot"),
      exitPip: async () => h.calls.push("pip"),
      castActiveRef: { current: true },
      stopCast: async () => h.calls.push("cast"),
      publishState: (state: unknown) => h.calls.push(["party-state", state]),
      notifyHostLeaving: () => h.calls.push("party-leave"),
      clearInvite: () => h.calls.push("invite"),
      exitPlayback: () => h.calls.push("exit"),
      openPicker: () => {},
    });
    return null;
  }
  try {
    await React.act(() => h.root.render(jsx.jsx(Probe, {})));
    await hook.closePlayer();
    assert.deepEqual(
      h.calls.map((call) => (Array.isArray(call) ? call[0] : call)),
      [
        "snapshot",
        "resume",
        "playback",
        "pip",
        "cast",
        "fullscreen",
        "party-state",
        "party-leave",
        "invite",
        "exit",
      ],
    );
    assert.deepEqual(h.calls[1], [
      "resume",
      "show",
      42000,
      2,
      3,
      undefined,
      undefined,
      undefined,
      "fixture-profile",
    ]);
    assert.deepEqual(h.calls[2], [
      "playback",
      "show",
      { title: "Show", url: "fixture://source" },
      2,
      3,
    ]);
    assert.deepEqual(h.calls[6], [
      "party-state",
      {
        mediaId: null,
        mediaTitle: null,
        episode: null,
        posterUrl: null,
        positionSeconds: 0,
        playing: false,
      },
    ]);
  } finally {
    await h.dispose();
  }
});

test("official Back confirmation keeps cancellation, remembered preference and fullscreen priority", async () => {
  const h = harness();
  const { requestPlayerClose } = h.load("src/views/player/request-player-close.ts");
  const { LeaveConfirmModal } = h.load("src/components/player/leave-confirm-modal.tsx");
  let exits = 0;
  let remembers = 0;
  const options = {
    drawMode: false,
    setDrawMode: (value: boolean) => h.calls.push(["draw", value]),
    closePlayer: () => {
      exits++;
    },
    playerEscExitsFullscreen: true,
    playerConfirmLeave: true,
    onRememberConfirmLeave: () => {
      remembers++;
    },
  };
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find((el) => el.textContent === label)!;
  try {
    await React.act(() => h.root.render(jsx.jsx(LeaveConfirmModal, {})));
    await React.act(() => requestPlayerClose({ ...options, drawMode: true }));
    assert.deepEqual(h.calls, [["draw", false]]);
    assert.equal(exits, 0);
    h.setFullscreen(true);
    await React.act(() => requestPlayerClose(options));
    assert.deepEqual(h.calls, [["draw", false], "exit-fullscreen"]);
    assert.equal(leave.getLeaveConfirm().open, false);
    h.setFullscreen(false);
    await React.act(() => requestPlayerClose(options));
    assert.equal(exits, 0);
    assert.ok(button("Keep watching"));
    await React.act(() => button("Keep watching").click());
    assert.equal(exits, 0);
    assert.equal(leave.getLeaveConfirm().open, false);
    await React.act(() => requestPlayerClose(options));
    await React.act(() => document.querySelector<HTMLInputElement>("input")!.click());
    await React.act(() => button("Leave").click());
    assert.equal(exits, 1);
    assert.equal(remembers, 1);
    assert.equal(leave.getLeaveConfirm().open, false);
    await React.act(() => requestPlayerClose({ ...options, playerConfirmLeave: false }));
    assert.equal(exits, 2);
    assert.equal(leave.getLeaveConfirm().open, false);
  } finally {
    await h.dispose();
  }
});

test("paired playback preserves the browsing stack and never redirects downloads", async () => {
  const h = harness();
  const { ViewProvider, useView } = h.load("src/lib/view.tsx");
  let view: any;
  function Probe() {
    view = useView();
    return null;
  }
  const sent: unknown[] = [];
  const stop = phonePlayback.bindPhonePlayback((...args) => sent.push(args));
  try {
    await React.act(() => h.root.render(jsx.jsx(ViewProvider, { children: jsx.jsx(Probe, {}) })));
    const meta = { id: "tt123", type: "series", name: "Test" };
    const episode = { season: 2, episode: 4 };
    await React.act(() => view.setView("library"));
    await React.act(() => view.openPicker(meta, episode, { resume: false }));
    await React.act(() => view.openPlayer({ meta, episode, url: "fixture://private" }));
    const streamRef = { infoHash: "a".repeat(40), fileIdx: 0, title: "private" };
    await React.act(() =>
      view.openPlayer({ meta, episode, streamRef, url: "fixture://private", startFromZero: true }),
    );
    assert.equal(view.topKind, "library");
    assert.deepEqual(sent, [
      [meta, episode, false],
      [meta, episode, true],
      [meta, episode, false, { infoHash: streamRef.infoHash, fileIdx: 0 }, undefined],
    ]);
    await React.act(() => view.openPicker(meta, episode, { intent: "download" }));
    assert.equal(view.topKind, "picker");
    assert.equal(sent.length, 3);
  } finally {
    stop();
    await h.dispose();
  }
});
