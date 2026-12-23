import { useEffect, useRef, type RefObject } from "react";
import { shouldHandleGlobalKeyboardEvent } from "@/lib/hotkeys";
import { isTvBuild } from "@/lib/platform";
import { SFX } from "@/lib/sfx";
import { isModalOverlayOpen, modalOverlayClose } from "@/lib/modal-overlay";
import { stableCardNavigationRect } from "@/lib/poster-backdrop-expansion";
import { modalSelector, navigationSurfaces } from "./keyboard-navigation/surfaces";
import { adjacentPoster } from "./keyboard-navigation/poster-grid";
import { centerWebOsShelf, revealWebOsCard } from "./keyboard-navigation/webos-scroll";
import { navOwnsFocus } from "./keyboard-navigation/geometry";

export type Dir = "up" | "down" | "left" | "right";

const SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
  '[data-focusable="true"]',
].join(", ");

const KEY_TO_DIR: Record<string, Dir> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Up: "up",
  Down: "down",
  Left: "left",
  Right: "right",
  w: "up",
  W: "up",
  s: "down",
  S: "down",
  a: "left",
  A: "left",
  d: "right",
  D: "right",
};

const CODE_TO_DIR: Record<string, Dir> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
};

const KEYCODE_TO_DIR: Record<number, Dir> = {
  38: "up",
  40: "down",
  37: "left",
  39: "right",
  19: "up",
  20: "down",
  21: "left",
  22: "right",
  87: "up",
  83: "down",
  65: "left",
  68: "right",
};

const CENTER_KEYCODES = new Set([13, 23, 32]);
const BACK_KEYCODES = new Set([27, 4, 461, 10009, 166]);
const BACK_KEYS = new Set(["Escape", "Esc", "BrowserBack", "GoBack", "Back"]);

const LOCAL_KEYBOARD_SELECTOR = [
  // Embedded surfaces handle their own keys; shadow DOM retargets events to their host.
  "[data-local-keyboard]",
  '[role="listbox"]',
  '[role="menu"]',
  '[role="grid"]',
  '[role="tree"]',
  '[role="tablist"]',
].join(", ");

const AXIS_TOLERANCE = 24;

let activeSearchEditEl: HTMLElement | null = null;
let navEnabled = false;
let focusStylesInjected = false;
let hasTvNavigationIntent = false;

let lastFocusedEl: HTMLElement | null = null;
let hoveredEl: HTMLElement | null = null;
let suppressFocusScroll = false;
function reflectCardFocus() {
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  const ring =
    lastFocusedEl?.isConnected && lastFocusedEl.getAttribute("data-tv-focused") === "true"
      ? lastFocusedEl
      : null;
  const onCard =
    (active instanceof HTMLElement && active.hasAttribute("data-focused-card")) ||
    (ring?.hasAttribute("data-focused-card") ?? false);
  document.documentElement.toggleAttribute("data-card-focused", onCard);
}

export function tvFocus(el: HTMLElement) {
  focusElement(el);
}

export function tvHover(el: HTMLElement | null) {
  clearTvFocusRing();
  hoveredEl = el;
}

function borrowRadius(el: HTMLElement) {
  // Focus restore can target top-level containers (e.g. <body> when search
  // closes). Never reshape the page itself; drop any stale inline radius.
  if (el === document.body || el === document.documentElement) {
    el.style.borderRadius = "";
    return;
  }
  const existing = el.style.borderRadius || getComputedStyle(el).borderRadius;
  if (existing && existing !== "0px") return;

  // Media cards and focused movie cards
  if (
    el.matches("[data-media-card], [data-movie-card], [data-focused-card], .media-card") ||
    el.closest("[data-media-card], [data-focused-card]")
  ) {
    const rootRadius = getComputedStyle(document.documentElement)
      .getPropertyValue("--poster-radius")
      .trim();
    el.style.borderRadius = rootRadius || "12px";
    return;
  }

  // Check child elements (e.g. poster container, thumbnail, preview anchor)
  const child = el.querySelector<HTMLElement>(
    ".harbor-poster, [data-preview-anchor], img, [class*='rounded']",
  );
  if (child) {
    const childRadius = getComputedStyle(child).borderRadius;
    if (childRadius && childRadius !== "0px") {
      el.style.borderRadius = childRadius;
      return;
    }
  }

  // Check parent
  const parent = el.parentElement;
  if (parent) {
    const radius = getComputedStyle(parent).borderRadius;
    if (radius && radius !== "0px") {
      el.style.borderRadius = radius;
      return;
    }
  }

  // Fallback for interactive buttons/links so focus ring is never sharp square
  if (el.matches("button, a, [role='button']")) {
    el.style.borderRadius = "8px";
  }
}

type InputModality = "pointer" | "keys";

/**
 * null until the first user input: TV/HTPC boots keep the focus ring visible,
 * while mouse/scroll activity switches to pointer modality and hides TV visuals.
 */
let inputModality: InputModality | null = null;
let lastPointerMoveX: number | null = null;
let lastPointerMoveY: number | null = null;

/** Mirror modality on <html> so injected TV ring styles can be scoped to it. */
function reflectModalityAttr() {
  if (typeof document === "undefined" || !inputModality) return;
  document.documentElement.setAttribute("data-input-modality", inputModality);
}

function setKeysModality() {
  if (inputModality === "keys") return;
  inputModality = "keys";
  reflectModalityAttr();
}

function setPointerModality() {
  if (inputModality === "pointer") return;
  inputModality = "pointer";
  reflectModalityAttr();

  // Mouse users get native focus behavior: drop TV rings and un-arm any
  // read-only nav-mode text fields so they type like normal inputs.
  clearTvFocusRing();
  document.querySelectorAll<HTMLElement>('[data-search-nav-mode="true"]').forEach((field) => {
    clearSearchNavMode(field);
  });

  // A control focused by TV navigation can still match :focus-visible after its
  // TV marker is removed. Drop that stale focus so pointer movement does not
  // replace the inset TV ring with the regular outer keyboard outline.
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active && !isEditable(active) && !isLocallyManaged(active)) active.blur();
}

export function advanceFocus(el: HTMLElement, dir?: Dir) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !navOwnsFocus(active)) {
    el.focus({ preventScroll: true });
    return;
  }
  if (dir) SFX.navigate(dir, getSoundType(el));
  focusElement(el);
}

export function captureFocusReturn(): () => void {
  const el = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ring = !!el && navOwnsFocus(el);
  return () => {
    if (!el || !el.isConnected) return;
    if (ring) focusElement(el);
    else el.focus({ preventScroll: true });
  };
}

/** Scroll/layout can synthesize pointermove without motion — require real movement. */
function notePointerMove(x: number, y: number) {
  const moved = lastPointerMoveX !== null && (x !== lastPointerMoveX || y !== lastPointerMoveY);
  lastPointerMoveX = x;
  lastPointerMoveY = y;
  if (moved) setPointerModality();
}

function isEditable(el: HTMLElement | null) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/**
 * Fields that use HTPC search-edit mode (Enter arms caret typing).
 * Prefer type/role/inputmode — not translated label text.
 */
