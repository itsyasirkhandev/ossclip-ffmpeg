import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import type { FaceCrop, SceneCue } from "@clipyk/core/browser";
import { DEFAULT_FACE, layoutSlots } from "@clipyk/scenes/geometry";
import { FRAME_ASSET_DIR } from "./frame-assets";

export interface PipGeometry {
  xPx: number;
  yPx: number;
  wPx: number;
  hPx: number;
  radiusPx: number;
  maskKey: string;
  objectPosX: number;
  objectPosY: number;
}

export function toEvenDim(px: number, maxPx?: number): number {
  const rounded = Math.max(2, Math.round(px / 2) * 2);
  if (maxPx === undefined) return rounded;
  const maxEven = Math.max(2, Math.floor(maxPx / 2) * 2);
  return Math.min(rounded, maxEven);
}

export function isActiveCueWindow(cue: SceneCue): boolean {
  return Number.isFinite(cue.startSec) && Number.isFinite(cue.endSec) && cue.endSec > cue.startSec;
}

function resolveClampedProp(
  val: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

export function resolvePipGeometry(
  cue: SceneCue,
  stageWidth: number,
  stageHeight: number,
  face: FaceCrop,
): PipGeometry {
  const stageW = toEvenDim(stageWidth);
  const stageH = toEvenDim(stageHeight);
  const v = layoutSlots(cue.layout === "speaker-card" ? "speaker-card" : "pip-bubble", face, [], {
    width: stageW,
    height: stageH,
  }).video;
  const pip = cue.pip;
  const rectX = resolveClampedProp(pip?.x, v.rect.x, 0, 1 - v.rect.w);
  const rectY = resolveClampedProp(pip?.y, v.rect.y, 0, 1 - v.rect.h);
  const cornerRadius = resolveClampedProp(pip?.cornerRadius, v.cornerRadius, 0, 1);

  const wPx = toEvenDim(v.rect.w * stageW, stageW);
  const hPx = toEvenDim(v.rect.h * stageH, stageH);
  const xPx = Math.max(0, Math.min(stageW - wPx, Math.round(rectX * stageW)));
  const yPx = Math.max(0, Math.min(stageH - hPx, Math.round(rectY * stageH)));
  const minDim = Math.min(wPx, hPx);
  const radiusPx = Math.min(minDim / 2, Math.max(0, (cornerRadius * minDim) / 2));

  return {
    xPx,
    yPx,
    wPx,
    hPx,
    radiusPx,
    maskKey: `${wPx}x${hPx}r${Math.round(radiusPx)}`,
    objectPosX: v.objectPosX,
    objectPosY: v.objectPosY,
  };
}

/**
 * Generates deduplicated antialiased grayscale alpha mask PNGs for `pip-bubble`
 * cues via `@napi-rs/canvas`, saved under `<publicDir>/frame/pip-mask-<key>.png`.
 */
async function writePipMaskPng(outPath: string, pip: PipGeometry): Promise<void> {
  await mkdir(dirname(outPath), { recursive: true });
  const rx = Number(pip.radiusPx.toFixed(2));
  const canvas = createCanvas(pip.wPx, pip.hPx);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, pip.wPx, pip.hPx);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(0, 0, pip.wPx, pip.hPx, rx);
  ctx.fill();
  await writeFile(outPath, canvas.toBuffer("image/png"));
}

function collectPendingPipMasks(
  cues: readonly SceneCue[],
  stageSize: { width: number; height: number },
  publicDir: string,
): { masks: Map<string, string>; jobs: { outPath: string; pip: PipGeometry }[] } {
  const masks = new Map<string, string>();
  const jobs: { outPath: string; pip: PipGeometry }[] = [];
  for (const cue of cues) {
    if ((cue.layout !== "pip-bubble" && cue.layout !== "speaker-card") || !isActiveCueWindow(cue))
      continue;
    const pip = resolvePipGeometry(cue, stageSize.width, stageSize.height, DEFAULT_FACE);
    if (pip.radiusPx <= 0 || masks.has(pip.maskKey)) continue;
    const outPath = join(publicDir, FRAME_ASSET_DIR, `pip-mask-${pip.maskKey}.png`);
    masks.set(pip.maskKey, outPath);
    jobs.push({ outPath, pip });
  }
  return { masks, jobs };
}

export async function preparePipMasks(
  cues: readonly SceneCue[],
  stageSize: { width: number; height: number },
  publicDir: string,
): Promise<Map<string, string>> {
  const { masks, jobs } = collectPendingPipMasks(cues, stageSize, publicDir);
  await Promise.all(jobs.map(({ outPath, pip }) => writePipMaskPng(outPath, pip)));
  return masks;
}
