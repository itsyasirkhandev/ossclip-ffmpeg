import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { FaceCrop, SceneCue } from "@clipyk/core/browser";

export interface MatteSpan {
  start: number;
  end: number;
}
import { DEFAULT_FACE, layoutSlots } from "@clipyk/scenes/geometry";

const execFileAsync = promisify(execFile);

const RVM_MODEL_FILENAME = "rvm_mobilenetv3_fp32.onnx";

export interface MatteResult {
  mattePath: string;
  windows: Array<[number, number]>;
}

export function resolveRvmModelPath(): string | null {
  const customDir = process.env.CLIPYK_MODEL_DIR;
  const candidates = [
    ...(customDir ? [join(customDir, RVM_MODEL_FILENAME)] : []),
    join(homedir(), ".clipyk", "models", RVM_MODEL_FILENAME),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

export function resolveCoreAssetScript(filename: string): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "core", "assets", filename),
    join(here, "..", "assets", filename),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function isValidBehindCue(c: SceneCue): boolean {
  return (
    c.layout === "behind-speaker" &&
    Number.isFinite(c.startSec) &&
    Number.isFinite(c.endSec) &&
    c.endSec > c.startSec
  );
}

function collectBehindSpeakerWindows(cues: readonly SceneCue[]): Array<[number, number]> {
  const sorted: Array<[number, number]> = cues
    .filter(isValidBehindCue)
    .map((c): [number, number] => [c.startSec, c.endSec])
    .toSorted((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1] + 0.25) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

async function buildAlignedProxy(params: {
  sourcePath: string;
  proxyPath: string;
  spans: readonly MatteSpan[];
  matteW: number;
  matteH: number;
  fps: number;
  face?: FaceCrop;
  ffmpegBin: string;
}): Promise<void> {
  const slot = layoutSlots("full-bleed", params.face ?? DEFAULT_FACE, [], {
    width: params.matteW,
    height: params.matteH,
  }).video;
  const ox = Math.max(0, Math.min(1, slot.objectPosX));
  const oy = Math.max(0, Math.min(1, slot.objectPosY));
  const coverVf = `scale=${params.matteW}:${params.matteH}:force_original_aspect_ratio=increase,crop=${params.matteW}:${params.matteH}:(iw-${params.matteW})*${ox.toFixed(4)}:(ih-${params.matteH})*${oy.toFixed(4)},fps=${params.fps},format=yuv420p`;

  if (params.spans.length === 0) {
    await execFileAsync(
      params.ffmpegBin,
      [
        "-y",
        "-loglevel",
        "error",
        "-i",
        params.sourcePath,
        "-an",
        "-vf",
        coverVf,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "18",
        params.proxyPath,
      ],
      { maxBuffer: 10 * 1024 * 1024 },
    );
    return;
  }

  const parts: string[] = [];
  const labels: string[] = [];
  params.spans.forEach((s, i) => {
    const start = Math.max(0, s.start).toFixed(4);
    const end = Math.max(s.start + 0.01, s.end).toFixed(4);
    parts.push(`[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${i}]`);
    labels.push(`[v${i}]`);
  });
  const concat =
    labels.length === 1
      ? `${labels[0]}${coverVf}[vout]`
      : `${labels.join("")}concat=n=${labels.length}:v=1:a=0,${coverVf}[vout]`;
  parts.push(concat);

  await execFileAsync(
    params.ffmpegBin,
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      params.sourcePath,
      "-an",
      "-filter_complex",
      parts.join(";"),
      "-map",
      "[vout]",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "18",
      params.proxyPath,
    ],
    { maxBuffer: 10 * 1024 * 1024 },
  );
}

/**
 * Generates or reuses a cached grayscale alpha matte video (`matte.mp4`)
 * aligned 1:1 with the EDL-cut & cropped speaker timeline for `behind-speaker` cues.
 */
async function hasCachedMatte(mattePath: string, metaPath: string, key: string): Promise<boolean> {
  if (!existsSync(mattePath) || !existsSync(metaPath)) return false;
  const cached = await readFile(metaPath, "utf8").catch(() => "");
  return cached.includes(key);
}

function computeMatteCacheKey(params: {
  sourcePath: string;
  size: number;
  mtimeMs: number;
  fps: number;
  matteW: number;
  matteH: number;
  spans: readonly MatteSpan[];
  windows: Array<[number, number]>;
}): string {
  return createHash("sha1")
    .update(
      JSON.stringify({
        src: params.sourcePath,
        size: params.size,
        mtimeMs: Math.round(params.mtimeMs),
        fps: Number(params.fps.toFixed(3)),
        matteW: params.matteW,
        matteH: params.matteH,
        spans: params.spans.map((s) => [Number(s.start.toFixed(3)), Number(s.end.toFixed(3))]),
        windows: params.windows.map(([s, e]) => [Number(s.toFixed(2)), Number(e.toFixed(2))]),
      }),
    )
    .digest("hex")
    .slice(0, 12);
}

async function runRvmMatteScript(opts: {
  scriptPath: string;
  proxyPath: string;
  mattePath: string;
  modelPath: string;
  matteW: number;
  matteH: number;
  fps: number;
  ffmpegBin: string;
  windows: Array<[number, number]>;
}): Promise<void> {
  await execFileAsync(
    "python3",
    [
      opts.scriptPath,
      "--input",
      opts.proxyPath,
      "--out",
      opts.mattePath,
      "--model",
      opts.modelPath,
      "--width",
      String(opts.matteW),
      "--height",
      String(opts.matteH),
      "--dsr",
      "0.5",
      "--fps",
      String(opts.fps),
      "--ffmpeg",
      opts.ffmpegBin,
      "--windows",
      JSON.stringify(opts.windows),
    ],
    { maxBuffer: 10 * 1024 * 1024 },
  );
}

export async function ensureBehindSpeakerMatte(params: {
  sourcePath: string;
  spans: readonly MatteSpan[];
  cues: readonly SceneCue[];
  publicDir: string;
  fps: number;
  width: number;
  height: number;
  face?: FaceCrop;
  ffmpegBin?: string;
}): Promise<MatteResult | null> {
  const windows = collectBehindSpeakerWindows(params.cues);
  const modelPath = resolveRvmModelPath();
  const scriptPath = resolveCoreAssetScript("rvm_matte.py");
  if (windows.length === 0 || !modelPath || !scriptPath) return null;

  const st = await stat(params.sourcePath).catch(() => null);
  if (!st) return null;

  const isPortrait = params.height > params.width;
  const matteW = isPortrait ? 540 : 960;
  const matteH = isPortrait ? 960 : 540;
  const key = computeMatteCacheKey({
    sourcePath: params.sourcePath,
    size: st.size,
    mtimeMs: st.mtimeMs,
    fps: params.fps,
    matteW,
    matteH,
    spans: params.spans,
    windows,
  });

  const matteDir = join(params.publicDir, "matte");
  await mkdir(matteDir, { recursive: true });
  const proxyPath = join(matteDir, `proxy.${key}.mp4`);
  const mattePath = join(matteDir, `matte.${key}.mp4`);
  const metaPath = join(matteDir, `matte.${key}.json`);

  if (await hasCachedMatte(mattePath, metaPath, key)) {
    return { mattePath, windows };
  }

  const ffmpegBin = params.ffmpegBin ?? "ffmpeg";
  try {
    if (!existsSync(proxyPath)) {
      await buildAlignedProxy({
        sourcePath: params.sourcePath,
        proxyPath,
        spans: params.spans,
        matteW,
        matteH,
        fps: params.fps,
        face: params.face,
        ffmpegBin,
      });
    }
    await runRvmMatteScript({
      scriptPath,
      proxyPath,
      mattePath,
      modelPath,
      matteW,
      matteH,
      fps: params.fps,
      ffmpegBin,
      windows,
    });
    await writeFile(
      metaPath,
      JSON.stringify({ key, model: RVM_MODEL_FILENAME, matteW, matteH, windows }, null, 2),
    );
    return { mattePath, windows };
  } catch {
    return null;
  }
}
