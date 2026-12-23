import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { FaceCrop, SceneCue, TimeSpan } from "@clipyk/core/browser";
import { DEFAULT_FACE, layoutSlots } from "@clipyk/scenes/geometry";

const execFileAsync = promisify(execFile);

const RVM_MODEL_FILENAME = "rvm_mobilenetv3_fp32.onnx";

export interface MatteResult {
  mattePath: string;
  windows: Array<[number, number]>;
}

function resolveModelPath(): string | null {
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

function resolveRvmScriptPath(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "core", "assets", "rvm_matte.py"),
    join(here, "..", "assets", "rvm_matte.py"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function collectBehindSpeakerWindows(cues: readonly SceneCue[]): Array<[number, number]> {
  const raw: Array<[number, number]> = [];
  for (const c of cues) {
    if (c.layout !== "behind-speaker") continue;
    if (!Number.isFinite(c.startSec) || !Number.isFinite(c.endSec) || c.endSec <= c.startSec) {
      continue;
    }
    raw.push([c.startSec, c.endSec]);
  }
  if (raw.length === 0) return [];
  raw.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [raw[0]!];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1]!;
    const cur = raw[i]!;
    if (cur[0] <= prev[1] + 0.25) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

async function buildAlignedProxy(params: {
  sourcePath: string;
  proxyPath: string;
  spans: readonly TimeSpan[];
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
export async function ensureBehindSpeakerMatte(params: {
  sourcePath: string;
  spans: readonly TimeSpan[];
  cues: readonly SceneCue[];
  publicDir: string;
  fps: number;
  width: number;
  height: number;
  face?: FaceCrop;
  ffmpegBin?: string;
}): Promise<MatteResult | null> {
  const windows = collectBehindSpeakerWindows(params.cues);
  if (windows.length === 0) return null;

  const modelPath = resolveModelPath();
  const scriptPath = resolveRvmScriptPath();
  if (!modelPath || !scriptPath) return null;

  const st = await stat(params.sourcePath).catch(() => null);
  if (!st) return null;

  const isPortrait = params.height > params.width;
  const matteW = isPortrait ? 540 : 960;
  const matteH = isPortrait ? 960 : 540;
  const key = createHash("sha1")
    .update(
      JSON.stringify({
        src: params.sourcePath,
        size: st.size,
        mtimeMs: Math.round(st.mtimeMs),
        fps: Number(params.fps.toFixed(3)),
        matteW,
        matteH,
        spans: params.spans.map((s) => [Number(s.start.toFixed(3)), Number(s.end.toFixed(3))]),
        windows: windows.map(([s, e]) => [Number(s.toFixed(2)), Number(e.toFixed(2))]),
      }),
    )
    .digest("hex")
    .slice(0, 12);

  const matteDir = join(params.publicDir, "matte");
  await mkdir(matteDir, { recursive: true });
  const proxyPath = join(matteDir, `proxy.${key}.mp4`);
  const mattePath = join(matteDir, `matte.${key}.mp4`);
  const metaPath = join(matteDir, `matte.${key}.json`);

  if (existsSync(mattePath) && existsSync(metaPath)) {
    const cached = await readFile(metaPath, "utf8").catch(() => "");
    if (cached.includes(key)) {
      return { mattePath, windows };
    }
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
    await execFileAsync(
      "python3",
      [
        scriptPath,
        "--input",
        proxyPath,
        "--out",
        mattePath,
        "--model",
        modelPath,
        "--width",
        String(matteW),
        "--height",
        String(matteH),
        "--dsr",
        "0.5",
        "--fps",
        String(params.fps),
        "--ffmpeg",
        ffmpegBin,
        "--windows",
        JSON.stringify(windows),
      ],
      { maxBuffer: 10 * 1024 * 1024 },
    );
    await writeFile(
      metaPath,
      JSON.stringify({ key, model: RVM_MODEL_FILENAME, matteW, matteH, windows }, null, 2),
    );
    return { mattePath, windows };
  } catch {
    return null;
  }
}