export function isSearchLikeField(el: HTMLElement | null) {
  if (!el) return false;

  if (el instanceof HTMLTextAreaElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;

  const type = (el.getAttribute("type") || "text").toLowerCase();
  const role = (el.getAttribute("role") || "").toLowerCase();
  const inputMode = (el.getAttribute("inputmode") || "").toLowerCase();

  // Home search commonly uses type="search", while Settings search may use
  // type="text". Treat text-entry fields as TV edit fields so navigation only
  // focuses them; typing starts after Enter, Space, or remote Select.
  const textEntryTypes = new Set(["text", "search", "email", "url", "tel", "password"]);

  return (
    textEntryTypes.has(type) ||
    role === "searchbox" ||
    inputMode === "search" ||
    inputMode === "text"
  );
}

// One navigation decision may compare the same control in multiple
// zones. Measurements expire before focus events can change the layout.
type Zone = "chrome" | "nav" | "hero" | "content";
let measurements:
  | {
      rects: Map<HTMLElement, DOMRect>;
      zones: Map<HTMLElement, Zone>;
      navRects: Map<HTMLElement, ReturnType<typeof stableCardNavigationRect>>;
    }
  | undefined;
function measure(el: HTMLElement) {
  const cached = measurements?.rects.get(el);
  if (cached) return cached;
  const rect = el.getBoundingClientRect();
  measurements?.rects.set(el, rect);
  return rect;
}

export function isVisible(el: HTMLElement) {
  if (!el.isConnected) return false;
  if (
    el.closest(
      "[hidden], [inert], [aria-hidden='true'], [data-layer-inactive], [data-tv-skip='true'], [data-tv-skip], .hidden, .invisible, [class*='content-visibility']",
    )
  ) {
    return false;
  }

  // Skip brand/logo buttons in TV navigation
  if (el.matches("button, a")) {
    const label = el.getAttribute("aria-label") ?? "";
    if (
      label.toLowerCase().includes("harbor home") ||
      (label.includes("Harbor") && label.includes("الرئيسية")) ||
      el.hasAttribute("data-brand-logo") ||
      !!el.querySelector("svg.harbor-logo, img.harbor-logo")
    ) {
      return false;
    }
  }

  const style = window.getComputedStyle(el);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    parseFloat(style.opacity) === 0
  ) {
    return false;
  }

  const rect = measure(el);
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (el.getClientRects().length === 0) return false;

  return true;
}

function isInSidebar(el: HTMLElement): boolean {
  if (el.closest("[data-tv-top-chrome]")) return false;
  return !!el.closest("[data-harbor-sidebar], [data-tv-nav-zone], aside");
}

/** Horizontal top chrome (TopDock / Royal / etc.) — not the left sidebar. */
function isInTopChrome(el: HTMLElement): boolean {
  return !!el.closest("[data-tv-top-chrome]");
}

function isInNav(el: HTMLElement): boolean {
  if (isInTopChrome(el)) return false;
  return !!el.closest("[data-tv-nav-zone], [data-harbor-sidebar], [data-harbor-nav], aside");
}

function isInHero(el: HTMLElement): boolean {
  return !!el.closest("[data-tv-hero-zone]");
}

function zoneOf(el: HTMLElement): Zone {
  const cached = measurements?.zones.get(el);
  if (cached) return cached;
  const zone = isInTopChrome(el)
    ? "chrome"
    : el.closest("[data-tv-nav-zone], [data-harbor-sidebar], [data-harbor-nav], aside")
      ? "nav"
      : isInHero(el)
        ? "hero"
        : "content";
  measurements?.zones.set(el, zone);
  return zone;
}

function getSoundType(el: HTMLElement): "light" | "movie" {
  if (isInNav(el)) return "light";
  if (
    el.closest(
      '[role="dialog"], [role="menu"], [role="tablist"], [role="switch"], form, .settings-panel',
    )
  )
    return "light";

  const isMovieContainer = el.closest(
    "[data-media-card], [data-movie-card], .media-card, [data-tv-hero-zone]",
  );
  if (
    isMovieContainer &&
    (el.querySelector("img") ||
      el.hasAttribute("data-media-card") ||
      el.classList.contains("media-card"))
  ) {
    return "movie";
  }
  return "light";
}

function getTopFocusScope(): HTMLElement | null {
  const scopes = Array.from(navigationSurfaces("scope")).filter(isVisible);
  return scopes.length ? scopes[scopes.length - 1]! : null;
}

export function getFocusable(root: ParentNode = getTopFocusScope() ?? document): HTMLElement[] {
  const all = Array.from(root.querySelectorAll<HTMLElement>(SELECTOR)).filter(isVisible);
  const set = new Set(all);
  return all.filter((el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (set.has(p)) return false;
    }
    return true;
  });
}

function isOutermostControl(el: HTMLElement, root: ParentNode): boolean {
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    if (p.matches(SELECTOR) && isVisible(p)) return false;
  }
  return true;
}

// A page needs just one control on entry. Check explicit defaults first
// and keep the same outermost-control rule as getFocusable without asking
// Blink to lay out every offscreen shelf.
function initialPageTarget(root: ParentNode, contentOnly = false) {
  const eligible = (el: HTMLElement) => {
    if ((contentOnly && zoneOf(el) !== "content") || !isVisible(el)) return false;
    return isOutermostControl(el, root);
  };
  for (const el of root.querySelectorAll<HTMLElement>("[data-tv-initial-focus]")) {
    if (el.matches(SELECTOR) && eligible(el)) return el;
  }
  for (const el of root.querySelectorAll<HTMLElement>(SELECTOR)) {
    if (eligible(el)) return el;
  }
  return null;
}

function isInPageTopbar(el: HTMLElement): boolean {
  return !!el.closest("[data-harbor-topbar-content]");
}

/** The page's main control. Pages kept mounted behind this one mark theirs too. */
function pagePrimary(root: ParentNode, onScreen = false): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>("[data-tv-initial-focus]")) {
    if (!el.matches(SELECTOR) || isInNav(el) || !isVisible(el) || !isOutermostControl(el, root))
      continue;
    if (!onScreen) return el;
    const r = measure(el);
    if (r.bottom > 0 && r.top < window.innerHeight) return el;
  }
  return null;
}

function getRect(el: HTMLElement) {
  const cached = measurements?.navRects.get(el);
  if (cached) return cached;
  const cell = el.closest<HTMLElement>(
    "[data-tv-nav-cell], [data-tv-nav-base-width], [data-tv-text-field]",
  );
  const r = measure(cell ?? el);
  const baseWidth = cell?.dataset.tvNavBaseWidth ? Number(cell.dataset.tvNavBaseWidth) : undefined;
  const rtl = cell && baseWidth ? window.getComputedStyle(cell).direction === "rtl" : false;
  const result = stableCardNavigationRect(r, baseWidth, rtl);
  measurements?.navRects.set(el, result);
  return result;
}

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function findClosestByY(from: HTMLElement, candidates: HTMLElement[]): HTMLElement | null {
  const src = getRect(from);
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === from) continue;
    const dst = getRect(el);
    const dy = Math.abs(dst.cy - src.cy);
    const dx = Math.abs(dst.cx - src.cx);
    const score = dy * 10 + dx;

    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function findClosestByX(from: HTMLElement, candidates: HTMLElement[]): HTMLElement | null {
  const src = getRect(from);
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === from) continue;
    const dst = getRect(el);
    const dx = Math.abs(dst.cx - src.cx);
    const dy = Math.abs(dst.cy - src.cy);
    const score = dx * 10 + dy;

    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

// Row wraps each card in a cell. Keep ordinary arrow presses independent of
// the number of shelves, but use spatial navigation for ambiguous cells.
function adjacentRowCard(active: HTMLElement, dir: "left" | "right", root: ParentNode) {
  const cell = active.closest<HTMLElement>(".harbor-row-track > *");
  const track = cell?.parentElement;
  if (!cell || !track || !root.contains(track) || zoneOf(active) !== "content") return null;
  const rtl = window.getComputedStyle(track).direction === "rtl";
  const next = (dir === "right") !== rtl ? cell.nextElementSibling : cell.previousElementSibling;
  if (!(next instanceof HTMLElement)) return null;
  const current = getFocusable(cell);
  if (current.length !== 1 || current[0] !== active) return null;
  const targets = getFocusable(next);
  if (targets.length !== 1 || zoneOf(targets[0]!) !== "content") return null;
  return findBest(active, targets, dir);
}

// Home wraps each shelf in a scroll anchor. Include both headers so their
// actions remain reachable. At gaps or section boundaries use the full search.
// The Games page mixes shelves, multi-line sections and single actions.
// Only compare the current section and its nearest populated sibling.
function adjacentPageSection(active: HTMLElement, dir: "up" | "down", root: ParentNode) {
  const section = active.closest<HTMLElement>("[data-page-row]");
  if (!section || !root.contains(section) || zoneOf(active) !== "content") return null;
  const current = getFocusable(section);
  if (!current.includes(active)) return null;
  let sibling: Element | null = section;
  while (sibling) {
    sibling = dir === "up" ? sibling.previousElementSibling : sibling.nextElementSibling;
    if (!sibling?.hasAttribute("data-page-row")) break;
    const cells = getFocusable(sibling);
    if (cells.length)
      return findBest(
        active,
        [...current, ...cells].filter((c) => zoneOf(c) === "content"),
        dir,
      );
  }
  return findBest(active, current, dir);
}

