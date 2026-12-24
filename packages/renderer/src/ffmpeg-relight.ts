import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  parseRelightConfig,
  resolveRelightConfig,
  type RelightConfig,
  type ResolvedRelightConfig,
} from "@clipyk/core/browser";

const execFileAsync = promisify(execFile);

const RVM_MODEL_FILENAME = "rvm_mobilenetv3_fp32.onnx";
const RELIGHT_SCRIPT_FILENAME = "rvm_relight.py";

export function resolveRelightModelPath(): string | null {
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

export function resolveRelightScriptPath(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "core", "assets", RELIGHT_SCRIPT_FILENAME),
    join(here, "..", "assets", RELIGHT_SCRIPT_FILENAME),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

export function computeRelightCacheKey(params: {
  sourcePath: string;
  size: number;
  mtimeMs: number;
  config: ResolvedRelightConfig;
}): string {
  return createHash("sha1")
    .update(
      JSON.stringify({
        v: 1,
        src: params.sourcePath,
        size: params.size,
        mtimeMs: Math.round(params.mtimeMs),
        preset: params.config.preset,
        intensity: Number(params.config.intensity.toFixed(3)),
        backgroundDim: Number(params.config.backgroundDim.toFixed(3)),
        rimStrength: Number(params.config.rimStrength.toFixed(3)),
      }),
    )
    .digest("hex")
    .slice(0, 12);
}

export async function runRelightVideo(params: {
  inputPath: string;
  outPath: string;
  relight: RelightConfig;
  ffmpegBin?: string;
  dsr?: number;
  modelPath?: string;
  scriptPath?: string;
}): Promise<{ outPath: string; config: ResolvedRelightConfig }> {
  const config = resolveRelightConfig(params.relight);
  const modelPath = params.modelPath ?? resolveRelightModelPath();
  if (!modelPath) {
    throw new Error(
      `RVM model (${RVM_MODEL_FILENAME}) not found in CLIPYK_MODEL_DIR or ~/.clipyk/models`,
    );
  }
  const scriptPath = params.scriptPath ?? resolveRelightScriptPath();
  if (!scriptPath) {
    throw new Error(`Relight script (${RELIGHT_SCRIPT_FILENAME}) not found`);
  }

  await mkdir(dirname(params.outPath), { recursive: true });
  await execFileAsync(
    "python3",
    [
      scriptPath,
      "--input",
      params.inputPath,
      "--out",
      params.outPath,
      "--model",
      modelPath,
      "--preset",
      config.preset,
      "--intensity",
      String(config.intensity),
      "--background-dim",
      String(config.backgroundDim),
      "--rim-strength",
      String(config.rimStrength),
      "--dsr",
      String(params.dsr ?? 0.4),
      "--ffmpeg",
      params.ffmpegBin ?? "ffmpeg",
    ],
    { maxBuffer: 20 * 1024 * 1024 },
  );
  return { outPath: params.outPath, config };
}

/**
 * Generates or reuses a cached Tier 1 Pro relit copy of the source video in `publicDir`.
 * Returns `null` when relighting is disabled or the local RVM model/script is unavailable.
 */
export async function ensureRelitSourceVideo(params: {
  sourcePath: string;
  relight: unknown;
  publicDir: string;
  ffmpegBin?: string;
}): Promise<string | null> {
  const parsed = parseRelightConfig(params.relight);
  if (!parsed) return null;
  const config = resolveRelightConfig(parsed);
  if (config.intensity <= 0) return null;

  const modelPath = resolveRelightModelPath();
  const scriptPath = resolveRelightScriptPath();
  if (!modelPath || !scriptPath) return null;

  const st = await stat(params.sourcePath).catch(() => null);
  if (!st) return null;

  const key = computeRelightCacheKey({
    sourcePath: params.sourcePath,
    size: st.size,
    mtimeMs: st.mtimeMs,
    config,
  });
  const outPath = join(params.publicDir, `relight-${key}.mp4`);
  const metaPath = join(params.publicDir, `relight-${key}.meta`);
  if (existsSync(outPath) && existsSync(metaPath)) {
    const cached = await readFile(metaPath, "utf8").catch(() => "");
    if (cached.includes(key)) return outPath;
  }

  await runRelightVideo({
    inputPath: params.sourcePath,
    outPath,
    relight: parsed,
    ffmpegBin: params.ffmpegBin,
    modelPath,
    scriptPath,
  });
  await writeFile(metaPath, key, "utf8");
  return outPath;
}
