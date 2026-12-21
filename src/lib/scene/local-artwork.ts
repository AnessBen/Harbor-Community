// webOS gives file:// images separate origins. They display in an img
// but taint a canvas on upload. Only load known public package assets.
export function isPackageImage(path: string) {
  // Vite expands imported provider logos to absolute package URLs.
  // Restrict reads to the current app's own hashed assets.
  if (
    path.startsWith("file:") &&
    typeof location !== "undefined" &&
    location.protocol === "file:"
  ) {
    const assets = new URL("./assets/", location.href).href;
    return (
      path.startsWith(assets) &&
      /^(?:tmdb|imdb|mdblist|letterboxd|trakt|stremio|nuvio|simkl|anilist|mal|refract)-[\w-]{8}\.png$/.test(
        path.slice(assets.length),
      )
    );
  }
  return /^\.\/(?:awards|avatars|explore-icons|player-icons|provider-icons|reader-icons|remote-icons|universe-logos)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:png|webp|jpe?g|svg)$/i.test(
    path,
  );
}

const pending = new Map<string, Promise<Blob>>();
function readImage(path: string) {
  const existing = pending.get(path);
  if (existing) return existing;
  const request = new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", path);
    xhr.responseType = "blob";
    xhr.timeout = 5000;
    xhr.onload = () => (xhr.response?.size ? resolve(xhr.response) : reject());
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject();
    xhr.send();
  }).finally(() => pending.delete(path));
  pending.set(path, request);
  return request;
}

// Removing src on a detached image can leave a viewport-change listener
// in Blink. An explicit empty source cancels the load without that listener.
export function releaseSceneImage(image: HTMLImageElement | null | undefined) {
  if (!image) return;
  image.onload = image.onerror = null;
  image.src = "";
}

// webOS synchronously registers each object URL with the browser process.
// Keep the small, immutable provider set for this document's lifetime.
// The browser releases these URLs on unload, including after a TV reload.
const providerUrls = new Map<string, string>();
let providerBytes = 0;

export function loadSceneImage(image: HTMLImageElement, path: string) {
  if (location.protocol !== "file:" || !isPackageImage(path)) {
    image.src = path;
    return;
  }
  const cached = providerUrls.get(path);
  if (cached) {
    image.src = cached;
    return;
  }
  void readImage(path).then(
    (blob) => {
      if (!image.onload) return;
      // Another consumer of the same pending read may have published it.
      const shared = providerUrls.get(path);
      if (shared) {
        image.src = shared;
        return;
      }
      const url = URL.createObjectURL(blob);
      image.src = url;
      if (
        path.startsWith("./provider-icons/") &&
        providerUrls.size < 32 &&
        providerBytes + blob.size <= 512 * 1024
      ) {
        providerUrls.set(path, url);
        providerBytes += blob.size;
        return;
      }
      const release = () => URL.revokeObjectURL(url);
      void image.decode().then(release, release);
    },
    () => image.onerror?.(new Event("error")),
  );
}
