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
  const out = new Uint8Array(len);
  const resolvedWeights =
    weights && weights.length === frames.length ? weights : frames.map(() => 1 / frames.length);
  const totalW = resolvedWeights.reduce((a, b) => a + b, 0) || 1;

  for (let i = 0; i < len; i++) {
    const isAlpha = channels === 4 && i % 4 === 3;
    let acc = 0;
    for (let f = 0; f < frames.length; f++) {
      const w = resolvedWeights[f]! / totalW;
      const val = frames[f]![i] ?? 0;
      acc += isAlpha ? (val / 255) * w : srgbToLinear(val) * w;
    }
    out[i] = isAlpha ? Math.round(Math.max(0, Math.min(1, acc)) * 255) : linearToSrgb(acc);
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
