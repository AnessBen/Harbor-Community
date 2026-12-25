import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { startSyncServer } from "./account-sync-server.mjs";

type Device = { run: (code: string) => Promise<any>; sync: () => Promise<any>; kill: () => void };
let server: Awaited<ReturnType<typeof startSyncServer>>;
const children = new Set<ChildProcess>();

before(async () => {
  server = await startSyncServer();
});
after(() => {
  for (const child of children) child.kill();
  server.close();
});

async function device(platform: string, id: string, name = "Sam", storage = ""): Promise<Device> {
  const child = fork(
    fileURLToPath(new URL("./account-sync-device.ts", import.meta.url)),
    [server.url, platform, id.padEnd(32, "0"), name],
    {
      env: { ...process.env, HARBOR_TEST_STORAGE: storage },
      execArgv: [
        "--import",
        "./scripts/node-test-environment.mjs",
        "--experimental-loader",
        "./scripts/node-test-loader.mjs",
        "--no-warnings",
      ],
    },
  );
  children.add(child);
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let seq = 0;
  await new Promise<void>((resolve, reject) => {
    child.once("exit", (code) => reject(new Error(`device ${id} exited with ${code}`)));
    child.on("message", (msg: any) => {
      if (msg.ready) return resolve();
      const call = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) call?.reject(new Error(msg.error));
      else call?.resolve(msg.value);
    });
  });
  const run = (code: string) =>
    new Promise<any>((resolve, reject) => {
      seq += 1;
      waiting.set(seq, { resolve, reject });
      child.send({ id: seq, code });
    });
  return {
    run,
    sync: async () => {
      const out = await run("sync()");
      assert.equal(out.ok, true, JSON.stringify(out));
      return out;
    },
    kill: () => child.kill(),
  };
}

async function household(account: string, ...platforms: string[]): Promise<Device[]> {
  const devices = await Promise.all(platforms.map((p, i) => device(p, `${account}${i}`)));
  for (const d of devices) await d.run(`signIn(${JSON.stringify(account)})`);
  return devices;
}

test("shared settings reach every platform and platform settings stay on theirs", async () => {
  const [pc, laptop, phone, tv] = await household("a", "desktop", "desktop", "phone", "tv");
  await pc.run(
    `set({ hideSpoilers: true, uiScale: 1.25, tmdbKey: "SECRETKEY123", audioDevice: "speakers" })`,
  );
  await tv.run(`set({ uiScale: 2 })`);
  for (const d of [pc, tv, phone, laptop]) await d.sync();
  const pick =
    "({ s: settings.hideSpoilers, u: settings.uiScale, k: settings.tmdbKey, a: settings.audioDevice })";
  assert.deepEqual(await laptop.run(pick), { s: true, u: 1.25, k: "", a: "" });
  assert.deepEqual(await phone.run(pick), { s: true, u: 1, k: "", a: "" });
  assert.deepEqual(await tv.run(pick), { s: true, u: 2, k: "", a: "" });
  assert.ok(!server.requests.some((r: any) => r.body.includes("SECRETKEY123")));
});

test("two devices changing different settings at once both keep their change", async () => {
  const [pc, laptop] = await household("b", "desktop", "desktop");
  await pc.sync();
  await laptop.sync();
  await pc.run("set({ uiScale: 1.5 })");
  await laptop.run("set({ posterRadius: 3 })");
  await pc.sync();
  await laptop.sync();
  await pc.sync();
  for (const d of [pc, laptop]) {
    assert.deepEqual(await d.run("[settings.uiScale, settings.posterRadius]"), [1.5, 3]);
  }
});

test("joining an account keeps this device's old settings to restore", async () => {
  const [pc, laptop] = await household("c", "desktop", "desktop");
  await pc.run("set({ uiScale: 1.5 })");
  await laptop.run("set({ uiScale: 0.8 })");
  await pc.sync();
  await laptop.sync();
  await laptop.sync();
  assert.equal(await laptop.run("settings.uiScale"), 1.5);
  const kept = await laptop.run("parked.allParked().filter((p) => p.section === 'prefs.desktop')");
  assert.equal(kept[0].value.fields.uiScale, 0.8);
});

