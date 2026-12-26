import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { run } from "@clipyk/core";

export const STUDIO_VIDEO_EXTS = new Set([".mp4", ".mov", ".mkv", ".webm", ".m4v"]);
export const STUDIO_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export interface ProbedMediaMeta {
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function toPositiveNumber(value: number, digits: number): number | undefined {
  return Number.isFinite(value) && value > 0 ? Number(value.toFixed(digits)) : undefined;
}

function parseFrameRate(raw: string | undefined): number | undefined {
  if (!raw || raw === "0/0") return undefined;
  const [numStr, denStr] = raw.split("/");
  const num = Number.parseFloat(numStr ?? "");
  const den = denStr === undefined ? 1 : Number.parseFloat(denStr);
  return den > 0 ? toPositiveNumber(num / den, 3) : undefined;
}

function parsePositiveInt(value: unknown): number | undefined {
  return typeof value === "number" && value > 0 ? Math.round(value) : undefined;
}

function parseNonNegativeSec(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const dur = Number.parseFloat(raw);
  return Number.isFinite(dur) && dur >= 0 ? Number(dur.toFixed(2)) : undefined;
}

export async function probeMediaMeta(args: {
  ffprobePath: string;
  mediaPath: string;
}): Promise<ProbedMediaMeta> {
  if (!existsSync(args.mediaPath)) return {};
  try {
    const out = await run(args.ffprobePath, [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate:format=duration",
      "-of",
      "json",
      args.mediaPath,
    ]);
    const parsed = JSON.parse(out.stdout) as {
      streams?: Array<{ width?: number; height?: number; r_frame_rate?: string }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    const width = parsePositiveInt(stream?.width);
    const height = parsePositiveInt(stream?.height);
    const fps = parseFrameRate(stream?.r_frame_rate);
    const durationSec = parseNonNegativeSec(parsed.format?.duration);
    return {
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(fps ? { fps } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    };
  } catch {
    return {};
  }
}

async function probeDurationSec(ffprobePath: string, mediaPath: string): Promise<number> {
  const meta = await probeMediaMeta({ ffprobePath, mediaPath });
  return meta.durationSec ?? 0;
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
  if (!STUDIO_VIDEO_EXTS.has(ext) && !STUDIO_IMAGE_EXTS.has(ext)) return false;
  await mkdir(dirname(args.outPath), { recursive: true });
  const seekArgs = STUDIO_VIDEO_EXTS.has(ext)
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

export async function grabVideoFrame(args: {
  ffmpegPath: string;
  videoPath: string;
  at: string;
  outPath: string;
}): Promise<void> {
  if (!existsSync(args.videoPath)) throw new Error(`Video not found: ${args.videoPath}`);
  await mkdir(dirname(args.outPath), { recursive: true });
  await run(args.ffmpegPath, [
    "-y",
    "-ss",
    args.at,
    "-i",
    args.videoPath,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    args.outPath,
  ]);
  if (!existsSync(args.outPath)) {
    throw new Error(`Failed to extract frame at ${args.at} from ${args.videoPath}`);
  }
}

export async function grabVideoClip(args: {
  ffmpegPath: string;
  videoPath: string;
  from: string;
  to: string;
  reencode?: boolean;
  outPath: string;
}): Promise<void> {
  if (!existsSync(args.videoPath)) throw new Error(`Video not found: ${args.videoPath}`);
  await mkdir(dirname(args.outPath), { recursive: true });
  const codecArgs = args.reencode
    ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k"]
    : ["-c", "copy"];
  await run(args.ffmpegPath, [
    "-y",
    "-ss",
    args.from,
    "-to",
    args.to,
    "-i",
    args.videoPath,
    ...codecArgs,
    "-movflags",
    "+faststart",
    args.outPath,
  ]);
  if (!existsSync(args.outPath)) {
    throw new Error(`Failed to extract clip ${args.from}..${args.to} from ${args.videoPath}`);
  }
}

function clampCropRect(rect: CropRect, imgW: number, imgH: number, padRatio: number): CropRect {
  const padX = rect.w * padRatio;
  const padY = rect.h * padRatio;
  const x0 = Math.max(0, Math.floor(rect.x - padX));
  const y0 = Math.max(0, Math.floor(rect.y - padY));
  const x1 = Math.min(imgW, Math.ceil(rect.x + rect.w + padX));
  const y1 = Math.min(imgH, Math.ceil(rect.y + rect.h + padY));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  return { x: x0, y: y0, w, h };
}

export async function cropImageBox(args: {
  ffmpegPath: string;
  ffprobePath: string;
  imagePath: string;
  box?: CropRect;
  px?: CropRect;
  pad?: number;
  outPath: string;
}): Promise<{ cropPx: CropRect; width: number; height: number }> {
  if (!existsSync(args.imagePath)) throw new Error(`Image not found: ${args.imagePath}`);
  const meta = await probeMediaMeta({ ffprobePath: args.ffprobePath, mediaPath: args.imagePath });
  if (!meta.width || !meta.height) {
    throw new Error(`Could not determine dimensions of image: ${args.imagePath}`);
  }
  const rawRect: CropRect = args.box
    ? {
        x: args.box.x * meta.width,
        y: args.box.y * meta.height,
        w: args.box.w * meta.width,
        h: args.box.h * meta.height,
      }
    : args.px!;
  const cropPx = clampCropRect(rawRect, meta.width, meta.height, Math.max(0, args.pad ?? 0));
  await mkdir(dirname(args.outPath), { recursive: true });
  await run(args.ffmpegPath, [
    "-y",
    "-i",
    args.imagePath,
    "-vf",
    `crop=${cropPx.w}:${cropPx.h}:${cropPx.x}:${cropPx.y}`,
    "-frames:v",
    "1",
    args.outPath,
  ]);
  if (!existsSync(args.outPath)) {
    throw new Error(`Failed to crop image: ${args.imagePath}`);
  }
  return { cropPx, width: cropPx.w, height: cropPx.h };
}
