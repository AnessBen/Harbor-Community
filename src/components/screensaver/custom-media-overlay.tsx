import { useEffect, useMemo, useRef, useState } from "react";
import { ambientVideoProps, markAmbientVideo } from "@/lib/ambient-video";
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
  const src = screensaverMediaSrc(displayed.path);
  const mediaRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = mediaRef.current;
    if (!video) return;
    if (visible) void video.play().catch(() => {});
    else video.pause();
  }, [visible, displayed.id]);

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

  const pending = current.id !== displayed.id;
  useEffect(() => {
    if (!visible || ready || pending) return;
    const timer = window.setTimeout(
      () => onFailRef.current(displayed.id),
      loadTimeout(displayed.kind),
    );
    return () => window.clearTimeout(timer);
  }, [visible, ready, pending, displayed.id, displayed.kind]);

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

  useEffect(() => {
    if (!visible || !pending) return;
    const nextSrc = screensaverMediaSrc(current.path);
    let cancelled = false;
    const deadline = window.setTimeout(() => {
      if (cancelled) return;
      cancelled = true;
      onFailRef.current(current.id);
    }, loadTimeout(current.kind));
    const showWhenReady = () => {
      if (!cancelled) {
        window.clearTimeout(deadline);
        setOutgoing(displayed);
        setCrossfading(false);
        setDisplayed(current);
      }
    };

    if (current.kind === "video") {
      const video = document.createElement("video");
      video.preload = "auto";
      video.muted = true;
      markAmbientVideo(video);
      video.oncanplay = showWhenReady;
      video.onerror = () => {
        if (!cancelled) {
          window.clearTimeout(deadline);
          onFailRef.current(current.id);
        }
      };
      video.src = nextSrc;
      video.load();
      return () => {
        cancelled = true;
        video.oncanplay = null;
        video.onerror = null;
        window.clearTimeout(deadline);
        video.removeAttribute("src");
        video.load();
      };
    }

    const image = new Image();
    image.onload = showWhenReady;
    image.onerror = () => {
      if (!cancelled) {
        window.clearTimeout(deadline);
        onFailRef.current(current.id);
      }
    };
    image.src = nextSrc;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
      window.clearTimeout(deadline);
    };
  }, [current, displayed.id, visible, pending]);

  useEffect(() => {
    if (!outgoing) return;
    const frame = requestAnimationFrame(() => setCrossfading(true));
    const clear = window.setTimeout(() => setOutgoing(null), 900);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(clear);
    };
  }, [outgoing]);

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
      {outgoing && (
        <div
          className={`absolute inset-0 transition-opacity duration-[900ms] ${
            crossfading ? "opacity-0" : "opacity-100"
          }`}
        >
          {outgoing.kind === "video" ? (
            <video
              {...ambientVideoProps}
              src={screensaverMediaSrc(outgoing.path)}
              autoPlay
              muted
              playsInline
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              aria-hidden
              className="h-full w-full bg-cover bg-center"
              style={{ backgroundImage: `url(${screensaverMediaSrc(outgoing.path)})` }}
            />
          )}
        </div>
      )}
      <div
        className={`h-full w-full transition-opacity duration-[900ms] ${
          outgoing && !crossfading ? "opacity-0" : "opacity-100"
        }`}
      >
        {displayed.kind === "video" ? (
          <video
            {...ambientVideoProps}
            key={src}
            ref={(el) => {
              mediaRef.current = el;
              if (el) el.muted = true;
            }}
            src={src}
            autoPlay
            loop={rotationSeconds === 0 || playlist.length < 2}
            muted
            playsInline
            disablePictureInPicture
            onError={() => onFailRef.current(displayed.id)}
            onLoadedData={() => setLoadedId(displayed.id)}
            onEnded={() => setVideoEnded(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <img
            key={src}
            src={src}
            alt=""
            draggable={false}
            onError={() => onFailRef.current(displayed.id)}
            onLoad={() => setLoadedId(displayed.id)}
            className="h-full w-full object-cover"
          />
        )}
      </div>
    </div>
  );
}
