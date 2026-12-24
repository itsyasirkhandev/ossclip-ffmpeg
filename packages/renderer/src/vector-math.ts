import { applyMotionEase, type MotionEase } from "@clipyk/core";

export type ExtrapolateMode = "clamp" | "extend" | "identity";

export interface InterpolateOptions {
  readonly extrapolateLeft?: ExtrapolateMode;
  readonly extrapolateRight?: ExtrapolateMode;
  readonly easing?: MotionEase | ((t: number) => number);
}

function findSegmentIndex(input: number, inputRange: readonly number[]): number {
  let seg = 0;
  for (let i = 1; i < inputRange.length - 1; i += 1) {
    if (input >= inputRange[i]!) seg = i;
  }
  return seg;
}

function applyEdgeExtrapolation(
  input: number,
  edgeValue: number,
  mode: ExtrapolateMode,
): number | undefined {
  if (mode === "identity") return input;
  if (mode === "clamp") return edgeValue;
  return undefined;
}

/**
 * Map `input` from `inputRange` to `outputRange` with configurable clamping,
 * extrapolation, and easing (Remotion `interpolate` parity).
 */
function resolveBoundaryValue(
  input: number,
  inputRange: readonly number[],
  outputRange: readonly number[],
  options: InterpolateOptions,
): number | undefined {
  if (input < inputRange[0]!) {
    return applyEdgeExtrapolation(input, outputRange[0]!, options.extrapolateLeft ?? "extend");
  }
  const lastIdx = inputRange.length - 1;
  if (input > inputRange[lastIdx]!) {
    return applyEdgeExtrapolation(
      input,
      outputRange[lastIdx]!,
      options.extrapolateRight ?? "extend",
    );
  }
  return undefined;
}

function applyOptionalEase(t: number, easing: InterpolateOptions["easing"]): number {
  if (easing === undefined || t < 0 || t > 1) return t;
  return typeof easing === "function" ? easing(t) : applyMotionEase(easing, t);
}

export function interpolate(
  input: number,
  inputRange: readonly number[],
  outputRange: readonly number[],
  options: InterpolateOptions = {},
): number {
  if (inputRange.length < 2 || inputRange.length !== outputRange.length) {
    throw new Error("interpolate requires inputRange and outputRange of equal length >= 2");
  }
  const edge = resolveBoundaryValue(input, inputRange, outputRange, options);
  if (edge !== undefined) return edge;

  const seg = findSegmentIndex(input, inputRange);
  const inMin = inputRange[seg]!;
  const span = inputRange[seg + 1]! - inMin;
  const t = applyOptionalEase(span === 0 ? 0 : (input - inMin) / span, options.easing);
  return outputRange[seg]! + (outputRange[seg + 1]! - outputRange[seg]!) * t;
}

