import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import type { IsometricDiagram } from "../../core/src/isometric-diagram-schema";
import { renderIsometricDiagramSvg } from "./isometric-diagram-svg";

const RASTER_BATCH_SIZE = 4;

export interface RenderIsometricDiagramOptions {
  ffmpegPath?: string;
  workDir?: string;
  previewTimeSec?: number;
}

export async function rasterizeIsometricDiagramPng(
  spec: IsometricDiagram,
  timeSec: number,
): Promise<Buffer> {
  const svg = renderIsometricDiagramSvg(spec, timeSec);
  return sharp(Buffer.from(svg, "utf8"))
    .resize(spec.width, spec.height)
    .png()
    .toBuffer();
}

async function writeChunk(stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> {
  if (!stream.write(chunk)) {
    await once(stream, "drain");
  }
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

function buildFfmpegPipeArgs(fps: number, outPath: string): string[] {
  return [
    "-y",
    "-f",
    "image2pipe",
    "-vcodec",
    "png",
    "-framerate",
    String(fps),
    "-i",
    "pipe:0",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-movflags",
    "+faststart",
    outPath,
  ];
}

function waitForFfmpegExit(
  child: ChildProcess,
  ffmpegBin: string,
  getStderr: () => string,
): Promise<void> {
  return new Promise<void>((resolveExit, rejectExit) => {
    child.on("error", (err) => {
      rejectExit(new Error(`${ffmpegBin} failed to start: ${err.message}`));
    });
    child.on("close", (code) => {
      if (code !== 0) {
        rejectExit(
          new Error(`${ffmpegBin} exited with code ${code ?? "null"}:\n${getStderr().slice(-2000)}`),
        );
        return;
      }
      resolveExit();
    });
  });
}

async function rasterizeBatch(
  spec: IsometricDiagram,
  startFrame: number,
  endFrame: number,
): Promise<Buffer[]> {
  const promises: Array<Promise<Buffer>> = [];
  for (let frame = startFrame; frame < endFrame; frame += 1) {
    promises.push(rasterizeIsometricDiagramPng(spec, frame / spec.fps));
  }
  return Promise.all(promises);
}

async function pipeFramesToFfmpeg(
  spec: IsometricDiagram,
  stdin: NodeJS.WritableStream,
  getWriteError: () => Error | undefined,
): Promise<void> {
  const totalFrames = Math.max(1, Math.round(spec.durationSec * spec.fps));
  for (let start = 0; start < totalFrames; start += RASTER_BATCH_SIZE) {
    const err = getWriteError();
    if (err) throw err;
    const end = Math.min(totalFrames, start + RASTER_BATCH_SIZE);
    const frames = await rasterizeBatch(spec, start, end);
    for (const framePng of frames) {
      const streamErr = getWriteError();
      if (streamErr) throw streamErr;
      await writeChunk(stdin, framePng);
    }
  }
  stdin.end();
}

async function encodePngSequenceToMp4(
  spec: IsometricDiagram,
  outPath: string,
  opts?: RenderIsometricDiagramOptions,
): Promise<string> {
  const ffmpegBin = opts?.ffmpegPath ?? "ffmpeg";
  const args = buildFfmpegPipeArgs(spec.fps, outPath);
  const child = spawn(ffmpegBin, args, {
    stdio: ["pipe", "ignore", "pipe"],
    ...(opts?.workDir !== undefined ? { cwd: opts.workDir } : {}),
  });

  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const exitPromise = waitForFfmpegExit(child, ffmpegBin, () => stderr);

  let writeError: Error | undefined;
  child.stdin.on("error", (err) => {
    writeError = err;
  });

  try {
    await pipeFramesToFfmpeg(spec, child.stdin, () => writeError);
  } catch (err) {
    child.kill("SIGTERM");
    await exitPromise.catch(() => undefined);
    throw err;
  }

  await exitPromise;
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
  return encodePngSequenceToMp4(spec, resolvedOut, opts);
}
