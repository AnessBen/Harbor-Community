import assert from "node:assert/strict";
import test from "node:test";
import * as chrome from "../src/lib/player-chrome.ts";
import * as profiles from "../src/lib/player-chrome-profiles.ts";
import { t } from "../src/lib/i18n/index.ts";
import { quotaStorage, withStorage } from "./helpers/quota-storage.ts";

const { readPlayerChromeConfig, writePlayerChromeConfig } = chrome;
const STORE_CHARS = 5_242_880;
const TOO_LARGE =
  "Profile data is too large ({mb} MB). Remove unused custom icons or delete an old profile, then try again.";
const ICON_SLOTS = [
  "back",
  "volume",
  "seek-back",
  "seek-forward",
  "play-pause",
  "fullscreen",
  "pip",
];
const MORE_SLOTS = ["cast", "download", "dvr", "next-episode", "prev-episode", "audio-menu"];
const MORE_SLOTS_2 = ["subtitle-menu", "speed-menu"];

/** A distinct custom icon of about `chars` characters, as icon-upload stores it. */
const icon = (seed: number, chars: number) =>
  `data:image/png;base64,${String(seed)
    .padStart(4, "0")
    .repeat(chars / 4)}`;

function withIcons(slots: string[], chars: number): chrome.PlayerChromeConfig {
  const base = readPlayerChromeConfig("default");
  const customIcons = Object.fromEntries(slots.map((slot, i) => [slot, icon(i + 1, chars)]));
  return { ...base, customIcons };
}

test("a layout list of half the store saves while the store has room", () => {
  const storage = quotaStorage([], STORE_CHARS);
  withStorage(storage, () => {
    // Eight distinct icons of 330,000 characters: 2.64 million characters, half the store.
    const config = withIcons([...ICON_SLOTS, "cast"], 330_000);
    assert.deepEqual(writePlayerChromeConfig("default", config), { ok: true });
    const stored = storage.getItem(profiles.PROFILE_DB_KEY) ?? "";
    assert.ok(stored.length > STORE_CHARS * 0.4, String(stored.length));
  });
});

test("a list too big for the store is refused and names its size as a file would", () => {
  const storage = quotaStorage([], Number.MAX_SAFE_INTEGER);
  withStorage(storage, () => {
    const config = withIcons([...ICON_SLOTS, ...MORE_SLOTS, ...MORE_SLOTS_2], 330_000);
    const result = writePlayerChromeConfig("default", config);
    assert.equal(result.ok, false);
    const error = (result as { error: string }).error;
    const mb = /\(([\d.]+) MB\)/.exec(error)?.[1] ?? "";
    assert.equal(error, t(TOO_LARGE, { mb }));
    // 15 icons of 330,000 characters: 4.95 million characters, 4.72 MiB as a file.
    assert.ok(Number(mb) > 4.7 && Number(mb) < 5, mb);
    assert.equal(storage.getItem(profiles.PROFILE_DB_KEY), null);
  });
});

const { createProfile, listProfiles } = profiles;
// The upload cap is 256 KB, about 349,000 characters of base64.
const BIG_ICON = icon(7, 349_000);

test("a list of 14 distinct big icons still saves on an empty store", () => {
  const storage = quotaStorage([], STORE_CHARS);
  withStorage(storage, () => {
    // 4.62 million characters: under the 4.72 million limit, which 15 icons go past.
    const config = withIcons([...ICON_SLOTS, ...MORE_SLOTS, MORE_SLOTS_2[0]], 330_000);
    assert.deepEqual(writePlayerChromeConfig("default", config), { ok: true });
  });
});

test("seven copies of a layout with a big icon fit a store with room", () => {
  const storage = quotaStorage([], STORE_CHARS);
  withStorage(storage, () => {
    const config = { ...readPlayerChromeConfig("default"), customIcons: { back: BIG_ICON } };
    assert.deepEqual(writePlayerChromeConfig("default", config), { ok: true });
    for (let i = 2; i <= 7; i++)
      assert.equal(createProfile("default", `Copy ${i}`, config).ok, true);
    assert.equal(listProfiles("default").length, 7);
  });
});
