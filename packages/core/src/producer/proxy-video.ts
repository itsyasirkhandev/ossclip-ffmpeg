import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { run } from "../exec";

export interface DirectorProxyOptions {
  /** Max width in pixels (default 640). */
  maxWidth?: number;
  /** Target frames per second for multimodal inspection (default 2). */
  fps?: number;
  /** CRF quality (default 32 — very compact for fast upload/inline). */
  crf?: number;
  /** Audio bitrate (default "48k"). */
  audioBitrate?: string;
}

/**
 * Builds a lightweight downscaled proxy MP4 for the multimodal AI director pass.
 * Reuses an existing non-empty proxy at `outPath` so cached runs stay fast.
 */
export async function buildDirectorProxyVideo(
  inputPath: string,
  outPath: string,
  opts: DirectorProxyOptions = {},
): Promise<string | null> {
  if (!inputPath || !existsSync(inputPath)) return null;
  if (existsSync(outPath)) {
    const info = await stat(outPath).catch(() => null);
    if (info && info.size > 0) return outPath;
  }
  const maxWidth = opts.maxWidth ?? 640;
  const fps = opts.fps ?? 2;
  const crf = opts.crf ?? 32;
  const audioBitrate = opts.audioBitrate ?? "48k";
  const vf = `scale='min(${maxWidth},iw)':-2:flags=fast_bilinear,fps=${fps}`;
  try {
    await run("ffmpeg", [
    "-y",
    "-i",
    inputPath,
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    audioBitrate,
    "-ac",
    "1",
    "-movflags",
    "+faststart",
    outPath,
    ]);
  } catch {
    return null;
  }
  if (!existsSync(outPath)) return null;
  const info = await stat(outPath).catch(() => null);
  return info && info.size > 0 ? outPath : null;
}
