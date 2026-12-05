import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import sharp from "sharp";
import type { FfmpegOverlaySpec } from "./ffmpeg-filtergraph";

const MIN_RASTER_WIDTH = 512;
const MAX_RASTER_WIDTH = 2048;

function isSvgPath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(".svg");
}

function rasterTargetWidth(boxWidth: number): number {
  const scaled = Math.round(boxWidth * 2);
  return Math.max(MIN_RASTER_WIDTH, Math.min(MAX_RASTER_WIDTH, scaled));
}

async function rasterizeSvgFileToPng(
  svgPath: string,
  outDir: string,
  targetWidth: number,
): Promise<string> {
  const svgBytes = await readFile(svgPath);
  const width = rasterTargetWidth(targetWidth);
  const hash = createHash("sha1")
    .update(svgBytes)
    .update(`:${width}`)
    .digest("hex")
    .slice(0, 12);
  const stem = basename(svgPath, ".svg").replace(/[^A-Za-z0-9_-]+/g, "_") || "overlay";
  const outPath = join(outDir, `${stem}.${hash}.raster.png`);
  if (existsSync(outPath)) return outPath;
  await mkdir(outDir, { recursive: true });
  const png = await sharp(svgBytes, { density: 300 })
    .resize({ width, withoutEnlargement: false })
    .png()
    .toBuffer();
  await writeFile(outPath, png);
  return outPath;
}

export async function rasterizeSvgOverlays(
  specs: readonly FfmpegOverlaySpec[],
  publicDir: string,
): Promise<FfmpegOverlaySpec[]> {
  if (!specs.some((s) => isSvgPath(s.filePath))) return [...specs];
  const outDir = join(publicDir, "library");
  return Promise.all(
    specs.map(async (spec) => {
      if (!isSvgPath(spec.filePath)) return spec;
      const pngPath = await rasterizeSvgFileToPng(spec.filePath, outDir, spec.w);
      return { ...spec, filePath: pngPath };
    }),
  );
}
