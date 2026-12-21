import assert from "node:assert/strict";
import test from "node:test";
import { playbackFileHints, subtitleFileQuery } from "../src/lib/subtitles/file-hints.ts";
import { playingSubtitleQuery } from "../src/components/player/subtitle-menu/subtitle-context-store.ts";

const hash = "8e245d9679d31e12";

test("a picked source keeps the addon's file hash and the played file's exact size", () => {
  assert.deepEqual(
    playbackFileHints(
      { behaviorHints: { videoHash: hash, videoSize: 652_174_912 } },
      {
        filesize: 652_174_912,
      },
    ),
    { videoHash: hash, videoSize: 652_174_912 },
  );
  assert.deepEqual(
    playbackFileHints({}, { fileIdentity: { infoHash: "a".repeat(40), sizeBytes: 1_234_567 } }),
    { videoHash: null, videoSize: 1_234_567 },
    "the resolver's own file listing gives the exact size",
  );
  assert.deepEqual(
    playbackFileHints({ behaviorHints: { videoHash: hash, videoSize: 652_174_912 } }, {}),
    { videoHash: hash, videoSize: 652_174_912 },
  );
});

test("an addon hash that names another file, or no hash at all, is not sent", () => {
  assert.deepEqual(
    playbackFileHints(
      { behaviorHints: { videoHash: hash, videoSize: 652_174_912 } },
      {
        filesize: 700_000_000,
      },
    ),
    { videoHash: null, videoSize: 700_000_000 },
    "the resolver played a different file than the addon described",
  );
  for (const videoHash of ["", "not-a-hash", "8e245d9679d31e1", "8e245d9679d31e12ff"]) {
    const hints = { videoHash, videoSize: 652_174_912 };
    assert.equal(playbackFileHints({ behaviorHints: hints }, {}).videoHash, null);
  }
  assert.equal(
    playbackFileHints({ behaviorHints: { videoHash: hash } }, { filesize: 652_174_912 }).videoHash,
    null,
    "a hash without the size it was taken from can't be checked against the played file",
  );
  for (const videoSize of [0, -5, 1.5, Number.NaN]) {
    assert.equal(playbackFileHints({ behaviorHints: { videoSize } }, {}).videoSize, null);
  }
});

test("a computed hash goes out with its own size, otherwise the source's details do", () => {
  const source = { videoHash: hash, videoSize: 652_174_912 };
  assert.deepEqual(subtitleFileQuery(source), source);
  assert.deepEqual(
    subtitleFileQuery(source, { videoHash: "0123456789abcdef", videoSize: 700_000_000 }),
    { videoHash: "0123456789abcdef", videoSize: 700_000_000 },
  );
  assert.deepEqual(
    subtitleFileQuery(source, {}),
    source,
    "a failed computation keeps the source's",
  );
  assert.deepEqual(subtitleFileQuery(null), { videoHash: undefined, videoSize: undefined });
});

test("manual searches send what the player published about the playing file", () => {
  assert.deepEqual(
    playingSubtitleQuery({
      candidateIds: ["tt100"],
      stremioId: "tt100",
      filename: "Movie.2024.1080p.WEB-DL-GROUP.mkv",
      release: "Movie 2024 WEB-DL 1080p GROUP",
      videoHash: hash,
      videoSize: 652_174_912,
    }),
    {
      candidateIds: ["tt100"],
      stremioId: "tt100",
      filename: "Movie.2024.1080p.WEB-DL-GROUP.mkv",
      videoHash: hash,
      videoSize: 652_174_912,
    },
  );
  assert.deepEqual(playingSubtitleQuery({ candidateIds: [], stremioId: null, filename: null }), {
    candidateIds: [],
    stremioId: undefined,
    filename: undefined,
    videoHash: undefined,
    videoSize: undefined,
  });
  assert.deepEqual(playingSubtitleQuery(null), {});
});

test("equal sizes cannot preserve the hash of a different torrent file", () => {
  const stream = {
    fileIdx: 0,
    behaviorHints: { filename: "Season/One.mkv", videoHash: hash, videoSize: 1234 },
  };
  for (const fileIdentity of [{ fileIdx: 1 }, { torrentPath: "Season/Two.mkv" }]) {
    assert.deepEqual(playbackFileHints(stream, { filesize: 1234, fileIdentity }), {
      videoHash: null,
      videoSize: 1234,
    });
  }
  assert.equal(playbackFileHints(stream, { fileIdx: 1, filesize: 1234 }).videoHash, null);
  assert.equal(playbackFileHints(stream, { fileIdx: 0, filesize: 1234 }).videoHash, hash);
});
