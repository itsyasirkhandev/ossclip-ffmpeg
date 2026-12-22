import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { run } from "@clipyk/core";

const VIDEO_EXTS = new Set([".mp4", ".mov", ".mkv", ".webm", ".m4v"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

async function probeDurationSec(ffprobePath: string, mediaPath: string): Promise<number> {
  try {
    const out = await run(ffprobePath, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      mediaPath,
    ]);
    const parsed = Number.parseFloat(out.stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export async function generateStyleSheet(args: {
  ffmpegPath: string;
  ffprobePath: string;
  videoPath: string;
  outPath: string;
  cols?: number;
  rows?: number;
}): Promise<boolean> {
  if (!existsSync(args.videoPath)) return false;
  const cols = args.cols ?? 4;
  const rows = args.rows ?? 2;
  const totalFrames = cols * rows;
  const duration = await probeDurationSec(args.ffprobePath, args.videoPath);
  const fpsExpr = duration > 0 ? `${totalFrames}/${Math.max(duration, 1).toFixed(3)}` : "1";
  await mkdir(dirname(args.outPath), { recursive: true });
  try {
    await run(args.ffmpegPath, [
      "-y",
      "-i",
      args.videoPath,
      "-vf",
      `fps=${fpsExpr},scale=360:-2:flags=lanczos,tile=${cols}x${rows}`,
      "-frames:v",
      "1",
      "-q:v",
      "3",
      args.outPath,
    ]);
    return existsSync(args.outPath);
  } catch {
    return false;
  }
}

export async function generateProxyVideo(args: {
  ffmpegPath: string;
  videoPath: string;
  outPath: string;
}): Promise<boolean> {
  if (!existsSync(args.videoPath)) return false;
  await mkdir(dirname(args.outPath), { recursive: true });
  try {
    await run(args.ffmpegPath, [
      "-y",
      "-i",
      args.videoPath,
      "-vf",
      "scale=-2:480",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "30",
      "-c:a",
      "aac",
      "-ac",
      "1",
      "-b:a",
      "64k",
      "-movflags",
      "+faststart",
      args.outPath,
    ]);
    return existsSync(args.outPath);
  } catch {
    return false;
  }
}

export async function generateGraphicPreview(args: {
  ffmpegPath: string;
  ffprobePath: string;
  mediaPath: string;
  outPath: string;
}): Promise<boolean> {
  if (!existsSync(args.mediaPath)) return false;
  const ext = extname(args.mediaPath).toLowerCase();
  if (!VIDEO_EXTS.has(ext) && !IMAGE_EXTS.has(ext)) return false;
  await mkdir(dirname(args.outPath), { recursive: true });
  const seekArgs = VIDEO_EXTS.has(ext)
    ? ["-ss", String(Math.max(0, (await probeDurationSec(args.ffprobePath, args.mediaPath)) * 0.4))]
    : [];
  try {
    await run(args.ffmpegPath, [
      "-y",
      ...seekArgs,
      "-i",
      args.mediaPath,
      "-frames:v",
      "1",
      "-vf",
      "scale=640:-2:flags=lanczos",
      "-q:v",
      "3",
      args.outPath,
    ]);
    return existsSync(args.outPath);
  } catch {
    return false;
  }
}
