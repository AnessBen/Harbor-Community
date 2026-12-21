// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { downloadPlayerSrc } from "../src/lib/download/player-src.ts";
import { localPlayerSrc } from "../src/lib/local-library/player-src.ts";
import {
  subtitleStreamDescriptor,
  subtitleStreamFilename,
} from "../src/lib/subtitles/provider-label.ts";

test("local and downloaded playback carry the exact filename into subtitle search", () => {
  const local = localPlayerSrc({
    id: "local-1",
    path: "D:\\Shows\\Show.S01E03.BluRay.mkv",
    filename: "Show.S01E03.BluRay.mkv",
    title: "Show",
    year: 2025,
    type: "show",
    season: 1,
    episode: 3,
    subtitlePaths: ["D:\\Shows\\Show.S01E03.BluRay.ar.srt"],
    addedAt: 1,
  });
  assert.equal(subtitleStreamDescriptor(local.streamRef), "Show.S01E03.BluRay.mkv");
  assert.deepEqual(local.subtitles, [
    {
      url: "D:\\Shows\\Show.S01E03.BluRay.ar.srt",
      lang: "ar",
      trustedSource: true,
    },
  ]);

  const downloaded = downloadPlayerSrc(
    { id: "tt1234567", type: "series", name: "Show" },
    { season: 1, episode: 3 },
    {
      id: "download-1",
      path: "D:\\Downloads\\Show.S01E03.WEB-DL.mkv",
      title: "Show",
      status: "done",
      startedAt: 1,
    },
  );
  assert.equal(subtitleStreamDescriptor(downloaded.streamRef), "Show.S01E03.WEB-DL.mkv");
});

test("subtitle providers get the playing file's real name, never one built from stream labels", () => {
  const labels = {
    title: "Show S01E02",
    parsedTitle: "Show",
    source: "WEB-DL",
    resolution: "1080p",
    releaseGroup: "GROUP",
  };
  const opaque = "https://addon.example.test/play/abc";
  assert.equal(subtitleStreamFilename({ url: opaque, streamRef: labels }), undefined);
  assert.ok(subtitleStreamDescriptor(labels), "the labels still describe the release locally");
  assert.equal(
    subtitleStreamFilename({
      url: opaque,
      streamRef: { ...labels, resolvedFilename: " Show.S01E02.1080p.WEB-DL-GROUP.mkv " },
    }),
    "Show.S01E02.1080p.WEB-DL-GROUP.mkv",
  );
  assert.equal(
    subtitleStreamFilename({
      url: "https://cdn.example.test/files/Show.S01E02.1080p.WEB-DL-GROUP.mkv?token=1",
      streamRef: labels,
    }),
    "Show.S01E02.1080p.WEB-DL-GROUP.mkv",
  );
  assert.equal(
    subtitleStreamFilename({
      url: "http://127.0.0.1:41000/stream/7",
      historyUrl: "https://cdn.example.test/Show%20S01E02%201080p.mkv",
    }),
    "Show S01E02 1080p.mkv",
  );
  assert.equal(
    subtitleStreamFilename({ url: "https://cdn.example.test/hls/master.m3u8", streamRef: labels }),
    undefined,
  );
  assert.equal(subtitleStreamFilename({ url: "D:\\Shows\\Show.S01E03.mkv" }), "Show.S01E03.mkv");
  assert.equal(
    subtitleStreamFilename({
      url: "http://127.0.0.1:11470/abc/3",
      streamRef: { resolvedFilename: "Show Season 1/Show.S01E03.mkv" },
    }),
    "Show.S01E03.mkv",
  );
});

test("debrid playback retains the resolver-selected episode filename", () => {
  const picker = readFileSync(
    new URL("../src/views/play-picker/use-pick-handler.ts", import.meta.url),
    "utf8",
  );
  const episodePanel = readFileSync(
    new URL("../src/components/player/episode-panel/index.tsx", import.meta.url),
    "utf8",
  );
  const streamSwitcher = readFileSync(
    new URL("../src/views/player/hooks/use-stream-switcher.ts", import.meta.url),
    "utf8",
  );

  assert.match(picker, /resolvedFilename:\s*[\s\S]{0,100}r\.data\.filename/);
  assert.match(episodePanel, /resolvedFilename:\s*[\s\S]{0,100}r\.data\.filename/);
  assert.match(streamSwitcher, /resolvedFilename:\s*[\s\S]{0,100}r\.data\.filename/);
  assert.match(streamSwitcher, /fileIdx:\s*r\.data\.fileIdx\s*\?\?\s*stream\.fileIdx/);
});

test("URL hints expose only a decoded video basename", () => {
  const name = (part: string) => subtitleStreamFilename({ url: "https://cdn.test/" + part });
  assert.equal(name("private%2Faccount%2FShow.mkv"), "Show.mkv");
  assert.equal(name("private%5CShow.mkv%3Ftoken=secret.mkv"), "Show.mkv");
  assert.equal(name("Show.mp4%23private.mkv"), "Show.mp4");
  assert.equal(name("https%3A%2F%2Fprivate.test%2FShow.mkv"), undefined);
  assert.equal(name("private%252FShow.mkv"), undefined);
  assert.equal(name("broken%ZZ.mkv"), undefined);
});
