import type { SKRSContext2D } from "@napi-rs/canvas";
import { blendFramesLinearLight } from "./ffmpeg-motion-blur";

/**
 * Second-order damped harmonic oscillator spring configuration.
 * Default values give a crisp, studio motion-design overshoot.
 */
export interface SpringConfig {
  /** Mass of the animated element (default: 1). */
  mass?: number;
  /** Spring stiffness / tension (default: 220). */
  stiffness?: number;
  /** Friction / damping coefficient (default: 20). */
  damping?: number;
  /** Initial velocity in units per second (default: 0). */
  initialVelocity?: number;
}

export interface SpringRangeConfig extends SpringConfig {
  from: number;
  to: number;
  /** Delay before the spring starts moving, in seconds (default: 0). */
  delaySec?: number;
}

/**
 * Exact analytical solution to a second-order damped spring starting at 0 and
 * settling toward 1. Supports underdamped (natural overshoot), critically damped,
 * and overdamped regimes with zero drift and deterministic evaluation at any `t`.
 */
export function solveSpring(timeSec: number, config: SpringConfig = {}): number {
  if (timeSec <= 0) return 0;

  const mass = Math.max(0.01, config.mass ?? 1);
  const stiffness = Math.max(0.01, config.stiffness ?? 220);
  const damping = Math.max(0.01, config.damping ?? 20);
  const v0 = config.initialVelocity ?? 0;

  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const x0 = -1; // displacement from equilibrium (equilibrium = 0 -> output = 1 + x)

  let displacement: number;
  if (zeta < 1 - 1e-6) {
    // Underdamped: natural overshoot
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega0 * timeSec);
    const sinCoeff = (v0 + zeta * omega0 * x0) / omegaD;
    displacement =
      decay * (x0 * Math.cos(omegaD * timeSec) + sinCoeff * Math.sin(omegaD * timeSec));
  } else if (Math.abs(zeta - 1) <= 1e-6) {
    // Critically damped: fastest settle without overshoot
    const decay = Math.exp(-omega0 * timeSec);
    displacement = decay * (x0 + (v0 + omega0 * x0) * timeSec);
  } else {
    // Overdamped: smooth exponential settle
    const root = omega0 * Math.sqrt(zeta * zeta - 1);
    const r1 = -zeta * omega0 + root;
    const r2 = -zeta * omega0 - root;
    const c1 = (v0 - r2 * x0) / (r1 - r2);
    const c2 = x0 - c1;
    displacement = c1 * Math.exp(r1 * timeSec) + c2 * Math.exp(r2 * timeSec);
  }

  return 1 + displacement;
}

/** Evaluate a spring between `from` and `to` with an optional start delay. */
export function springValue(timeSec: number, config: SpringRangeConfig): number {
  const localT = timeSec - (config.delaySec ?? 0);
  if (localT <= 0) return config.from;
  const s = solveSpring(localT, config);
  return config.from + (config.to - config.from) * s;
}

/** Preset spring curves tuned for motion graphics. */
export const SPRING_PRESETS = {
  snappy: { mass: 1, stiffness: 320, damping: 24 },
  bouncy: { mass: 1, stiffness: 260, damping: 14 },
  smooth: { mass: 1.2, stiffness: 160, damping: 24 },
  whip: { mass: 0.75, stiffness: 420, damping: 28 },
  heavy: { mass: 2.0, stiffness: 180, damping: 22 },
} as const satisfies Record<string, SpringConfig>;

/** Deterministic 1D smooth value noise in [-1, 1] for organic handheld camera shake. */
function smoothNoise1D(x: number, seed: number): number {
  const i0 = Math.floor(x);
  const f = x - i0;
  const u = f * f * (3 - 2 * f);
  const hash = (n: number): number => {
    const h = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453123;
    return (h - Math.floor(h)) * 2 - 1;
  };
  return hash(i0) * (1 - u) + hash(i0 + 1) * u;
}

export interface CameraKeyframe {
  timeSec: number;
  x?: number;
  y?: number;
  zoom?: number;
  rotationRad?: number;
  spring?: SpringConfig;
}

export interface HandheldShakeConfig {
  /** Horizontal/vertical pixel amplitude (default: 0). */
  amplitudePx: number;
  /** Rotational jitter amplitude in radians (default: 0). */
  rotationRad?: number;
  /** Base oscillation frequency in Hz (default: 1.8). */
  frequencyHz?: number;
  /** Optional external impulse multiplier (e.g. bass hit 0..1). */
  impulse?: number;
}

export interface Camera2DState {
  x: number;
  y: number;
  zoom: number;
  rotationRad: number;
}

/**
 * Evaluate a spring-driven virtual 2D camera across ordered keyframes plus
 * optional layered organic handheld shake.
 */
