import { useEffect, useRef, useState } from "react";
import {
  createPrismRenderer,
  PRISM_STAGE,
  PrismMotion,
  toRgb,
  type PrismPalette,
} from "@quanta/shared/prism";
import type { QuantaSettings } from "@quanta/shared/quanta";
import { getAppIconSrc } from "./app-icons";

export interface PrismTypingEvent {
  seq: number;
  dir: 1 | -1;
}

interface Prism3DProps {
  typingEvent: PrismTypingEvent;
  launchPulse: number;
  themeKey?: string;
  size?: number;
  /** Stands in where WebGL is missing. */
  appIcon?: QuantaSettings["appIcon"];
}

function readPalette(): PrismPalette {
  const css = getComputedStyle(document.documentElement);
  const ink = toRgb(css.getPropertyValue("--ink"), [0.18, 0.25, 0.23]);
  return {
    primary: toRgb(css.getPropertyValue("--accent"), [0.16, 0.4, 0.34]),
    ink,
    // Light text means a dark page.
    dark: ink[0] + ink[1] + ink[2] > 1.5,
  };
}

/** The glass prism. Its frames go straight to the canvas, without rendering React. */
export default function Prism3D({
  typingEvent,
  launchPulse,
  themeKey,
  size = 228,
  appIcon,
}: Prism3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const motion = useRef<PrismMotion>(null!);
  motion.current ??= new PrismMotion();
  const palette = useRef<PrismPalette>(null!);
  palette.current ??= readPalette();
  const drawRef = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );

  const stage = Math.round(size * PRISM_STAGE);
  // Never below 2, so its edges stay clean on an ordinary screen too.
  const pixels = Math.round(stage * Math.max(2, window.devicePixelRatio || 1));

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq?.addEventListener?.("change", onChange);
    return () => mq?.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const start = () => {
      try {
        const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
        if (!gl) throw new Error("WebGL 2 is not available.");
        const render = createPrismRenderer(gl);
        drawRef.current = () =>
          render(motion.current, palette.current, canvas.width, canvas.height);
        drawRef.current();
      } catch (e) {
        console.warn("The prism can't be drawn here.", e);
        setFailed(true);
      }
    };
    // The system may take the context back, after sleep for one.
    const onLost = (e: Event) => {
      e.preventDefault();
      drawRef.current = null;
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", start);
    start();
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", start);
      drawRef.current = null;
    };
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      palette.current = readPalette();
      drawRef.current?.();
    });
    return () => cancelAnimationFrame(id);
  }, [themeKey, pixels]);

  const seenKey = useRef(typingEvent.seq);
  useEffect(() => {
    if (typingEvent.seq === seenKey.current) return;
    seenKey.current = typingEvent.seq;
    motion.current.nudge(typingEvent.dir);
  }, [typingEvent]);

  const seenLaunch = useRef(launchPulse);
  useEffect(() => {
    if (launchPulse === seenLaunch.current) return;
    seenLaunch.current = launchPulse;
    if (!reducedMotion) motion.current.fire();
  }, [launchPulse]);

  useEffect(() => {
    if (reducedMotion) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      frame = requestAnimationFrame(tick);
      // At rest it only drifts, and 60 frames a second is plenty.
      if (motion.current.resting && now - last < 14) return;
      motion.current.step(now - last);
      last = now;
      drawRef.current?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [reducedMotion]);

  const release = () => {
    if (!motion.current.dragging) return;
    motion.current.release();
    setDragging(false);
  };

  return (
    <div
      className={`prism-3d-wrap${dragging ? " dragging" : ""}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label="Interactive 3D Prism"
      title="Drag to spin"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        motion.current.grab();
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!motion.current.dragging) return;
        motion.current.drag(e.movementX, e.movementY);
        if (reducedMotion) drawRef.current?.();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      {failed ? (
        <img src={getAppIconSrc(appIcon)} alt="" width={size * 0.44} />
      ) : (
        <canvas
          ref={canvasRef}
          width={pixels}
          height={pixels}
          style={{ width: stage, height: stage }}
        />
      )}
    </div>
  );
}
