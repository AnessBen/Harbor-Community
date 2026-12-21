import assert from "node:assert/strict";
import test from "node:test";
import { searchOpenSubtitlesV3 } from "../src/lib/subtitles/providers/opensubtitles-v3.ts";
import { searchAddons } from "../src/lib/subtitles/providers/addons.ts";
import type { Addon } from "../src/lib/addons.ts";

// The fields of one row of a live opensubtitles-v3.strem.io reply (tt0133093, December 2026).
const liveRow = {
  id: "3372882",
  url: "https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/1951976249",
  SubEncoding: "CP1252",
  lang: "eng",
  m: "i",
  g: "6",
  subtitleFileName: "The.Matrix.1999.720p.HDDVD.DTS.x264-ESiR.ENG.srt",
  movieReleaseName: "720p.HDDVD.DTS.x264-ESiR",
  releaseGroup: "ESiR",
  releaseFormat: "HD-DVD",
  fpsMilli: 23976,
  season: 0,
  episode: 0,
};

// safeFetch reads the page's host to decide on its web proxy; a desktop page has none.
Object.assign(globalThis, { window: { location: { hostname: "tauri.localhost" } } });

function reply(urls: string[]) {
  return (url: string) => {
    urls.push(url);
    return Promise.resolve(Response.json({ subtitles: [liveRow] }));
  };
}

test("an OpenSubtitles row reads its file name as the release and its frame rate", async (t) => {
  t.mock.method(globalThis, "fetch", reply([]));
  const [row] = await searchOpenSubtitlesV3({ imdbId: "tt0133093" });
  assert.equal(row.release, liveRow.subtitleFileName, "not the one-letter match marker");
  assert.equal(row.fps, 23.976);
});

test("an addon row that carries the same fields reads them too", async (t) => {
  t.mock.method(globalThis, "fetch", reply([]));
  const addon = {
    transportUrl: "https://os.example.test/manifest.json",
    manifest: { id: "os", name: "OS", resources: ["subtitles"], types: ["movie"] },
  } as Addon;
  const [row] = await searchAddons([addon], { imdbId: "tt0133093" }, 8_000);
  assert.equal(row.release, liveRow.subtitleFileName);
  assert.equal(row.fps, 23.976);
});