export function evaluateCamera2D(
  timeSec: number,
  keyframes: readonly CameraKeyframe[],
  shake?: HandheldShakeConfig,
): Camera2DState {
  let x = 0;
  let y = 0;
  let zoom = 1;
  let rotationRad = 0;

  if (keyframes.length > 0) {
    const first = keyframes[0]!;
    x = first.x ?? 0;
    y = first.y ?? 0;
    zoom = first.zoom ?? 1;
    rotationRad = first.rotationRad ?? 0;

    for (let i = 1; i < keyframes.length; i++) {
      const kf = keyframes[i]!;
      if (timeSec < kf.timeSec) break;
      const spring = kf.spring ?? SPRING_PRESETS.smooth;
      const p = solveSpring(timeSec - kf.timeSec, spring);
      if (kf.x !== undefined) x += (kf.x - x) * p;
      if (kf.y !== undefined) y += (kf.y - y) * p;
      if (kf.zoom !== undefined) zoom += (kf.zoom - zoom) * p;
      if (kf.rotationRad !== undefined) rotationRad += (kf.rotationRad - rotationRad) * p;
    }
  }

  if (shake && shake.amplitudePx > 0) {
    const freq = shake.frequencyHz ?? 1.8;
    const boost = 1 + (shake.impulse ?? 0) * 1.4;
    const amp = shake.amplitudePx * boost;
    const nx =
      smoothNoise1D(timeSec * freq, 11) * 0.7 + smoothNoise1D(timeSec * freq * 2.3, 29) * 0.3;
    const ny =
      smoothNoise1D(timeSec * freq, 47) * 0.7 + smoothNoise1D(timeSec * freq * 2.1, 73) * 0.3;
    x += nx * amp;
    y += ny * amp;
    if (shake.rotationRad) {
      const nr = smoothNoise1D(timeSec * freq * 1.4, 97);
      rotationRad += nr * shake.rotationRad * boost;
    }
  }

  return { x, y, zoom, rotationRad };
}

/**
 * Apply a Virtual 2D Camera transform to a Canvas context with parallax depth.
 *
 * - `parallaxDepth = 0`: locked to screen (HUD / captions).
 * - `parallaxDepth = 0.25..0.6`: distant sky / skyline (moves slower than foreground).
 * - `parallaxDepth = 1.0`: hero subject plane.
 * - `parallaxDepth > 1.0`: foreground elements (moves faster than hero).
 */
export function applyCameraTransform(
  ctx: SKRSContext2D,
  width: number,
  height: number,
  camera: Camera2DState,
  parallaxDepth = 1.0,
): void {
  const cx = width / 2;
  const cy = height / 2;
  const effectiveZoom = 1 + (camera.zoom - 1) * parallaxDepth;
  const effectiveRot = camera.rotationRad * Math.min(1.2, parallaxDepth);
  ctx.translate(cx, cy);
  if (effectiveRot !== 0) ctx.rotate(effectiveRot);
  if (effectiveZoom !== 1) ctx.scale(effectiveZoom, effectiveZoom);
  ctx.translate(-cx - camera.x * parallaxDepth, -cy - camera.y * parallaxDepth);
}

export interface SubframeMotionBlurOptions {
  /** Number of sub-frames to blend (1 disables blur; 3 or 4 is cinema sweet spot). */
  samples: number;
  /** Cinema shutter angle in degrees (180 = half-frame exposure; default: 180). */
  shutterAngleDeg?: number;
  /** Frame rate of the target video. */
  fps: number;
}

/**
 * Render a frame with true linear-light sub-frame shutter-angle motion blur.
 * Renders `samples` temporal slices across `[t - shutter/2, t + shutter/2]` and
 * blends them in linear light using `blendFramesLinearLight`.
 */
export function renderFrameWithMotionBlur(
  ctx: SKRSContext2D,
  width: number,
  height: number,
  baseTimeSec: number,
  renderAtTime: (ctx: SKRSContext2D, timeSec: number) => void,
  opts: SubframeMotionBlurOptions,
): Uint8Array {
  const samples = Math.max(1, Math.min(7, Math.round(opts.samples)));
  if (samples === 1) {
    renderAtTime(ctx, baseTimeSec);
    return new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
  }

  const shutterFraction = Math.max(0.05, Math.min(1, (opts.shutterAngleDeg ?? 180) / 360));
  const shutterSpanSec = shutterFraction / opts.fps;
  const halfSpan = shutterSpanSec / 2;

  const subframes: Uint8Array[] = [];
  const weights: number[] = [];

  for (let i = 0; i < samples; i++) {
    const frac = samples === 1 ? 0.5 : i / (samples - 1);
    const sampleTime = Math.max(0, baseTimeSec - halfSpan + frac * shutterSpanSec);
    renderAtTime(ctx, sampleTime);
    const bytes = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
    subframes.push(bytes);
    // Triangular tent weight emphasizing the center shutter instant slightly
    weights.push(1 - Math.abs(frac - 0.5) * 0.5);
  }

  return blendFramesLinearLight(subframes, weights, 4);
}
