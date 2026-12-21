import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";
import * as back from "../src/views/big-picture/bp-back.ts";

for (const webgl of [false, true])
  test(`player Back unwinds a dialog, its panel and the controls before leaving playback (${webgl ? "WebGL" : "DOM"})`, (t) => {
    const actions = [];
    let phase = "up";
    let keyboard;
    const attrs = new Set();
    const documentElement = {
      toggleAttribute: (name, show) => (show ? attrs.add(name) : attrs.delete(name)),
      removeAttribute: (name) => attrs.delete(name),
    };
    const jsx = (_, props) => props;
    const hook = hookHarness(
      "src/views/big-picture/player/bp-player-shell.tsx",
      "BpPlayerShell",
      {
        "react/jsx-runtime": { jsx, jsxs: jsx },
        "react-dom": { createPortal: (body) => body },
        "../../home/scene-home": { sceneHomeEnabled: () => webgl, supportsSceneTheme: () => true },
        "@/lib/settings": { useSettings: () => ({ settings: {} }) },
        "@/lib/view": {
          useView: () => ({ exitPlayback: () => assert.fail("confirmation was bypassed") }),
        },
        "@/lib/player/controls-inset": { useReportPlayerControlsInset() {} },
        "../bp-back": back,
        "../bp-hint-bar": {},
        "../bp-i18n": { useBpT: () => (s) => s },
        "../bp-safe-area": { bpOverscan: () => 0 },
        "../bp-tokens": { ensureBigPictureTokens() {} },
        "../use-bp-focus": {
          useBpFocusRoot: ({ onBack }) => {
            keyboard = onBack;
          },
        },
        "./bp-player-context": {},
        "./bp-player-controls": {},
        "./bp-player-identity": {},
        "./bp-player-key": {},
        "./bp-player-rail": {},
        "./bp-player-scrub": {},
        "./bp-player-slots": {
          collectBpPlayerSlots: () => [],
          bpSlotsIn: () => [],
          bpPanelSlot: (_, id) => (id ? { id, shellNav: true } : null),
        },
        "./use-bp-playback": {
          useBpPlayback: (_src, tick) => {
            assert.equal(tick, false);
            return { playing: true };
          },
        },
        "./use-bp-player-chrome": {
          useBpPlayerChrome: ({ retain }) => {
            assert.equal(retain, webgl);
            return {
              phase,
              mounted: false,
              wakeChrome() {},
              hideChrome() {
                phase = "down";
                actions.push("hide");
              },
            };
          },
        },
        "./use-bp-player-keys": { useBpPlayerIdleKeys() {} },
      },
      { document: { body: {}, documentElement }, HTMLElement: class {} },
    );
    t.after(() => hook.unmount());
    const render = () =>
      hook.render({
        ownsVisibility: webgl,
        src: { meta: { id: "title" } },
        onExit: () => actions.push("leave"),
      }).value;
    render().openPanel("processor");
    assert.equal(attrs.has("data-player-chrome-visible"), webgl);
    const pop = back.pushBpBack(() => {
      actions.push("dialog");
      return true;
    });
    t.after(pop);
    assert.equal(render().panel, "processor");
    keyboard();
    assert.deepEqual(actions, ["dialog"]);
    pop();
    assert.equal(back.runBpBack(), true);
    assert.equal(render().panel, null);
    assert.deepEqual(actions, ["dialog"]);
    keyboard();
    assert.deepEqual(actions, ["dialog", "hide"]);
    render();
    assert.equal(attrs.has("data-player-chrome-visible"), false);
    assert.equal(back.runBpBack(), true);
    assert.deepEqual(actions, ["dialog", "hide", "leave"]);
    hook.unmount();
    assert.equal(back.runBpBack(), false);
  });
