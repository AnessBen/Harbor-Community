import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { lyricIndexAt, type LyricLine } from "../src/lib/music/lyrics";
import { applyLyricSync } from "../src/lib/music/lyric-sync";
import { shiftedLyricTime } from "../src/lib/music/lyric-offset";
import * as scroll from "../src/lib/music/karaoke-scroll";
import { musicDockCanAutoHide } from "../src/lib/music/dock-auto-hide";

const compile = (file: string) =>
  ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
function load(code: string, dependencies: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  new Function("require", "exports", code)((name: string) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, exports);
  return exports;
}

const layoutCode = compile("src/lib/music/dock-layout.ts");
test("the single lyric shortcut is enabled on old and new profiles without overwriting stored choices", () => {
  const stored = new Map<string, string>([
    ["harbor.music.docklayout.v1", JSON.stringify({ source: false, queue: false })],
  ]);
  const dependencies = {
    react: { useSyncExternalStore: (_: unknown, read: () => unknown) => read() },
    "./preferences": {
      readMusicPreference: (key: string) => stored.get(key) ?? null,
      writeMusicPreference: (key: string, value: string) => {
        stored.set(key, value);
      },
    },
  };
  const first = load(layoutCode, dependencies);
  assert.equal(first.useMusicDockLayout().lyrics, true);
  assert.equal(first.useMusicDockLayout().source, false);
  assert.equal(first.useMusicDockLayout().queue, false);
  first.setMusicDockLayout({ lyrics: false });
  assert.equal(first.MUSIC_DOCK_PARTS.filter((part: string) => /lyrics/i.test(part)).length, 1);
  const restored = load(layoutCode, dependencies);
  assert.equal(restored.useMusicDockLayout().lyrics, false);
  assert.equal(restored.useMusicDockLayout().queue, false);
  restored.resetMusicDockLayout();
  assert.equal(restored.useMusicDockLayout().lyrics, true);
  stored.clear();
  const fresh = load(layoutCode, dependencies);
  assert.equal(fresh.useMusicDockLayout().lyrics, true);
});

