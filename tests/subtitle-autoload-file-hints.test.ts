import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as audioChoice from "../src/lib/player/audio-choice";
import * as playbackHistory from "../src/lib/playback-history";
import * as continuation from "../src/lib/player/continue-playback";
import * as subtitleChoice from "../src/lib/player/subtitle-choice";
import * as trackPreferences from "../src/lib/player/track-preferences";
import * as audioLanguage from "../src/lib/player/audio-language";
import * as language from "../src/lib/subtitles/language";
import * as providerLabel from "../src/lib/subtitles/provider-label";
import * as autoloadRun from "../src/lib/subtitles/autoload-run";
import { initialPlayerSnapshot } from "../src/lib/player/bridge";
import type { SubtitleContentContext } from "../src/components/player/subtitle-menu/subtitle-context-store";
import type { SubFetchParams } from "../src/lib/subtitles/fetch-into-player";
import type { PlayerSrc } from "../src/lib/view";

type Fixture = {
  contexts: Array<SubtitleContentContext | null>;
  fetches: SubFetchParams[];
  hashes: unknown[];
  render: (src: PlayerSrc, firstFrameReady?: boolean) => Promise<void>;
  dispose: () => Promise<void>;
};

async function fixture(options: {
  movieHash?: { hash: string; size: number } | null;
  addons?: Array<{ transportUrl: string; manifest: { id: string; name: string } }>;
}): Promise<Fixture> {
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const contexts: Array<SubtitleContentContext | null> = [];
  const fetches: SubFetchParams[] = [];
  const hashes: unknown[] = [];
  const bridgeRef = {
    current: {
      setAudioTrack() {},
      setAudioNormalize() {},
      setAudioProfile() {},
      setAudioDevice() {},
      setSubDelay() {},
      setSubtitleTrack() {},
      addSubtitle: async () => true,
    },
  };
  const dependencies: Record<string, unknown> = {
    react: React,
    "@tauri-apps/api/core": {
      invoke: async (command: string, args: unknown) => {
        if (command !== "compute_moviehash")
          throw new Error(`Unexpected native request ${command}`);
        hashes.push(args);
        return options.movieHash ?? null;
      },
    },
    "@/lib/subtitles/language": language,
    "@/lib/subtitles/fetch-into-player": {
      fetchSubtitlesIntoPlayer: async (params: SubFetchParams) => {
        fetches.push(params);
        return { added: 0, found: 0, hints: {}, selected: null, generated: [] };
      },
      streamHintsOf: () => ({}),
    },
    "@/lib/subtitles/provider-label": providerLabel,
    "@/components/player/subtitle-menu/subtitle-search-store": { publishSubtitleSearch() {} },
    "@/components/player/subtitle-menu/subtitle-context-store": {
      publishSubtitleContext: (ctx: SubtitleContentContext | null) => contexts.push(ctx),
    },
    "@/lib/player-prefs": { readPlayerPrefs: () => null },
    "@/lib/playback-history": {
      ...playbackHistory,
      readActualPlaybackFor: () => null,
    },
    "@/lib/player/audio-choice": audioChoice,
    "@/lib/player/continue-playback": continuation,
    "@/lib/player/subtitle-choice": subtitleChoice,
    "@/components/lists/list-toast": { emitListToast() {} },
    "@/lib/i18n": { t: (message: string) => message },
    "@/lib/player/mpv-properties": {},
    "@/lib/player/subtitle-delay-scope": { initialDelayForSelectedTrack: () => 0 },
    "@/lib/player/track-preferences": trackPreferences,
    "@/lib/player/audio-language": audioLanguage,
    "@/lib/providers/original-language": { resolveOriginalLanguage: async () => "" },
    "@/lib/providers/tmdb": {},
    "@/lib/subtitles/addon-source": { gatherSubtitleAddons: async () => options.addons ?? [] },
    "@/lib/streams/stream-ids": { buildStreamIds: () => ["tt100"] },
    "@/lib/subtitles/autoload": {
      canStartSubtitleAutoload: (input: { imdbId?: string | null; mediaReady: boolean }) =>
        !!input.imdbId && input.mediaReady,
      subtitleSearchImdbId: (id: string | null, verified: boolean) =>
        verified && id ? id : undefined,
    },
    "@/lib/subtitles/local-subtitle-autoload": {
      localSubtitleTakesPrecedence: () => false,
      matchesLocalPath: () => false,
    },
    "./use-local-subtitle-autoload": { useLocalSubtitleAutoload: () => ({ current: null }) },
    "@/lib/subtitles/autoload-run": autoloadRun,
    "@/lib/subtitles/anime-numbering": { resolveAnimeSearchCoords: async () => null },
    "@/lib/subtitles/track-selection": {
      desiredSubtitleIsEmbedded: () => false,
      subtitleAutoSelectionSignature: () => "empty",
    },
    "@/lib/subtitles/added-subs": { markAddedSub() {} },
    "@/lib/player/imported-subs": {},
    "@/lib/subtitles/provider-auth": {},
    "@/lib/subtitles/subtitle-memory": {
      readRememberedSub: () => null,
      subtitleMediaKey: () => "fixture",
      rememberedSubAppliesToStream: () => false,
    },
  };
  const source = readFileSync(
    new URL("../src/views/player/hooks/use-track-autoload.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.ok(id in dependencies, `Unexpected module ${id}`);
    return dependencies[id];
  }, exports);
  const settings = {
    preferredAudioLangs: [],
    preferredSubLangs: ["English"],
    trackBlockWords: [],
    subProvidersEnabled: {},
    audioNormalize: false,
    audioProfile: "off",
  };
  function Hook({ src, firstFrameReady }: { src: PlayerSrc; firstFrameReady: boolean }) {
    exports.useTrackAutoload({
      bridgeRef,
      bridgeKey: "mpv",
      bridgeReady: true,
      src,
      settings,
      engine: "mpv",
      authKey: null,
      snap: { ...initialPlayerSnapshot(), status: "playing", durationSec: 600, firstFrameReady },
    });
    return null;
  }
  const root = createRoot(document.getElementById("root")!);
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return {
    contexts,
    fetches,
    hashes,
    render: async (src, firstFrameReady = false) => {
      await React.act(async () => {
        root.render(React.createElement(Hook, { src, firstFrameReady }));
        await flush();
      });
      await React.act(async () => flush());
    },
    dispose: async () => {
      await React.act(async () => root.unmount());
      dom.window.close();
    },
  };
}

const labels = {
  title: "Movie 2024",
  parsedTitle: "Movie",
  source: "WEB-DL",
  resolution: "1080p",
  releaseGroup: "GROUP",
};

function movie(
  streamRef: PlayerSrc["streamRef"],
  url = "https://addon.test/play/opaque",
): PlayerSrc {
  return {
    url,
    title: "Movie",
    meta: { id: "tt100", type: "movie", name: "Movie" } as PlayerSrc["meta"],
    streamRef,
  };
}

test("the manual search gets the file's real name and keeps the labels only for ranking", async () => {
  const f = await fixture({});
  try {
    await f.render(movie(labels));
    await f.render(movie(labels), true);
    const published = f.contexts.filter((ctx): ctx is SubtitleContentContext => ctx != null);
    assert.ok(
      published.some((ctx) => ctx.searchEpisode === undefined && "searchSeason" in ctx),
      "the search stage published its context too",
    );
    for (const ctx of published) {
      assert.equal(ctx.filename, null, "labels are not a file name");
      assert.equal(ctx.release, providerLabel.subtitleStreamDescriptor(labels));
    }
  } finally {
    await f.dispose();
  }
});
