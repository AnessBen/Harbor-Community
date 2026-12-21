import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as contextStore from "../src/components/player/subtitle-menu/subtitle-context-store";
import * as searchQuery from "../src/lib/subtitles/search-query";
import * as language from "../src/lib/subtitles/language";
import * as providerLabel from "../src/lib/subtitles/provider-label";
import * as searchCache from "../src/lib/subtitles/search-cache";
import type { SearchOptions } from "../src/lib/subtitles/search";
import type { SubResult, SubSearchQuery } from "../src/lib/subtitles/types";

type Call = {
  query: SubSearchQuery;
  opts: SearchOptions;
  resolve: (rows: SubResult[]) => void;
};

const settings = {
  subProvidersEnabled: {},
  preferredSubLangs: ["English"],
  wyzieApiKey: "",
  subdlApiKey: "",
  subsourceApiKey: "",
};

function row(id: string): SubResult {
  return { id, url: `https://subs.test/${id}.srt`, lang: "en", source: "addon", title: "Addon" };
}

async function panel() {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const calls: Call[] = [];
  const none = () => null;
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "lucide-react": { Loader2: none, Search: none, SlidersHorizontal: none, X: none },
    "@/lib/subtitles/search-query": searchQuery,
    "@/lib/auth": { useAuth: () => ({ authKey: null }) },
    "@/lib/subtitles/addon-source": { gatherSubtitleAddons: async () => [] },
    "@/lib/subtitles/language": language,
    "@/components/hover-tooltip": { HoverTooltip: (p: { children: unknown }) => p.children },
    "@/lib/subtitles/search": {
      MANUAL_SUBTITLE_TIMEOUTS: { timeoutMs: 8_000, addonTimeoutMs: 16_000 },
      searchSubtitles: (query: SubSearchQuery, opts: SearchOptions) =>
        new Promise<SubResult[]>((resolve) => calls.push({ query, opts, resolve })),
    },
    "@/lib/subtitles/provider-label": providerLabel,
    "@/lib/subtitles/title-search": {
      bestCandidate: () => null,
      parseTitleQuery: () => ({ title: "" }),
      searchTitleCandidates: async () => [],
    },
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "@/lib/i18n": { useT: () => (message: string) => message },
    "./subtitle-context-store": contextStore,
    "./utils": { isVeryNewRelease: () => false },
    "./search-results": {
      FilterChip: none,
      LangGroup: ({ items }: { items: SubResult[] }) =>
        React.createElement(
          "ul",
          null,
          items.map((r) => React.createElement("li", { key: r.url, "data-id": r.id })),
        ),
    },
    "@/lib/subtitles/search-cache": searchCache,
    "./title-suggest": { TargetBar: none, TitleSuggestDropdown: none },
  };
  const source = readFileSync(
    new URL("../src/components/player/subtitle-menu/search-section.tsx", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.ok(id in dependencies, `Unexpected module ${id}`);
    return dependencies[id];
  }, exports);
  const root = createRoot(document.getElementById("root")!);
  const flush = async () => {
    await React.act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  };
  await React.act(async () => {
    root.render(
      React.createElement(exports.SearchSection, {
        metaImdbId: "tt100",
        metaTitle: "Movie",
        onAddSubtitle: async () => true,
      }),
    );
  });
  await flush();
  return {
    calls,
    flush,
    shown: () => [...document.querySelectorAll("li")].map((li) => li.getAttribute("data-id")),
    dispose: async () => {
      await React.act(async () => root.unmount());
      contextStore.publishSubtitleContext(null);
      dom.window.close();
    },
  };
}

const playing = {
  candidateIds: ["tt100"],
  stremioId: "tt100",
  filename: "Movie.2024.1080p.WEB-DL-GROUP.mkv",
  videoHash: null,
  videoSize: null,
};

test("the open search panel keeps its rows while it searches again with the file's hash", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    assert.equal(p.calls.length, 1);
    p.calls[0].resolve([row("a"), row("b")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["a", "b"]);

    await React.act(async () => {
      contextStore.publishSubtitleContext({
        ...playing,
        videoHash: "0123456789abcdef",
        videoSize: 700_000_000,
      });
    });
    await p.flush();
    assert.equal(p.calls.length, 2, "the hash starts another search");
    assert.equal(p.calls[1].query.videoHash, "0123456789abcdef");
    assert.deepEqual(p.shown(), ["a", "b"], "the rows stay while it runs");
    await React.act(async () => p.calls[1].opts.onPartial?.([row("c")], 1));
    await p.flush();
    assert.deepEqual(p.shown(), ["a", "b"], "a partial answer doesn't reshuffle them");
    assert.match(
      document.body.textContent ?? "",
      /Still searching/,
      "it still says it is searching",
    );

    p.calls[1].resolve([row("c"), row("a"), row("b")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["c", "a", "b"]);
  } finally {
    await p.dispose();
  }
});

test("a search for another title still starts from an empty list", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await React.act(async () => {
      contextStore.publishSubtitleContext({
        ...playing,
        candidateIds: ["tt200"],
        stremioId: "tt200",
      });
    });
    await p.flush();
    assert.equal(p.calls.length, 2);
    assert.deepEqual(p.shown(), [], "rows of what played before are gone");
  } finally {
    await p.dispose();
  }
});