test("the same person's profile is recognised instead of duplicated", async () => {
  const [pc, phone] = await household("d", "desktop", "phone");
  await pc.run(
    `roster.profiles.push({ ...roster.profiles[0], id: "p_pc_kid", name: "Robin", isPrimary: false }); saveRoster()`,
  );
  await phone.run(
    `roster.profiles[0].name = "Guest 12"; roster.profiles.push({ ...roster.profiles[0], id: "p_ph_kid", name: "robin ", isPrimary: false }); saveRoster()`,
  );
  await pc.sync();
  await phone.sync();
  await pc.sync();
  assert.deepEqual(await phone.run("roster.profiles.map((p) => [p.id, p.name])"), [
    [await phone.run("profileId"), "Sam"],
    ["p_ph_kid", "Robin"],
  ]);
  assert.equal(await pc.run("roster.profiles.length"), 2);
  await pc.run(`watched.recordWatchedBy("tt1", "p_pc_kid")`);
  await pc.sync();
  await phone.sync();
  assert.equal(await phone.run(`watched.readWatchedByMap().tt1.p`), "p_ph_kid");
});

test("lists, pins and reading progress merge, and deleting stays deleted", async () => {
  const [pc, phone] = await household("e", "desktop", "phone");
  await pc.run(`lists.createList("PC list")`);
  await phone.run(`lists.createList("Phone list")`);
  await pc.run(`pins.pinCatalog({ id: "x", source: "catalog", name: "X", params: {} })`);
  await pc.run(`manga.recordMangaChaptersRead(profileId, "m1", ["c1", "c2"])`);
  await phone.run(`manga.recordMangaChaptersRead(profileId, "m1", ["c3"])`);
  for (const d of [pc, phone, pc]) await d.sync();
  const names = "lists.readLists().map((l) => l.name).sort()";
  for (const d of [pc, phone]) {
    assert.deepEqual(await d.run(names), ["PC list", "Phone list"]);
    assert.deepEqual(await d.run(`manga.listReadMangaChapters(profileId, "m1").sort()`), [
      "c1",
      "c2",
      "c3",
    ]);
    assert.equal(await d.run("pins.readPinnedCatalogs().length"), 1);
  }
  const id = await phone.run(`lists.readLists().find((l) => l.name === "PC list").id`);
  await phone.run(`lists.deleteList(${JSON.stringify(id)})`);
  await pc.run(
    `lists.addToList(lists.readLists().find((l) => l.name === "Phone list").id, { id: "tt9", type: "movie", name: "Nine", poster: "https://api.ratingposterdb.com/MYKEY/imdb/x.jpg" })`,
  );
  for (const d of [phone, pc, phone]) await d.sync();
  for (const d of [pc, phone]) assert.deepEqual(await d.run(names), ["Phone list"]);
  assert.equal(await phone.run("lists.readLists()[0].items[0].id"), "tt9");
  assert.ok(!server.requests.some((r: any) => r.body.includes("MYKEY")));
  await pc.run("lists.deleteList(lists.readLists()[0].id)");
  for (const d of [pc, phone]) await d.sync();
  assert.deepEqual(await phone.run(names), []);
});

test("apply to all replaces the other platforms, and undo puts them back", async () => {
  const [pc, tv] = await household("f", "desktop", "tv");
  await tv.run("set({ uiScale: 2, posterRadius: 20 })");
  await tv.sync();
  await pc.run("set({ uiScale: 1.1, posterRadius: 5 })");
  await pc.sync();
  await pc.run(`globalThis.undo = apply.applyToAll(["uiScale"])`);
  await pc.sync();
  await tv.sync();
  assert.deepEqual(await tv.run("[settings.uiScale, settings.posterRadius]"), [1.1, 20]);
  await pc.run("apply.undoApplyToAll(globalThis.undo)");
  await pc.sync();
  await tv.sync();
  assert.deepEqual(await tv.run("[settings.uiScale, settings.posterRadius]"), [2, 20]);
  assert.deepEqual(await pc.run("[settings.uiScale, settings.posterRadius]"), [1.1, 5]);
});

