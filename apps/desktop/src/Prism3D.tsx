import { useEffect, useMemo, useRef, useState } from "react";

type Vec3 = [number, number, number];

// Sleek elongated low-poly crystal prism (longer faceted center belt: 14 verts, 24 faces)
function buildPrismMesh(): { verts: Vec3[]; faces: [number, number, number][] } {
  const verts: Vec3[] = [];
  const faces: [number, number, number][] = [];
  const sides = 6;
  const rUpper = 0.62;
  const rLower = 0.62;
  const yTop = 1.56;
  const yUpper = 0.68;
  const yLower = -0.68;
  const yBottom = -1.56;

  verts.push([0, yTop, 0]);
  verts.push([0, yBottom, 0]);

  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    verts.push([Math.cos(a) * rUpper, yUpper, Math.sin(a) * rUpper]);
  }
  for (let i = 0; i < sides; i++) {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    verts.push([Math.cos(a) * rLower, yLower, Math.sin(a) * rLower]);
  }

  for (let i = 0; i < sides; i++) {
    const u0 = 2 + i;
    const u1 = 2 + ((i + 1) % sides);
    const l0 = 8 + i;
    const l1 = 8 + ((i + 1) % sides);
    faces.push([0, u1, u0]);
    faces.push([u0, u1, l0]);
    faces.push([u1, l1, l0]);
    faces.push([1, l0, l1]);
  }

  return { verts, faces };
}

function parseColor(
  raw: string,
  fallback: [number, number, number],
): [number, number, number] {
  const s = raw.trim();
  if (s.startsWith("#")) {
    const clean = s.slice(1);
    if (clean.length === 6) {
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
    }
    if (clean.length === 3) {
      return [
        parseInt(clean[0] + clean[0], 16),
        parseInt(clean[1] + clean[1], 16),
        parseInt(clean[2] + clean[2], 16),
      ];
    }
  }
  const rgbMatch = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return fallback;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
  alpha = 1,
): string {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * k);
  const g = Math.round(a[1] + (b[1] - a[1]) * k);
  const bl = Math.round(a[2] + (b[2] - a[2]) * k);
  return alpha < 1
    ? `rgba(${r},${g},${bl},${alpha.toFixed(2)})`
    : `rgb(${r},${g},${bl})`;
}

interface Shard {
  da: number;
  speed: number;
  size: number;
  color: string;
  phase: number;
}

interface LaunchState {
  active: boolean;
  angle: number;
  progress: number;
  absorbed: boolean;
  shards: Shard[];
}

export interface PrismTypingEvent {
  seq: number;
  dir: 1 | -1;
}

interface Prism3DProps {
  typingEvent: PrismTypingEvent;
  launchPulse: number;
  themeKey?: string;
  size?: number;
}

const PRISM_RAYS = [
  { offset: -0.2, color: "#6fe0c2", speed: 0.92 },
  { offset: 0, color: "#63b8e8", speed: 1.08 },
  { offset: 0.2, color: "#f0c67a", speed: 0.86 },
];

function readPalette(): {
  primaryRgb: [number, number, number];
  surfaceRgb: [number, number, number];
  deepRgb: [number, number, number];
  inkRgb: [number, number, number];
  primaryCss: string;
  inkCss: string;
} {
  if (typeof window === "undefined") {
    return {
      primaryRgb: [111, 224, 194],
      surfaceRgb: [46, 56, 70],
      deepRgb: [33, 42, 54],
      inkRgb: [232, 240, 246],
      primaryCss: "#6fe0c2",
      inkCss: "#e8f0f6",
    };
  }
  const cs = getComputedStyle(document.documentElement);
  const primaryCss = cs.getPropertyValue("--accent").trim() || "#6fe0c2";
  const surfaceCss = cs.getPropertyValue("--paper").trim() || "#3a4859";
  const deepCss = cs.getPropertyValue("--inset").trim() || "#2d3948";
  const inkCss = cs.getPropertyValue("--ink").trim() || "#e8f0f6";
  return {
    primaryRgb: parseColor(primaryCss, [111, 224, 194]),
    surfaceRgb: parseColor(surfaceCss, [58, 72, 89]),
    deepRgb: parseColor(deepCss, [45, 57, 72]),
    inkRgb: parseColor(inkCss, [232, 240, 246]),
    primaryCss,
    inkCss,
  };
}

