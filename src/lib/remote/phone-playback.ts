import type { Meta } from "../cinemeta";
import type { PlayEpisode } from "../view";

type Send = (meta: Meta, episode: PlayEpisode | undefined, resume: boolean) => void;
let destination: Send | null = null;

export function bindPhonePlayback(send: Send) {
  destination = send;
  return () => {
    if (destination === send) destination = null;
  };
}

// The host resolves its own streams. Device files and stream credentials stay local.
export function sendPhonePlayback(meta: Meta, episode?: PlayEpisode, resume = true) {
  if (
    !destination ||
    !meta.id ||
    !["movie", "series", "anime"].includes(meta.type) ||
    /^(?:local|magnet|file|content|https?|iptv|download|torrent):/i.test(meta.id)
  )
    return false;
  destination(meta, episode, resume);
  return true;
}
