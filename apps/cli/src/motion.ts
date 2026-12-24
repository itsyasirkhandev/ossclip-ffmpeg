import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseMotionDsl, type MotionScene } from "@clipyk/core";
import {
  encodeMonoWav16,
  inspectMotionScene,
  rasterizeMotionPng,
  renderMotionContactSheetPng,
  renderMotionVideo,
  synthesizeMotionSfx,
  type AnimationMapReport,
} from "@clipyk/renderer";

export interface MotionCheckResult {
  readonly ok: boolean;
  readonly elements?: number;
  readonly sfx?: number;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration?: number;
  readonly errors?: readonly { readonly line: number; readonly message: string }[];
}

function defaultOutPath(specPath: string, suffix: string): string {
  const abs = resolve(specPath);
  const stem = basename(abs, extname(abs)) || "motion";
  return join(dirname(abs), `${stem}${suffix}`);
}

async function loadMotionScene(specPath: string): Promise<MotionScene> {
  const raw = await readFile(resolve(specPath), "utf8");
  const parsed = parseMotionDsl(raw);
  if (!parsed.ok) {
    const msg = parsed.errors.map((e) => `line ${e.line}: ${e.message}`).join("\n");
    throw new Error(`Invalid .motion file:\n${msg}`);
  }
  return parsed.scene;
}

export async function runMotionCheck(specPath: string): Promise<MotionCheckResult> {
  const raw = await readFile(resolve(specPath), "utf8");
  const parsed = parseMotionDsl(raw);
  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors };
  }
  return {
    ok: true,
    elements: parsed.scene.elements.length,
    sfx: parsed.scene.sfx.length,
    width: parsed.scene.header.width,
    height: parsed.scene.header.height,
    fps: parsed.scene.header.fps,
    duration: parsed.scene.header.duration,
  };
}

export async function runMotionInspect(specPath: string): Promise<AnimationMapReport> {
  const scene = await loadMotionScene(specPath);
  return inspectMotionScene(scene);
}

export async function runMotionStill(
  specPath: string,
  timeSec: number,
  outPath?: string,
): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const target = outPath
    ? resolve(outPath)
    : defaultOutPath(specPath, `-${timeSec.toFixed(2)}s.png`);
  await writeFile(target, rasterizeMotionPng(scene, timeSec));
  return target;
}

export async function runMotionSheet(
  specPath: string,
  opts: { out?: string; frames?: number; cols?: number } = {},
): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const target = opts.out ? resolve(opts.out) : defaultOutPath(specPath, "-sheet.png");
  const png = renderMotionContactSheetPng(scene, opts.frames ?? 16, opts.cols ?? 4);
  await writeFile(target, png);
  return target;
}

export async function runMotionSound(specPath: string, outPath?: string): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const target = outPath ? resolve(outPath) : defaultOutPath(specPath, ".wav");
  const pcm = synthesizeMotionSfx(scene.sfx, scene.header.duration);
  await writeFile(target, encodeMonoWav16(pcm));
  return target;
}

export async function runMotionRender(
  specPath: string,
  opts: { out?: string; alpha?: boolean; sfx?: boolean } = {},
): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const ext = opts.alpha ? ".mov" : ".mp4";
  const target = opts.out ? resolve(opts.out) : defaultOutPath(specPath, ext);
  return renderMotionVideo(scene, target, {
    alpha: opts.alpha,
    includeSfx: opts.sfx ?? true,
  });
}
