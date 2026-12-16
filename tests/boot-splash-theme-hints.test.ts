import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

// The settings provider applies the saved theme; the theme editor and Theme Studio call applyTheme
// with drafts while you preview. Only the saved theme may reach the next launch.
const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
for (const [name, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { DEFAULT_THEME, applyTheme, resolveTokens } = await import("../src/lib/theme.ts");
const { BOOT_HINTS_KEY, readBootHints, updateBootHints } =
  await import("../src/lib/boot-splash/hints.ts");
const { SettingsProvider, useSettings } = await import("../src/lib/settings.tsx");

type Preset = typeof DEFAULT_THEME.preset;

test("a theme preview leaves the boot hints alone", () => {
  localStorage.removeItem(BOOT_HINTS_KEY);
  const saved = { uiScale: 1.25, bigPicture: false, canvas: "#2e3440", ink: "#eceff4" };
  updateBootHints(saved);
  applyTheme({ ...DEFAULT_THEME, preset: "kawaii" as Preset });
  assert.deepEqual(readBootHints(), saved);
});

test("the saved theme writes its canvas and ink and keeps the other hints", async () => {
  localStorage.removeItem(BOOT_HINTS_KEY);
  updateBootHints({ uiScale: 1.25, bigPicture: false });
  let api: ReturnType<typeof useSettings> | null = null;
  const Probe = () => {
    api = useSettings();
    return null;
  };
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(createElement(SettingsProvider, null, createElement(Probe))));
  const tokens = resolveTokens(api!.settings.theme);
  assert.deepEqual(readBootHints(), {
    uiScale: 1.25,
    bigPicture: false,
    canvas: tokens["--color-canvas"],
    ink: tokens["--color-ink"],
  });

  await act(async () => api!.update({ theme: { ...api!.settings.theme, preset: "nord" } }));
  assert.deepEqual(readBootHints(), {
    uiScale: 1.25,
    bigPicture: false,
    canvas: "#2e3440",
    ink: "#eceff4",
  });
  await act(async () =>
    api!.update({ theme: { ...api!.settings.theme, preset: "kawaii" as Preset } }),
  );
  const { canvas, ink } = readBootHints();
  assert.deepEqual({ canvas, ink }, { canvas: "#fdefe0", ink: "#7d5c4e" });
  await act(async () => root.unmount());
});
