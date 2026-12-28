/**
 * The prism: a double-ended glass crystal, ray-traced in one fragment shader and shared by the
 * desktop canvas and the phone's GL view. `PrismMotion` is how it moves, `createPrismRenderer`
 * how it looks. Neither touches React, so a frame costs a few uniforms and never a re-render.
 */

/** The drawing area relative to the prism, so a launch or a close-up tilt is never cut off. */
export const PRISM_STAGE = 1.7;

/** How much the prism grows under a finger. */
const GRIP = 1.07;
const IDLE_SPIN = 0.0085;
const LAUNCH_MS = 1150;

export type Rgb = readonly [number, number, number];

export interface PrismPalette {
  primary: Rgb;
  ink: Rgb;
  dark: boolean;
}

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

export class PrismMotion {
  y = 0.42;
  x = 0.24;
  z = 0.06;
  scale = 1;
  flash = 0;
  /** 0–1 while a quanta passes through, otherwise null. */
  launch: number | null = null;
  /** Which way the light leaves, in radians off straight up. */
  launchTilt = 0;
  dragging = false;
  private velX = 0;
  private velY = IDLE_SPIN;
  /** Which way it drifts at rest: the way it was last spun. */
  private drift = 1;

  /** Drifting on its own, with nothing a finger or a launch needs drawn at full rate. */
  get resting() {
    return (
      !this.dragging &&
      this.launch === null &&
      Math.abs(this.velY) < IDLE_SPIN * 3 &&
      Math.abs(this.scale - 1) < 0.004
    );
  }

  /** A key was typed (1) or deleted (-1). */
  nudge(dir: 1 | -1) {
    this.velY =
      dir > 0
        ? Math.min(0.26, Math.max(this.velY, 0.02) + 0.05)
        : Math.max(-0.26, Math.min(this.velY, -0.02) - 0.06);
  }

  fire(random: () => number = Math.random) {
    this.launch = 0;
    this.launchTilt = (random() - 0.5) * 1.1;
    this.velY = Math.min(0.34, Math.max(this.velY, 0.1) + 0.16);
    this.velX = (random() - 0.5) * 0.08;
  }

  grab() {
    this.dragging = true;
    this.velX = 0;
    this.velY = 0;
  }

  /** The face under the finger follows it, like turning a real object. */
  drag(dx: number, dy: number) {
    const stepY = dx * 0.013;
    const stepX = dy * 0.011;
    this.y += stepY;
    this.x = clamp(this.x + stepX, 1.25);
    this.velY = clamp(stepY * 0.92, 0.36);
    this.velX = clamp(stepX * 0.85, 0.24);
  }

  release() {
    this.dragging = false;
    if (Math.abs(this.velY) > IDLE_SPIN) this.drift = Math.sign(this.velY);
  }

  step(ms: number) {
    const dt = Math.min(48, Math.max(1, ms)) / 16.667;
    if (!this.dragging) {
      this.y += this.velY * dt;
      this.x += this.velX * dt;
      const restX = 0.24 + Math.sin(this.y * 0.42) * 0.1;
      this.x = restX + (this.x - restX) * Math.pow(0.96, dt);
      this.velX *= Math.pow(0.92, dt);
      const restZ = Math.cos(this.y * 0.31) * 0.08;
      this.z = restZ + (this.z - restZ) * Math.pow(0.9, dt);
      const idle = IDLE_SPIN * this.drift;
      this.velY = idle + (this.velY - idle) * Math.pow(0.96, dt);
    }
    const restScale = this.dragging ? GRIP : 1;
    this.scale = restScale + (this.scale - restScale) * Math.pow(0.84, dt);
    this.flash *= Math.pow(0.93, dt);
    if (this.launch !== null) {
      const before = this.launch;
      this.launch += ms / LAUNCH_MS;
      // The moment the light reaches the glass.
      if (before < ENTER && this.launch >= ENTER) {
        this.flash = 1;
        this.scale = 1.1;
      }
      if (this.launch >= 1) this.launch = null;
    }
  }

  /** Column-major rotation, from the prism's own space to the page's. */
  matrix(out: Float32Array) {
    const cy = Math.cos(this.y);
    const sy = Math.sin(this.y);
    const cx = Math.cos(this.x);
    const sx = Math.sin(this.x);
    const cz = Math.cos(this.z);
    const sz = Math.sin(this.z);
    out[0] = cz * cy - sz * sx * sy;
    out[1] = sz * cy + cz * sx * sy;
    out[2] = -cx * sy;
    out[3] = -sz * cx;
    out[4] = cz * cx;
    out[5] = sx;
    out[6] = cz * sy + sz * sx * cy;
    out[7] = sz * sy - cz * sx * cy;
    out[8] = cx * cy;
    return out;
  }
}

