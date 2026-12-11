import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import sharp from "sharp";
import { loadOverlayLibrary } from "@ossclip/core";
import { IsometricDiagramSchema, type SceneCue, type Theme } from "@ossclip/core/browser";
import { graphicSlotFor } from "@ossclip/scenes/geometry";
import { renderSceneGraphicSvg } from "./ffmpeg-scene-svg";
import { renderIsometricDiagramClip } from "./isometric-diagram-render";
import { graphicsOff } from "./graphics-visibility";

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
  entrance?: SceneCue["entrance"];
  transition?: SceneCue["transition"];
  textAnimation?: SceneCue["textAnimation"];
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

async function encodeImageAsPngDataUri(filePath: string): Promise<string | undefined> {
  try {
    const pngBuffer = await sharp(filePath).png().toBuffer();
    return `data:image/png;base64,${pngBuffer.toString("base64")}`;
  } catch {
    return undefined;
  }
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
  if (libraryPath) return encodeImageAsPngDataUri(libraryPath);
  if (/^https?:\/\//i.test(rawSrc)) return undefined;
  const candidate = resolveLocalScreenshotPath(rawSrc, publicDir);
  return candidate ? encodeImageAsPngDataUri(candidate) : undefined;
}

async function writeCachedSvgPng(svg: string, outPath: string): Promise<string> {
  if (existsSync(outPath)) return outPath;
  const pngBuffer = await sharp(Buffer.from(svg)).ensureAlpha().png().toBuffer();
  await writeFile(outPath, pngBuffer);
  return outPath;
}

function buildBaseGraphicSpec(
  cue: SceneCue,
  filePath: string,
  box: { x: number; y: number; w: number; h: number },
) {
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
  };
}

async function rasterizeIsometricSceneCue(
  cue: SceneCue,
  frame: { width: number; height: number },
  outDir: string,
  ffmpegBin?: string,
): Promise<FfmpegSceneGraphicSpec | null> {
  const slot = graphicSlotFor(cue, frame);
  const w = Math.max(2, Math.round((slot.w * frame.width) / 2) * 2);
  const h = Math.max(2, Math.round((slot.h * frame.height) / 2) * 2);
  const durationSec = Math.max(0.2, cue.endSec - cue.startSec);
  const parsed = IsometricDiagramSchema.safeParse({
    ...(cue.props ?? {}),
    width: w,
    height: h,
    durationSec,
    fps: 30,
  });
  if (!parsed.success) return null;
  const hash = sha1Short(JSON.stringify(parsed.data));
  const filePath = join(outDir, `${sanitizeId(cue.id)}.${hash}.mp4`);
  if (!existsSync(filePath)) {
    await renderIsometricDiagramClip(parsed.data, filePath, { workDir: outDir, ...(ffmpegBin ? { ffmpegPath: ffmpegBin } : {}) });
  }
  return {
    ...buildBaseGraphicSpec(cue, filePath, {
      x: Math.round(slot.x * frame.width),
      y: Math.round(slot.y * frame.height),
      w,
      h,
    }),
    isVideo: true,
  };
}

async function rasterizeSingleCue(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  publicDir: string,
  outDir: string,
  ffmpegBin?: string,
): Promise<FfmpegSceneGraphicSpec | null> {
  if (cue.component === "IsometricDiagram") {
    return rasterizeIsometricSceneCue(cue, frame, outDir, ffmpegBin);
  }
  const screenshotDataUri = await resolveCueImageDataUri(cue, publicDir);
  const svg = renderSceneGraphicSvg(cue, theme, frame, screenshotDataUri);
  if (!svg) return null;

  const slot = graphicSlotFor(cue, frame);
  const w = Math.max(1, Math.round(slot.w * frame.width));
  const h = Math.max(1, Math.round(slot.h * frame.height));
  const filePath = join(outDir, `${sanitizeId(cue.id)}.${sha1Short(svg)}.png`);
  await writeCachedSvgPng(svg, filePath);

  return buildBaseGraphicSpec(cue, filePath, {
    x: Math.round(slot.x * frame.width),
    y: Math.round(slot.y * frame.height),
    w,
    h,
  });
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
    (cue) => cue.kind !== "plain" && Boolean(cue.component) && Boolean(cue.props) && cue.endSec > cue.startSec,
  );
  if (graphicCues.length === 0) return [];

  const outDir = join(publicDir, "scenes");
  await mkdir(outDir, { recursive: true });

  const results = await Promise.all(
    graphicCues.map((cue) => rasterizeSingleCue(cue, theme, frame, publicDir, outDir, ffmpegBin)),
  );
  return results.filter((spec): spec is FfmpegSceneGraphicSpec => spec !== null);
}
