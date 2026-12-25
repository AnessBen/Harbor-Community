import { applyPlatformLayout, readPlatformLayout } from "@/lib/layout-sync/platform-layout";
import { ownsDeviceStores, ownsSettings } from "@/lib/layout-sync/owner";
import { layoutWired, readSettingsFor, writeSettingsFor } from "@/lib/layout-sync/store";
import { REMOTE_PREFIX, readJson } from "@/lib/profile-sync/keys";
import { readBase } from "@/lib/profile-sync/base-store";
import { syncIdFor } from "@/lib/profile-sync/id-map";
import { mergeRecords } from "@/lib/profile-sync/merge3";
import { docKey, registerSection } from "@/lib/profile-sync/sections";
import type { SectionAdapter } from "@/lib/profile-sync/types";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { parsePrefs, patchFromPrefs, readFields, type PrefsDoc } from "./fields";
import {
  SYNC_PLATFORMS,
  prefsSection,
  syncPlatform,
  type PrefsSection,
  type SyncPlatform,
} from "./platform";

/** Layout stores outside the settings blob travel in the same document under this prefix. */
const LAYOUT = "layout.";

function baseFields(profileId: string, section: PrefsSection): Record<string, unknown> {
  const syncId = syncIdFor(profileId);
  return (syncId && parsePrefs(readBase(docKey(section, syncId)))?.fields) || {};
}

function mergePrefs(local: unknown, incoming: unknown, base: unknown): unknown {
  const mine = parsePrefs(local);
  const theirs = parsePrefs(incoming);
  if (!theirs) return local;
  if (!mine) return theirs;
  const before = parsePrefs(base);
  return {
    v: 1,
    fields: mergeRecords(before && before.fields, mine.fields, theirs.fields),
  } satisfies PrefsDoc;
}

function ownSection(scope: "shared" | "platform", section: PrefsSection): SectionAdapter {
  return {
    parkOnAdopt: true,
    merge: mergePrefs,
    read: (profileId) => {
      if (!layoutWired() || !ownsSettings(profileId)) return null;
      const settings = readSettingsFor(profileId);
      if (!settings) return null;
      const layout: Record<string, unknown> = {};
      if (scope === "platform" && ownsDeviceStores(profileId)) {
        for (const [key, value] of Object.entries(readPlatformLayout())) {
          layout[LAYOUT + key] = value;
        }
      }
      // Fields this version does not know, or could not send, keep the account's value.
      return {
        v: 1,
        fields: {
          ...baseFields(profileId, section),
          ...readFields(settings, scope).fields,
          ...layout,
        },
      } satisfies PrefsDoc;
    },
    write: (profileId, value) => {
      if (!layoutWired()) return false;
      if (!ownsSettings(profileId)) return true;
      const doc = parsePrefs(value);
      const settings = readSettingsFor(profileId);
      if (!doc || !settings) return false;
      const patch = patchFromPrefs(settings, doc, scope);
      if (Object.keys(patch).length > 0 && !writeSettingsFor(profileId, patch)) return false;
      if (scope === "platform" && ownsDeviceStores(profileId)) {
        const layout: Record<string, unknown> = {};
        for (const [key, next] of Object.entries(doc.fields)) {
          if (key.startsWith(LAYOUT)) layout[key.slice(LAYOUT.length)] = next;
        }
        applyPlatformLayout(layout);
      }
      return true;
    },
  };
}

function remoteKey(profileId: string, platform: SyncPlatform): string {
  return `${REMOTE_PREFIX}${profileId}.${platform}`;
}

/** Settings of another platform, as the account last reported them. */
export function readRemotePrefs(profileId: string, platform: SyncPlatform): PrefsDoc | null {
  return parsePrefs(readJson<unknown>(remoteKey(profileId, platform), null));
}

export function writeRemotePrefs(
  profileId: string,
  platform: SyncPlatform,
  doc: PrefsDoc,
): boolean {
  return setItemWithRecovery(remoteKey(profileId, platform), JSON.stringify(doc));
}

function remoteSection(platform: SyncPlatform): SectionAdapter {
  return {
    merge: mergePrefs,
    read: (profileId) => readRemotePrefs(profileId, platform),
    write: (profileId, value) => {
      const doc = parsePrefs(value);
      return doc ? writeRemotePrefs(profileId, platform, doc) : false;
    },
  };
}

export function registerPrefsSections(): void {
  registerSection("prefs.shared", ownSection("shared", "prefs.shared"));
  const own = syncPlatform();
  for (const platform of SYNC_PLATFORMS) {
    const section = prefsSection(platform);
    registerSection(
      section,
      platform === own ? ownSection("platform", section) : remoteSection(platform),
    );
  }
}
