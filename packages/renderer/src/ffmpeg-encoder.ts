import { execFileSync } from "node:child_process";

export type NativeVideoEncoder = "libx264" | "h264_videotoolbox";

const encoderProbeCache = new Map<string, boolean>();

function hasVideoToolboxEncoder(ffmpegBin: string): boolean {
  const cached = encoderProbeCache.get(ffmpegBin);
  if (cached !== undefined) return cached;
  try {
    const out = execFileSync(ffmpegBin, ["-hide_banner", "-encoders"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    });
    const available = /\bh264_videotoolbox\b/.test(out);
    encoderProbeCache.set(ffmpegBin, available);
    return available;
  } catch {
    encoderProbeCache.set(ffmpegBin, false);
    return false;
  }
}

export interface NativeEncoderSelectionInput {
  platform: NodeJS.Platform;
  preset?: string;
  crf?: number | string;
  env?: NodeJS.ProcessEnv;
  probeVideoToolbox?: () => boolean;
}

/**
 * Selects the native FFmpeg H.264 encoder.
 *
 * Uses `h264_videotoolbox` on macOS (`darwin`) when available and the caller
 * has not pinned x264-specific `preset`/`crf` overrides or disabled hwaccel
 * via `CLIPYK_FFMPEG_HWACCEL=0`. Off `darwin` (Windows/Linux), always returns
 * `libx264` to avoid unprobed GPU failures (§144).
 */
export function selectNativeVideoEncoder(input: NativeEncoderSelectionInput): NativeVideoEncoder {
  const env = input.env ?? process.env;
  if (input.platform !== "darwin") return "libx264";
  if (env.CLIPYK_FFMPEG_HWACCEL === "0") return "libx264";
  const hasExplicitSoftwareTuning =
    input.preset !== undefined ||
    input.crf !== undefined ||
    env.CLIPYK_FFMPEG_PRESET !== undefined ||
    env.CLIPYK_FFMPEG_CRF !== undefined;
  if (hasExplicitSoftwareTuning) return "libx264";
  return input.probeVideoToolbox?.() ? "h264_videotoolbox" : "libx264";
}

export function resolveNativeVideoEncoder(
  ffmpegBin: string,
  opts: { preset?: string; crf?: number | string },
): NativeVideoEncoder {
  return selectNativeVideoEncoder({
    platform: process.platform,
    preset: opts.preset,
    crf: opts.crf,
    probeVideoToolbox: () => hasVideoToolboxEncoder(ffmpegBin),
  });
}