test("dock exposes a single configurable split control and keeps the dock visible", () => {
  const dock = readFileSync("src/components/music/music-dock.tsx", "utf8");
  assert.match(dock, /dockParts\.lyrics && \(\s*<MusicDockLyricsButton/);
  assert.doesNotMatch(dock, /dockParts\.compactLyrics/);
  assert.match(dock, /id: "lyrics",[\s\S]*?run: \(\) => toggleLyrics\("compact"\)/);
  assert.match(dock, /lyricsOpen: lyricsMode !== null \|\| lyricsMenuOpen/);
  assert.match(dock, /<MusicKaraoke\s+open\s+compact=\{lyricsMode === "compact"\}/);
  assert.equal(
    musicDockCanAutoHide({
      enabled: true,
      visible: true,
      collapsed: false,
      expanded: false,
      queueOpen: false,
      sourceOpen: false,
      dragging: false,
      closing: false,
      error: false,
      lyricsOpen: true,
    }),
    false,
  );
});

const karaokeCode = compile("src/components/music/music-karaoke.tsx");
function fixture() {
  const dom = new JSDOM("<button id='outside'>Browse</button><div id='root'></div>", {
    url: "https://fixture.invalid",
    pretendToBeVisual: true,
  });
  const prior = {
    window: globalThis.window,
    document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.HTMLElement.prototype.scrollTo = function () {};
  let player = {
    current: { id: "one", connectorId: "local", title: "Fixture One", artist: "Fixture Artist" },
    currentTime: 13,
  };
  const seeks: number[] = [];
  const requests: Array<{
    id: string;
    signal: AbortSignal;
    resolve: (lines: LyricLine[] | null) => void;
  }> = [];
  let toggleCount = 0;
  let closeCount = 0;
  const component = load(karaokeCode, {
    react: React,
    "react/jsx-runtime": jsx,
    "@/components/icons/music-icons": { Loader2: () => null, MicVocal: () => null, X: () => null },
    "@/components/icons/music-glyph": { MusicGlyph: () => null },
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/use-reduced-motion": { useReducedMotion: () => true },
    "@/lib/music/player": {
      useMusicPlayer: () => player,
      seekMusic: (at: number) => seeks.push(at),
    },
    "@/lib/music/lyrics": {
      lyricIndexAt,
      loadTrackLyrics: (track: typeof player.current, signal: AbortSignal) =>
        new Promise<LyricLine[] | null>((resolve) =>
          requests.push({ id: track.id, signal, resolve }),
        ),
    },
    "@/lib/music/use-lyrics-provider-settings": { useNeteaseLyricsEnabled: () => false },
    "@/lib/music/lyric-offset": { shiftedLyricTime, getLyricOffset: () => 1 },
    "@/lib/music/lyric-sync": { applyLyricSync },
    "@/lib/music/use-lyric-sync": { useLyricSync: () => [[{ t: 10, at: 12 }]] },
    "@/lib/music/karaoke-scroll": scroll,
    "./music-karaoke.css": {},
  }).MusicKaraoke;
  const root = createRoot(document.getElementById("root")!);
  const panel = () => document.querySelector<HTMLElement>(".music-karaoke");
  const button = (label: string) =>
    [...panel()!.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label)!;
  return {
    requests,
    seeks,
    panel,
    button,
    toggleCount: () => toggleCount,
    closeCount: () => closeCount,
    setTime: (currentTime: number) => {
      player = { ...player, currentTime };
    },
    setTrack: (id: string) => {
      player = { ...player, current: { ...player.current, id, title: "Fixture " + id } };
    },
    async render(compact: boolean, open = true) {
      await React.act(async () =>
        root.render(
          React.createElement(component, {
            open,
            compact,
            inset: 200,
            onClose: () => {
              closeCount++;
            },
            onToggleSize: () => {
              toggleCount++;
            },
          }),
        ),
      );
    },
    async resolve(index: number, lines: LyricLine[] | null) {
      await React.act(async () => requests[index].resolve(lines));
    },
    async dispose() {
      await React.act(async () => root.unmount());
      Object.assign(globalThis, prior);
      dom.window.close();
    },
  };
}

test("compact lyrics share karaoke timing, seek, and size changes without refetching", async () => {
  const f = fixture();
  try {
    await f.render(true);
    assert.equal(f.panel()?.getAttribute("aria-modal"), null);
    assert.ok(f.panel()?.classList.contains("music-karaoke-compact"));
    assert.equal(f.panel()?.dataset.state, "loading");
    await f.resolve(0, [
      { at: 10, text: "First fixture line" },
      { at: 20, text: "Second fixture line" },
    ]);
    assert.equal(
      f.panel()?.querySelector('[aria-current="true"]')?.textContent,
      "First fixture line",
    );
    f.setTime(24);
    await f.render(true);
    assert.equal(
      f.panel()?.querySelector('[aria-current="true"]')?.textContent,
      "Second fixture line",
    );
    await React.act(async () => {
      (f.panel()!.querySelector('[aria-current="true"]') as HTMLButtonElement).click();
    });
    assert.deepEqual(f.seeks, [23]);
    await React.act(async () => f.button("Full-page lyrics").click());
    assert.equal(f.toggleCount(), 1);
    await f.render(false);
    assert.equal(f.panel()?.getAttribute("aria-modal"), "true");
    assert.equal(f.panel()?.style.insetInlineStart, "200px");
    assert.equal(f.requests.length, 1);
    assert.equal(
      f.panel()?.querySelector('[aria-current="true"]')?.textContent,
      "Second fixture line",
    );
    await f.render(true);
    assert.equal(f.requests.length, 1);
    await React.act(async () => f.button("common.close").click());
    assert.equal(f.closeCount(), 1);
  } finally {
    await f.dispose();
  }
});

test("track changes abort stale requests and compact view covers unsynced and missing lyrics", async () => {
  const f = fixture();
  try {
    await f.render(true);
    f.setTrack("two");
    await f.render(true);
    assert.ok(f.requests[0].signal.aborted);
    await f.resolve(0, [{ at: 10, text: "Stale" }]);
    assert.equal(f.panel()?.dataset.state, "loading");
    assert.ok(!f.panel()?.textContent?.includes("Stale"));
    await f.resolve(1, [{ at: 0, text: "Unsynced fixture", unsynced: true }]);
    assert.equal(f.panel()?.querySelector("[data-plain]")?.textContent, "Unsynced fixture");
    assert.equal(f.panel()?.querySelector("ol button"), null);
    f.setTrack("three");
    await f.render(true);
    await f.resolve(2, null);
    assert.equal(f.panel()?.dataset.state, "missing");
    assert.match(f.panel()?.textContent ?? "", /No lyrics for this track/);
    await f.render(true, false);
    assert.equal(f.panel(), null);
  } finally {
    await f.dispose();
  }
});

test("lyrics split button opens compact directly and only opens karaoke through the arrow menu", async () => {
  const dom = new JSDOM("<div id='root'></div>", { pretendToBeVisual: true });
  const win = dom.window;
  const prior = {
    window: globalThis.window,
    document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const selected: string[] = [];
  const { MusicDockLyricsButton } = load(
    compile("src/components/music/music-dock-lyrics-button.tsx"),
    {
      react: React,
      "react/jsx-runtime": jsx,
      "@/components/icons/music-glyph": { MusicGlyph: () => null },
      "@/components/icons/music-icons": { ChevronUp: () => null },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/components/anchored-menu": {
        AnchoredMenu: ({
          open,
          children,
          anchorRef,
          align,
        }: {
          open: boolean;
          children: React.ReactNode;
          anchorRef: React.RefObject<HTMLElement | null>;
          align: string;
        }) => {
          if (open) {
            assert.equal(anchorRef.current?.getAttribute("role"), "group");
            assert.equal(align, "center");
          }
          return open ? children : null;
        },
      },
      "./music-dock-overflow.css": {},
    },
  );
  function Host() {
    const [mode, setMode] = React.useState<"karaoke" | "compact" | null>(null);
    const [open, setOpen] = React.useState(false);
    return React.createElement(MusicDockLyricsButton, {
      mode,
      menuOpen: open,
      onMenuOpenChange: setOpen,
      onSelect: (next: "karaoke" | "compact") => {
        selected.push(next);
        setMode(next);
        setOpen(false);
      },
    });
  }
  const root = createRoot(document.getElementById("root")!);
  const primary = () => document.querySelector<HTMLButtonElement>("[data-dock-lyrics]")!;
  const arrow = () => document.querySelector<HTMLButtonElement>("[data-dock-lyrics-menu]")!;
  try {
    await React.act(async () => root.render(React.createElement(Host)));
    await React.act(async () => primary().click());
    assert.deepEqual(selected, ["compact"]);
    assert.equal(primary().getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector('[role="menu"]'), null);
    await React.act(async () => arrow().click());
    assert.deepEqual(selected, ["compact"]);
    assert.equal(arrow().getAttribute("aria-expanded"), "true");
    const karaoke = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    assert.equal(karaoke.textContent, "Full-page lyrics");
    await React.act(async () => karaoke.click());
    assert.deepEqual(selected, ["compact", "karaoke"]);
    assert.equal(arrow().getAttribute("aria-expanded"), "false");
    assert.equal(document.querySelector('[role="menu"]'), null);
    assert.equal(primary().getAttribute("aria-pressed"), "false");
    await React.act(async () => arrow().click());
    await React.act(async () =>
      document
        .querySelector('[role="menuitem"]')!
        .dispatchEvent(
          new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(arrow().getAttribute("aria-expanded"), "false");
    assert.deepEqual(selected, ["compact", "karaoke"]);
  } finally {
    await React.act(async () => root.unmount());
    Object.assign(globalThis, prior);
    win.close();
  }
});
