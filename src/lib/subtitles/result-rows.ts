import { normalizeLang } from "./language";
import type { SubResult } from "./types";

/** One subtitle as one addon offers it; ids are left out because some are only the row's position. */
export function subtitleRowKey(row: SubResult): string {
  return `${normalizeLang(row.lang)}|${row.url}|${row.title || ""}|${row.format || ""}`;
}

/** The rows of a newer search first, then the ones on screen that it did not bring back. */
export function mergeSubtitleRows(
  found: readonly SubResult[],
  shown: readonly SubResult[],
): SubResult[] {
  const keys = new Set(found.map(subtitleRowKey));
  return [...found, ...shown.filter((row) => !keys.has(subtitleRowKey(row)))];
}
