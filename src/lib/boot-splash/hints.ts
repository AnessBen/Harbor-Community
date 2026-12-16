/**
 * Small facts the splash needs before any module loads: the theme's colors, the UI scale and
 * whether Big Picture opens at start. `index.html` reads the same key in an inline script, so
 * the format is plain JSON and every field is optional.
 */
export const BOOT_HINTS_KEY = "harbor.boot-hints.v1";

export type BootHints = {
  canvas?: string;
  ink?: string;
  uiScale?: number;
  bigPicture?: boolean;
};

function sanitize(data: unknown): BootHints {
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const raw = data as Record<string, unknown>;
  const hints: BootHints = {};
  if (typeof raw.canvas === "string") hints.canvas = raw.canvas;
  if (typeof raw.ink === "string") hints.ink = raw.ink;
  if (typeof raw.uiScale === "number" && Number.isFinite(raw.uiScale)) hints.uiScale = raw.uiScale;
  if (typeof raw.bigPicture === "boolean") hints.bigPicture = raw.bigPicture;
  return hints;
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(BOOT_HINTS_KEY);
  } catch {
    return null;
  }
}

function parse(raw: string | null): BootHints {
  try {
    return sanitize(JSON.parse(raw ?? "{}"));
  } catch {
    return {};
  }
}

export function readBootHints(): BootHints {
  return parse(readRaw());
}

/** Merges `partial` into the stored hints; a field set to undefined is dropped. Never throws. */
export function updateBootHints(partial: BootHints): void {
  const raw = readRaw();
  const next = JSON.stringify({ ...parse(raw), ...partial });
  if (next === raw) return;
  try {
    localStorage.setItem(BOOT_HINTS_KEY, next);
  } catch {
    // A full or blocked storage only costs the next start its hints.
  }
}
