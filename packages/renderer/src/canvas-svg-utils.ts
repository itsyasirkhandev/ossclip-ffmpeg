import { readFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";

export async function rasterizeSvgBufferToPng(
  svgBytes: Buffer,
  targetWidth: number,
  targetHeight?: number,
  fit: "contain" | "cover" = "contain",
): Promise<Buffer> {
  const img = await loadImage(svgBytes);
  const srcW = Math.max(1, img.width || targetWidth);
  const srcH = Math.max(1, img.height || targetHeight || targetWidth);
  const outW = Math.max(1, Math.round(targetWidth));
  const outH =
    targetHeight !== undefined
      ? Math.max(1, Math.round(targetHeight))
      : Math.max(1, Math.round((srcH * outW) / srcW));

  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext("2d");

  if (fit === "cover") {
    const scale = Math.max(outW / srcW, outH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    ctx.drawImage(img, (outW - drawW) * 0.5, (outH - drawH) * 0.5, drawW, drawH);
  } else {
    ctx.drawImage(img, 0, 0, outW, outH);
  }

  return canvas.toBuffer("image/png");
}

export async function encodeImageFileAsPngDataUri(filePath: string): Promise<string | undefined> {
  try {
    if (filePath.toLowerCase().endsWith(".png")) {
      const pngBytes = await readFile(filePath);
      return `data:image/png;base64,${pngBytes.toString("base64")}`;
    }
    const img = await loadImage(filePath);
    const w = Math.max(1, img.width);
    const h = Math.max(1, img.height);
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    return `data:image/png;base64,${canvas.toBuffer("image/png").toString("base64")}`;
  } catch {
    return undefined;
  }
}
