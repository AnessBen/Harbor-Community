// The packaged TV entry marks the startup sheet. Place the complete
// cascade in the same position, ahead of compatibility and user styles.
export function loadWebOsGamesStyles() {
  const startup = document.querySelector<HTMLLinkElement>("link[data-webos-games]");
  const href = startup?.dataset.webosGames;
  if (!startup || !href) return;
  return new Promise<void>((resolve, reject) => {
    const full = document.createElement("link");
    full.rel = "stylesheet";
    full.href = href;
    full.onload = () => {
      startup.remove();
      resolve();
    };
    full.onerror = () => {
      full.remove();
      reject(new Error("Unable to load the bundled Games stylesheet"));
    };
    startup.after(full);
  });
}
