import { setItemWithRecovery } from "@/lib/storage-recovery";
import { BASE_PREFIX, readJson, removeKey } from "./keys";

/** The value this device and the account last agreed on, which is what a three-way merge needs. */
export function readBase(key: string): unknown {
  return readJson<unknown>(BASE_PREFIX + key, null);
}

/** Without room for it the base is dropped: merging without one only ever adds. */
export function saveBase(key: string, value: unknown): void {
  if (!setItemWithRecovery(BASE_PREFIX + key, JSON.stringify(value))) removeKey(BASE_PREFIX + key);
}
