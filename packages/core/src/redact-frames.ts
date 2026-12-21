import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./exec";

export const DEFAULT_MAX_SAMPLES = 120;
const DIFF_WIDTH = 320;
const DIFF_HEIGHT = 180;
const DIFF_FRAME_BYTES = DIFF_WIDTH * DIFF_HEIGHT;
export const DIFF_TARGET_FPS = 12;
export const DIFF_MAX_RAW_FRAMES = 1500;

export function buildSelectFrameExpr(indices: readonly number[]): string {
  if (indices.length === 0) return "0";
  const terms = indices.map((idx) => `eq(n,${idx})`);
  const joinBalanced = (start: number, end: number): string => {
    if (end - start === 1) return terms[start]!;
    const mid = start + Math.floor((end - start) / 2);
    return `(${joinBalanced(start, mid)}+${joinBalanced(mid, end)})`;
  };
  return joinBalanced(0, terms.length);
}

export function parseShowinfoPtsTimes(stderr: string): number[] {
  const times: number[] = [];
  for (const match of stderr.matchAll(/\bpts_time:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const t = Number(match[1]);
    if (Number.isFinite(t) && t >= 0) times.push(t);
  }
  return times;
}

export interface SelectChangedFramesOptions {
  madThreshold?: number;
  tileMadThreshold?: number;
  minIntervalSec?: number;
  maxSamples?: number;
}

interface DiffGrid {
  width: number;
  height: number;
  frameBytes: number;
  cols: number;
  rows: number;
  tileW: number;
  tileH: number;
  tileArea: number;
  tileSums: Float64Array;
}

function measureFrameDelta(
  grayBuf: Buffer,
  prevIdx: number,
  currIdx: number,
  grid: DiffGrid,
): { mad: number; maxTileMad: number } {
  const aOff = prevIdx * grid.frameBytes;
  const bOff = currIdx * grid.frameBytes;
  let sum = 0;
  grid.tileSums.fill(0);

  for (let y = 0; y < grid.height; y++) {
    const tr = Math.min(grid.rows - 1, Math.floor(y / grid.tileH));
    const rowOff = y * grid.width;
    for (let x = 0; x < grid.width; x++) {
      const idx = rowOff + x;
      const delta = Math.abs(grayBuf[aOff + idx]! - grayBuf[bOff + idx]!);
      sum += delta;
      const tc = Math.min(grid.cols - 1, Math.floor(x / grid.tileW));
      grid.tileSums[tr * grid.cols + tc]! += delta;
    }
  }

  let maxTileMad = 0;
  for (let i = 0; i < grid.tileSums.length; i++) {
    const tileMad = grid.tileSums[i]! / grid.tileArea;
    if (tileMad > maxTileMad) maxTileMad = tileMad;
  }
  return { mad: sum / grid.frameBytes, maxTileMad };
}

function thinIndicesUniformly(picked: readonly number[], maxSamples: number): number[] {
  const thinned: number[] = [];
  for (let i = 0; i < maxSamples; i++) {
    const pos = Math.round((i * (picked.length - 1)) / Math.max(1, maxSamples - 1));
    const val = picked[pos]!;
    if (thinned.length === 0 || thinned[thinned.length - 1] !== val) {
      thinned.push(val);
    }
  }
  return thinned;
}

function createDiffGrid(width: number, height: number): DiffGrid {
  const cols = 8;
  const rows = 6;
  return {
    width,
    height,
    frameBytes: width * height,
    cols,
    rows,
    tileW: width / cols,
    tileH: height / rows,
    tileArea: (width / cols) * (height / rows),
    tileSums: new Float64Array(cols * rows),
  };
}

function scanChangedFrames(
  grayBuf: Buffer,
  totalFrames: number,
  frameTimes: readonly number[],
  grid: DiffGrid,
  thresholds: { mad: number; tileMad: number; minIntervalSec: number },
): number[] {
  const picked: number[] = [0];
  let prevIdx = 0;
  let prevTime = frameTimes[0] ?? 0;

  for (let f = 1; f < totalFrames; f++) {
    const t = frameTimes[f] ?? f / DIFF_TARGET_FPS;
    if (t - prevTime < thresholds.minIntervalSec) continue;
    const { mad, maxTileMad } = measureFrameDelta(grayBuf, prevIdx, f, grid);
    if (mad >= thresholds.mad || maxTileMad >= thresholds.tileMad) {
      picked.push(f);
      prevIdx = f;
      prevTime = t;
    }
  }
  return picked;
}

export function selectChangedFrameIndices(
  grayBuf: Buffer,
  width: number,
  height: number,
  frameTimes: readonly number[],
  opts: SelectChangedFramesOptions = {},
): number[] {
  const frameBytes = width * height;
  if (frameBytes <= 0) return [];
  const totalFrames = Math.floor(grayBuf.length / frameBytes);
  if (totalFrames === 0) return [];

  const maxSamples = Math.max(1, Math.floor(opts.maxSamples ?? DEFAULT_MAX_SAMPLES));
  const picked = scanChangedFrames(
    grayBuf,
    totalFrames,
    frameTimes,
    createDiffGrid(width, height),
    {
      mad: opts.madThreshold ?? 0.8,
      tileMad: opts.tileMadThreshold ?? 4.0,
      minIntervalSec: opts.minIntervalSec ?? 0,
    },
  );
  return picked.length <= maxSamples ? picked : thinIndicesUniformly(picked, maxSamples);
}

export function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

export async function listPngFiles(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((f) => f.endsWith(".png")).toSorted();
}

export async function sampleDiffKeyframes(args: {
  ffmpegPath: string;
  videoPath: string;
  tmpDir: string;
  duration: number;
  diffFps: number;
  maxSamples: number;
  cropVf?: string;
}): Promise<number[]> {
  const diffGrayPath = join(args.tmpDir, "diff.gray");
  const diffVf = [
    ...(args.cropVf ? [args.cropVf] : []),
    `fps=${args.diffFps.toFixed(4)}`,
    `scale=${DIFF_WIDTH}:${DIFF_HEIGHT}`,
    "format=gray",
    "showinfo",
  ].join(",");

  const diffRes = await run(args.ffmpegPath, [
    "-v",
    "info",
    "-i",
    args.videoPath,
    "-vf",
    diffVf,
    "-f",
    "rawvideo",
    "-y",
    diffGrayPath,
  ]);
  if (!existsSync(diffGrayPath)) return [];

  const rawGray = await readFile(diffGrayPath);
  const totalGrayFrames = Math.floor(rawGray.length / DIFF_FRAME_BYTES);
  if (totalGrayFrames === 0) return [];

  const ptsTimes = parseShowinfoPtsTimes(diffRes.stderr);
  const allTimes = Array.from({ length: totalGrayFrames }, (_, idx) =>
    Math.min(args.duration, ptsTimes[idx] ?? idx / args.diffFps),
  );
  const selected = selectChangedFrameIndices(rawGray, DIFF_WIDTH, DIFF_HEIGHT, allTimes, {
    maxSamples: args.maxSamples,
  });
  const extractVf = [
    ...(args.cropVf ? [args.cropVf] : []),
    `fps=${args.diffFps.toFixed(4)}`,
    `select='${buildSelectFrameExpr(selected)}'`,
  ].join(",");

  await run(args.ffmpegPath, [
    "-v",
    "error",
    "-i",
    args.videoPath,
    "-vf",
    extractVf,
    "-fps_mode",
    "vfr",
    "-y",
    join(args.tmpDir, "frame-%06d.png"),
  ]);
  return selected.map((idx) => allTimes[idx]!);
}

export async function sampleFixedRateFrames(args: {
  ffmpegPath: string;
  videoPath: string;
  tmpDir: string;
  effectiveFps: number;
  cropVf?: string;
}): Promise<string[]> {
  const vfParts = [...(args.cropVf ? [args.cropVf] : []), `fps=${args.effectiveFps.toFixed(4)}`];
  await run(args.ffmpegPath, [
    "-v",
    "error",
    "-i",
    args.videoPath,
    "-vf",
    vfParts.join(","),
    "-y",
    join(args.tmpDir, "frame-%06d.png"),
  ]);
  return listPngFiles(args.tmpDir);
}
