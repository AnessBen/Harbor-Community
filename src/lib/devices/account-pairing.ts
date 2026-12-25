import { isTauri } from "@tauri-apps/api/core";
import { forgetPairing, pairedHarbor, pairedHarbors, rememberPairing } from "@/lib/lan-trust";
import { hostTrustStore } from "@/lib/lan-trust-host";
import { isWebOsTv } from "@/lib/platform";
import { readBase } from "@/lib/profile-sync/base-store";
import { syncEnabled } from "@/lib/profile-sync/preference";
import { parseRecordDoc, type RecordDoc } from "@/lib/profile-sync/record-doc";
import { boundAccount } from "@/lib/profile-sync/revs";
import { docKey, registerSection } from "@/lib/profile-sync/sections";
import { ACCOUNT_SCOPE } from "@/lib/profile-sync/types";
import { primaryAccountId } from "@/lib/theme-auth";
import { derivePairToken, devicePublicKey, isPublicKey } from "./device-key";
import { configureDevices, deviceIdentity, deviceOptions } from "./network";
import { unpairedDevices } from "./unpaired";

/** What the account knows of a device: its name and public key, never a pairing token or address. */
export type AccountDevice = {
  name: string;
  platform: string;
  pub: string;
  /** Devices unpaired by hand on this one. Both sides then stay unpaired until paired again. */
  unpaired?: string[];
  /** When the device last checked in, refreshed weekly. */
  at: number;
};

const REFRESH_MS = 7 * 24 * 60 * 60_000;
const EXPIRE_MS = 90 * 24 * 60 * 60_000;
/** A pairing made by hand this recently outranks an unpairing the account may still be holding. */
const FRESH_PAIR_MS = 60 * 60_000;
/** Platforms that accept a connection; an LG TV or a browser can only make one. */
const REACHABLE = new Set(["windows", "macos", "linux", "android", "ios"]);

let self: { id: string; name: string; platform: string; pub: string } | null = null;
let known: { account: string | null; items: RecordDoc<AccountDevice>["items"] } = {
  account: null,
  items: {},
};
let applying: Promise<void> = Promise.resolve();
/** The check-in this device last wrote. A record has to read the same until it is due again. */
let checkedIn = 0;

/** The account's devices as last synced, so a restart or another account never starts from a stale list. */
function accountDevices(): RecordDoc<AccountDevice>["items"] {
  const account = primaryAccountId();
  if (known.account !== account) {
    const synced = !!account && boundAccount() === account;
    const doc = synced ? readBase(docKey("devices", ACCOUNT_SCOPE)) : null;
    known = { account, items: parseRecordDoc<AccountDevice>(doc)?.items ?? {} };
    checkedIn = 0;
  }
  return known.items;
}

function sharing(): boolean {
  return syncEnabled() && deviceOptions().syncPairings && !!primaryAccountId();
}

function record(now: number): AccountDevice | null {
  if (!self || !sharing()) return null;
  const before = accountDevices()[self.id];
  const unpaired = unpairedDevices();
  const last = Math.max(before?.at ?? 0, checkedIn);
  if (now - last >= REFRESH_MS) checkedIn = now;
  return {
    name: self.name,
    platform: self.platform,
    pub: self.pub,
    ...(unpaired.length > 0 ? { unpaired } : {}),
    at: Math.max(last, checkedIn),
  };
}

function readDevices(): RecordDoc<AccountDevice> | null {
  if (!self) return null;
  const items = { ...accountDevices() };
  const own = record(Date.now());
  if (own) items[self.id] = own;
  else delete items[self.id];
  return { v: 1, items };
}

function dropSynced(keep: ReadonlySet<string>): void {
  const store = hostTrustStore();
  const gone = new Set<string>();
  for (const peer of pairedHarbors()) {
    if (peer.synced && !keep.has(peer.peerId)) gone.add(peer.peerId);
  }
  for (const peer of store.peers())
    if (peer.synced && !keep.has(peer.peerId)) gone.add(peer.peerId);
  if (gone.size === 0) return;
  for (const id of gone) {
    if (pairedHarbor(id)?.synced) forgetPairing(id);
    if (store.peer(id)?.synced) store.forget(id);
  }
  configureDevices({ peers: deviceOptions().peers.filter((id) => !gone.has(id)) });
}

