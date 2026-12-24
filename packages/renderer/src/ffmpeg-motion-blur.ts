export interface MotionBlurWindow {
  startSec: number;
  endSec: number;
}

export interface ShutterMotionBlurOptions {
  /** Cinema standard 180° shutter angle = 0.5 frame exposure duty cycle. */
  shutterAngleDeg?: number;
  /** Number of temporal frames mixed in FFmpeg tmix (2..7). */
  subframes?: number;
  /** Optional active windows (e.g. zoom ramps or fast cuts) so static shots stay razor sharp. */
  windows?: readonly MotionBlurWindow[];
}

/** IEC 61966-2-1 sRGB byte [0..255] -> linear light [0..1]. */
export function srgbToLinear(byte: number): number {
  const c = Math.max(0, Math.min(255, byte)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** IEC 61966-2-1 linear light [0..1] -> sRGB byte [0..255]. */
export function linearToSrgb(linear: number): number {
  const c = Math.max(0, Math.min(1, linear));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, s)) * 255);
}

function normalizeBlendWeights(frameCount: number, weights?: readonly number[]): number[] {
  const raw =
    weights && weights.length === frameCount
      ? [...weights]
      : Array.from({ length: frameCount }, () => 1);
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map((w) => w / sum);
}

const SRGB_TO_LIN_4095_LUT = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i) * 4095);
const LIN_TO_SRGB_LUT = Uint8Array.from({ length: 4096 }, (_, i) => linearToSrgb(i / 4095));

function clampSrgbFromLin4095(acc: number): number {
  if (acc <= 0) return LIN_TO_SRGB_LUT[0]!;
  if (acc >= 4095) return LIN_TO_SRGB_LUT[4095]!;
  return LIN_TO_SRGB_LUT[(acc + 0.5) | 0]!;
}

function clampByte(val: number): number {
  if (val <= 0) return 0;
  if (val >= 255) return 255;
  return (val + 0.5) | 0;
}

/** Unrolled fast path for the default 4-subframe 180° shutter RGBA blend. */
function blendRgba4(
  frames: readonly Uint8Array[],
  weights: readonly number[],
  out: Uint8Array,
  len: number,
): void {
  const f0 = frames[0]!;
  const f1 = frames[1]!;
  const f2 = frames[2]!;
  const f3 = frames[3]!;
  const w0 = weights[0]!;
  const w1 = weights[1]!;
  const w2 = weights[2]!;
  const w3 = weights[3]!;
  const s2l = SRGB_TO_LIN_4095_LUT;
  const l2s = LIN_TO_SRGB_LUT;
  for (let i = 0; i < len; i += 4) {
    out[i] =
      l2s[
        (s2l[f0[i]!]! * w0 + s2l[f1[i]!]! * w1 + s2l[f2[i]!]! * w2 + s2l[f3[i]!]! * w3 + 0.5) | 0
      ]!;
    out[i + 1] =
      l2s[
        (s2l[f0[i + 1]!]! * w0 +
          s2l[f1[i + 1]!]! * w1 +
          s2l[f2[i + 1]!]! * w2 +
          s2l[f3[i + 1]!]! * w3 +
          0.5) |
          0
      ]!;
    out[i + 2] =
      l2s[
        (s2l[f0[i + 2]!]! * w0 +
          s2l[f1[i + 2]!]! * w1 +
          s2l[f2[i + 2]!]! * w2 +
          s2l[f3[i + 2]!]! * w3 +
          0.5) |
          0
      ]!;
    out[i + 3] = (f0[i + 3]! * w0 + f1[i + 3]! * w1 + f2[i + 3]! * w2 + f3[i + 3]! * w3 + 0.5) | 0;
  }
}

function blendGeneralRgba(
  frames: readonly Uint8Array[],
  normWeights: readonly number[],
  out: Uint8Array,
  len: number,
): void {
  const s2l = SRGB_TO_LIN_4095_LUT;
  const frameCount = frames.length;
  for (let i = 0; i < len; i += 4) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let f = 0; f < frameCount; f++) {
      const frame = frames[f]!;
      const w = normWeights[f]!;
      r += s2l[frame[i]!]! * w;
      g += s2l[frame[i + 1]!]! * w;
      b += s2l[frame[i + 2]!]! * w;
      a += frame[i + 3]! * w;
    }
    out[i] = clampSrgbFromLin4095(r);
    out[i + 1] = clampSrgbFromLin4095(g);
    out[i + 2] = clampSrgbFromLin4095(b);
    out[i + 3] = clampByte(a);
  }
}

function blendGeneralRgb(
  frames: readonly Uint8Array[],
  normWeights: readonly number[],
  out: Uint8Array,
  len: number,
): void {
  const s2l = SRGB_TO_LIN_4095_LUT;
  const frameCount = frames.length;
  for (let i = 0; i < len; i++) {
    let acc = 0;
    for (let f = 0; f < frameCount; f++) {
      acc += s2l[frames[f]![i]!]! * normWeights[f]!;
    }
    out[i] = clampSrgbFromLin4095(acc);
  }
}

function canUseFastRgba4(
  frames: readonly Uint8Array[],
  normWeights: readonly number[],
  channels: 3 | 4,
  len: number,
): boolean {
  return (
    frames.length === 4 &&
    channels === 4 &&
    len % 4 === 0 &&
    normWeights.every((w) => w >= 0) &&
    frames.every((f) => f.length >= len)
  );
}

/**
 * Blend multiple RGBA32 or RGB24 frames in linear light to avoid dark gamma fringes
 * during 180° shutter motion-blur oversampling.
 */
export function blendFramesLinearLight(
  frames: readonly Uint8Array[],
  weights?: readonly number[],
  channels: 3 | 4 = 4,
): Uint8Array {
  if (frames.length === 0) return new Uint8Array(0);
  const len = frames[0]!.length;
  if (frames.length === 1) return new Uint8Array(frames[0]!);
  const out = new Uint8Array(len);
  const normWeights = normalizeBlendWeights(frames.length, weights);

  if (canUseFastRgba4(frames, normWeights, channels, len)) {
    blendRgba4(frames, normWeights, out, len);
  } else if (channels === 4 && len % 4 === 0) {
    blendGeneralRgba(frames, normWeights, out, len);
  } else {
    blendGeneralRgb(frames, normWeights, out, len);
  }
  return out;
}

/**
 * Build a temporal 180° shutter-angle motion blur FFmpeg filter string using `tmix`.
 * Uses higher weight on the current frame and tapered trail weights scaled by `shutterAngleDeg / 360`.
 */
export function buildShutterMotionBlurFilter(opts: ShutterMotionBlurOptions = {}): string {
  const angle = Math.max(0, Math.min(360, opts.shutterAngleDeg ?? 180));
  if (angle === 0) return "null";
  const duty = angle / 360;
  const count = Math.max(2, Math.min(7, Math.round(opts.subframes ?? 4)));
  const weights: number[] = [];
  for (let i = 0; i < count; i++) {
    const w = i === 0 ? 1 : Number((duty * Math.pow(0.65, i - 1)).toFixed(3));
    weights.push(w);
  }
  const weightStr = weights.join(" ");
  const validWindows = (opts.windows ?? []).filter((w) => w.endSec > w.startSec);
  const enablePart =
    validWindows.length > 0
      ? `:enable='${validWindows.map((w) => `between(t,${w.startSec.toFixed(3)},${w.endSec.toFixed(3)})`).join("+")}'`
      : "";
  return `tmix=frames=${count}:weights='${weightStr}'${enablePart}`;
}
