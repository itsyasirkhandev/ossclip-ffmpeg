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
  /** Optical RGB chromatic aberration horizontal shift in px (0 disables; 1..4 is subtle). */
  chromaticAberrationPx?: number;
  /** Optional vertical RGB chromatic aberration shift in px (default: 0). */
  chromaticAberrationVerticalPx?: number;
  /** Cinematic vignette strength angle in radians (0 disables; 0.35..0.55 subtle). */
  vignetteAngle?: number;
  /** Optional path to a `.cube` 3D LUT file. */
  lut3dPath?: string;
  /** Built-in color grade preset applied when `lut3dPath` is not set. */
  gradePreset?: CinematicGradePreset;
  /** Output H.264 CRF quality (default: 17). */
  crf?: number;
  /** Output H.264 preset (default: "veryfast"). */
  preset?: string;
  ffmpegPath?: string;
}

/** Shared child-process runner for FFmpeg and Bun worker processes. */
export function runCheckedProcess(
  bin: string,
  args: readonly string[],
  label: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

const GRADE_FILTERS: Record<CinematicGradePreset, string | null> = {
  none: null,
  twilight:
    "eq=contrast=1.05:saturation=1.06:gamma=1.01,colorbalance=rs=-0.025:gs=0.005:bs=0.022:rh=0.028:gh=0.015:bh=-0.022",
  "warm-film":
    "eq=contrast=1.06:saturation=1.05:gamma=1.01,colorbalance=rs=0.03:gs=0.01:bs=-0.03:rh=0.05:gh=0.02:bh=-0.04",
  "crisp-editorial": "eq=contrast=1.07:saturation=1.06:brightness=0.01",
};

function resolveGradeFilter(opts: PostProcessOptions): string | null {
  if (opts.lut3dPath && fs.existsSync(opts.lut3dPath)) {
    return `lut3d=file='${escapeFilterPath(opts.lut3dPath)}'`;
  }
  return GRADE_FILTERS[opts.gradePreset ?? "none"];
}

function buildChromaticAberrationFilter(opts: PostProcessOptions): string | null {
  const hx = Math.max(0, Math.min(16, Math.round(opts.chromaticAberrationPx ?? 0)));
  const vy = Math.max(0, Math.min(16, Math.round(opts.chromaticAberrationVerticalPx ?? 0)));
  if (hx <= 0 && vy <= 0) return null;
  return `format=rgba,rgbashift=rh=${hx}:bh=${-hx}:rv=${vy}:bv=${-vy}:edge=smear`;
}

function buildLinearStageFilters(opts: PostProcessOptions): string[] {
  const stages: string[] = [];
  const chroma = buildChromaticAberrationFilter(opts);
  if (chroma) stages.push(chroma);

  const grade = resolveGradeFilter(opts);
  if (grade) stages.push(grade);

  const grain = Math.max(0, Math.min(25, Math.round(opts.grainStrength ?? 0)));
  if (grain > 0) stages.push(`noise=alls=${grain}:allf=t+u`);

  const vignette = Math.max(0, Math.min(1.2, opts.vignetteAngle ?? 0));
  if (vignette > 0) stages.push(`vignette=angle=${vignette.toFixed(3)}`);

  return stages;
}

function buildBloomChain(opacity: number, sigma: number, threshold: number): string {
  const downSigma = Math.max(1.5, Number((sigma / 4).toFixed(2)));
  return (
    `[0:v]split=2[base][hi];` +
    `[hi]scale=iw/4:ih/4:flags=fast_bilinear,` +
    `lutyuv=y='if(gt(val,${threshold}),(val-${threshold})*255/(255-${threshold}),0)':u=128:v=128,` +
    `gblur=sigma=${downSigma}:steps=2,` +
    `scale=iw*4:ih*4:flags=bilinear[glow];` +
    `[base][glow]blend=all_mode=screen:all_opacity=${opacity.toFixed(3)}[bloomed]`
  );
}

/**
 * Build an FFmpeg `-filter_complex` graph for cinematic finishing:
 * soft highlight bloom -> RGB chromatic aberration -> LUT/color grade -> film grain -> vignette.
 */
export function buildPostProcessFilterGraph(opts: PostProcessOptions): string | null {
  const bloomOpacity = Math.max(0, Math.min(0.65, opts.bloomOpacity ?? 0));
  const linearStages = buildLinearStageFilters(opts);

  if (bloomOpacity <= 0 && linearStages.length === 0) return null;

  if (bloomOpacity > 0) {
    const bloomSigma = Math.max(2, Math.min(48, opts.bloomSigma ?? 18));
    const bloomThreshold = Math.max(120, Math.min(250, Math.round(opts.bloomThreshold ?? 190)));
    const chain = buildBloomChain(bloomOpacity, bloomSigma, bloomThreshold);
    const tail =
      linearStages.length > 0 ? `${linearStages.join(",")},format=yuv420p` : "format=yuv420p";
    return `${chain};[bloomed]${tail}[vout]`;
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
        opts.preset ?? "veryfast",
        "-crf",
        String(opts.crf ?? 17),
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        outputPath,
      ]
    : ["-y", "-hide_banner", "-i", inputPath, "-c", "copy", "-movflags", "+faststart", outputPath];

  await runCheckedProcess(bin, args, "applyPostProcessPass");
}
