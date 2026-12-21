import { setItemWithRecovery } from "@/lib/storage-recovery";

/**
 * The Settings switch for the launch animation. It lives in its own key, not in the
 * per-profile settings, because `index.html` must read it before any profile is chosen.
 * Absent means on.
 */
export const LAUNCH_ANIMATION_KEY = "harbor.launch-animation.v1";

const changed = "harbor:launch-animation";

export function readLaunchAnimation(): boolean {
  try {
    return localStorage.getItem(LAUNCH_ANIMATION_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writeLaunchAnimation(on: boolean): void {
  if (readLaunchAnimation() === on) return;
  try {
    if (on) localStorage.removeItem(LAUNCH_ANIMATION_KEY);
    // A full store frees cached data and tries again, as other choices do.
    else if (!setItemWithRecovery(LAUNCH_ANIMATION_KEY, "off")) return;
  } catch {
    return;
  }
  window.dispatchEvent(new Event(changed));
}

export function subscribeLaunchAnimation(listener: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === LAUNCH_ANIMATION_KEY || event.key === null) listener();
  };
  window.addEventListener(changed, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", storage);
  };
}
