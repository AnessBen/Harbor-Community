import "./lib/random-uuid";
import "core-js/actual/array/at";
import "core-js/actual/string/at";
import "core-js/actual/object/has-own";
import "core-js/actual/structured-clone";
import { installAbortMethods } from "./lib/webos-abort";
import { prefetchCustomThemes } from "./lib/theme-storage";
import { watchRemovedImages } from "./lib/webos-images";
import "wicg-inert";
import { bpCardArt } from "./views/big-picture/bp-art";
import { bpIntroPoolLoad } from "./views/big-picture/bp-intro-pool";

installAbortMethods(AbortSignal, AbortController);

// Chromium 87 drops inline aspect ratios. A collapsed card is rejected by
// the focus engine. Let the webOS stylesheet reserve the box before art loads.
if (!CSS.supports("aspect-ratio", "1")) {
  Object.defineProperty(CSSStyleDeclaration.prototype, "aspectRatio", {
    configurable: true,
    get() {
      return this.getPropertyValue("--webos-aspect");
    },
    set(value: string) {
      const [width, height = 1] = String(value).split("/").map(Number);
      if (width > 0 && height > 0) {
        this.setProperty("--webos-aspect", value);
        this.removeProperty("--webos-card-height");
        if (/^(clamp\(|[0-9.]+(?:px|vw|vh)$)/.test(this.width))
          this.setProperty(
            "--webos-card-height",
            "calc(" + this.width + " * " + height / width + ")",
          );
        this.setProperty("--webos-height", (100 * height) / width + "%");
      } else {
        this.removeProperty("--webos-aspect");
        this.removeProperty("--webos-height");
        this.removeProperty("--webos-card-height");
      }
    },
  });
}

const remoteKeys: Record<number, string> = {
  461: "Escape",
  415: "MediaPlay",
  19: "MediaPause",
  413: "MediaStop",
  412: "MediaRewind",
  417: "MediaFastForward",
};

// Translate LG key codes before either Harbor focus engine sees the event.
function handleRemote(event: KeyboardEvent) {
  const key = remoteKeys[event.keyCode];
  if (!key || event.key === key) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  (event.target ?? window).dispatchEvent(
    new KeyboardEvent(event.type, {
      key,
      code: key,
      bubbles: true,
      cancelable: true,
      repeat: event.repeat,
    }),
  );
}

window.addEventListener("keydown", handleRemote, true);
window.addEventListener("keyup", handleRemote, true);
// The launch screen is already visible while SystemJS loads the main graph.
// Use one small set of thumbnails and let the normal splash teardown own it.
function showPosterWall() {
  const boot = document.getElementById("harbor-boot");
  if (!boot) return;
  const posters = bpIntroPoolLoad()
    .filter((url) => url.startsWith("https://"))
    .slice(0, 15);
  if (posters.length < 15) return;
  const wall = document.createElement("div");
  wall.className = "webos-poster-wall";
  for (const url of posters) {
    const img = new Image();
    img.alt = "";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.src = bpCardArt(url, 180) ?? url;
    wall.append(img);
  }
  boot.prepend(wall);
}
if (typeof document !== "undefined") {
  void prefetchCustomThemes();
  showPosterWall();
  const stop = watchRemovedImages(document.body);
  if (import.meta.hot) import.meta.hot.dispose(stop);
}
void import("./main");
