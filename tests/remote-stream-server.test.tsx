import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import ts from "typescript";

const SERVER = "http://192.168.1.73:11480";
const HASH = "0123456789abcdef0123456789abcdef01234567";

type NativeArgs = {
  url: string;
  method: string;
  body?: string;
  timeoutMs: number;
  allowLocalNetwork: boolean;
};
type Reply = { status: number; body: unknown };

const calls: NativeArgs[] = [];
let reply: (args: NativeArgs) => Reply = () => ({ status: 200, body: {} });

const dom = new JSDOM("<main id='root'></main>", { url: "http://localhost:1420/" });
Object.assign(dom.window, {
  __TAURI_INTERNALS__: {
    invoke: async (command: string, payload: { args: NativeArgs }) => {
      assert.equal(command, "harbor_fetch");
      calls.push(payload.args);
      const { status, body } = reply(payload.args);
      const text = JSON.stringify(body);
      return {
        status,
        ok: status < 400,
        body: Buffer.from(text).toString("base64"),
        contentType: "application/json",
      };
    },
  },
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  // The webview refuses a reply without CORS headers, which Harbor's own server never sends.
  fetch: async () => {
    throw new TypeError("Failed to fetch");
  },
});
localStorage.setItem("harbor.settings", JSON.stringify({ remoteStreamServerUrl: SERVER }));

const server = await import("../src/lib/stremio-server.ts");
const { createAndListFiles } = await import("../src/lib/torrent/stremio-stream.ts");
const { fetchEngineStats } = await import("../src/lib/torrent/engine-stats.ts");

test.beforeEach(() => {
  calls.length = 0;
  reply = () => ({ status: 200, body: {} });
});

test("a server on another machine is probed outside the webview", async () => {
  assert.equal(await server.probeStremioServer(true, SERVER), true);
  assert.equal(calls[0].url, `${SERVER}/settings`);
  assert.equal(calls[0].timeoutMs, 1500);
});

test("a server name that resolves to a link-local address is allowed", async () => {
  assert.equal(await server.probeStremioServer(true, "http://living-room.local:11470"), true);
  assert.equal(calls[0].allowLocalNetwork, true);
});

test("a server that answers with an error is not ready", async () => {
  reply = () => ({ status: 500, body: {} });
  assert.equal(await server.probeStremioServer(true, SERVER), false);
});

test("the server's file list is read outside the webview", async () => {
  reply = () => ({
    status: 200,
    body: { guessedFileIdx: 1, files: [{ idx: 1, path: "Show/Show.S01E02.mkv", length: 7 }] },
  });
  const created = await createAndListFiles(HASH, ["tracker:udp://t.example:80"], null, 15000);
  assert.equal(created?.guessedFileIdx, 1);
  assert.equal(created?.files[0].name, "Show.S01E02.mkv");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, `${SERVER}/${HASH}/create`);
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}").torrent, { infoHash: HASH });
});

test("stats come from the server and a server without them is not down", async () => {
  const stream = `${SERVER}/${HASH}/1`;
  reply = () => ({ status: 200, body: { peers: 4, downloaded: 900 } });
  const known = await fetchEngineStats(HASH, 1, null, undefined, stream);
  assert.equal(known.kind === "ok" && known.stats.peers, 4);

  reply = () => ({ status: 404, body: {} });
  assert.equal((await fetchEngineStats(HASH, 1, null, undefined, stream)).kind, "empty");

  reply = () => ({ status: 503, body: {} });
  assert.equal((await fetchEngineStats(HASH, 1, null, undefined, stream)).kind, "down");
});

test("the settings page shows a reachable server as connected", async () => {
  const code = ts.transpileModule(
    readFileSync("src/views/settings/player-panel/remote-server-section.tsx", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const stub = () => null;
  const box = ({ label, children }: { label?: React.ReactNode; children?: React.ReactNode }) =>
    React.createElement("div", null, label, children);
  const t = (key: string) => key;
  const modules: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsx,
    "../icons": { Check: stub, Loader2: stub, Wifi: stub, X: stub },
    "@/lib/settings": {
      useSettings: () => ({
        settings: { remoteStreamServerUrl: SERVER, remoteStreamServerStrict: false },
        update() {},
      }),
    },
    "@/lib/i18n": { t, useT: () => t },
    "@/lib/stremio-server": server,
    "../shared": { Section: box, ToggleRow: stub },
    "../kit": { ROW_ACTION: "", ROW_DESC: "", SettingGroup: box, SettingRow: box },
    "./choice": { BADGE_BASE: "" },
  };
  const exports: Record<string, React.ComponentType> = {};
  new Function("require", "exports", code)((path: string) => {
    if (!(path in modules)) throw new Error(`Unexpected import: ${path}`);
    return modules[path];
  }, exports);

  const host = document.getElementById("root")!;
  const root = createRoot(host);
  await React.act(async () => {
    root.render(React.createElement(exports.RemoteServerSection));
  });
  await React.act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
  assert.ok(host.textContent?.includes("Connected"), host.textContent ?? "");
  assert.equal(calls[0].url, `${SERVER}/settings`);
  await React.act(async () => root.unmount());
});