/** Brings this device's pairings in line with the account's devices. Pairings made by hand stay. */
async function applyDevices(): Promise<void> {
  const me = self;
  if (!me || !sharing()) {
    dropSynced(new Set());
    return;
  }
  const store = hostTrustStore();
  const mineUnpaired = new Set(unpairedDevices());
  const keep = new Set<string>();
  const added: string[] = [];
  for (const [id, device] of Object.entries(accountDevices())) {
    if (id === me.id || !isPublicKey(device.pub) || typeof device.name !== "string") continue;
    if (Date.now() - device.at > EXPIRE_MS) continue;
    if (mineUnpaired.has(id)) continue;
    if (Array.isArray(device.unpaired) && device.unpaired.includes(me.id)) {
      const byHand = [pairedHarbor(id), store.peer(id)].some(
        (row) => row && !row.synced && Date.now() - row.pairedAt < FRESH_PAIR_MS,
      );
      if (byHand) continue;
      forgetPairing(id);
      store.forget(id);
      continue;
    }
    const paired = pairedHarbor(id);
    const trusted = store.peer(id);
    // A pairing made by hand has its own token on both sides; replacing one side would break it.
    if ((paired && !paired.synced) || (trusted && !trusted.synced)) continue;
    const token = await derivePairToken(me.id, id, device.pub);
    if (!token || !sharing()) continue;
    keep.add(id);
    const identity = { id, name: device.name, platform: device.platform, version: "" };
    if (paired?.token === token && paired.name === device.name && trusted) continue;
    await store.remember(identity, token, trusted?.pairedAt || Date.now(), false, undefined, true);
    if (!REACHABLE.has(device.platform)) continue;
    rememberPairing({
      peerId: id,
      token,
      name: device.name,
      platform: device.platform,
      version: "",
      host: paired?.host ?? "",
      pairedAt: paired?.pairedAt || Date.now(),
      synced: true,
    });
    if (!paired) added.push(id);
  }
  dropSynced(keep);
  if (added.length > 0) {
    configureDevices({ peers: [...new Set([...deviceOptions().peers, ...added])] });
  }
}

/** Exactly what is uploaded about this device, or null while pairing sync is off. */
export function accountDeviceRecord(): AccountDevice | null {
  return record(Date.now());
}

/** Re-applies after sign-in, sign-out or a change of the switches. Runs one at a time. */
export function refreshAccountPairings(): Promise<void> {
  applying = applying.then(applyDevices).catch((error) => {
    console.warn("[devices] account pairings failed", error);
  });
  return applying;
}

/** Only installed apps and the LG app join: a browser tab has no lasting identity to pair with. */
export function supportsAccountPairing(): boolean {
  return isTauri() || isWebOsTv();
}

export async function prepareAccountPairing(): Promise<boolean> {
  if (self) return true;
  if (!supportsAccountPairing()) return false;
  const [identity, pub] = await Promise.all([deviceIdentity(), devicePublicKey()]);
  if (!pub || !identity.id) return false;
  self = { id: identity.id, name: identity.name, platform: identity.platform, pub };
  return true;
}

export function registerDevicesSection(): void {
  registerSection("devices", {
    read: readDevices,
    // A device writes only its own record, so the others are always taken as the account has them.
    merge: (local, incoming) => {
      const theirs = parseRecordDoc<AccountDevice>(incoming);
      if (!theirs || !self) return local;
      const items = { ...theirs.items };
      const own = parseRecordDoc<AccountDevice>(local)?.items[self.id];
      if (own) items[self.id] = own;
      else delete items[self.id];
      return { v: 1, items };
    },
    write: (_profileId, value) => {
      const doc = parseRecordDoc<AccountDevice>(value);
      if (!doc || !self) return false;
      known = { account: primaryAccountId(), items: doc.items };
      void refreshAccountPairings();
      return true;
    },
  });
}