interface RgbaColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function parseHexColor(hex: string): RgbaColor | undefined {
  if (hex.length === 3 || hex.length === 4) {
    return {
      r: Number.parseInt(hex[0]! + hex[0]!, 16),
      g: Number.parseInt(hex[1]! + hex[1]!, 16),
      b: Number.parseInt(hex[2]! + hex[2]!, 16),
      a: hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1,
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  return undefined;
}

const RGBA_RE = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i;

function parseColor(color: string): RgbaColor {
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const parsed = parseHexColor(trimmed.slice(1));
    if (parsed) return parsed;
  }
  const m = RGBA_RE.exec(trimmed);
  if (m) {
    return {
      r: Math.max(0, Math.min(255, Number(m[1]))),
      g: Math.max(0, Math.min(255, Number(m[2]))),
      b: Math.max(0, Math.min(255, Number(m[3]))),
      a: m[4] !== undefined ? Math.max(0, Math.min(1, Number(m[4]))) : 1,
    };
  }
  throw new Error(`Unsupported color format: "${color}"`);
}

/** Interpolate across hex/rgb/rgba colors deterministically (clamped at range ends). */
export function interpolateColors(
  input: number,
  inputRange: readonly number[],
  outputColors: readonly string[],
): string {
  if (inputRange.length < 2 || inputRange.length !== outputColors.length) {
    throw new Error("interpolateColors requires inputRange and outputColors of equal length >= 2");
  }
  const parsed = outputColors.map(parseColor);
  const clamped = Math.max(inputRange[0]!, Math.min(inputRange[inputRange.length - 1]!, input));
  const seg = findSegmentIndex(clamped, inputRange);
  const span = inputRange[seg + 1]! - inputRange[seg]!;
  const t = span === 0 ? 0 : (clamped - inputRange[seg]!) / span;
  const c0 = parsed[seg]!;
  const c1 = parsed[seg + 1]!;
  const r = Math.round(c0.r + (c1.r - c0.r) * t);
  const g = Math.round(c0.g + (c1.g - c0.g) * t);
  const b = Math.round(c0.b + (c1.b - c0.b) * t);
  const a = Number((c0.a + (c1.a - c0.a) * t).toFixed(4));
  return a >= 0.9999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}

// --- Seeded Simplex Noise (2D & 3D, deterministic in [-1, 1]) ---

const GRAD3: readonly (readonly [number, number, number])[] = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

const PERM_CACHE = new Map<string, Uint8Array>();

function hashSeed(seed: string | number): number {
  const str = String(seed);
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getPermutationTable(seed: string | number): Uint8Array {
  const key = String(seed);
  const cached = PERM_CACHE.get(key);
  if (cached) return cached;
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;
  let state = hashSeed(seed) || 1;
  for (let i = 255; i > 0; i -= 1) {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const j = ((t ^ (t >>> 14)) >>> 0) % (i + 1);
    const tmp = p[i]!;
    p[i] = p[j]!;
    p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i += 1) perm[i] = p[i & 255]!;
  if (PERM_CACHE.size > 64) PERM_CACHE.clear();
  PERM_CACHE.set(key, perm);
  return perm;
}

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

function contrib2D(gx: number, gy: number, idx: number): number {
  const t0 = 0.5 - gx * gx - gy * gy;
  if (t0 < 0) return 0;
  const g = GRAD3[idx % 12]!;
  const t2 = t0 * t0;
  return t2 * t2 * (g[0] * gx + g[1] * gy);
}

/** Seeded 2D Simplex noise returning deterministic values in `[-1, 1]`. */
export function noise2D(seed: string | number, x: number, y: number): number {
  const perm = getPermutationTable(seed);
  const s = (x + y) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const t = (i + j) * G2;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = 1 - i1;
  const ii = i & 255;
  const jj = j & 255;
  const n0 = contrib2D(x0, y0, perm[ii + perm[jj]!]!);
  const n1 = contrib2D(x0 - i1 + G2, y0 - j1 + G2, perm[ii + i1 + perm[jj + j1]!]!);
  const n2 = contrib2D(x0 - 1 + 2 * G2, y0 - 1 + 2 * G2, perm[ii + 1 + perm[jj + 1]!]!);
  return Math.max(-1, Math.min(1, 70 * (n0 + n1 + n2)));
}

function simplex3Offsets(
  x0: number,
  y0: number,
  z0: number,
): readonly [number, number, number, number, number, number] {
  if (x0 >= y0) {
    if (y0 >= z0) return [1, 0, 0, 1, 1, 0];
    if (x0 >= z0) return [1, 0, 0, 1, 0, 1];
    return [0, 0, 1, 1, 0, 1];
  }
  if (y0 < z0) return [0, 0, 1, 0, 1, 1];
  if (x0 < z0) return [0, 1, 0, 0, 1, 1];
  return [0, 1, 0, 1, 1, 0];
}

function contrib3D(gx: number, gy: number, gz: number, idx: number): number {
  const t0 = 0.6 - gx * gx - gy * gy - gz * gz;
  if (t0 < 0) return 0;
  const g = GRAD3[idx % 12]!;
  const t2 = t0 * t0;
  return t2 * t2 * (g[0] * gx + g[1] * gy + g[2] * gz);
}

/** Seeded 3D Simplex noise returning deterministic values in `[-1, 1]`. */
export function noise3D(seed: string | number, x: number, y: number, z: number): number {
  const perm = getPermutationTable(seed);
  const s = (x + y + z) * F3;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const k = Math.floor(z + s);
  const t = (i + j + k) * G3;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const z0 = z - (k - t);
  const [i1, j1, k1, i2, j2, k2] = simplex3Offsets(x0, y0, z0);
  const ii = i & 255;
  const jj = j & 255;
  const kk = k & 255;
  const n0 = contrib3D(x0, y0, z0, perm[ii + perm[jj + perm[kk]!]!]!);
  const n1 = contrib3D(
    x0 - i1 + G3,
    y0 - j1 + G3,
    z0 - k1 + G3,
    perm[ii + i1 + perm[jj + j1 + perm[kk + k1]!]!]!,
  );
  const n2 = contrib3D(
    x0 - i2 + 2 * G3,
    y0 - j2 + 2 * G3,
    z0 - k2 + 2 * G3,
    perm[ii + i2 + perm[jj + j2 + perm[kk + k2]!]!]!,
  );
  const n3 = contrib3D(
    x0 - 1 + 3 * G3,
    y0 - 1 + 3 * G3,
    z0 - 1 + 3 * G3,
    perm[ii + 1 + perm[jj + 1 + perm[kk + 1]!]!]!,
  );
  return Math.max(-1, Math.min(1, 32 * (n0 + n1 + n2 + n3)));
}

export interface FbmOptions {
  readonly octaves?: number;
  readonly lacunarity?: number;
  readonly gain?: number;
}

/** Fractal Brownian Motion (multi-octave 2D Simplex noise) in `[-1, 1]`. */
export function fbm2D(seed: string | number, x: number, y: number, opts: FbmOptions = {}): number {
  const octaves = Math.max(1, Math.min(8, Math.round(opts.octaves ?? 4)));
  const lacunarity = opts.lacunarity ?? 2;
  const gain = opts.gain ?? 0.5;
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * noise2D(seed, x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}