function adjacentShelf(active: HTMLElement, dir: "up" | "down", root: ParentNode) {
  const shell = active.closest<HTMLElement>(".harbor-row-shell");
  if (!shell || zoneOf(active) !== "content") return null;
  const anchors =
    '[data-scroll-anchor^="row:"], [data-scroll-anchor^="detail-rail:"], [data-scroll-anchor^="discover:"]';
  const anchor = shell.closest<HTMLElement>(anchors);
  const row = anchor ?? shell;
  const next = dir === "down" ? row.nextElementSibling : row.previousElementSibling;
  if (
    !root.contains(row) ||
    !(next instanceof HTMLElement) ||
    !next.matches(anchor ? anchors : ".harbor-row-shell")
  )
    return null;
  const current = getFocusable(row);
  if (!current.includes(active)) return null;
  const candidates = getFocusable(next);
  if (!candidates.length) return null;
  return findBest(
    active,
    [...current, ...candidates].filter((el) => zoneOf(el) === "content"),
    dir,
  );
}

function hasHorizontalNeighborInRow(
  active: HTMLElement,
  dir: "left" | "right",
  candidates: HTMLElement[],
): boolean {
  const src = getRect(active);
  const all = candidates.filter((el) => el !== active && !isInNav(el));
  const rowSlop = Math.max(24, src.height * 0.6);

  return all.some((el) => {
    const dst = getRect(el);
    if (Math.abs(dst.cy - src.cy) >= rowSlop) return false;
    return dir === "left" ? dst.cx < src.cx - 8 : dst.cx > src.cx + 8;
  });
}

function isTargetInHorizontalDirection(
  from: HTMLElement,
  target: HTMLElement,
  dir: "left" | "right",
): boolean {
  const fromX = getRect(from).cx;
  const targetX = getRect(target).cx;
  return dir === "left" ? targetX < fromX - 8 : targetX > fromX + 8;
}

function getActiveModal(target: HTMLElement | null): HTMLElement | null {
  const owned = target?.closest<HTMLElement>(modalSelector);
  if (owned && isVisible(owned)) return owned;
  const visible = Array.from(navigationSurfaces("modal")).filter(isVisible);
  return visible[visible.length - 1] ?? null;
}

function isLocallyManaged(target: HTMLElement | null): boolean {
  return !!target?.closest(LOCAL_KEYBOARD_SELECTOR);
}

function getDirection(e: KeyboardEvent): Dir | null {
  if (KEY_TO_DIR[e.key]) return KEY_TO_DIR[e.key];
  if (CODE_TO_DIR[e.code]) return CODE_TO_DIR[e.code];
  return KEYCODE_TO_DIR[e.keyCode] ?? null;
}

export function isBackKey(e: KeyboardEvent): boolean {
  if (BACK_KEYS.has(e.key)) return true;
  if (BACK_KEYCODES.has(e.keyCode)) return true;
  return false;
}

function getInitialFocus(list: HTMLElement[]) {
  return list.find((el) => el.hasAttribute("data-tv-initial-focus")) ?? list[0] ?? null;
}

const NAV_FOCUS_SELECTOR =
  "[data-harbor-nav], [data-tv-nav-zone] button, [data-harbor-sidebar] button, aside button, [data-tv-nav-zone] a[href], [data-harbor-sidebar] a[href], aside a[href], [data-tv-nav-zone] [data-focusable='true'], [data-harbor-sidebar] [data-focusable='true'], aside [data-focusable='true']";

export function getNavCandidates(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(NAV_FOCUS_SELECTOR)).filter(
    (el) => isVisible(el) && isInNav(el),
  );
}

export function getNavFocusTarget(root: ParentNode = document): HTMLElement | null {
  const navItems = getNavCandidates(root);

  const activeNav =
    navItems.find(
      (el) =>
        el.matches('[data-active], [aria-current="page"]') ||
        !!el.closest('[data-active], [aria-current="page"]'),
    ) ??
    navItems[0] ??
    null;

  if (activeNav) return activeNav;

  const topChrome = Array.from(
    document.querySelectorAll<HTMLElement>(
      "[data-tv-top-chrome] button, [data-tv-top-chrome] a[href]",
    ),
  ).find(isVisible);
  if (topChrome) return topChrome;
  return null;
}

export function focusNavChrome() {
  const target = getNavFocusTarget();
  if (target) {
    focusElement(target, isInTopChrome(target) ? "none" : "center");
  }
}

/** Focus the page's primary control (Play, etc.) or first content focusable. */
export function focusTvPageDefault(): void {
  if (!hasTvNavigationIntent) return;
  ensureFocusStyles();
  const scope = getTopFocusScope();
  if (scope) {
    const first = initialPageTarget(scope);
    if (first) focusElement(first);
    return;
  }
  const marked = pagePrimary(document);
  if (marked) {
    focusElement(marked);
    return;
  }
  const first = initialPageTarget(document, true);
  if (first) {
    // An asynchronous hero can leave the first action near the bottom.
    // Centering it on entry races scroll restoration and moves a visible page.
    focusElement(first, isTvBuild() ? "nearest" : "center");
    return;
  }
  const nav = getNavFocusTarget();
  if (nav && isVisible(nav)) {
    focusElement(nav, isInTopChrome(nav) ? "none" : "center");
  }
}

const MODAL_CLOSE_SELECTOR = "[data-tv-modal-close]";

/** Close the top TV focus-scoped modal via its close control, if any. */
function closeTopFocusScope(): boolean {
  if (isModalOverlayOpen()) {
    void modalOverlayClose();
    return true;
  }
  // Player root traps focus but is not dismissible — skip it.
  const scopes = Array.from(navigationSurfaces("scope")).filter(
    (el) => isVisible(el) && !el.hasAttribute("data-harbor-player"),
  );
  const scope = scopes[scopes.length - 1] ?? null;
  if (!scope) return false;
  const closer = scope.querySelector<HTMLElement>(MODAL_CLOSE_SELECTOR);
  if (!closer) return false;
  closer.click();
  return true;
}

function ensureFocusStyles() {
  if (focusStylesInjected || typeof document === "undefined") return;
  focusStylesInjected = true;

  const style = document.createElement("style");
  style.setAttribute("data-tv-focus-styles", "true");
  // TV rings are keyboard/remote affordances. Pointer modality (mouse/touch)
  // keeps native focus visuals, so every ring rule is scoped to non-pointer.
  style.textContent = `
    html:not([data-input-modality="pointer"]) [data-tv-focused="true"] {
      outline: none !important;
      box-shadow: inset 0 0 0 2px var(--color-accent) !important;
      transition: box-shadow 120ms ease;
      z-index: 20;
      position: relative;
    }

    /*
     * Text fields are often nested inside a label/card. Put the TV focus ring
     * on that visible container so Settings search looks like every other item.
     */
    html:not([data-input-modality="pointer"]) [data-tv-search-nav-focused="true"] {
      outline: none !important;
      box-shadow: inset 0 0 0 2px var(--color-accent) !important;
      transition: box-shadow 120ms ease;
      z-index: 20;
      position: relative;
    }

    html:not([data-input-modality="pointer"]) [data-tv-search-nav-focused="true"] [data-tv-focused="true"] {
      box-shadow: none !important;
    }

    /* Editing keeps the same theme-aware cue without the navigation marker. */
    html:not([data-input-modality="pointer"]) [data-tv-search-editing-focused="true"],
    html:not([data-input-modality="pointer"]) [data-search-editing="true"]:not([data-tv-focused="true"]) {
      outline: none !important;
      box-shadow: inset 0 0 0 2px var(--color-accent) !important;
      transition: box-shadow 120ms ease;
      z-index: 20;
      position: relative;
    }

    /*
     * Search overlay is a direct typing surface with its own panel styling.
     * Never ring its header container or input while editing.
     */
    html:not([data-input-modality="pointer"]) [data-search-overlay] [data-tv-search-editing-focused="true"],
    html:not([data-input-modality="pointer"]) [data-search-overlay] [data-search-editing="true"] {
      outline: none !important;
      box-shadow: none !important;
    }

    html:not([data-input-modality="pointer"]) [data-tv-search-editing-focused="true"] [data-search-editing="true"] {
      box-shadow: none !important;
    }

    /*
     * A typed field never carries the navigation ring. The markers are set from
     * several paths (nav engine, exported tvFocus, programmatic focus from a
     * dialog), so gating the writers is not enough; this removes the ring at the
     * only place that draws it.
     *
     * The repeated attribute is deliberate. The ring rules above carry both
     * !important and a :not() prefix, so a plainer selector here loses on
     * specificity and the ring survives. Repeating the marker outranks them.
     */
    html input[data-tv-focused="true"][data-tv-focused][data-tv-focused][data-tv-focused],
    html textarea[data-tv-focused="true"][data-tv-focused][data-tv-focused][data-tv-focused],
    html [contenteditable="true"][data-tv-focused="true"][data-tv-focused][data-tv-focused][data-tv-focused],
    html label[data-tv-focused="true"][data-tv-focused][data-tv-focused][data-tv-focused]:has(input, textarea),
    html [data-tv-text-field][data-tv-focused="true"][data-tv-focused][data-tv-focused][data-tv-focused],
    html [data-tv-focus-container][data-tv-focused="true"][data-tv-focused][data-tv-focused][data-tv-focused]:has(input, textarea),
    html [data-tv-search-nav-focused="true"][data-tv-search-nav-focused][data-tv-search-nav-focused][data-tv-search-nav-focused],
    html [data-tv-search-editing-focused="true"][data-tv-search-editing-focused][data-tv-search-editing-focused][data-tv-search-editing-focused],
    html [data-search-editing="true"][data-search-editing][data-search-editing][data-search-editing],
    html [data-search-nav-mode="true"][data-search-nav-mode][data-search-nav-mode][data-search-nav-mode] {
      outline: none !important;
      box-shadow: none !important;
    }
  `;
  document.head.appendChild(style);
}

