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

async function device(platform: string, id: string, name = "Sam"): Promise<Device> {
  const child = fork(
    fileURLToPath(new URL("./account-sync-device.ts", import.meta.url)),
    [server.url, platform, id.padEnd(32, "0"), name],
    {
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