/** When in a launch the light reaches the glass. */
const ENTER = 0.24;

const VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform mat3 uRot;
uniform float uScale;
uniform float uFlash;
uniform vec2 uLaunch;
uniform vec3 uPrimary;
uniform vec3 uInk;
uniform float uDark;
out vec4 outColor;

// Nine pairs of parallel faces: three around the waist, six across the two points.
const int FACES = 9;
const float WAIST = 0.6;
const float TIP_R = 0.80;
const float TIP_Y = 0.60;
const float TIP_H = 0.93;

vec4 face(int i) {
  float a = float(i) * 1.0471976;
  if (i < 3) return vec4(cos(a), 0.0, sin(a), WAIST);
  return vec4(cos(a) * TIP_R, TIP_Y, sin(a) * TIP_R, TIP_H);
}

// Where a ray enters (x) and leaves (y) the crystal. It misses when y < x.
vec2 span(vec3 ro, vec3 rd) {
  float near = -1e5;
  float far = 1e5;
  for (int i = 0; i < FACES; i++) {
    vec4 f = face(i);
    float d = dot(f.xyz, rd);
    d = abs(d) < 1e-5 ? 1e-5 : d;
    float o = dot(f.xyz, ro);
    float t1 = (-f.w - o) / d;
    float t2 = (f.w - o) / d;
    near = max(near, min(t1, t2));
    far = min(far, max(t1, t2));
  }
  return vec2(near, far);
}

// The outward normal, eased across the edges as if they were polished. w is how near an edge is.
vec4 normalAt(vec3 q, float sharp) {
  vec3 n = vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < FACES; i++) {
    vec4 f = face(i);
    float d = dot(f.xyz, q);
    float w = exp((abs(d) - f.w) * sharp);
    n += f.xyz * sign(d) * w;
    sum += w;
  }
  return vec4(normalize(n), sum - 1.0);
}

// The studio around the glass: a bright ceiling, a deep floor, two softboxes, coloured spill.
vec3 studio(vec3 d) {
  vec3 floorC = mix(mix(uPrimary, uInk, 0.25), uPrimary * 0.26, uDark);
  vec3 wallC = mix(mix(uPrimary, vec3(1.0), 0.45), uPrimary * 0.74, uDark);
  vec3 ceilC = mix(vec3(1.0), mix(uPrimary, vec3(1.0), 0.70), uDark);
  // Slanted, so neighbouring faces never see quite the same thing.
  float h = d.y + d.x * 0.55;
  vec3 c = mix(floorC, wallC, smoothstep(-0.95, 0.05, h));
  c = mix(c, ceilC, smoothstep(0.0, 0.85, h));
  c += vec3(0.95, 0.60, 0.50) * 0.34 * pow(max(0.0, dot(d, vec3(0.70, -0.42, -0.577))), 5.0);
  c += vec3(0.30, 0.55, 0.95) * 0.34 * pow(max(0.0, dot(d, vec3(-0.80, -0.10, -0.59))), 4.0);
  float key = smoothstep(0.80, 0.93, dot(d, vec3(-0.50, 0.72, 0.48)));
  float strip = smoothstep(0.10, 0.04, abs(d.x - 0.72)) * smoothstep(-0.5, 0.1, d.y) * step(0.0, d.z);
  // A window behind the glass, for the light that comes straight through.
  float window = smoothstep(0.34, 0.10, abs(d.x * 0.9 + d.y * 0.5 + 0.10)) * step(d.z, 0.0);
  return c + vec3(1.0) * (key * 0.75 + strip * 0.38 + window * mix(0.30, 0.20, uDark));
}

// One wavelength's way through: in, off the inner walls while it can't get out, and out.
vec3 through(vec3 ro, vec3 rd, vec3 q, vec3 n, float ior) {
  vec3 d = refract(rd, n, 1.0 / ior);
  vec3 p = q - n * 0.002;
  float path = 0.0;
  float edge = 0.0;
  for (int i = 0; i < 4; i++) {
    float t = max(0.0, span(p, d).y);
    p += d * t;
    path += t;
    vec4 mm = normalAt(p, 52.0);
    vec3 m = mm.xyz;
    edge = max(edge, smoothstep(0.45, 1.0, mm.w) * (i == 0 ? 1.0 : 0.4));
    vec3 o = refract(d, -m, ior);
    if (dot(o, o) > 0.01 || i == 3) {
      d = dot(o, o) > 0.01 ? o : d;
      break;
    }
    d = reflect(d, -m);
    p -= m * 0.002;
  }
  // The far edges show through, softly.
  vec3 c = studio(normalize(uRot * (d + p * 0.32))) * exp(-path * mix(0.24, 0.30, uDark) * (1.0 - uPrimary));
  return mix(c, mix(uPrimary, vec3(1.0), 0.72), edge * 0.42);
}