function scrollNavItemIntoView(el: HTMLElement, mode: "center" | "nearest" = "center") {
  const sidebarRoot =
    el.closest<HTMLElement>("[data-harbor-sidebar]") ??
    el.closest<HTMLElement>("[data-tv-nav-zone]");
  if (!sidebarRoot) return;

  let scroller: HTMLElement | null = el.parentElement;

  while (scroller) {
    const canScroll = scroller.scrollHeight > scroller.clientHeight + 1;
    if (canScroll) break;

    if (scroller === sidebarRoot) {
      scroller = null;
      break;
    }

    scroller = scroller.parentElement;
  }

  if (!scroller && sidebarRoot.scrollHeight > sidebarRoot.clientHeight + 1) {
    scroller = sidebarRoot;
  }

  if (!scroller) return;

  const itemRect = el.getBoundingClientRect();
  const scrollerRect = scroller.getBoundingClientRect();

  if (mode === "center") {
    const itemCenter = itemRect.top + itemRect.height / 2;
    const scrollerCenter = scrollerRect.top + scrollerRect.height / 2;

    scroller.scrollTo({
      top: scroller.scrollTop + itemCenter - scrollerCenter,
      behavior: "smooth",
    });
    return;
  }

  const edgePadding = 12;

  if (itemRect.top < scrollerRect.top + edgePadding) {
    scroller.scrollBy({
      top: itemRect.top - scrollerRect.top - edgePadding,
      behavior: "smooth",
    });
  } else if (itemRect.bottom > scrollerRect.bottom - edgePadding) {
    scroller.scrollBy({
      top: itemRect.bottom - scrollerRect.bottom + edgePadding,
      behavior: "smooth",
    });
  }
}

function getSearchFocusVisual(el: HTMLElement): HTMLElement | null {
  if (!isSearchLikeField(el)) return null;

  return el.closest<HTMLElement>("label, [data-tv-text-field], [data-tv-focus-container]") ?? el;
}

let searchVisual: HTMLElement | null = null;

function clearSearchVisualFocus() {
  searchVisual?.removeAttribute("data-tv-search-nav-focused");
  searchVisual?.removeAttribute("data-tv-search-editing-focused");
  searchVisual = null;
}

/** Ring explicit field wrappers only; a bare input may live in a whole section. */
function markSearchEditingVisual(el: HTMLElement) {
  const visual = getSearchFocusVisual(el);
  if (visual && visual !== el) {
    clearSearchVisualFocus();
    searchVisual = visual;
    visual.setAttribute("data-tv-search-editing-focused", "true");
  }
}

function focusElement(el: HTMLElement, scroll: "center" | "nearest" | "none" = "center") {
  measurements = undefined;
  ensureFocusStyles();

  // Remove stale TV focus markers while keeping the marker on the new item.
  clearTvFocusRing(el);

  // With navigation off there is no remote to show a ring for, and no modality is
  // ever recorded, so the ring rules would match on every pointer focus.
  if (navEnabled) {
    // Read the unfocused radius before invalidating styles with the marker.
    if (!el.hasAttribute("data-media-card")) borrowRadius(el);
    el.setAttribute("data-tv-focused", "true");
  }
  lastFocusedEl = el;

  if (el.hasAttribute("data-focused-card")) {
    document.getElementById("root")?.setAttribute("data-card-focus-active", "");
  }

  if (
    navEnabled &&
    inputModality !== "pointer" &&
    isSearchLikeField(el) &&
    activeSearchEditEl !== el
  ) {
    // Navigation focus is not editing mode.
    el.removeAttribute("data-search-editing");
    setSearchNavMode(el);

    // Settings text fields are commonly inside a label/card. Mark that visible
    // wrapper so it receives the same orange + white focus as other nav items.
    searchVisual = getSearchFocusVisual(el);
    searchVisual?.setAttribute("data-tv-search-nav-focused", "true");
  }

  el.focus({ preventScroll: true });
  reflectCardFocus();
  if (suppressFocusScroll) return;

  if (isInHero(el)) {
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    return;
  }
  // Fixed top chrome must not scroll the page.
  if (isInTopChrome(el)) return;

  // Sidebar/nav focus scrolls only its own vertical container, never the page.
  // This still runs for "none" because that option blocks page scroll, not nav scrolling.
  if (isInSidebar(el) || isInNav(el)) {
    scrollNavItemIntoView(el, scroll === "nearest" ? "nearest" : "center");
    return;
  }

  if (scroll === "none") return;

  if (isTvBuild() && (scroll === "center" ? centerWebOsShelf(el) : revealWebOsCard(el))) return;

  // Vertical moves center the focused row/card; horizontal stays nearest so
  // Left/Right in a shelf doesn't yank the page up/down.
  el.scrollIntoView({
    block: scroll === "center" ? "center" : "nearest",
    inline: "nearest",
    behavior: "smooth",
  });
}

function clearTvFocusRing(except?: HTMLElement) {
  // A picker may transfer the ring from a newly disabled control before
  // the browser blurs it. Its marker can outlive our focus reference.
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active !== except &&
    active !== lastFocusedEl &&
    navOwnsFocus(active)
  ) {
    active.removeAttribute("data-tv-focused");
    active.style.removeProperty("border-radius");
  }
  if (lastFocusedEl && lastFocusedEl !== except) {
    lastFocusedEl.removeAttribute("data-tv-focused");
    lastFocusedEl.style.removeProperty("border-radius");
    lastFocusedEl = null;
  }

  clearSearchVisualFocus();
  reflectCardFocus();

  if (!except?.hasAttribute("data-focused-card")) {
    document.getElementById("root")?.removeAttribute("data-card-focus-active");
  }
}

function setSearchNavMode(el: HTMLElement) {
  if (!isSearchLikeField(el)) return;

  el.setAttribute("data-search-nav-mode", "true");

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.readOnly = true;
  }
}

function clearSearchNavMode(el: HTMLElement) {
  if (!isSearchLikeField(el)) return;

  el.removeAttribute("data-search-nav-mode");

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.readOnly = false;
  }
}

function enterSearchEditMode(el: HTMLElement) {
  activeSearchEditEl = el;
  clearSearchNavMode(el);

  // Editing mode is separate from TV navigation focus.
  clearTvFocusRing();
  el.removeAttribute("data-tv-focused");
  el.setAttribute("data-search-editing", "true");

  markSearchEditingVisual(el);

  el.focus({ preventScroll: true });

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {}
  }
}

