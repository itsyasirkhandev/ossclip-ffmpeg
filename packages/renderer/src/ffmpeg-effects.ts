import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import sharp from "sharp";
import type { Theme } from "@ossclip/core/browser";
import {
  COVER_IN_VIDEO_FADE_FRAMES,
  coverInVideoFrames,
  coverInVideoPropsFor,
  watermarkLayout,
  type ColorGradeProps,
  type CoverInVideoProps,
} from "@ossclip/scenes";
import { FRAME_ASSET_DIR } from "./frame-assets";

const DEFAULT_LUT_SIZE = 17;

export interface FfmpegCoverSpec {
  filePath: string;
  durationSec: number;
  fadeStartSec: number;
  fadeDurSec: number;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/**
 * Piecewise linear interpolation matching SVG `<feFuncX type="table">`.
 */
function evalTransferTable(table: readonly number[], x: number): number {
  const n = table.length;
  if (n === 0) return clamp01(x);
  if (n === 1) return clamp01(table[0]!);
  const clamped = clamp01(x);
  if (clamped >= 1) return clamp01(table[n - 1]!);
  const scaled = clamped * (n - 1);
  const k = Math.floor(scaled);
  const frac = scaled - k;
  const v0 = table[k]!;
  const v1 = table[k + 1]!;
  return clamp01(v0 + frac * (v1 - v0));
}

/**
 * Generates an Adobe `.cube` 3D LUT matching the browser's two-stage SVG
 * `ColorGradeFilterDefs` (`feComponentTransfer` table lookup followed by 5x4
 * `feColorMatrix`), using standard B-major -> G -> R loop order.
 */
export function generateColorGradeCubeLut(
  grade: ColorGradeProps,
  size: number = DEFAULT_LUT_SIZE,
): string {
  const n = Math.max(2, Math.round(size));
  const m = grade.colorMatrix;
  const lines: string[] = [
    'TITLE "ossclip-color-grade"',
    `LUT_3D_SIZE ${n}`,
    "DOMAIN_MIN 0.0 0.0 0.0",
    "DOMAIN_MAX 1.0 1.0 1.0",
  ];

  for (let bi = 0; bi < n; bi++) {
    const bT = evalTransferTable(grade.tableB, bi / (n - 1));
    for (let gi = 0; gi < n; gi++) {
      const gT = evalTransferTable(grade.tableG, gi / (n - 1));
      for (let ri = 0; ri < n; ri++) {
        const rT = evalTransferTable(grade.tableR, ri / (n - 1));
        const rOut = clamp01(m[0]! * rT + m[1]! * gT + m[2]! * bT + m[3]! + m[4]!);
        const gOut = clamp01(m[5]! * rT + m[6]! * gT + m[7]! * bT + m[8]! + m[9]!);
        const bOut = clamp01(m[10]! * rT + m[11]! * gT + m[12]! * bT + m[13]! + m[14]!);
        lines.push(`${rOut.toFixed(6)} ${gOut.toFixed(6)} ${bOut.toFixed(6)}`);
      }
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Writes `color-grade.cube` into `publicDir` and returns its absolute path.
 */
export async function writeColorGradeLut(
  grade: ColorGradeProps,
  publicDir: string,
): Promise<string> {
  const filePath = join(publicDir, "color-grade.cube");
  await mkdir(publicDir, { recursive: true });
  await writeFile(filePath, generateColorGradeCubeLut(grade), "utf8");
  return filePath;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Renders the opt-in "made with ossclip" wordmark to a transparent RGBA PNG
 * using `watermarkLayout(frame)` so FFmpeg overlays match `<Watermark />`.
 */
export async function renderWatermarkPng(
  theme: Theme,
  frame: { width: number; height: number },
  publicDir: string,
): Promise<{ filePath: string; x: number; y: number }> {
  const layout = watermarkLayout(frame);
  const svgWidth = Math.ceil(layout.fontPx * layout.text.length * 0.75 + layout.fontPx);
  const svgHeight = Math.ceil(layout.fontPx * 1.6);
  const baselineY = Math.round(layout.fontPx);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}">`,
    `  <text x="0" y="${baselineY}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${layout.fontPx}" font-weight="600" letter-spacing="0.02em" fill="${escapeXml(theme.fg)}" fill-opacity="${layout.opacity}">${escapeXml(layout.text)}</text>`,
    `</svg>`,
  ].join("\n");

  const filePath = join(publicDir, FRAME_ASSET_DIR, "watermark.png");
  await mkdir(dirname(filePath), { recursive: true });
  await sharp(Buffer.from(svg, "utf8")).ensureAlpha().png().toFile(filePath);
  return { filePath, x: layout.xPx, y: layout.yPx };
}

/**
 * Resolves `coverInVideo` props into an FFmpeg overlay spec with fade timing
 * matching `coverInVideoOpacity` (linear fade over the final `COVER_IN_VIDEO_FADE_FRAMES`).
 */
export function resolveCoverInVideoSpec(
  cover: CoverInVideoProps | undefined,
  publicDir: string,
  fps: number,
): FfmpegCoverSpec | null {
  if (!Number.isFinite(fps) || fps <= 0) return null;
  const parsed = coverInVideoPropsFor(cover);
  if (!parsed) return null;
  const filePath = isAbsolute(parsed.fileName) ? parsed.fileName : join(publicDir, parsed.fileName);
  if (!existsSync(filePath)) return null;
  const { durationInFrames } = coverInVideoFrames(parsed.durationSec, fps);
  if (durationInFrames <= 0) return null;
  const fadeFrames = Math.min(COVER_IN_VIDEO_FADE_FRAMES, durationInFrames);
  return {
    filePath,
    durationSec: durationInFrames / fps,
    fadeStartSec: (durationInFrames - fadeFrames) / fps,
    fadeDurSec: fadeFrames / fps,
  };
}
