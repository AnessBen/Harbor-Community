import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ambientVideoProps } from "@/lib/ambient-video";
import { screensaverMediaSrc } from "@/lib/screensaver/media";
import type { ScreensaverMedia } from "@/lib/settings/types";

function loadTimeout(kind: ScreensaverMedia["kind"]) {
  return kind === "video" ? 5000 : 3000;
}

export function CustomMediaOverlay({
  media,
  playlist,
  rotationSeconds,
  shuffle = false,
  visible,
  onDismiss,
  onFail,
}: {
  media: ScreensaverMedia;
  playlist: ScreensaverMedia[];
  rotationSeconds: number;
  shuffle?: boolean;
  visible: boolean;
  onDismiss: () => void;
  onFail: (id: string) => void;
}) {
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  const playlistIds = useMemo(() => playlist.map((item) => item.id).join("\u0000"), [playlist]);
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(
      0,
      playlist.findIndex((item) => item.id === media.id),
    ),
  );
  const current = playlist[currentIndex % playlist.length] ?? media;
  const [displayed, setDisplayed] = useState(current);
  const [outgoing, setOutgoing] = useState<ScreensaverMedia | null>(null);
  const [crossfading, setCrossfading] = useState(false);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const ready = loadedId === displayed.id;
  const [rotationReady, setRotationReady] = useState(false);
  const [videoEnded, setVideoEnded] = useState(false);
  const pending = current.id !== displayed.id;
  const currentSrc = screensaverMediaSrc(current.path, current.kind);
  const mediaRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = mediaRef.current;
    if (!visible || pending || !video) return;
    let cancelled = false;
    video.muted = true;
    void video.play().catch(() => {
      if (!cancelled) onFailRef.current(displayed.id);
    });
    return () => {
      cancelled = true;
      video.pause();
    };
  }, [visible, pending, displayed.id]);

  const selectedId = useRef(media.id);
  useEffect(() => {
    const previous = selectedId.current;
    selectedId.current = media.id;
    // A fallback selection after removal must not override the successor.
    if (previous === media.id || !playlist.some((item) => item.id === previous)) return;
    setCurrentIndex(
      Math.max(
        0,
        playlist.findIndex((item) => item.id === media.id),
      ),
    );
  }, [media.id, playlist]);

  useEffect(() => {
    // A failed item leaves the playlist. Preserve the position so its successor
    // is selected instead of jumping back to the initially selected item.
    setCurrentIndex((index) => (playlist.length > 0 ? index % playlist.length : 0));
  }, [playlist.length, playlistIds]);

  useEffect(() => {
    if (!visible || (!pending && ready)) return;
    if (!currentSrc) {
      onFailRef.current(current.id);
      return;
    }
    const timer = window.setTimeout(() => onFailRef.current(current.id), loadTimeout(current.kind));
    return () => window.clearTimeout(timer);
  }, [visible, ready, pending, current.id, current.kind, currentSrc]);

  useEffect(() => {
    setRotationReady(false);
    setVideoEnded(displayed.kind !== "video");
    if (pending || !visible || !ready || rotationSeconds === 0 || playlist.length < 2) return;
    // Start the interval after the current item is on screen. A free-running
    // interval can cancel a slow preload before it has a chance to display.
    const id = window.setTimeout(() => setRotationReady(true), rotationSeconds * 1000);
    return () => window.clearTimeout(id);
  }, [pending, visible, ready, rotationSeconds, playlist.length, displayed.id, displayed.kind]);

  useEffect(() => {
    if (
      !visible ||
      !ready ||
      pending ||
      !rotationReady ||
      rotationSeconds === 0 ||
      playlist.length < 2 ||
      (displayed.kind === "video" && !videoEnded)
    )
      return;
    setRotationReady(false);
    setCurrentIndex((index) => {
      if (!shuffle) return (index + 1) % playlist.length;
      const offset = 1 + Math.floor(Math.random() * (playlist.length - 1));
      return (index + offset) % playlist.length;
    });
  }, [
    visible,
    ready,
    pending,
    rotationReady,
    rotationSeconds,
    playlist.length,
    displayed.kind,
    videoEnded,
    shuffle,
  ]);

  const promote = useCallback(() => {
    setOutgoing(displayed);
    setCrossfading(false);
    setDisplayed(current);
    setLoadedId(current.id);
  }, [current, displayed]);

  useEffect(() => {
    if (!visible || !pending || !currentSrc || current.kind === "video") return;
    const image = new Image();
    image.onload = promote;
    image.onerror = () => onFailRef.current(current.id);
    image.src = currentSrc;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [current, currentSrc, promote, visible, pending]);

  useEffect(() => {
    if (!outgoing) return;
    const frame = requestAnimationFrame(() => setCrossfading(true));
    const clear = window.setTimeout(() => setOutgoing(null), 900);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(clear);
    };
  }, [outgoing]);

  const incoming = pending && visible && current.kind === "video" ? current : null;
  return (
    <div
      role="presentation"
      aria-hidden
      onPointerDown={(e) => {
        e.preventDefault();
        onDismiss();
      }}
      className={`fixed inset-0 z-[200] cursor-none select-none overflow-hidden bg-black ${
        visible ? "" : "pointer-events-none"
      }`}
      style={{
        opacity: visible && loadedId !== null ? 1 : 0,
        transition: `opacity ${visible ? 900 : 420}ms ease-out`,
        willChange: "opacity",
      }}
    >
      {/* Stable keys promote the prepared video and retain the old element through the fade. */}
      {[displayed, outgoing?.id === incoming?.id ? null : outgoing, incoming].map((item) => {
        if (!item) return null;
        const active = item.id === displayed.id;
        const preparing = pending && item.id === current.id;
        const src = item.id === current.id ? currentSrc : screensaverMediaSrc(item.path, item.kind);
        if (!src) return null;
        const shown = active ? !outgoing || crossfading : !preparing && !crossfading;
        const fail = () => {
          if (visible && item.id === current.id) onFailRef.current(item.id);
        };
        return (
          <div
            key={item.id}
            className={`absolute inset-0 transition-opacity duration-[900ms] ${
              shown ? "opacity-100" : "opacity-0"
            }`}
          >
            {item.kind === "video" ? (
              <video
                {...ambientVideoProps}
                ref={active ? mediaRef : null}
                src={src}
                preload="auto"
                loop={rotationSeconds === 0 || playlist.length < 2}
                muted
                playsInline
                disablePictureInPicture
                onError={fail}
                onLoadedData={active ? () => setLoadedId(item.id) : undefined}
                onCanPlay={preparing && visible ? promote : undefined}
                onEnded={active ? () => setVideoEnded(true) : undefined}
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={src}
                alt=""
                draggable={false}
                onError={fail}
                onLoad={active ? () => setLoadedId(item.id) : undefined}
                className="h-full w-full object-cover"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