function exitSearchEditMode() {
  if (!activeSearchEditEl) return;
  const el = activeSearchEditEl;
  activeSearchEditEl = null;
  el.removeAttribute("data-search-editing");
  setSearchNavMode(el);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.blur();
  }
  focusElement(el);
}

function findBest(focused: HTMLElement, candidates: HTMLElement[], dir: Dir): HTMLElement | null {
  const src = getRect(focused);
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const horizontal = dir === "left" || dir === "right";
  const rowSlop = Math.max(24, src.height * 0.6);

  for (const el of candidates) {
    if (el === focused) continue;
    const dst = getRect(el);

    if (dir === "right" && dst.cx <= src.cx + AXIS_TOLERANCE) continue;
    if (dir === "left" && dst.cx >= src.cx - AXIS_TOLERANCE) continue;
    if (dir === "down" && dst.cy <= src.cy + AXIS_TOLERANCE) continue;
    if (dir === "up" && dst.cy >= src.cy - AXIS_TOLERANCE) continue;

    // Shelves: Left/Right stay on the current row — never hop to the next shelf.
    if (horizontal && Math.abs(dst.cy - src.cy) >= rowSlop) continue;

    const primary =
      dir === "right"
        ? Math.max(0, dst.left - src.right)
        : dir === "left"
          ? Math.max(0, src.left - dst.right)
          : dir === "down"
            ? Math.max(0, dst.top - src.bottom)
            : Math.max(0, src.top - dst.bottom);

    const secondary = horizontal ? Math.abs(dst.cy - src.cy) : Math.abs(dst.cx - src.cx);
    const axisOverlap = horizontal
      ? overlap(src.top, src.bottom, dst.top, dst.bottom)
      : overlap(src.left, src.right, dst.left, dst.right);
    const overlapBonus = axisOverlap > 0 ? axisOverlap * 10 : 0;
    const score = primary * 10 + secondary * 3 - overlapBonus;

    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function getSpatialOrder(list: HTMLElement[]) {
  return [...list].sort((a, b) => {
    const ra = getRect(a);
    const rb = getRect(b);
    if (Math.abs(ra.top - rb.top) > 8) return ra.top - rb.top;
    return ra.left - rb.left;
  });
}

// Keep routine moves local to a known layout. At section boundaries, or
// when a theme rearranges the items, fall back to full spatial navigation.
function adjacentControl(active: HTMLElement, dir: Dir, root: ParentNode) {
  if (
    (active.parentElement?.hasAttribute("data-mobile-grid-posters") ||
      active.parentElement?.hasAttribute("data-manga-browse-grid") ||
      active.parentElement?.parentElement?.hasAttribute("data-virtual-grid-row")) &&
    root.contains(active)
  ) {
    const next = adjacentPoster(active, dir, false);
    if (next && next.matches(SELECTOR) && isVisible(next)) return next;
  }
  if (!root.contains(active)) return null;
  if (dir === "left" || dir === "right") {
    const bar = active.closest<HTMLElement>("[data-tv-control-bar]");
    if (!bar || !root.contains(bar)) return null;
    const controls = bar.querySelectorAll<HTMLElement>(SELECTOR);
    const index = Array.prototype.indexOf.call(controls, active);
    if (index < 0) return null;
    const step = (dir === "right") !== (window.getComputedStyle(bar).direction === "rtl") ? 1 : -1;
    for (let i = index + step; i >= 0 && i < controls.length; i += step) {
      const next = controls[i]!;
      if (!isVisible(next)) continue;
      const outer = next.parentElement?.closest(SELECTOR);
      if (outer && bar.contains(outer)) break;
      return findBest(active, [next], dir);
    }
    return null;
  }
  const sidebar = active.closest<HTMLElement>("[data-harbor-sidebar], [data-tv-nav-zone]");
  if (sidebar && root.contains(sidebar) && isInSidebar(active)) {
    return findBest(active, getFocusable(sidebar).filter(isInSidebar), dir);
  }
  if (active.parentElement?.hasAttribute("data-tv-list")) {
    const next = dir === "up" ? active.previousElementSibling : active.nextElementSibling;
    return next instanceof HTMLElement && next.matches(SELECTOR) && isVisible(next)
      ? findBest(active, [next], dir)
      : null;
  }
  const row =
    active.closest<HTMLElement>("[data-episode-slot]") ??
    active.closest<HTMLElement>("[data-episode-list-row]");
  const next = dir === "up" ? row?.previousElementSibling : row?.nextElementSibling;
  if (
    !row ||
    !(next instanceof HTMLElement) ||
    !next.matches("[data-episode-slot],[data-episode-list-row]") ||
    !root.contains(next)
  )
    return null;
  return findBest(active, [...getFocusable(row), ...getFocusable(next)], dir);
}

export function moveFocus(dir: Dir, wrap: boolean = true): void {
  if (!isTvBuild()) return moveFocusInPage(dir, wrap);
  try {
    moveFocusInPage(dir, wrap, true);
  } finally {
    measurements = undefined;
  }
}
function moveFocusInPage(dir: Dir, wrap: boolean, cacheGeometry = false): void {
  hasTvNavigationIntent = true;
  setKeysModality();
  const rawActive = document.activeElement;
  const active =
    rawActive instanceof HTMLElement &&
    rawActive !== document.body &&
    rawActive !== document.documentElement &&
    isVisible(rawActive)
      ? rawActive
      : null;
  const root = getActiveModal(active) ?? getTopFocusScope() ?? document;
  if (
    active?.dataset?.sceneHome &&
    root.contains(active) &&
    !active.dispatchEvent(new CustomEvent("harbor:scene-move", { detail: dir, cancelable: true }))
  )
    return;
  if (cacheGeometry) measurements = { rects: new Map(), zones: new Map(), navRects: new Map() };
  if (active?.dataset?.sceneCatalog && dir === "up" && root.contains(active)) {
    // The full-height surface shares its center with the search pill.
    // Prefer the preceding row or hero, even when it has scrolled offscreen.
    const page = active.closest<HTMLElement>("[data-catalog-page]");
    if (page && root.contains(page)) {
      const top = active.getBoundingClientRect().top;
      const previous = getFocusable(page).filter(
        (el) => el !== active && el.getBoundingClientRect().bottom <= top + 1,
      );
      const target = findBest(active, previous, dir) ?? previous[previous.length - 1];
      if (target) {
        SFX.navigate(dir, getSoundType(target));
        focusElement(target, "center");
        return;
      }
    }
  }
  if (active && isTvBuild()) {
    const target = adjacentControl(active, dir, root);
    if (target) {
      SFX.navigate(dir, getSoundType(target));
      focusElement(target, dir === "up" || dir === "down" ? "center" : "none");
      return;
    }
  }
  let pool: HTMLElement[] | undefined;
  const visible = () => (pool ??= getFocusable(root));
  const inZone = (zone: ReturnType<typeof zoneOf>) => visible().filter((el) => zoneOf(el) === zone);
  const scroll = dir === "left" || dir === "right" ? "nearest" : "center";
  const horizontalDir = dir === "left" || dir === "right" ? dir : null;

  // The bar is the top of the page, so Up has nowhere left to go.
  if (active && dir === "up" && isTvBuild() && isInPageTopbar(active)) return;

  // The search pill sits far from a page's Play button, so distance alone sends the
  // remote to search on the way in and past the hero on the way down.
  if (
    active &&
    isTvBuild() &&
    ((horizontalDir && isInSidebar(active)) || (dir === "down" && isInPageTopbar(active)))
  ) {
    const primary = pagePrimary(root, true);
    if (
      primary &&
      (!horizontalDir || isTargetInHorizontalDirection(active, primary, horizontalDir))
    ) {
      SFX.navigate(dir, getSoundType(primary));
      focusElement(primary, "nearest");
      return;
    }
  }

  if (active && (dir === "up" || dir === "down")) {
    const adjacent =
      adjacentShelf(active, dir, root) ??
      (isTvBuild() ? adjacentPageSection(active, dir, root) : null);
    if (adjacent) {
      SFX.navigate(dir, getSoundType(adjacent));
      focusElement(adjacent, scroll);
      return;
    }
  }

  if (active && horizontalDir && !isInSidebar(active) && !isInTopChrome(active)) {
    const adjacent = adjacentRowCard(active, horizontalDir, root);
    if (adjacent) {
      SFX.navigate(horizontalDir, getSoundType(adjacent));
      focusElement(adjacent, scroll);
      return;
    }
    if (!hasHorizontalNeighborInRow(active, horizontalDir, visible())) {
      const sidebarItems = visible().filter(
        (el) => isInSidebar(el) && isTargetInHorizontalDirection(active, el, horizontalDir),
      );
      const targetNav = findClosestByY(active, sidebarItems);
      if (targetNav && isTargetInHorizontalDirection(active, targetNav, horizontalDir)) {
        SFX.navigate(horizontalDir, getSoundType(targetNav));
        focusElement(targetNav, "none");
        return;
      }
      // The row ended away from the sidebar (or this layout has none) — stay put.
      return;
    }
  }

  if (active && horizontalDir && isInSidebar(active)) {
    const contentItems = visible().filter(
      (el) =>
        !isInSidebar(el) &&
        !isInTopChrome(el) &&
        isTargetInHorizontalDirection(active, el, horizontalDir),
    );
    const targetContent = findClosestByY(active, contentItems);
    if (targetContent && isTargetInHorizontalDirection(active, targetContent, horizontalDir)) {
      SFX.navigate(horizontalDir, getSoundType(targetContent));
      focusElement(targetContent, "center");
      return;
    }
    // Spatial match failed — force exit to first content, hero, or chrome item.
    const heroItems = inZone("hero");
    const firstHero = getInitialFocus(heroItems);
    if (firstHero) {
      SFX.navigate(horizontalDir, getSoundType(firstHero));
      focusElement(firstHero, "center");
      return;
    }
    const allContent = inZone("content");
    const firstContent = getInitialFocus(allContent);
    if (firstContent) {
      SFX.navigate(horizontalDir, getSoundType(firstContent));
      focusElement(firstContent, "center");
      return;
    }
    // No content or hero — stay in sidebar.
  }

  // Sidebar Up → jump to top chrome if present.
  if (active && dir === "up" && isInSidebar(active)) {
    const navAll = inZone("nav");
    const above = findBest(active, navAll, "up");
    if (!above) {
      const topItems = visible().filter(isInTopChrome);
      const target = findClosestByX(active, topItems) ?? topItems[0];
      if (target) {
        SFX.navigate(dir, getSoundType(target));
        focusElement(target, "none");
        return;
      }
    }
  }

  // Top chrome is its own nav strip — Down leaves to hero (if present) or page content.
  if (active && dir === "down" && isInTopChrome(active)) {
    const heroItems = inZone("hero");
    if (heroItems.length > 0) {
      const target = findClosestByX(active, heroItems) ?? getInitialFocus(heroItems);
      if (target) {
        SFX.navigate(dir, getSoundType(target));
        focusElement(target, "center");
        return;
      }
    }
    const contentItems = inZone("content");
    const target = findClosestByX(active, contentItems) ?? getInitialFocus(contentItems);
    if (target) {
      SFX.navigate(dir, getSoundType(target));
      focusElement(target, "center");
      return;
    }
  }

  const zone = active ? zoneOf(active) : "content";
  const all = inZone(zone);
  if (!all.length) {
    const nav = getNavFocusTarget();
    if (nav && isVisible(nav)) {
      SFX.navigate(dir, getSoundType(nav));
      focusElement(nav, isInTopChrome(nav) ? "none" : "center");
    }
    return;
  }

  if (!active || !all.includes(active)) {
    // Prefer page primary CTA over DOM-order (avoids sidebar collapse).
    if (zone === "content") {
      const marked = pagePrimary(root);
      if (marked) {
        focusElement(marked, "center");
        return;
      }
    }
    const first = getInitialFocus(all);
    if (first) {
      SFX.navigate(dir, getSoundType(first));
      focusElement(first, "center");
      return;
    }
    const nav = getNavFocusTarget();
    if (nav && isVisible(nav)) {
      SFX.navigate(dir, getSoundType(nav));
      focusElement(nav, isInTopChrome(nav) ? "none" : "center");
      return;
    }
    return;
  }

  if (zone === "hero" && (dir === "up" || dir === "down")) {
    const src = getRect(active);
    if (dir === "down") {
      const contentItems = inZone("content").filter((el) => getRect(el).cy > src.cy);
      const target = findClosestByX(active, contentItems) ?? getInitialFocus(contentItems);
      if (target) {
        SFX.navigate(dir, getSoundType(target));
        focusElement(target, "center");
        return;
      }
    }
    if (dir === "up") {
      const chrome = visible().filter(isInTopChrome);
      const topItems = chrome.length
        ? chrome
        : inZone("content").filter((el) => getRect(el).cy < src.cy);
      if (topItems.length > 0) {
        const target = findClosestByX(active, topItems) ?? topItems[0];
        if (target) {
          SFX.navigate(dir, getSoundType(target));
          focusElement(target, "none");
          return;
        }
      }
    }
    return;
  }

  if (zone === "chrome" && (dir === "left" || dir === "right")) {
    const sorted = [...all].sort((a, b) => getRect(a).cx - getRect(b).cx);
    if (sorted.length > 0) {
      const activeRect = getRect(active);
      let next: HTMLElement | null = null;
      if (dir === "right") {
        next = sorted.find((el) => getRect(el).cx > activeRect.cx + 4) ?? (wrap ? sorted[0] : null);
      } else {
        const leftItems = sorted.filter((el) => getRect(el).cx < activeRect.cx - 4);
        next = leftItems[leftItems.length - 1] ?? (wrap ? sorted[sorted.length - 1] : null);
      }
      if (next && next !== active) {
        SFX.navigate(dir, getSoundType(next));
        focusElement(next, "none");
        return;
      }
    }
  }

  // The bar floats over a scrolled page and would always be the nearest thing above.
  const pastTopbar = dir === "up" && zone === "content" && isTvBuild();
  const best = findBest(active, pastTopbar ? all.filter((el) => !isInPageTopbar(el)) : all, dir);
  if (best) {
    SFX.navigate(dir, getSoundType(best));
    focusElement(best, scroll);
    return;
  }

  // Don't wrap Left/Right onto another shelf when the current row is exhausted.
  if (dir === "left" || dir === "right") return;

  // Content with nowhere above → enter hero (if present) or the top chrome strip.
  if (dir === "up" && zone === "content") {
    const top = getRect(active).cy;
    const heroItems = inZone("hero").filter((el) => getRect(el).cy < top);
    if (heroItems.length > 0) {
      const target = findClosestByX(active, heroItems) ?? getInitialFocus(heroItems);
      if (target) {
        SFX.navigate(dir, getSoundType(target));
        focusElement(target, "center");
        return;
      }
    }
    const chrome = visible().filter(isInTopChrome);
    const topItems = chrome.length || !pastTopbar ? chrome : all.filter(isInPageTopbar);
    const target =
      findBest(active, topItems, "up") ?? findClosestByX(active, topItems) ?? topItems[0];
    if (target) {
      SFX.navigate(dir, getSoundType(target));
      focusElement(target, "none");
      return;
    }
  }

  // Content with nowhere below: try finding any focusable item below active, or scroll
  if (dir === "down" && zone === "content") {
    const src = getRect(active);
    const below = all.filter((el) => {
      const dst = getRect(el);
      return dst.top >= src.bottom - AXIS_TOLERANCE || dst.cy > src.cy + AXIS_TOLERANCE;
    });
    if (below.length > 0) {
      const target = findClosestByX(active, below) ?? below[0];
      if (target) {
        SFX.navigate(dir, getSoundType(target));
        focusElement(target, "center");
        return;
      }
    }
    const scroller = document.querySelector<HTMLElement>("main") ?? document.documentElement;
    if (scroller && scroller.scrollHeight > scroller.scrollTop + scroller.clientHeight + 40) {
      scroller.scrollBy({ top: 340, behavior: "smooth" });
      return;
    }
  }

  if (wrap) {
    const ordered = getSpatialOrder(all);
    const idx = ordered.indexOf(active);
    if (idx >= 0) {
      const next =
        dir === "down"
          ? (ordered[idx + 1] ?? ordered[0])
          : (ordered[idx - 1] ?? ordered[ordered.length - 1]);
      if (next) {
        SFX.navigate(dir, getSoundType(next));
        focusElement(next, scroll);
      }
    }
  }
}

type TVNavigationOptions = {
  enabled?: boolean;
  wrap?: boolean;
  arrows?: boolean;
  /** Return an initial focus target to spend this press revealing the controls. */
  revealControls?: (input: Dir | "select") => HTMLElement | null;
  onBack?: () => boolean;
  onBackToNav?: () => void;
};

type RemoteBackFns = {
  onBack?: () => boolean;
  onBackToNav?: () => void;
  wrap?: boolean;
};

let remoteBackFns: RemoteBackFns = {};
let remoteBackOwner: object | null = null;

/**
 * When a popover/menu opens, move TV focus into its data-tv-focus-scope so
 * arrows stay in the menu instead of jumping to page content underneath.
 */
export function useTvFocusScope(open: boolean, rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root) return;
      const scope = root.matches("[data-tv-focus-scope]")
        ? root
        : root.querySelector<HTMLElement>("[data-tv-focus-scope]");
      if (!scope || !isVisible(scope)) return;
      const target =
        scope.querySelector<HTMLElement>("[data-tv-initial-focus]") ??
        getFocusable(scope)[0] ??
        null;
      if (target) focusElement(target);
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, rootRef]);
}

