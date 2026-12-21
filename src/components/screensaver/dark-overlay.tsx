import { createPortal } from "react-dom";
import { useEffect, useState, type CSSProperties } from "react";
import { ScreensaverClockFace, useScreensaverClock } from "./screensaver-clock";

const CLOCK_OFFSETS = [
  { x: 0, y: 0 },
  { x: -8, y: 5 },
  { x: 6, y: -4 },
  { x: -4, y: -7 },
] as const;

const CLOCK_ANCHORS: CSSProperties[] = [
  { bottom: "3rem", insetInlineEnd: "3rem" },
  { top: "3rem", insetInlineEnd: "3rem" },
  { top: "3rem", insetInlineStart: "3rem" },
  { bottom: "3rem", insetInlineStart: "3rem" },
];
const CLOCK_ORBIT_MS = 60_000;
const CLOCK_MOVE_MS = 5 * 60_000;
const CLOCK_DIM_MS = 10 * 60_000;
const DESKTOP_DIM_MS = 1200;

export function DarkOverlay({
  visible,
  onDismiss,
  showClock,
  hideUnderlyingApp = false,
}: {
  visible: boolean;
  onDismiss: () => void;
  showClock: boolean;
  hideUnderlyingApp?: boolean;
}) {
  useEffect(() => {
    if (!visible || !hideUnderlyingApp) return;
    const style = document.createElement("style");
    style.textContent = "#root{visibility:hidden}";
    const timer = window.setTimeout(() => document.head.appendChild(style), DESKTOP_DIM_MS);
    return () => {
      window.clearTimeout(timer);
      style.remove();
    };
  }, [visible, hideUnderlyingApp]);

  const overlay = (
    <div
      role="presentation"
      aria-hidden
      onPointerDown={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      className={`fixed inset-0 z-[200] cursor-none select-none bg-black ${
        visible ? "" : "pointer-events-none"
      }`}
      style={{
        opacity: visible ? 1 : 0,
        transition: `opacity ${visible ? 900 : 420}ms ease-out`,
        willChange: "opacity",
      }}
    >
      {showClock && <DarkClock visible={visible} />}
    </div>
  );
  return hideUnderlyingApp ? createPortal(overlay, document.body) : overlay;
}

function DarkClock({ visible }: { visible: boolean }) {
  const [dimmed, setDimmed] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setDimmed(false);
    const timer = window.setTimeout(() => setDimmed(true), CLOCK_DIM_MS);
    return () => window.clearTimeout(timer);
  }, [visible]);

  const fade = "transition-colors duration-[5000ms] ease-in-out";
  const { time, date } = useScreensaverClock();
  const [orbitPosition, setOrbitPosition] = useState(
    () => Math.floor(Date.now() / 60_000) % CLOCK_OFFSETS.length,
  );
  const [anchorPosition, setAnchorPosition] = useState(
    () => Math.floor(Date.now() / CLOCK_MOVE_MS) % CLOCK_ANCHORS.length,
  );

  useEffect(() => {
    const id = window.setInterval(
      () => setOrbitPosition((current) => (current + 1) % CLOCK_OFFSETS.length),
      CLOCK_ORBIT_MS,
    );
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(
      () => setAnchorPosition((current) => (current + 1) % CLOCK_ANCHORS.length),
      CLOCK_MOVE_MS,
    );
    return () => window.clearInterval(id);
  }, []);

  const offset = CLOCK_OFFSETS[orbitPosition];
  return (
    <div
      className="absolute motion-reduce:!transition-none"
      style={{
        ...CLOCK_ANCHORS[anchorPosition],
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        transition: "inset 2s ease-in-out, transform 28s ease-in-out",
      }}
    >
      <ScreensaverClockFace
        time={time}
        date={date}
        timeClassName={dimmed ? `text-white/55 ${fade}` : "text-white/80"}
        dateClassName={dimmed ? `text-white/35 ${fade}` : "text-white/55"}
      />
    </div>
  );
}
