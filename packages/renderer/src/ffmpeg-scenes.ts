import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import sharp from "sharp";
import type { SceneCue, Theme } from "@ossclip/core/browser";
import { graphicSlotFor } from "@ossclip/scenes/geometry";
import { renderSceneGraphicSvg } from "./ffmpeg-scene-svg";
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
  /** True for lower-third and full-bleed (over-video frosted scrim with backdrop blur). */
  overVideo: boolean;
  scrimBgHex?: string;
  scrimRadiusPx?: number;
  scrimMaskPath?: string;
}

const ENTER_SEC = 0.3;
const EXIT_SEC = 0.3;
const OVER_VIDEO_LAYOUTS = new Set<SceneCue["layout"]>(["lower-third", "full-bleed"]);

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

async function resolveScreenshotDataUri(
  cue: SceneCue,
  publicDir: string,
): Promise<string | undefined> {
  const rawSrc = extractScreenshotSrc(cue);
  if (!rawSrc || /^https?:\/\//i.test(rawSrc)) return undefined;
  if (rawSrc.startsWith("data:")) return rawSrc;
  const candidate = resolveLocalScreenshotPath(rawSrc, publicDir);
  return candidate ? encodeImageAsPngDataUri(candidate) : undefined;
}

async function writeCachedSvgPng(svg: string, outPath: string): Promise<string> {
  if (existsSync(outPath)) return outPath;
  const pngBuffer = await sharp(Buffer.from(svg)).ensureAlpha().png().toBuffer();
  await writeFile(outPath, pngBuffer);
  return outPath;
}

async function ensureScrimMaskPng(
  outDir: string,
  w: number,
  h: number,
  radiusPx: number,
): Promise<string> {
  const rx = Math.max(0, Math.min(radiusPx, Math.min(w, h) / 2));
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<rect x="0" y="0" width="${w}" height="${h}" rx="${rx}" ry="${rx}" fill="#FFFFFF"/>`,
    `</svg>`,
  ].join("");
  const hash = sha1Short(svg);
  const maskPath = join(outDir, `scrim-mask.${w}x${h}.${hash}.png`);
  return writeCachedSvgPng(svg, maskPath);
}

async function rasterizeSingleCue(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  publicDir: string,
  outDir: string,
): Promise<FfmpegSceneGraphicSpec | null> {
  const screenshotDataUri = await resolveScreenshotDataUri(cue, publicDir);
  const svg = renderSceneGraphicSvg(cue, theme, frame, screenshotDataUri);
  if (!svg) return null;

  const slot = graphicSlotFor(cue, frame);
  const w = Math.max(1, Math.round(slot.w * frame.width));
  const h = Math.max(1, Math.round(slot.h * frame.height));
  const filePath = join(outDir, `${sanitizeId(cue.id)}.${sha1Short(svg)}.png`);
  await writeCachedSvgPng(svg, filePath);

  const { enterSec, exitSec } = entranceExitSec(cue.endSec - cue.startSec);
  const base = {
    id: cue.id,
    filePath,
    startSec: cue.startSec,
    endSec: cue.endSec,
    enterSec,
    exitSec,
    x: Math.round(slot.x * frame.width),
    y: Math.round(slot.y * frame.height),
    w,
    h,
  };

  if (!OVER_VIDEO_LAYOUTS.has(cue.layout)) {
    return { ...base, overVideo: false };
  }
  const scrimMaskPath = await ensureScrimMaskPng(outDir, w, h, theme.radiusPx);
  return {
    ...base,
    overVideo: true,
    scrimBgHex: theme.bg,
    scrimRadiusPx: theme.radiusPx,
    scrimMaskPath,
  };
}

export async function rasterizeSceneGraphics(
  cues: readonly SceneCue[],
  theme: Theme,
  frame: { width: number; height: number },
  publicDir: string,
  graphicsHidden?: boolean,
): Promise<FfmpegSceneGraphicSpec[]> {
  if (graphicsOff(graphicsHidden)) return [];
  const graphicCues = cues.filter(
    (cue) => cue.kind !== "plain" && Boolean(cue.component) && Boolean(cue.props) && cue.endSec > cue.startSec,
  );
  if (graphicCues.length === 0) return [];

  const outDir = join(publicDir, "scenes");
  await mkdir(outDir, { recursive: true });

  const results = await Promise.all(
    graphicCues.map((cue) => rasterizeSingleCue(cue, theme, frame, publicDir, outDir)),
  );
  return results.filter((spec): spec is FfmpegSceneGraphicSpec => spec !== null);
}
