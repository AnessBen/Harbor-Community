import { usesAndroidMpv } from "@/lib/platform";

const phone = usesAndroidMpv();

/** Music videos resolve through yt-dlp, which phones do not have. */
export const musicVideosAvailable = !phone;

/** The levels and visualizer read the desktop engine's sound meter. */
export const soundMeterAvailable = !phone;

/** The phone build of libmpv has no FFmpeg filters: no equalizer, pitch, reverb or balance. */
export const soundFiltersAvailable = !phone;
