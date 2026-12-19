export type MotionEase =
  | "linear"
  | "in"
  | "out"
  | "inout"
  | "incubic"
  | "outcubic"
  | "inoutcubic"
  | "inback"
  | "outback"
  | "inoutback"
  | "elastic"
  | "bounce"
  | "snap"
  | "glide";

export interface MotionKeyframe {
  readonly time: number;
  readonly value: number;
}

export interface MotionTrack {
  readonly prop: string;
  readonly keys: readonly MotionKeyframe[];
  readonly ease: MotionEase;
  readonly dt: number;
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function easeBounce(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) {
    const u = t - 1.5 / d1;
    return n1 * u * u + 0.75;
  }
  if (t < 2.5 / d1) {
    const u = t - 2.25 / d1;
    return n1 * u * u + 0.9375;
  }
  const u = t - 2.625 / d1;
  return n1 * u * u + 0.984375;
}

const EASE_FUNCTIONS: Readonly<Record<MotionEase, (t: number) => number>> = {
  linear: (t) => t,
  in: (t) => t * t,
  out: (t) => 1 - (1 - t) * (1 - t),
  inout: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  incubic: (t) => t * t * t,
  outcubic: (t) => 1 - Math.pow(1 - t, 3),
  inoutcubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inback: (t) => 2.70158 * t * t * t - 1.70158 * t * t,
  outback: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  inoutback: (t) => {
    const c2 = 1.70158 * 1.525;
    return t < 0.5
      ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
  },
  elastic: (t) =>
    t === 0 || t === 1
      ? t
      : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
  bounce: easeBounce,
  snap: (t) => 1 - Math.pow(1 - t, 4.5),
  glide: (t) => t * t * t * (t * (t * 6 - 15) + 10),
};

export const MOTION_EASE_SET: ReadonlySet<string> = new Set<string>(Object.keys(EASE_FUNCTIONS));

export function isMotionEase(value: string): value is MotionEase {
  return MOTION_EASE_SET.has(value);
}

export function applyMotionEase(ease: MotionEase, rawT: number): number {
  return EASE_FUNCTIONS[ease](clamp01(rawT));
}

export function evaluateTrack(track: MotionTrack, timeSec: number, delayOffset = 0): number {
  const first = track.keys[0];
  if (!first) return 0;
  const t = timeSec - delayOffset;
  if (t <= first.time) return first.value;
  for (let i = 1; i < track.keys.length; i += 1) {
    const prev = track.keys[i - 1];
    const next = track.keys[i];
    if (!prev || !next) continue;
    if (t <= next.time) {
      const span = next.time - prev.time;
      const u = span <= 1e-9 ? 1 : (t - prev.time) / span;
      return prev.value + (next.value - prev.value) * applyMotionEase(track.ease, u);
    }
  }
  return track.keys[track.keys.length - 1]?.value ?? first.value;
}

/** Deterministic Mulberry32 PRNG shared by particles, rays, and procedural SFX. */
export function createSeededRandom(seed: number): () => number {
  let state = (Math.floor(seed) | 0) || 1337;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
