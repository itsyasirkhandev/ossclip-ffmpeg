import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import type { IsometricDiagram } from "../../core/src/isometric-diagram-schema";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { buildFfmpegRawPipeArgs, runFfmpegFramePipe } from "./ffmpeg-pipe-encoder";
import {
  drawIsometricDiagramFrame,
  prepareIsometricDiagram,
  rasterizeIsometricDiagramCanvasPng,
} from "./isometric-diagram-canvas";

export { buildFfmpegRawPipeArgs };

export interface RenderIsometricDiagramOptions {
  ffmpegPath?: string;
  workDir?: string;
  previewTimeSec?: number;
  preset?: string;
  crf?: number;
  threads?: number;
}

export async function rasterizeIsometricDiagramPng(
  spec: IsometricDiagram,
  timeSec: number,
): Promise<Buffer> {
  return rasterizeIsometricDiagramCanvasPng(spec, timeSec);
}

async function renderSinglePng(
  spec: IsometricDiagram,
  outPath: string,
  previewTimeSec?: number,
): Promise<string> {
  const timeSec = previewTimeSec ?? spec.durationSec;
  const png = await rasterizeIsometricDiagramPng(spec, timeSec);
  await writeFile(outPath, png);
  return outPath;
}

async function encodeRawFramesToMp4(
  spec: IsometricDiagram,
  outPath: string,
  opts: RenderIsometricDiagramOptions = {},
): Promise<string> {
  const { ffmpegPath, preset = "veryfast", crf = 18, threads, workDir } = opts;
  const ffmpegBin = resolveFfmpegBin(ffmpegPath);
  const tmpPath = `${outPath}.tmp.${process.pid}.mp4`;
  const args = buildFfmpegRawPipeArgs(
    spec.width,
    spec.height,
    spec.fps,
    tmpPath,
    preset,
    crf,
    0,
    false,
    threads,
  );
  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext("2d");
  const prepared = spec.story ? undefined : prepareIsometricDiagram(spec);
  const totalFrames = Math.max(1, Math.round(spec.durationSec * spec.fps));

  try {
    await runFfmpegFramePipe({
      ffmpegBin,
      args,
      totalFrames,
      cwd: workDir,
      renderFrame: (frame) => {
        drawIsometricDiagramFrame(ctx, spec, frame / spec.fps, prepared);
        return canvas.data();
      },
    });
    await rename(tmpPath, outPath);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }

  return outPath;
}

export async function renderIsometricDiagramClip(
  spec: IsometricDiagram,
  outPath: string,
  opts?: RenderIsometricDiagramOptions,
): Promise<string> {
  const resolvedOut = resolve(outPath);
  await mkdir(dirname(resolvedOut), { recursive: true });

  if (resolvedOut.toLowerCase().endsWith(".png")) {
    return renderSinglePng(spec, resolvedOut, opts?.previewTimeSec);
  }
  return encodeRawFramesToMp4(spec, resolvedOut, opts);
}