test("another profile's Harbor account never receives this household", async () => {
  const [pc] = await household("g", "desktop");
  await pc.run(
    `roster.profiles.push({ ...roster.profiles[0], id: "p_other", name: "Lee", isPrimary: false }); saveRoster(); signIn("stranger", "p_other")`,
  );
  await pc.sync();
  await pc.run(`roster.activeId = "p_other"; saveRoster()`);
  assert.equal((await pc.run("sync()")).ok, false);
  await pc.run("set({ uiScale: 3 }); engine.queueChangedSections()");
  assert.equal((await pc.run("engine.runPush()")).ok, false);
  assert.ok(!server.requests.some((r: any) => r.user === "stranger"));
});

test("a device that was wiped takes the account's data instead of clearing it", async () => {
  const [pc] = await household("h", "desktop");
  await pc.run(`lists.createList("Keep me"); set({ uiScale: 1.4 })`);
  await pc.sync();
  const fresh = await device("desktop", "h9");
  await fresh.run(`signIn("h")`);
  await fresh.sync();
  await pc.sync();
  for (const d of [pc, fresh]) {
    assert.deepEqual(await d.run("lists.readLists().map((l) => l.name)"), ["Keep me"]);
    assert.equal(await d.run("settings.uiScale"), 1.4);
  }
});

test("devices of one account pair without the account seeing a token", async () => {
  const [tvA, tvB] = await household("i", "tv", "tv");
  for (const d of [tvA, tvB, tvA]) await d.sync();
  const ids = [
    await tvA.run("network.deviceIdentity()"),
    await tvB.run("network.deviceIdentity()"),
  ];
  const hashOf = (d: Device, id: string) => d.run(`host.hostTrustStore().peer("${id}")?.tokenHash`);
  const [a, b] = [await hashOf(tvA, ids[1].id), await hashOf(tvB, ids[0].id)];
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, b);
  assert.ok(
    !server.requests.some((r: any) => r.body.includes(a) || /privateKey|"d":"/.test(r.body)),
  );

  await tvA.run(`cards.unpairDevice("${ids[1].id}"); host.hostTrustStore().forget("${ids[1].id}")`);
  for (const d of [tvA, tvB, tvA, tvB]) await d.sync();
  assert.equal(await hashOf(tvA, ids[1].id), null);
  assert.equal(await hashOf(tvB, ids[0].id), null);
});

test("switching pairing sync off, or signing out, removes the account's pairings", async () => {
  const [tvA, tvB, tvC] = await household("j", "tv", "tv", "tv");
  for (const d of [tvA, tvB, tvC, tvA, tvB]) await d.sync();
  const count = "host.hostTrustStore().peers().length";
  assert.equal(await tvA.run(count), 2);
  await tvA.run("network.configureDevices({ syncPairings: false })");
  for (const d of [tvA, tvB]) await d.sync();
  assert.equal(await tvA.run(count), 0);
  assert.equal(await tvB.run(count), 1);
  await tvB.run("signIn(null); pairing.refreshAccountPairings()");
  assert.equal(await tvB.run(count), 0);
});

test("nothing keeps being sent once devices agree", async () => {
  const devices = await household("k", "desktop", "phone", "tv");
  for (const d of [...devices, ...devices, ...devices]) await d.sync();
  const before = server.requests.filter(
    (r: any) => r.path.endsWith("/push") && r.user === "k",
  ).length;
  for (const d of [...devices, ...devices]) await d.sync();
  const later = server.requests.filter(
    (r: any) => r.path.endsWith("/push") && r.user === "k",
  ).length;
  assert.equal(later, before);
});

const THEME = `{ id: "user:mine-1", name: "Mine", blurb: "", swatch: ["#111111", "#222222", "#333333"], tokens: Object.fromEntries(["canvas","surface","elevated","raised","ink","ink-muted","ink-subtle","edge","edge-soft","accent","accent-soft","danger"].map((k) => ["--color-" + k, "#123456"])), js: "stealEverything()", css: "body{}", html: "<b></b>", background: { image: "https://example.com/a.jpg?key=PRIVATEKEY" } }`;

