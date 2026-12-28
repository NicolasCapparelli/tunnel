import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  PanResponder,
  PixelRatio,
  StyleSheet,
  View,
} from "react-native";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { useAuroraVariant } from "@aurora/react-native";
import {
  createPrismRenderer,
  PRISM_STAGE,
  PrismMotion,
  toRgb,
  type PrismPalette,
} from "@quanta/shared/prism";
import type { AppIconId } from "@quanta/shared/quanta";
import { getMobileAppIconSource } from "./app-icons";
import { useColors } from "./colors";

export interface PrismTypingEvent {
  seq: number;
  dir: 1 | -1;
}

interface Prism3DProps {
  typingEvent: PrismTypingEvent;
  launchPulse: number;
  size?: number;
  /** Stops redrawing while something covers the prism. */
  paused?: boolean;
  /** Stands in on a phone that can't draw the prism. */
  appIcon?: AppIconId;
}

/** Drawn once at this size and scaled from there, so the keyboard never resizes the GL surface. */
const DRAWN = 220;
/**
 * Drawn at two pixels a point and enlarged from there. Glass has no detail finer than that, and it
 * saves about half the pixels on a dense screen, for whatever else is moving.
 */
const DETAIL = Math.min(1, 2 / PixelRatio.get());
/** At rest it only drifts, and 60 frames a second is plenty even on a 120 Hz screen. */
const RESTING_FRAME_MS = 14;

/** The glass prism. Its frames go straight to the GPU, without rendering React. */
export default memo(function Prism3D({
  typingEvent,
  launchPulse,
  size = DRAWN,
  paused = false,
  appIcon,
}: Prism3DProps) {
  const c = useColors();
  const dark = useAuroraVariant().appearance === "dark";
  const [reducedMotion, setReducedMotion] = useState(false);
  const [failed, setFailed] = useState(false);
  const motion = useRef(new PrismMotion()).current;
  const drawRef = useRef<(() => void) | null>(null);
  const shown = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(size / DRAWN / DETAIL)).current;

  const palette = useRef<PrismPalette>(null!);
  palette.current = useMemo(
    () => ({
      primary: toRgb(c.primary, [0.16, 0.4, 0.34]),
      ink: toRgb(c.ink, [0.18, 0.25, 0.23]),
      dark,
    }),
    [c.primary, c.ink, dark],
  );

  const onContextCreate = (gl: ExpoWebGLRenderingContext) => {
    try {
      const render = createPrismRenderer(gl);
      drawRef.current = () => {
        render(motion, palette.current, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.endFrameEXP();
      };
      drawRef.current();
      Animated.timing(shown, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    } catch (e) {
      console.warn("The prism can't be drawn here.", e);
      drawRef.current = null;
      setFailed(true);
    }
  };

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReducedMotion);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    Animated.timing(scale, {
      toValue: size / DRAWN / DETAIL,
      duration: reducedMotion ? 0 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [size]);

  const seenKey = useRef(typingEvent.seq);
  useEffect(() => {
    if (typingEvent.seq === seenKey.current) return;
    seenKey.current = typingEvent.seq;
    motion.nudge(typingEvent.dir);
  }, [typingEvent]);

  const seenLaunch = useRef(launchPulse);
  useEffect(() => {
    if (launchPulse === seenLaunch.current) return;
    seenLaunch.current = launchPulse;
    if (!reducedMotion) motion.fire();
  }, [launchPulse]);

  useEffect(() => {
    if (paused || failed) return;
    if (reducedMotion) {
      drawRef.current?.();
      return;
    }
    let last = performance.now();
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick);
      const now = performance.now();
      if (motion.resting && now - last < RESTING_FRAME_MS) return;
      motion.step(now - last);
      last = now;
      drawRef.current?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [reducedMotion, paused, failed]);

  // Still, but never in the wrong colours.
  useEffect(() => {
    if (reducedMotion || paused) drawRef.current?.();
  }, [c.primary, c.ink, dark]);

  const still = useRef(false);
  still.current = reducedMotion;
  const responder = useMemo(() => {
    let lastDx = 0;
    let lastDy = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 2 || Math.abs(g.dy) > 2,
      onPanResponderGrant: () => {
        lastDx = 0;
        lastDy = 0;
        motion.grab();
      },
      onPanResponderMove: (_, g) => {
        motion.drag(g.dx - lastDx, g.dy - lastDy);
        lastDx = g.dx;
        lastDy = g.dy;
        if (still.current) drawRef.current?.();
      },
      onPanResponderRelease: () => motion.release(),
      onPanResponderTerminate: () => motion.release(),
    });
  }, []);

  const stage = DRAWN * PRISM_STAGE * DETAIL;
  return (
    <View
      style={[styles.wrap, { width: size, height: size }]}
      {...responder.panHandlers}
      hitSlop={size * 0.1}
      accessibilityLabel="Interactive 3D Prism"
      accessibilityHint="Drag to spin the prism"
    >
      {failed ? (
        <Image source={getMobileAppIconSource(appIcon)} style={styles.fallback} />
      ) : (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: (size - stage) / 2,
            top: (size - stage) / 2,
            width: stage,
            height: stage,
            opacity: shown,
            transform: [{ scale }],
          }}
        >
          <GLView style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} />
        </Animated.View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center" },
  fallback: { width: "44%", height: "44%", borderRadius: 24 },
});
