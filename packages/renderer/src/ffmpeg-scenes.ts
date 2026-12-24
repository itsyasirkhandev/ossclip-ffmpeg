import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { loadOverlayLibrary } from "@clipyk/core";
import { IsometricDiagramSchema, type SceneCue, type Theme } from "@clipyk/core/browser";
import { graphicSlotFor } from "@clipyk/scenes/geometry";
import { encodeImageFileAsPngDataUri } from "./canvas-svg-utils";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { graphicsOff } from "./graphics-visibility";
import { renderIsometricDiagramClip } from "./isometric-diagram-render";
import {
  isAnimatedSceneCue,
  renderSceneGraphicCanvasPng,
  renderSceneGraphicClip,
} from "./yoga-canvas-scenes";

export interface FfmpegSceneGraphicSpec {
  id: string;
  filePath: string;
  startSec: number;
  endSec: number;
  enterSec: number;
  exitSec: number;
  x: number;
  y: number;
  w: number;
  h: number;
  isVideo?: boolean;
  layer?: "behind" | "front";
  entrance?: SceneCue["entrance"];
  transition?: SceneCue["transition"];
  textAnimation?: SceneCue["textAnimation"];
}

const ffmpegAvailabilityCache = new Map<string, boolean>();

function isFfmpegAvailable(ffmpegBin?: string): boolean {
  const bin = resolveFfmpegBin(ffmpegBin);
  const cached = ffmpegAvailabilityCache.get(bin);
  if (cached !== undefined) return cached;
  const ok = spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0;
  ffmpegAvailabilityCache.set(bin, ok);
  return ok;
}

const ENTER_SEC = 0.3;
const EXIT_SEC = 0.3;

function entranceExitSec(durationSec: number): { enterSec: number; exitSec: number } {
  if (durationSec <= 0) return { enterSec: 0, exitSec: 0 };
  const total = ENTER_SEC + EXIT_SEC;
  if (total <= durationSec) return { enterSec: ENTER_SEC, exitSec: EXIT_SEC };
  const k = durationSec / total;
  return { enterSec: ENTER_SEC * k, exitSec: EXIT_SEC * k };
}

function sanitizeId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]+/g, "_") || "scene";
}

function sha1Short(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 12);
}

function buildCueCacheHash(
  cue: SceneCue,
  theme: Theme,
  w: number,
  h: number,
  screenshotDataUri?: string,
  durationSec?: number,
): string {
  return sha1Short(
    JSON.stringify({
      engine: "yoga-canvas-v1",
      component: cue.component,
      layout: cue.layout,
      props: cue.props,
      elements: cue.elements,
      theme,
      w,
      h,
      ...(durationSec !== undefined ? { durationSec } : {}),
      screenshotDataUri,
    }),
  );
}

function extractScreenshotSrc(cue: SceneCue): string {
  if (cue.component !== "ScreenshotFrame" || !cue.props) return "";
  return typeof cue.props.src === "string" ? cue.props.src.trim() : "";
}

function resolveLocalScreenshotPath(rawSrc: string, publicDir: string): string | null {
  const baseDir = resolve(publicDir);
  const candidate = resolve(baseDir, rawSrc.replace(/^\/+/, ""));
  const rel = relative(baseDir, candidate);
  if (rel.startsWith("..") || !existsSync(candidate)) return null;
  return candidate;
}

function extractTechBadgeLogoUrl(cue: SceneCue): string {
  if (cue.component !== "TechBadge" || !cue.props) return "";
  return typeof cue.props.logoUrl === "string" ? cue.props.logoUrl.trim() : "";
}

function resolveLibraryFilePath(rawUrl: string): string | null {
  if (!rawUrl.startsWith("/api/library/file")) return null;
  try {
    const parsed = new URL(rawUrl, "http://localhost");
    const id = parsed.searchParams.get("id") ?? "";
    if (!id) return null;
    const entry = loadOverlayLibrary().entries.find((e) => e.id === id);
    return entry && existsSync(entry.absPath) ? entry.absPath : null;
  } catch {
    return null;
  }
}