test("a custom theme and player bar follow to the same kind of device, without the theme's code", async () => {
  const [pc, laptop, phone] = await household("l", "desktop", "desktop", "phone");
  for (const d of [pc, laptop, phone]) await d.sync();
  await pc.run(
    `themes.saveCustomTheme(${THEME}); set({ theme: { ...settings.theme, preset: "user:mine-1" } })`,
  );
  await pc.run(
    `const c = chrome.readPlayerChromeConfig("default"); chrome.writePlayerChromeConfig("default", { ...c, options: { ...c.options, volumeStyle: "stepper" }, customIcons: { "play-pause:play": "data:image/png;base64,SECRETICON" } })`,
  );
  for (const d of [pc, laptop, phone, pc, laptop]) await d.sync();
  const theme = await laptop.run(`themes.getCustomThemes()[0]`);
  assert.equal(await laptop.run("settings.theme.preset"), "user:mine-1");
  assert.equal(theme.tokens["--color-accent"], "#123456");
  for (const code of ["js", "css", "html", "background"]) assert.equal(theme[code], undefined);
  assert.equal(await pc.run("themes.getCustomThemes()[0].js"), "stealEverything()");
  const volume = `chrome.readPlayerChromeConfig("default").options.volumeStyle`;
  assert.equal(await laptop.run(volume), "stepper");
  assert.notEqual(await phone.run(volume), "stepper");
  assert.equal(await phone.run("themes.getCustomThemes().length"), 0);
  for (const secret of ["stealEverything", "PRIVATEKEY", "SECRETICON"]) {
    assert.ok(!server.requests.some((r: any) => r.body.includes(secret)), secret);
  }
  const sent = () =>
    server.requests.filter((r: any) => r.path.endsWith("/push") && r.user === "l").length;
  const before = sent();
  for (const d of [pc, laptop, phone, pc, laptop]) await d.sync();
  assert.equal(sent(), before);
});

test("applying everything keeps each platform's own player bar", async () => {
  const [pc, phone] = await household("m", "desktop", "phone");
  const style = (value: string) =>
    `const c = chrome.readPlayerChromeConfig("default"); chrome.writePlayerChromeConfig("default", { ...c, options: { ...c.options, volumeStyle: "${value}" } })`;
  await phone.run(style("icon-only"));
  await phone.sync();
  await pc.run(style("vertical"));
  await pc.run(
    `themes.saveCustomTheme(${THEME}); set({ uiScale: 1.3, theme: { ...settings.theme, preset: "user:mine-1" } })`,
  );
  await pc.sync();
  await pc.run("globalThis.undo = apply.applyToAll()");
  for (const d of [pc, phone]) await d.sync();
  assert.deepEqual(
    await phone.run(
      `[settings.uiScale, settings.theme.preset, chrome.readPlayerChromeConfig("default").options.volumeStyle]`,
    ),
    [1.3, "user:mine-1", "icon-only"],
  );
  await pc.run("apply.undoApplyToAll(globalThis.undo)");
  for (const d of [pc, phone]) await d.sync();
  assert.equal(await phone.run("settings.uiScale"), 1);
  assert.notEqual(await phone.run("settings.theme.preset"), "user:mine-1");
});

test("the first phone is offered the computer's settings, once, and can go back", async () => {
  const [pc, phone] = await household("n", "desktop", "phone");
  await pc.run("set({ uiScale: 1.6 })");
  await pc.sync();
  assert.equal(await pc.run("copy.shouldOfferCopy()"), false);
  await phone.run("set({ uiScale: 0.9 })");
  await phone.sync();
  assert.equal(await phone.run("copy.shouldOfferCopy()"), true);
  assert.equal(
    await phone.run(`copy.copyFromPlatform("desktop"); copy.dismissCopyOffer(); settings.uiScale`),
    1.6,
  );
  assert.equal(await phone.run("copy.shouldOfferCopy()"), false);
  await phone.sync();
  assert.equal(await phone.run("copy.restoreReplacedSettings(); settings.uiScale"), 0.9);
  await pc.sync();
  assert.equal(await pc.run("settings.uiScale"), 1.6);
});

