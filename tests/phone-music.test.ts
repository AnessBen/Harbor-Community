import assert from "node:assert/strict";
import test from "node:test";
import { musicEmbed } from "../src/lib/music/phone-sources.ts";

test("music embeds only forward the provider media id", () => {
  const id = "1234567890123456789012";
  assert.equal(
    musicEmbed("Spotify", "https://open.spotify.com/intl-de/track/" + id + "?si=ignored"),
    "https://open.spotify.com/embed/track/" + id,
  );
  for (const input of [
    "https://music.youtube.com/watch?v=abcdefghijk&si=ignored",
    "https://youtu.be/abcdefghijk",
  ]) {
    assert.equal(musicEmbed("YouTube Music", input), "https://www.youtube.com/embed/abcdefghijk");
  }
  assert.equal(
    musicEmbed("YouTube Music", "https://music.youtube.com/playlist?list=PL123"),
    "https://www.youtube.com/embed/videoseries?list=PL123",
  );
});
test("music embeds reject other origins and malformed media ids", () => {
  for (const input of [
    "https://open.spotify.com.example.com/track/1234567890123456789012",
    "javascript:alert(1)",
    "https://music.youtube.com/watch?v=abcdefghijk%26",
    "https://youtu.be/abcdefghijk/other",
    "http://youtu.be/abcdefghijk",
  ]) {
    assert.equal(musicEmbed("Spotify", input), null);
    assert.equal(musicEmbed("YouTube Music", input), null);
  }
});