export function useKeyboardNavigation(options: TVNavigationOptions = {}) {
  const { enabled = true, wrap = true, arrows = true, onBack, onBackToNav } = options;
  const onBackRef = useRef(onBack);
  const onBackToNavRef = useRef(onBackToNav);
  const wrapRef = useRef(wrap);
  const arrowsRef = useRef(arrows);
  const revealRef = useRef(options.revealControls);
  revealRef.current = options.revealControls;
  onBackRef.current = onBack;
  onBackToNavRef.current = onBackToNav;
  wrapRef.current = wrap;
  arrowsRef.current = arrows;

  useEffect(() => {
    navEnabled = enabled;
    if (enabled) return;
    clearTvFocusRing();
    if (activeSearchEditEl) {
      activeSearchEditEl.removeAttribute("data-search-editing");
      activeSearchEditEl = null;
    }
    document.querySelectorAll<HTMLElement>('[data-search-nav-mode="true"]').forEach((field) => {
      clearSearchNavMode(field);
    });
  }, [enabled]);

  // Focus styling needs input modality even when TV navigation is disabled.
  useEffect(() => {
    const onPointerDown = () => setPointerModality();
    const onPointerMove = (e: PointerEvent) => notePointerMove(e.screenX, e.screenY);
    const onWheel = () => setPointerModality();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab") setKeysModality();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("wheel", onWheel, { capture: true, passive: true });
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  // F6 is WebView2 pane-focus: on this frameless window it tears down the
  // renderer instead. Nothing binds F6, so swallow it before default handling.
  useEffect(() => {
    const swallowF6 = (e: KeyboardEvent) => {
      if (e.key !== "F6" || e.defaultPrevented) return;
      e.preventDefault();
    };
    window.addEventListener("keydown", swallowF6);
    return () => window.removeEventListener("keydown", swallowF6);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const owner = {};

    const runBack = () => {
      SFX.close();
      if (closeTopFocusScope()) return true;
      const modal = getActiveModal(
        document.activeElement instanceof HTMLElement ? document.activeElement : null,
      );
      if (modal) {
        const closer = modal.querySelector<HTMLElement>(MODAL_CLOSE_SELECTOR);
        if (closer) {
          closer.click();
          return true;
        }
        // Dialog without an explicit closer (e.g. search before TvModalClose) —
        // fall through to onBack so App can dismiss it.
      }
      const handled = onBackRef.current ? onBackRef.current() : false;
      if (!handled) {
        if (onBackToNavRef.current) {
          onBackToNavRef.current();

          // Let React/App finish restoring the nav, then focus and center
          // the active orange item so the orange and white markers stay together.
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(focusNavChrome);
          });
        } else {
          focusNavChrome();
        }
      }
      return true;
    };

    remoteBackFns = {
      onBack: () => runBack(),
      onBackToNav: onBackToNav ? () => onBackToNavRef.current?.() : undefined,
      wrap,
    };
    remoteBackOwner = owner;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // These portals own their nearest-layer Back behavior. App's capture
      // listener mounts first, so even Escape must reach the owning surface.
      if (navigationSurfaces("context")[0]) {
        if (isBackKey(e) && e.key !== "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          dispatchTvNav("back", e.repeat);
        }
        return;
      }

      // Tab is native keyboard navigation, but does not call moveFocus().
      // Restore keyboard modality so its focus cues are not hidden after mouse use.
      if (e.key === "Tab") setKeysModality();
      reflectCardFocus();

      const target = e.target instanceof HTMLElement ? e.target : null;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;

      const activeIsSearch = isSearchLikeField(active);
      const isEditingSearch = !!activeSearchEditEl && activeSearchEditEl === active;
      const isNavigatingSearch =
        activeIsSearch &&
        !!active?.hasAttribute("data-search-nav-mode") &&
        !e.isComposing &&
        e.key !== "Process" &&
        document.hasFocus();

      const isSearchOverlayAutoText =
        !!active &&
        active.matches("[data-tv-text-auto]") &&
        !!active.closest("[data-search-overlay]");

      /*
       * Search Overlay is a direct typing surface, not a TV navigation surface.
       * Keep the global Back/Escape behavior, but pass every other key directly
       * to the input, including arrows, text, Enter and Backspace.
       */
      if (isSearchOverlayAutoText) {
        clearSearchNavMode(active);
        activeSearchEditEl = active;
        active.removeAttribute("data-tv-focused");
        active.setAttribute("data-search-editing", "true");
        // Drop stale rings elsewhere, then ring this field's own container.
        clearSearchVisualFocus();
        markSearchEditingVisual(active);

        if (isBackKey(e)) {
          e.preventDefault();
          e.stopPropagation();
          active.removeAttribute("data-search-editing");
          activeSearchEditEl = null;
          runBack();
        }
        return;
      }

      if (e.key === "Escape" && isEditingSearch) {
        e.preventDefault();
        e.stopPropagation();
        SFX.close();
        exitSearchEditMode();
        return;
      }

      if (isBackKey(e)) {
        // Always swallow Back/Escape so WebView/OS never treat it as close-app.
        e.preventDefault();
        e.stopPropagation();
        // A held key repeats keydown. Once the first press closes the top layer
        // (e.g. player chat history), a repeat would fall through to leaving
        // the player. The player's own shortcut handler ignores repeats too.
        if (e.repeat) return;
        runBack();
        return;
      }

      const targetIsRange =
        target instanceof HTMLInputElement &&
        target.type === "range" &&
        !target.disabled &&
        document.activeElement === target;

      const targetIsSelect =
        target instanceof HTMLSelectElement &&
        !target.disabled &&
        document.activeElement === target;

      const dir = getDirection(e);

      const select =
        e.key === "Enter" || e.code === "Enter" || e.keyCode === 13 || e.keyCode === 23;
      if (
        revealRef.current &&
        (dir || select) &&
        !e.shiftKey &&
        !isEditable(target) &&
        !isLocallyManaged(target) &&
        !getActiveModal(active) &&
        !getTopFocusScope()?.matches(":not([data-harbor-player])")
      ) {
        const control = revealRef.current(dir ?? "select");
        if (control) {
          e.preventDefault();
          e.stopPropagation();
          hasTvNavigationIntent = true;
          setKeysModality();
          focusElement(control, "none");
          return;
        }
      }

      // The open manga reader owns its directional shortcuts. Do not steal
      // them for global spatial focus navigation, even if focus is on body.
      if (
        dir &&
        !e.shiftKey &&
        navigationSurfaces("reader")[0] &&
        !document.querySelector(
          '[data-reader-panel],[data-reader-keyboard-overlay],[data-dropdown-menu],dialog[open],[aria-modal="true"]',
        ) &&
        !targetIsRange &&
        !targetIsSelect &&
        !isEditable(target) &&
        !isLocallyManaged(target)
      )
        return;

      if (dir && (targetIsRange || targetIsSelect)) {
        if (!arrowsRef.current) return;
        if (targetIsRange && (dir === "left" || dir === "right")) return;
        e.preventDefault();
        e.stopPropagation();
        moveFocus(dir, wrapRef.current);
        return;
      }

      if (dir && activeIsSearch && !isEditingSearch) {
        if (!arrowsRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        moveFocus(dir, wrapRef.current);
        return;
      }

      if (!isNavigatingSearch && !shouldHandleGlobalKeyboardEvent(e)) return;
      if (isLocallyManaged(target)) return;
      if (activeIsSearch && isEditingSearch) return;
      if (isEditable(target) && !isSearchLikeField(target)) return;

      if (dir) {
        if (!arrowsRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        moveFocus(dir, wrapRef.current);
        return;
      }

      const isCenter =
        CENTER_KEYCODES.has(e.keyCode) ||
        e.key === "Enter" ||
        e.code === "Enter" ||
        e.key === " " ||
        e.code === "Space";

      if (activeIsSearch && !isEditingSearch && !isCenter) {
        const wouldEditText =
          e.key.length === 1 ||
          e.key === "Backspace" ||
          e.key === "Delete" ||
          e.key === "Home" ||
          e.key === "End";

        if (wouldEditText) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      if (!isCenter) return;
      if (isLocallyManaged(target)) return;

      const currentActive =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // There is no control to activate when focus is on the document.
      // A synthetic body click would swallow the player's Space shortcut.
      if (
        !currentActive ||
        currentActive === document.body ||
        currentActive === document.documentElement
      )
        return;

      // OK can open a new page before the first directional press on a TV.
      // Native buttons handle Enter themselves, so record navigation intent here.
      hasTvNavigationIntent = true;

      if (isSearchLikeField(currentActive)) {
        e.preventDefault();
        e.stopPropagation();
        SFX.open();
        enterSearchEditMode(currentActive);
        return;
      }

      if (isEditable(currentActive) && !isSearchLikeField(currentActive)) return;

      const nativeClickable = currentActive.matches(
        'button, a[href], input[type="button"], input[type="submit"], input[type="checkbox"], input[type="radio"]',
      );
      if (e.key === " " && nativeClickable) return;
      if (e.key === "Enter" && nativeClickable) return;

      e.preventDefault();
      e.stopPropagation();
      currentActive.click();
    };

    const onBeforeInput = (e: InputEvent) => {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!active || !isSearchLikeField(active)) return;
      if (!active.hasAttribute("data-search-nav-mode")) return;

      e.preventDefault();
      e.stopPropagation();
    };

    const onFocusIn = (e: FocusEvent) => {
      const field = e.target instanceof HTMLElement ? e.target : null;
      if (inputModality !== "keys" || !field) return;
      if (field.matches("[data-tv-text-auto]") || activeSearchEditEl === field) return;

      if (!isSearchLikeField(field) || !field.closest("[data-tv-text-field]")) {
        clearTvFocusRing(field);
        return;
      }

      const visual = getSearchFocusVisual(field);
      const alreadyMarked =
        field.hasAttribute("data-search-nav-mode") &&
        field.hasAttribute("data-tv-focused") &&
        visual?.hasAttribute("data-tv-search-nav-focused");
      if (!alreadyMarked) focusElement(field, "nearest");
    };

    const onPointerDown = (e: PointerEvent) => {
      setPointerModality();
      const pointerTarget = e.target instanceof HTMLElement ? e.target : null;
      const clickedTextField = pointerTarget?.closest<HTMLElement>("input, textarea");
      const clickedSearch =
        clickedTextField && isSearchLikeField(clickedTextField) ? clickedTextField : null;

      if (activeSearchEditEl && activeSearchEditEl !== clickedSearch) {
        activeSearchEditEl.removeAttribute("data-search-editing");
        setSearchNavMode(activeSearchEditEl);
        activeSearchEditEl = null;
      }

      clearTvFocusRing();

      // Mouse/touch on any supported search/text field enters editing mode
      // immediately without requiring Enter or Space.
      if (clickedSearch) {
        clearSearchNavMode(clickedSearch);

        window.requestAnimationFrame(() => {
          enterSearchEditMode(clickedSearch);
        });
        return;
      }

      // Clicking anywhere else exits TV navigation focus.
      window.requestAnimationFrame(() => {
        clearTvFocusRing();

        const focused =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;

        // Menus and embedded surfaces own focus; blurring their host can close
        // a menu before the pointer's click reaches the selected item.
        if (focused && !isEditable(focused) && !isLocallyManaged(focused)) focused.blur();
      });
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("beforeinput", onBeforeInput, true);
    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("focusin", reflectCardFocus, true);
    window.addEventListener("focusout", reflectCardFocus, true);
    window.addEventListener("pointerdown", onPointerDown, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeinput", onBeforeInput, true);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("focusin", reflectCardFocus, true);
      window.removeEventListener("focusout", reflectCardFocus, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      if (remoteBackOwner === owner) {
        remoteBackFns = {};
        remoteBackOwner = null;
      }
      if (activeSearchEditEl) {
        activeSearchEditEl.removeAttribute("data-search-editing");
        activeSearchEditEl = null;
      }

      document.querySelectorAll<HTMLElement>('[data-search-nav-mode="true"]').forEach((field) => {
        clearSearchNavMode(field);
      });
    };
    // onBack/onBackToNav are mirrored into refs — omit them so unstable inline
    // callbacks (for example, in the player) do not rebind the capture listener.
  }, [enabled, wrap, arrows]);
}

const TV_NAV_KEY: Record<Dir | "back" | "prevTab" | "nextTab" | "options", string> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  back: "Escape",
  prevTab: "PageUp",
  nextTab: "PageDown",
  options: "ContextMenu",
};

/**
 * Gamepad / remote entry point.
 * Direct movement keeps smooth HTPC behavior, while auxiliary buttons
 * dispatch synthetic key events.
 */
export function dispatchTvNav(
  action: Dir | "select" | "back" | "home" | "prevTab" | "nextTab" | "options",
  repeat = false,
): void {
  hasTvNavigationIntent = true;
  const contextLayer = navigationSurfaces("context")[0];
  if (contextLayer) {
    hoveredEl = null;
    const active = document.activeElement;
    const sink = active instanceof HTMLElement ? active : window;
    const key = action === "select" ? "Enter" : action === "home" ? "Home" : TV_NAV_KEY[action];
    if (key) {
      const event = new KeyboardEvent("keydown", {
        key,
        code: key,
        bubbles: true,
        cancelable: true,
        repeat,
      });
      sink.dispatchEvent(event);
      // Synthetic Enter has no native button activation. Give the owning layer
      // first refusal, then activate its still-focused command exactly once.
      if (
        action === "select" &&
        !repeat &&
        !event.defaultPrevented &&
        active instanceof HTMLElement &&
        active.isConnected &&
        document.activeElement === active &&
        active.closest("[data-harbor-context-layer],[data-harbor-image-viewer]") &&
        !isEditable(active)
      )
        active.click();
    }
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("harbor:user-activity"));
  }

  if (action === "home") {
    const homeNav = document.querySelector('[data-harbor-nav="home"]');
    if (homeNav instanceof HTMLElement) homeNav.click();
    return;
  }

  if (action === "select") {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = hoveredEl ?? active;

    if (target && isSearchLikeField(target)) {
      SFX.open();
      enterSearchEditMode(target);
      return;
    }

    if (target && !isEditable(target)) {
      if (target !== active) target.focus({ preventScroll: true });
      target.click();
    }
    return;
  }

  if (action === "back") {
    const handled = remoteBackFns.onBack?.() ?? false;
    if (handled) return;
    if (remoteBackFns.onBackToNav) remoteBackFns.onBackToNav();
    else focusNavChrome();
    return;
  }

  const anchor = hoveredEl;
  const fromHover = !!anchor;
  if (anchor) {
    anchor.focus({ preventScroll: true });
    hoveredEl = null;
  }

  if (action === "up" || action === "down" || action === "left" || action === "right") {
    suppressFocusScroll = fromHover;
    moveFocus(action, remoteBackFns.wrap ?? true);
    suppressFocusScroll = false;
    return;
  }

  const key = TV_NAV_KEY[action];
  if (key) {
    suppressFocusScroll = fromHover;
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, repeat }),
    );
    suppressFocusScroll = false;
  }
}