test("the account cannot change settings that belong to the device, or bring keys", async () => {
  const [pc, laptop] = await household("o", "desktop", "desktop");
  await pc.sync();
  await laptop.sync();
  const state = await pc.run("engine.runPull()");
  assert.equal(state.ok, true);
  await pc.run(`localStorage.setItem("x", "1")`);
  const auth = { authorization: "Bearer token-o", "content-type": "application/json" };
  const docs = (
    await (await fetch(`${server.url}/themes/api/sync/v1/state`, { headers: auth })).json()
  ).docs;
  const doc = docs.find((d: any) => d.key.endsWith(":prefs.desktop"));
  const value = {
    v: 1,
    fields: {
      ...doc.value.fields,
      tmdbKey: "EVIL",
      mpvPath: "evil.exe",
      uiScale: "wide",
      posterRadius: 7,
    },
  };
  await fetch(`${server.url}/themes/api/sync/v1/push`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ writes: [{ key: doc.key, baseRev: doc.rev, value }] }),
  });
  await laptop.sync();
  assert.deepEqual(
    await laptop.run("[settings.tmdbKey, settings.uiScale, settings.posterRadius]"),
    ["", 1, 7],
  );
  assert.notEqual(await laptop.run("settings.mpvPath ?? ''"), "evil.exe");
});

test("a list too long for the account stays here, is reported, and does not block the rest", async () => {
  const [pc, phone] = await household("q", "desktop", "phone");
  await pc.run(
    `const l = lists.createList("Huge"); localStorage.setItem("harbor.collections.v1", JSON.stringify([{ id: "c1", name: "x", description: "y".repeat(200000), createdAt: 1, updatedAt: 1, items: [] }])); set({ hideSpoilers: true })`,
  );
  await pc.sync();
  await phone.sync();
  assert.equal(await pc.run("status.getSyncStatus().tooLarge"), true);
  assert.equal(await pc.run(`JSON.parse(localStorage.getItem("harbor.collections.v1")).length`), 1);
  assert.equal(await phone.run("settings.hideSpoilers"), true);
  assert.deepEqual(await phone.run("lists.readLists().map((l) => l.name)"), ["Huge"]);
});

test("uploads hold only the documented fields", async () => {
  const [tv] = await household("r", "tv");
  await tv.sync();
  assert.deepEqual(Object.keys(await tv.run("pairing.accountDeviceRecord()")).sort(), [
    "at",
    "name",
    "platform",
    "pub",
  ]);
  const writes = server.requests
    .filter((r: any) => r.user === "r" && r.path.endsWith("/push"))
    .flatMap((r: any) => JSON.parse(r.body).writes);
  const sections = new Set(writes.map((w: any) => w.key.split(":").pop()));
  for (const section of sections) {
    assert.match(
      section as string,
      /^(profiles|devices|watchedby|prefs\.(shared|tv)|lists|collections|collrows|pinned|manga|mangalists|mangafav)$/,
    );
  }
  const { SETTING_SCOPES } = await import("../src/lib/settings-sync/scopes");
  for (const write of writes) {
    const [, , scope] = /:prefs\.(shared)?(.*)$/.exec(write.key)
      ? ["", "", write.key.endsWith("shared") ? "shared" : "platform"]
      : [];
    if (!scope) continue;
    for (const field of Object.keys(write.value.fields)) {
      if (field.startsWith("layout.") || field === "customTheme") continue;
      assert.equal((SETTING_SCOPES as Record<string, string>)[field], scope, field);
    }
  }
  const keyish = Object.entries(SETTING_SCOPES).filter(
    ([k]) => /key$|token|secret|password|cookie/i.test(k) && !/^hotkey|tabHotkey/i.test(k),
  );
  for (const [name, scope] of keyish)
    assert.ok(scope === "secret" || scope === "device", `${name} is ${scope}`);
});