float beam(vec2 p, vec2 a, vec2 b, float w) {
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(1e-5, dot(ab, ab)), 0.0, 1.0);
  float d = length(p - a - ab * t);
  return exp(-d * d / (w * w)) * smoothstep(0.0, 0.35, t);
}

void over(inout vec4 under, vec3 c, float a) {
  a = clamp(a, 0.0, 1.0);
  under = vec4(c * a, a) + under * (1.0 - a);
}

vec3 spectrum(float t) {
  vec3 c = mix(vec3(0.95, 0.47, 0.42), vec3(0.95, 0.76, 0.38), smoothstep(0.0, 0.25, t));
  c = mix(c, vec3(0.36, 0.80, 0.62), smoothstep(0.25, 0.5, t));
  c = mix(c, vec3(0.34, 0.66, 0.93), smoothstep(0.5, 0.75, t));
  return mix(c, vec3(0.62, 0.50, 0.92), smoothstep(0.75, 1.0, t));
}

void main() {
  // One unit is the prism's own height.
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y * ${PRISM_STAGE.toFixed(2)};
  vec4 col = vec4(0.0);

  // Its shadow on the page, with the tint light picks up on the way through.
  vec2 s = (p - vec2(0.0, -0.605)) / vec2(0.25, 0.042);
  float shade = exp(-dot(s, s) * 1.3);
  over(col, mix(mix(uInk, uPrimary, 0.55), vec3(0.0), uDark * 0.8), shade * mix(0.34, 0.5, uDark));

  // A quanta: light rises out of the composer, meets the glass, and leaves as a spectrum.
  float go = uLaunch.x;
  if (go >= 0.0) {
    float rise = clamp(go / ${ENTER.toFixed(2)}, 0.0, 1.0);
    float gone = smoothstep(${ENTER.toFixed(2)}, ${(ENTER + 0.3).toFixed(2)}, go);
    vec3 light = mix(uPrimary, vec3(1.0), uDark * 0.6);
    float up = beam(p, vec2(0.0, -0.95 + gone * 0.9), vec2(0.0, mix(-0.95, 0.0, rise)), 0.011);
    over(col, light, up * (1.0 - gone));
    float out01 = clamp((go - ${ENTER.toFixed(2)}) / ${(1 - ENTER).toFixed(2)}, 0.0, 1.0);
    if (out01 > 0.0) {
      float eased = 1.0 - pow(1.0 - out01, 3.0);
      float fade = 1.0 - smoothstep(0.35, 1.0, out01);
      float r = length(p);
      float ang = atan(p.x, p.y) - uLaunch.y;
      ang = atan(sin(ang), cos(ang));
      float fan = 0.40;
      float inside = smoothstep(fan, fan - 0.12, abs(ang));
      float front = eased * 0.92;
      float body = smoothstep(front, front - 0.10, r) * smoothstep(front - 0.80, front - 0.12, r);
      float bands = 0.86 + 0.14 * cos(ang * 46.0);
      over(col, spectrum(clamp(ang / fan * 0.5 + 0.5, 0.0, 1.0)),
        inside * body * bands * fade * smoothstep(0.82, 0.62, r) * 0.92);
    }
  }

  // The crystal itself, seen from a little way off.
  mat3 inv = transpose(uRot);
  vec3 eye = vec3(0.0, 0.0, 6.2);
  vec3 dirW = normalize(vec3(p * 3.28, 0.0) - eye);
  vec3 ro = inv * eye / uScale;
  vec3 rd = inv * dirW;
  vec2 hit = span(ro, rd);
  float depth = hit.y - hit.x;
  float cover = clamp(depth / max(fwidth(depth), 1e-4), 0.0, 1.0);
  if (cover > 0.0) {
    vec3 q = ro + rd * hit.x;
    vec4 nn = normalAt(q, 48.0);
    vec3 n = nn.xyz;
    float cosI = clamp(-dot(n, rd), 0.0, 1.0);
    float fres = 0.05 + 0.95 * pow(1.0 - cosI, 5.0);

    vec3 glass = vec3(
      through(ro, rd, q, n, 1.40).r,
      through(ro, rd, q, n, 1.44).g,
      through(ro, rd, q, n, 1.485).b);
    vec3 mirror = studio(normalize(uRot * (reflect(rd, n) + q * 0.25)));
    vec3 c = mix(glass, mirror, clamp(fres + 0.10, 0.0, 1.0));

    // Each face catches the key light a little differently, and polished edges catch it all.
    vec3 nW = uRot * n;
    float lit = dot(nW, normalize(vec3(-0.50, 0.72, 0.48)));
    c *= 0.88 + 0.20 * lit;
    c += vec3(1.0) * smoothstep(0.25, 1.0, nn.w) * (0.10 + 0.30 * max(0.0, lit));
    c += mix(uPrimary, vec3(1.0), 0.6) * uFlash * (0.30 + 0.5 * fres);
    // A thin darker rim holds the glass off a page of the same brightness.
    c = mix(c, mix(uPrimary, uInk, 0.25), (1.0 - uDark) * smoothstep(0.30, 0.0, depth) * 0.45);
    c = c / (1.0 + max(vec3(0.0), c - 0.86) * 0.7);
    over(col, clamp(c, 0.0, 1.0), cover);
  }
  outColor = col;
}`;

/** The part of WebGL 2 this needs, which a canvas and expo-gl both provide. */
export type PrismGl = Pick<
  WebGL2RenderingContext,
  | "ARRAY_BUFFER" | "STATIC_DRAW" | "FLOAT" | "TRIANGLES" | "COLOR_BUFFER_BIT" | "BLEND"
  | "VERTEX_SHADER" | "FRAGMENT_SHADER" | "COMPILE_STATUS" | "LINK_STATUS"
  | "createShader" | "shaderSource" | "compileShader" | "getShaderParameter"
  | "getShaderInfoLog" | "createProgram" | "attachShader" | "linkProgram"
  | "getProgramParameter" | "getProgramInfoLog" | "useProgram" | "createBuffer"
  | "bindBuffer" | "bufferData" | "getAttribLocation" | "enableVertexAttribArray"
  | "vertexAttribPointer" | "getUniformLocation" | "uniform1f" | "uniform2f" | "uniform3f"
  | "uniformMatrix3fv" | "viewport" | "clearColor" | "clear" | "drawArrays" | "disable"
>;

/** Compiles the prism for a context. Throws when the context can't run it. */
export function createPrismRenderer(gl: PrismGl) {
  const compile = (kind: number, source: string) => {
    const shader = gl.createShader(kind);
    if (!shader) throw new Error("The prism could not create a shader.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(`Prism shader: ${gl.getShaderInfoLog(shader) ?? "did not compile"}`);
    return shader;
  };
  const program = gl.createProgram();
  if (!program) throw new Error("The prism could not create a program.");
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`Prism program: ${gl.getProgramInfoLog(program) ?? "did not link"}`);
  gl.useProgram(program);

  // One triangle over the whole stage.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);

  const at = (name: string) => gl.getUniformLocation(program, name);
  const uRes = at("uRes");
  const uRot = at("uRot");
  const uScale = at("uScale");
  const uFlash = at("uFlash");
  const uLaunch = at("uLaunch");
  const uPrimary = at("uPrimary");
  const uInk = at("uInk");
  const uDark = at("uDark");
  const rotation = new Float32Array(9);

  return (motion: PrismMotion, palette: PrismPalette, width: number, height: number) => {
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uRes, width, height);
    gl.uniformMatrix3fv(uRot, false, motion.matrix(rotation));
    gl.uniform1f(uScale, motion.scale);
    gl.uniform1f(uFlash, motion.flash);
    gl.uniform2f(uLaunch, motion.launch ?? -1, motion.launchTilt);
    gl.uniform3f(uPrimary, ...palette.primary);
    gl.uniform3f(uInk, ...palette.ink);
    gl.uniform1f(uDark, palette.dark ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

/** Reads "#rgb", "#rrggbb" and "rgb(…)" into the 0–1 range the shader works in. */
export function toRgb(color: string, fallback: Rgb): Rgb {
  const value = color.trim();
  const hex = /^#([\da-f]{6}|[\da-f]{3})/i.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((h) => h + h).join("") : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as unknown as Rgb;
  }
  const parts = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value);
  return parts
    ? [Number(parts[1]) / 255, Number(parts[2]) / 255, Number(parts[3]) / 255]
    : fallback;
}