export default function Prism3D({
  typingEvent,
  launchPulse,
  themeKey,
  size = 228,
}: Prism3DProps) {
  const mesh = useMemo(() => buildPrismMesh(), []);
  const [palette, setPalette] = useState(readPalette);
  const [dragging, setDragging] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => setPalette(readPalette()));
    return () => cancelAnimationFrame(id);
  }, [themeKey]);

  const rotRef = useRef({
    y: 0.4,
    x: 0.24,
    z: 0.06,
    velY: 0.0085,
    velX: 0,
    scale: 1,
    flash: 0,
    dragging: false,
    lastClientX: 0,
    lastClientY: 0,
  });

  const launchRef = useRef<LaunchState>({
    active: false,
    angle: -Math.PI / 2,
    progress: 0,
    absorbed: false,
    shards: [],
  });

  const [, setFrame] = useState(0);

  const prevSeq = useRef(typingEvent.seq);
  useEffect(() => {
    if (typingEvent.seq !== prevSeq.current) {
      prevSeq.current = typingEvent.seq;
      const r = rotRef.current;
      if (typingEvent.dir > 0) {
        r.velY = Math.min(0.28, Math.max(r.velY, 0.02) + 0.055);
      } else {
        r.velY = Math.max(-0.28, Math.min(r.velY, -0.02) - 0.065);
      }
    }
  }, [typingEvent.seq, typingEvent.dir]);

  const prevLaunch = useRef(launchPulse);
  useEffect(() => {
    if (launchPulse !== prevLaunch.current) {
      prevLaunch.current = launchPulse;
      // Shoot outward through the upper/side refraction arc (away from the bottom input box)
      const angle = -Math.PI * (0.14 + Math.random() * 0.72);
      const shardColors = ["#6fe0c2", "#63b8e8", "#f0c67a", "#cbd8e3"];
      launchRef.current = {
        active: true,
        angle,
        progress: 0,
        absorbed: false,
        shards: Array.from({ length: 12 }, (_, idx) => ({
          da: (idx - 5.5) * 0.14 + (Math.random() - 0.5) * 0.22,
          speed: 0.48 + Math.random() * 0.72,
          size: 2.0 + Math.random() * 2.6,
          color: shardColors[idx % shardColors.length],
          phase: Math.random() * Math.PI * 2,
        })),
      };
      // Gentle anticipation spin as the quantum enters from the composer
      rotRef.current.velY = Math.min(
        0.22,
        Math.max(rotRef.current.velY, 0.05) + 0.08,
      );
      rotRef.current.scale = 0.95;
    }
  }, [launchPulse]);

  useEffect(() => {
    if (reducedMotion) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(48, Math.max(6, now - last)) / 16.667;
      last = now;

      const r = rotRef.current;
      if (!r.dragging) {
        r.y += r.velY * dt;
        r.x += r.velX * dt;
        const targetX = 0.24 + Math.sin(r.y * 0.42) * 0.12;
        r.x = targetX + (r.x - targetX) * Math.pow(0.96, dt);
        r.velX *= Math.pow(0.92, dt);
        r.z = Math.cos(r.y * 0.31) * 0.08;
        const idle = 0.0085;
        r.velY = idle + (r.velY - idle) * Math.pow(0.96, dt);
        r.scale = 1 + (r.scale - 1) * Math.pow(0.84, dt);
        r.flash *= Math.pow(0.86, dt);
        if (r.flash < 0.01) r.flash = 0;
      }

      const l = launchRef.current;
      if (l.active) {
        l.progress += 0.024 * dt;
        // At 0.34 the rising quantum hits the core of the prism -> refract & shoot out!
        if (!l.absorbed && l.progress >= 0.34) {
          l.absorbed = true;
          r.velY = Math.min(0.36, Math.max(r.velY, 0.12) + 0.18);
          r.velX = (Math.random() - 0.5) * 0.11;
          r.scale = 1.14;
          r.flash = 0.75;
        }
        if (l.progress >= 1) {
          l.active = false;
          l.progress = 0;
          l.absorbed = false;
        }
      }

      setFrame((f) => (f + 1) & 0xffff);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reducedMotion]);

  const { primaryRgb, surfaceRgb, deepRgb, inkRgb, primaryCss, inkCss } = palette;
  const { y: ry, x: rx, z: rz, scale, flash } = rotRef.current;
  const cx = size / 2;
  const cy = size / 2;
  const fov = size * 1.48;
  const camZ = 4.85;

  const cosY = Math.cos(ry),
    sinY = Math.sin(ry);
  const cosX = Math.cos(rx),
    sinX = Math.sin(rx);
  const cosZ = Math.cos(rz),
    sinZ = Math.sin(rz);

  const transformed: Vec3[] = mesh.verts.map(([vx, vy, vz]) => {
    const x1 = vx * cosY - vz * sinY;
    const z1 = vx * sinY + vz * cosY;
    const y2 = vy * cosX - z1 * sinX;
    const z2 = vy * sinX + z1 * cosX;
    const x3 = x1 * cosZ - y2 * sinZ;
    const y3 = x1 * sinZ + y2 * cosZ;
    return [x3 * scale, y3 * scale, z2 * scale];
  });

  const projected = transformed.map(([x, y, z]) => {
    const p = fov / (camZ - z);
    return { x: cx + x * p, y: cy - y * p, z };
  });

  const light: Vec3 = [-0.45, 0.72, 0.53];
  const lLen = Math.hypot(light[0], light[1], light[2]);
  const lx = light[0] / lLen,
    ly = light[1] / lLen,
    lz = light[2] / lLen;

  const renderedFaces = mesh.faces
    .map(([i0, i1, i2], idx) => {
      const v0 = transformed[i0];
      const v1 = transformed[i1];
      const v2 = transformed[i2];
      const e1x = v1[0] - v0[0],
        e1y = v1[1] - v0[1],
        e1z = v1[2] - v0[2];
      const e2x = v2[0] - v0[0],
        e2y = v2[1] - v0[1],
        e2z = v2[2] - v0[2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const ux = nx / nLen,
        uy = ny / nLen,
        uz = nz / nLen;
      if (uz <= -0.08) return null;

      // Refined matte frosted-mineral Dusk shading (soft Lambertian diffuse, no glossy glare)
      const diff = Math.max(0, ux * lx + uy * ly + uz * lz);
      const rim = Math.pow(1 - Math.max(0, uz), 2.2) * 0.16;
      const avgZ = (v0[2] + v1[2] + v2[2]) / 3;

      const tone = Math.min(0.88, 0.16 + diff * 0.44 + rim + flash * 0.24);
      const bodyRgb = idx % 2 === 0 ? deepRgb : surfaceRgb;
      const fill = mixRgb(bodyRgb, primaryRgb, tone * 0.52, 0.94);
      const stroke = mixRgb(
        surfaceRgb,
        primaryRgb,
        Math.min(0.72, 0.34 + diff * 0.22 + flash * 0.28),
        0.48,
      );

      const p0 = projected[i0];
      const p1 = projected[i1];
      const p2 = projected[i2];
      return {
        idx,
        avgZ,
        points: `${p0.x.toFixed(1)},${p0.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`,
        fill,
        stroke,
      };
    })
    .filter((f): f is NonNullable<typeof f> => f !== null)
    .sort((a, b) => a.avgZ - b.avgZ);

  // Two-phase launch:
  // Phase 1 (0..0.34): Quantum rises from the input box below into the prism center.
  // Phase 2 (0.34..1): Prism refracts and shoots the quantum outward with rays & shards.
  const launch = launchRef.current;
  const INTAKE_END = 0.34;
  const intakePhase = launch.active && launch.progress < INTAKE_END;
  const intakeT = Math.min(1, launch.progress / INTAKE_END);
  const intakeEased = 1 - Math.pow(1 - intakeT, 2.2);
  const intakeStartY = size + 44;
  const intakeY = intakeStartY + (cy - intakeStartY) * intakeEased;
  const intakeTailY = Math.min(intakeStartY, intakeY + 34 * (1 - intakeT * 0.4));
  const intakeAlpha = Math.min(1, intakeT * 2.5) * (1 - Math.max(0, (intakeT - 0.85) / 0.15) * 0.35);

  const shootPhase = launch.active && launch.progress >= INTAKE_END;
  const shootT = shootPhase
    ? Math.min(1, (launch.progress - INTAKE_END) / (1 - INTAKE_END))
    : 0;
  const eased = 1 - Math.pow(1 - shootT, 3);
  const ring2Eased = 1 - Math.pow(1 - Math.max(0, (shootT - 0.1) / 0.9), 2.4);
  const travel = size * 0.72 * eased;
  const tailStart = Math.max(0, travel - 54 * (1 - shootT * 0.55));
  const qx = cx + Math.cos(launch.angle) * travel;
  const qy = cy + Math.sin(launch.angle) * travel;
  const tx = cx + Math.cos(launch.angle) * tailStart;
  const ty = cy + Math.sin(launch.angle) * tailStart;
  const launchAlpha = Math.max(0, 1 - shootT * 1.08);

  return (
    <div
      className={"prism-3d-wrap" + (dragging ? " dragging" : "")}
      style={{ width: size, height: size }}
      role="img"
      aria-label="Interactive 3D Prism — drag to spin"
      title="Drag to spin"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = rotRef.current;
        r.dragging = true;
        r.lastClientX = e.clientX;
        r.lastClientY = e.clientY;
        r.velY = 0;
        r.velX = 0;
        r.scale = 1.05;
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const r = rotRef.current;
        if (!r.dragging) return;
        const dx = e.clientX - r.lastClientX;
        const dy = e.clientY - r.lastClientY;
        r.lastClientX = e.clientX;
        r.lastClientY = e.clientY;
        const stepY = dx * 0.015;
        const stepX = -dy * 0.013;
        r.y += stepY;
        r.x = Math.max(-1.25, Math.min(1.25, r.x + stepX));
        r.velY = Math.max(-0.42, Math.min(0.42, stepY * 0.95));
        r.velX = Math.max(-0.26, Math.min(0.26, stepX * 0.88));
        setFrame((f) => (f + 1) & 0xffff);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        rotRef.current.dragging = false;
        setDragging(false);
      }}
      onPointerCancel={() => {
        rotRef.current.dragging = false;
        setDragging(false);
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ overflow: "visible", display: "block" }}
      >
        {/* Dual expanding refraction shockwave rings (Phase 2) */}
        {shootPhase && (
          <>
            <circle
              cx={cx}
              cy={cy}
              r={18 + eased * (size * 0.52)}
              fill="none"
              stroke={primaryCss}
              strokeWidth={1.8 * launchAlpha}
              strokeOpacity={launchAlpha * 0.55}
            />
            <circle
              cx={cx}
              cy={cy}
              r={12 + ring2Eased * (size * 0.42)}
              fill="none"
              stroke={inkCss}
              strokeWidth={1.1}
              strokeOpacity={launchAlpha * 0.28}
            />
          </>
        )}

        {/* Phase 1: Quantum rising from the input box into the 3D Prism */}
        {intakePhase && (
          <>
            <line
              x1={cx}
              y1={intakeTailY}
              x2={cx}
              y2={intakeY}
              stroke={primaryCss}
              strokeWidth={3.2}
              strokeLinecap="round"
              strokeOpacity={intakeAlpha * 0.85}
            />
            <circle
              cx={cx}
              cy={intakeY}
              r={11 * (1 - intakeT * 0.25)}
              fill={primaryCss}
              fillOpacity={intakeAlpha * 0.3}
            />
            <circle
              cx={cx}
              cy={intakeY}
              r={5.2 * (1 - intakeT * 0.2)}
              fill={inkCss}
              fillOpacity={intakeAlpha * 0.95}
            />
          </>
        )}

        {/* Faceted elongated matte 3D low-poly prism */}
        {renderedFaces.map((f) => (
          <polygon
            key={f.idx}
            points={f.points}
            fill={f.fill}
            stroke={f.stroke}
            strokeWidth={0.85}
            strokeLinejoin="round"
          />
        ))}

        {/* Phase 2: Prismatic refraction beams + comet + twinkling diamond shards */}
        {shootPhase && (
          <>
            {PRISM_RAYS.map((ray, rIdx) => {
              const rAngle = launch.angle + ray.offset;
              const rDist = travel * ray.speed;
              const rTail = Math.max(0, rDist - 42 * (1 - shootT * 0.5));
              return (
                <line
                  key={`ray-${rIdx}`}
                  x1={cx + Math.cos(rAngle) * rTail}
                  y1={cy + Math.sin(rAngle) * rTail}
                  x2={cx + Math.cos(rAngle) * rDist}
                  y2={cy + Math.sin(rAngle) * rDist}
                  stroke={ray.color}
                  strokeWidth={2.0 * (1 - shootT * 0.4)}
                  strokeLinecap="round"
                  strokeOpacity={launchAlpha * 0.72}
                />
              );
            })}
            <line
              x1={tx}
              y1={ty}
              x2={qx}
              y2={qy}
              stroke={primaryCss}
              strokeWidth={3.4 * (1 - shootT * 0.35)}
              strokeLinecap="round"
              strokeOpacity={launchAlpha * 0.9}
            />
            <circle
              cx={qx}
              cy={qy}
              r={12 * (1 - shootT * 0.25)}
              fill={primaryCss}
              fillOpacity={launchAlpha * 0.3}
            />
            <circle
              cx={qx}
              cy={qy}
              r={5.5 * (1 - shootT * 0.3)}
              fill={inkCss}
              fillOpacity={launchAlpha * 0.95}
            />
            {launch.shards.map((s, idx) => {
              const dist = travel * s.speed;
              const a = launch.angle + s.da;
              const sx = cx + Math.cos(a) * dist;
              const sy = cy + Math.sin(a) * dist;
              const sz = s.size * (1 - shootT * 0.55);
              const twinkle = 0.65 + 0.35 * Math.sin(shootT * 18 + s.phase);
              const pts = `${sx},${sy - sz} ${sx + sz * 0.72},${sy} ${sx},${sy + sz} ${sx - sz * 0.72},${sy}`;
              return (
                <polygon
                  key={`sh-${idx}`}
                  points={pts}
                  fill={s.color}
                  fillOpacity={launchAlpha * twinkle}
                />
              );
            })}
          </>
        )}
      </svg>
    </div>
  );
}