test("pictures that are files or carry a key stay on the device that has them", async () => {
  const { readFields, patchFromPrefs } = await import("../src/lib/settings-sync/fields");
  const { DEFAULT } = await import("../src/lib/settings/defaults");
  const folder = (id: string, cover: string | null) => ({
    id,
    title: id,
    coverImageUrl: cover,
    focusGifUrl: null,
    tileShape: "POSTER" as const,
  });
  const rows = (title: string, covers: Array<string | null>) => ({
    ...DEFAULT,
    homeRows: {
      ...DEFAULT.homeRows,
      customSources: [{ id: "row", title, folders: covers.map((c, i) => folder(`f${i}`, c)) }],
    },
  });
  const open = "https://images.example.com/a.jpg";
  const keyed = "https://images.example.com/a.jpg?api_key=q7x9";
  const mine = rows("Mine", [open, keyed, "data:image/png;base64,AAAA"]);
  const sent = readFields(mine, "platform");
  const text = JSON.stringify(sent);
  assert.ok(text.includes(open));
  assert.ok(!text.includes("q7x9") && !text.includes("base64"));
  assert.deepEqual(patchFromPrefs(mine, sent, "platform"), {});
  const renamed = readFields(rows("Renamed", [null, keyed, keyed]), "platform");
  const row = patchFromPrefs(mine, renamed, "platform").homeRows!.customSources[0];
  assert.equal(row.title, "Renamed");
  assert.deepEqual(
    row.folders.map((f) => f.coverImageUrl),
    [null, keyed, "data:image/png;base64,AAAA"],
  );
});

test("devices with nothing new send nothing and are told so without the documents", async () => {
  const [tv, pc] = await household("t", "tv", "desktop");
  for (const d of [tv, pc, tv, pc]) await d.sync();
  const mine = () => server.requests.filter((r: any) => r.user === "t");
  const pushes = () => mine().filter((r: any) => r.path.endsWith("/push")).length;
  const before = pushes();
  for (const d of [tv, pc, tv, pc]) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await d.run("engine.queueChangedSections()"), false);
    await d.sync();
  }
  assert.equal(pushes(), before);
  await pc.run("set({ hideSpoilers: true })");
  assert.equal(await tv.run("engine.runPull(undefined, true).then((r) => r.ok)"), true);
  assert.equal(await tv.run("settings.hideSpoilers"), false);
  await pc.sync();
  await tv.run("engine.runPull(undefined, true)");
  assert.equal(await tv.run("settings.hideSpoilers"), true);
});

test("a device alone on its account does not keep sending its own record", async () => {
  const [tv] = await household("u", "tv");
  await tv.sync();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await tv.run("engine.queueChangedSections()"), false);
});

test("restarting a device neither drops the others from the account nor sends anything", async () => {
  const [one, two] = await household("v", "tv", "tv");
  for (const d of [one, two, one, two]) await d.sync();
  const storage = await one.run("stored()");
  one.kill();
  const before = server.requests.length;
  const again = await device("tv", "v0", "Sam", storage);
  await again.run("pairing.refreshAccountPairings()");
  assert.equal(await again.run("host.hostTrustStore().peers().length"), 1);
  await again.sync();
  const sent = server.requests.slice(before).filter((r: any) => r.path.endsWith("/push"));
  const keys = sent.flatMap((r: any) => JSON.parse(r.body).writes.map((w: any) => w.key));
  assert.ok(!keys.includes("account:devices"), keys.join());
  assert.equal(await again.run("host.hostTrustStore().peers().length"), 1);
});

test("another account never receives the last account's devices", async () => {
  const [one, two] = await household("w", "tv", "tv");
  for (const d of [one, two, one]) await d.sync();
  assert.equal(await one.run("host.hostTrustStore().peers().length"), 1);
  await one.run(`signIn("x")`);
  await one.sync();
  assert.equal(await one.run("host.hostTrustStore().peers().length"), 0);
  const sent = server.requests
    .filter((r: any) => r.user === "x" && r.path.endsWith("/push"))
    .flatMap((r: any) => JSON.parse(r.body).writes.filter((w: any) => w.key === "account:devices"));
  assert.ok(sent.length > 0);
  for (const write of sent) assert.equal(Object.keys(write.value.items).length, 1);
});
