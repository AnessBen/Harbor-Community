import { ArrowRight, X } from "lucide-react";
import { useLayoutEffect } from "react";
import tmdbLogo from "@/assets/addon-logos/tmdb.png";
import { useT } from "@/lib/i18n";
import { useOnboarding } from "@/lib/onboarding";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";

const KEY = "tmdb-nudge";

// Several pages stay mounted at once, so the flag goes only when the last bar does.
let shown = 0;
function flagShown(delta: 1 | -1): void {
  shown += delta;
  document.documentElement.toggleAttribute("data-tmdb-nudge-shown", shown > 0);
}

export function TmdbNudge({ suppress }: { suppress?: boolean } = {}) {
  const { settings } = useSettings();
  const { isDismissed, dismiss } = useOnboarding();
  const { openSettings } = useView();
  const t = useT();

  const visible = !settings.tmdbKey && !isDismissed(KEY) && !suppress;

  useLayoutEffect(() => {
    if (!visible) return;
    flagShown(1);
    return () => flagShown(-1);
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      data-tmdb-nudge
      className="group animate-nudge-in flex items-center gap-4 rounded-2xl border border-edge-soft bg-elevated/95 px-5 py-4 backdrop-blur-md shadow-[0_18px_50px_-20px_rgba(0,0,0,0.6)]"
    >
      <img
        src={tmdbLogo}
        alt="TMDB"
        className="h-10 w-10 shrink-0 rounded-full object-cover"
        draggable={false}
      />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-ink">
          {t("Add a TMDB key for the full Harbor")}
        </p>
        <p className="text-[12.5px] text-ink-subtle">
          {t("Free key unlocks Trending, In Theaters, and per-service catalogs. 60 seconds.")}
        </p>
      </div>
      <button
        data-tmdb-setup
        onClick={() => openSettings("library", "providers", "Metadata providers")}
        className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[13px] font-semibold text-canvas transition-transform hover:scale-[1.03] active:scale-[0.97]"
      >
        {t("Set up")}
        <ArrowRight size={13} strokeWidth={2.6} className="dir-icon" />
      </button>
      <button
        data-tmdb-dismiss
        onClick={() => dismiss(KEY)}
        aria-label={t("Dismiss")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-raised hover:text-ink"
      >
        <X size={15} />
      </button>
    </div>
  );
}
