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

const DEFAULT_PROXY_OPTS: Required<DirectorProxyOptions> = {
  maxWidth: 640,
  fps: 2,
  crf: 32,
  audioBitrate: "48k",
};

async function isNonEmptyFile(filePath: string): Promise<boolean> {
  if (!existsSync(filePath)) return false;
  const info = await stat(filePath).catch(() => null);
  return Boolean(info && info.size > 0);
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
  if (await isNonEmptyFile(outPath)) return outPath;
  const cfg = { ...DEFAULT_PROXY_OPTS, ...opts };
  const vf = `scale='min(${cfg.maxWidth},iw)':-2:flags=fast_bilinear,fps=${cfg.fps}`;
  const args = [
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
    String(cfg.crf),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    cfg.audioBitrate,
    "-ac",
    "1",
    "-movflags",
    "+faststart",
    outPath,
  ];
  try {
    await run("ffmpeg", args);
  } catch {
    return null;
  }
  return (await isNonEmptyFile(outPath)) ? outPath : null;
}
