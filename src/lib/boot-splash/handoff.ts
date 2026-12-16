import type { BootSplashHandle } from "./handle";

export type HandOffDeps = {
  handle: BootSplashHandle | null;
  revealRoot: () => void;
  dismissBootSplash: () => void;
  /** `splash.removed`, which today's fade marks when the splash is gone. */
  markRemoved: () => void;
  /** Ends the startup trace, as today's fade does; here once the dock has recorded its outcome. */
  finishTrace: () => void;
  mark: (name: string) => void;
};

/**
 * Hands the screen from the splash to Home. A running sail-in docks and reveals Home itself, once
 * the arrival has ended; anything else takes today's path: reveal now, fade the splash in 280 ms.
 */
export function handOffSplash(deps: HandOffDeps): void {
  const { handle } = deps;
  if (handle && (handle.state === "arriving" || handle.state === "resting")) {
    deps.mark("splash.reveal-called");
    handle.dock({
      revealHome: () => {
        deps.revealRoot();
        deps.mark("splash.fade-start");
      },
      backdropGone: deps.markRemoved,
      dockEnded: deps.finishTrace,
    });
    return;
  }
  deps.revealRoot();
  deps.dismissBootSplash();
}