async function resolveCueImageDataUri(
  cue: SceneCue,
  publicDir: string,
): Promise<string | undefined> {
  const rawSrc = extractScreenshotSrc(cue) || extractTechBadgeLogoUrl(cue);
  if (!rawSrc) return undefined;
  if (rawSrc.startsWith("data:")) return rawSrc;
  const libraryPath = resolveLibraryFilePath(rawSrc);
  if (libraryPath) return encodeImageFileAsPngDataUri(libraryPath);
  if (/^https?:\/\//i.test(rawSrc)) return undefined;
  if (isAbsolute(rawSrc) && existsSync(rawSrc)) return encodeImageFileAsPngDataUri(rawSrc);
  const candidate = resolveLocalScreenshotPath(rawSrc, publicDir);
  return candidate ? encodeImageFileAsPngDataUri(candidate) : undefined;
}

function buildBaseGraphicSpec(
  cue: SceneCue,
  filePath: string,
  box: { x: number; y: number; w: number; h: number },
  isVideo = false,
): FfmpegSceneGraphicSpec {
  const { enterSec, exitSec } = entranceExitSec(cue.endSec - cue.startSec);
  return {
    id: cue.id,
    filePath,
    startSec: cue.startSec,
    endSec: cue.endSec,
    ...(cue.entrance ? { entrance: cue.entrance } : {}),
    ...(cue.transition ? { transition: cue.transition } : {}),
    ...(cue.textAnimation ? { textAnimation: cue.textAnimation } : {}),
    enterSec,
    exitSec,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    ...(isVideo ? { isVideo: true } : {}),
    layer: cue.layout === "behind-speaker" ? "behind" : "front",
  };
}

function roundSlotDim(raw: number, even: boolean): number {
  return even ? Math.max(2, Math.round(raw / 2) * 2) : Math.max(1, Math.round(raw));
}

async function rasterizeIsometricSceneCue(
  cue: SceneCue,
  frame: { width: number; height: number },
  outDir: string,
  threads: number,
  ffmpegBin?: string,
): Promise<FfmpegSceneGraphicSpec | null> {
  const slot = graphicSlotFor(cue, frame);
  const w = roundSlotDim(slot.w * frame.width, true);
  const h = roundSlotDim(slot.h * frame.height, true);
  const durationSec = Math.max(0.2, cue.endSec - cue.startSec);
  const parsed = IsometricDiagramSchema.safeParse({
    ...cue.props,
    width: w,
    height: h,
    durationSec,
    fps: 30,
  });
  if (!parsed.success) return null;
  const hash = sha1Short(JSON.stringify(parsed.data));
  const filePath = join(outDir, `${sanitizeId(cue.id)}.${hash}.mp4`);
  if (!existsSync(filePath)) {
    await renderIsometricDiagramClip(parsed.data, filePath, {
      workDir: outDir,
      preset: "ultrafast",
      crf: 14,
      threads,
      ...(ffmpegBin ? { ffmpegPath: ffmpegBin } : {}),
    });
  }
  return buildBaseGraphicSpec(
    cue,
    filePath,
    { x: Math.round(slot.x * frame.width), y: Math.round(slot.y * frame.height), w, h },
    true,
  );
}

async function writeCueAsset(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  filePath: string,
  animated: boolean,
  outDir: string,
  threads: number,
  screenshotDataUri?: string,
  ffmpegBin?: string,
): Promise<boolean> {
  if (existsSync(filePath)) return true;
  if (animated) {
    await renderSceneGraphicClip(cue, theme, frame, filePath, screenshotDataUri, {
      workDir: outDir,
      preset: "ultrafast",
      crf: 14,
      threads,
      ...(ffmpegBin ? { ffmpegPath: ffmpegBin } : {}),
    });
    return true;
  }
  const pngBuffer = await renderSceneGraphicCanvasPng(cue, theme, frame, screenshotDataUri, 1);
  if (!pngBuffer) return false;
  await writeFile(filePath, pngBuffer);
  return true;
}

async function rasterizeYogaCanvasSceneCue(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  publicDir: string,
  outDir: string,
  threads: number,
  ffmpegBin?: string,
): Promise<FfmpegSceneGraphicSpec | null> {
  const screenshotDataUri = await resolveCueImageDataUri(cue, publicDir);
  const slot = graphicSlotFor(cue, frame);
  const animated = isAnimatedSceneCue(cue) && isFfmpegAvailable(ffmpegBin);
  const w = roundSlotDim(slot.w * frame.width, animated);
  const h = roundSlotDim(slot.h * frame.height, animated);
  const durationSec = animated ? Math.max(0.2, cue.endSec - cue.startSec) : undefined;
  const hash = buildCueCacheHash(cue, theme, w, h, screenshotDataUri, durationSec);
  const ext = animated
    ? cue.layout === "graphic-only" || cue.layout === "graphic-top"
      ? "mp4"
      : "mov"
    : "png";
  const filePath = join(outDir, `${sanitizeId(cue.id)}.${hash}.${ext}`);

  const ok = await writeCueAsset(
    cue,
    theme,
    frame,
    filePath,
    animated,
    outDir,
    threads,
    screenshotDataUri,
    ffmpegBin,
  );
  if (!ok) return null;
  return buildBaseGraphicSpec(
    cue,
    filePath,
    { x: Math.round(slot.x * frame.width), y: Math.round(slot.y * frame.height), w, h },
    animated,
  );
}

export async function rasterizeSceneGraphics(
  cues: readonly SceneCue[],
  theme: Theme,
  frame: { width: number; height: number },
  publicDir: string,
  graphicsHidden?: boolean,
  ffmpegBin?: string,
): Promise<FfmpegSceneGraphicSpec[]> {
  if (graphicsOff(graphicsHidden)) return [];
  const graphicCues = cues.filter(
    (cue) =>
      cue.kind !== "plain" &&
      Boolean(cue.component) &&
      Boolean(cue.props) &&
      cue.endSec > cue.startSec,
  );
  if (graphicCues.length === 0) return [];

  const outDir = join(publicDir, "scenes");
  await mkdir(outDir, { recursive: true });

  const cpuCount = Math.max(1, cpus().length);
  const concurrency = Math.max(1, Math.min(4, cpuCount, graphicCues.length));
  const threadsPerCue = Math.max(1, Math.floor(cpuCount / concurrency));
  const results: Array<FfmpegSceneGraphicSpec | null> = Array.from(
    { length: graphicCues.length },
    () => null,
  );
  let nextIdx = 0;
  async function runWorker(): Promise<void> {
    while (nextIdx < graphicCues.length) {
      const idx = nextIdx++;
      const cue = graphicCues[idx]!;
      results[idx] =
        cue.component === "IsometricDiagram"
          ? await rasterizeIsometricSceneCue(cue, frame, outDir, threadsPerCue, ffmpegBin)
          : await rasterizeYogaCanvasSceneCue(
              cue,
              theme,
              frame,
              publicDir,
              outDir,
              threadsPerCue,
              ffmpegBin,
            );
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return results.filter((spec): spec is FfmpegSceneGraphicSpec => spec !== null);
}
