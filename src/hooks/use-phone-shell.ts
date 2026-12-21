import { isMobilePhoneLayout, TABLET_SHELL_QUERY } from "@/lib/platform";
import { useMedia } from "./use-media";

/** True while a touch build shows the phone shell; a landscape tablet gets the desktop one. */
export function usePhoneShell(): boolean {
  const tablet = useMedia(TABLET_SHELL_QUERY);
  return isMobilePhoneLayout() && !tablet;
}
