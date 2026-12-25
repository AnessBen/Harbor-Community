import {
  loadDetailCustomization,
  saveDetailCustomization,
  type DetailCustomization,
} from "@/lib/detail-customization";
import { loadPageRows, savePageRows, type PageRowCustomization } from "@/lib/page-rows";

/** Row layouts each platform keeps for itself, next to its settings. */
const PAGES = ["movies", "shows", "kids", "discover"] as const;

export function readPlatformLayout(): Record<string, unknown> {
  const out: Record<string, unknown> = { detail: loadDetailCustomization() };
  for (const page of PAGES) out[`page.${page}`] = loadPageRows(page);
  return out;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function applyPlatformLayout(layout: Record<string, unknown>): void {
  const current = readPlatformLayout();
  let changed = false;
  for (const [key, raw] of Object.entries(layout)) {
    if (!(key in current) || !raw || typeof raw !== "object") continue;
    if (JSON.stringify(current[key]) === JSON.stringify(raw)) continue;
    const value = raw as Partial<PageRowCustomization>;
    const order = strings(value.order);
    const hidden = strings(value.hidden);
    if (key === "detail") {
      saveDetailCustomization({ order, hidden } satisfies DetailCustomization);
    } else {
      const renamed = Object.fromEntries(
        Object.entries(value.renamed ?? {}).filter(([, name]) => typeof name === "string"),
      );
      savePageRows(key.slice("page.".length), { order, hidden, renamed });
    }
    changed = true;
  }
  if (changed) window.dispatchEvent(new Event("harbor:page-layout-changed"));
}
