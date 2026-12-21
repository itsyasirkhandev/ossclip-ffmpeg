import { spawn } from "node:child_process";
import fs from "node:fs";
import { resolveFfmpegBin } from "./ffmpeg-bin";

export type CinematicGradePreset = "none" | "twilight" | "warm-film" | "crisp-editorial";

export interface PostProcessOptions {
  /** Subtle temporal 35mm film grain strength (0 disables; 3..8 is clean). */
  grainStrength?: number;
  /** Soft highlight bloom/halation opacity (0 disables; 0.14..0.28 is cinematic). */
  bloomOpacity?: number;
  /** Highlight bloom Gaussian blur sigma in pixels (default: 18). */
  bloomSigma?: number;
  /** Highlight luma threshold [160..245] above which pixels bloom (default: 190). */
  bloomThreshold?: number;
  /** Cinematic vignette strength angle in radians (0 disables; 0.35..0.55 subtle). */
  vignetteAngle?: number;
  /** Optional path to a `.cube` 3D LUT file. */
  lut3dPath?: string;
  /** Built-in color grade preset applied when `lut3dPath` is not set. */
  gradePreset?: CinematicGradePreset;
  /** Output H.264 CRF quality (default: 17). */
  crf?: number;
  /** Output H.264 preset (default: "medium"). */
  preset?: string;
  ffmpegPath?: string;
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function gradeFilterForPreset(preset: CinematicGradePreset): string | null {
  switch (preset) {
    case "none":
      return null;
    case "twilight":
      // Rich deep blues in shadows, warm amber highlights, subtle contrast lift
      return "eq=contrast=1.05:saturation=1.06:gamma=1.01,colorbalance=rs=-0.025:gs=0.005:bs=0.022:rh=0.028:gh=0.015:bh=-0.022";
    case "warm-film":
      return "eq=contrast=1.06:saturation=1.05:gamma=1.01,colorbalance=rs=0.03:gs=0.01:bs=-0.03:rh=0.05:gh=0.02:bh=-0.04";
    case "crisp-editorial":
      return "eq=contrast=1.07:saturation=1.06:brightness=0.01";
    default: {
      const exhaustive: never = preset;
      return exhaustive;
    }
  }
}

/**
 * Build an FFmpeg `-filter_complex` graph for cinematic finishing:
 * soft highlight bloom -> LUT/color grade -> subtle film grain -> vignette.
 * Returns `null` when all effects are disabled.
 */
export function buildPostProcessFilterGraph(opts: PostProcessOptions): string | null {
  const bloomOpacity = Math.max(0, Math.min(0.65, opts.bloomOpacity ?? 0));
  const bloomSigma = Math.max(2, Math.min(48, opts.bloomSigma ?? 18));
  const bloomThreshold = Math.max(120, Math.min(250, Math.round(opts.bloomThreshold ?? 190)));
  const grainStrength = Math.max(0, Math.min(25, Math.round(opts.grainStrength ?? 0)));
  const vignetteAngle = Math.max(0, Math.min(1.2, opts.vignetteAngle ?? 0));
  const preset = opts.gradePreset ?? "none";

  const linearStages: string[] = [];

  if (opts.lut3dPath && fs.existsSync(opts.lut3dPath)) {
    linearStages.push(`lut3d=file='${escapeFilterPath(opts.lut3dPath)}'`);
  } else {
    const grade = gradeFilterForPreset(preset);
    if (grade) linearStages.push(grade);
  }

  if (grainStrength > 0) {
    linearStages.push(`noise=alls=${grainStrength}:allf=t+u`);
  }

  if (vignetteAngle > 0) {
    linearStages.push(`vignette=angle=${vignetteAngle.toFixed(3)}`);
  }

  if (bloomOpacity <= 0 && linearStages.length === 0) {
    return null;
  }

  if (bloomOpacity > 0) {
    // Split stream, isolate bright highlights via lutyuv, blur softly, screen-blend back
    const downSigma = Math.max(1.5, Number((bloomSigma / 4).toFixed(2)));
    const bloomChain =
      `[0:v]split=2[base][hi];` +
      `[hi]scale=iw/4:ih/4:flags=fast_bilinear,` +
      `lutyuv=y='if(gt(val,${bloomThreshold}),(val-${bloomThreshold})*255/(255-${bloomThreshold}),0)':u=128:v=128,` +
      `gblur=sigma=${downSigma}:steps=2,` +
      `scale=iw*4:ih*4:flags=bilinear[glow];` +
      `[base][glow]blend=all_mode=screen:all_opacity=${bloomOpacity.toFixed(3)}[bloomed]`;

    if (linearStages.length === 0) {
      return `${bloomChain};[bloomed]format=yuv420p[vout]`;
    }
    return `${bloomChain};[bloomed]${linearStages.join(",")},format=yuv420p[vout]`;
  }

  return `[0:v]${linearStages.join(",")},format=yuv420p[vout]`;
}

/**
 * Run the cinematic finishing pass on an existing MP4 while preserving its
 * original audio stream untouched (`-c:a copy`).
 */
export async function applyPostProcessPass(
  inputPath: string,
  outputPath: string,
  opts: PostProcessOptions = {},
): Promise<void> {
  const graph = buildPostProcessFilterGraph(opts);
  const bin = resolveFfmpegBin(opts.ffmpegPath);

  const args = graph
    ? [
        "-y",
        "-hide_banner",
        "-i",
        inputPath,
        "-filter_complex",
        graph,
        "-map",
        "[vout]",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        opts.preset ?? "medium",
        "-crf",
        String(opts.crf ?? 17),
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        outputPath,
      ]
    : ["-y", "-hide_banner", "-i", inputPath, "-c", "copy", "-movflags", "+faststart", outputPath];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`applyPostProcessPass failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}
