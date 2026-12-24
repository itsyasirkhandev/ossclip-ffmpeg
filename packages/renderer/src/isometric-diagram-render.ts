import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import type { IsometricDiagram } from "../../core/src/isometric-diagram-schema";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import {
  drawIsometricDiagramFrame,
  prepareIsometricDiagram,
  rasterizeIsometricDiagramCanvasPng,
} from "./isometric-diagram-canvas";

export interface RenderIsometricDiagramOptions {
  ffmpegPath?: string;
  workDir?: string;
  previewTimeSec?: number;
  preset?: string;
  crf?: number;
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

export function buildFfmpegRawPipeArgs(
  width: number,
  height: number,
  fps: number,
  outPath: string,
  preset = "veryfast",
  crf = 18,
  holdTailFrames = 0,
  alpha = false,
): string[] {
  const inputArgs = [
    "-y",
    "-f",
    "rawvideo",
    "-vcodec",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "-s",
    `${width}x${height}`,
    "-r",
    String(fps),
    "-i",
    "pipe:0",
  ];
  if (alpha) {
    const holdArgs =
      holdTailFrames > 0
        ? ["-vf", `format=argb,tpad=stop_mode=clone:stop=${Math.round(holdTailFrames)}`]
        : [];
    return [...inputArgs, ...holdArgs, "-c:v", "qtrle", "-pix_fmt", "argb", outPath];
  }
  const holdArgs =
    holdTailFrames > 0
      ? ["-vf", `format=yuv420p,tpad=stop_mode=clone:stop=${Math.round(holdTailFrames)}`]
      : [];
  return [
    ...inputArgs,
    ...holdArgs,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    preset,
    "-crf",
    String(crf),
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
          new Error(
            `${ffmpegBin} exited with code ${code ?? "null"}:\n${getStderr().slice(-2000)}`,
          ),
        );
        return;
      }
      resolveExit();
    });
  });
}

/**
 * Stream raw frames into an FFmpeg stdin pipe using synchronous writes with
 * event-driven `drain` backpressure and zero per-frame Promise allocations.
 */
export function pumpFramesToStream(
  stdin: NodeJS.WritableStream,
  totalFrames: number,
  renderFrame: (frameIdx: number) => Buffer,
  getWriteError?: () => Error | undefined,
): Promise<void> {
  return new Promise((resolveDone, rejectDone) => {
    let frame = 0;
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      stdin.off("drain", pump);
      stdin.off("error", onError);
      if (err) {
        rejectDone(err);
      } else {
        resolveDone();
      }
    };
    const onError = (err: Error): void => finish(err);
    const pump = (): void => {
      try {
        while (frame < totalFrames) {
          const streamErr = getWriteError?.();
          if (streamErr) {
            finish(streamErr);
            return;
          }
          const buf = renderFrame(frame);
          frame += 1;
          if (!stdin.write(buf)) {
            stdin.once("drain", pump);
            return;
          }
        }
        stdin.end();
        finish();
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    };
    stdin.once("error", onError);
    pump();
  });
}

function pipeRawFramesToFfmpeg(
  spec: IsometricDiagram,
  stdin: NodeJS.WritableStream,
  getWriteError: () => Error | undefined,
): Promise<void> {
  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext("2d");
  const prepared = spec.story ? undefined : prepareIsometricDiagram(spec);
  const totalFrames = Math.max(1, Math.round(spec.durationSec * spec.fps));
  return pumpFramesToStream(
    stdin,
    totalFrames,
    (frame) => {
      drawIsometricDiagramFrame(ctx, spec, frame / spec.fps, prepared);
      return canvas.data();
    },
    getWriteError,
  );
}

async function encodeRawFramesToMp4(
  spec: IsometricDiagram,
  outPath: string,
  opts?: RenderIsometricDiagramOptions,
): Promise<string> {
  const ffmpegBin = resolveFfmpegBin(opts?.ffmpegPath);
  const tmpPath = `${outPath}.tmp.${process.pid}.mp4`;
  const args = buildFfmpegRawPipeArgs(
    spec.width,
    spec.height,
    spec.fps,
    tmpPath,
    opts?.preset ?? "veryfast",
    opts?.crf ?? 18,
  );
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
    await pipeRawFramesToFfmpeg(spec, child.stdin, () => writeError);
    await exitPromise;
    await rename(tmpPath, outPath);
  } catch (err) {
    child.kill("SIGTERM");
    await exitPromise.catch(() => undefined);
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
