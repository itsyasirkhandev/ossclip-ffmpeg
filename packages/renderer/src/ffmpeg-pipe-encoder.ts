import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Canvas } from "@napi-rs/canvas";
import { resolveFfmpegBin } from "./ffmpeg-bin";

export type RawPipeFrameInput = Canvas | Uint8Array | Buffer;

export interface FfmpegPipeRunOptions {
  readonly ffmpegBin: string;
  readonly args: readonly string[];
  readonly totalFrames: number;
  readonly renderFrame: (frameIndex: number) => Buffer | Uint8Array | Promise<Buffer | Uint8Array>;
  readonly cwd?: string;
}

export interface EncodeFramesFfmpegOptions {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly totalFrames: number;
  readonly outputPath: string;
  /** H.264 preset (default: "veryfast"). */
  readonly preset?: string;
  /** Constant Rate Factor quality (default: 18). */
  readonly crf?: number;
  /** Optional FFmpeg encoder thread limit (recommended when running parallel workers). */
  readonly threads?: number;
  /** Number of settled tail frames to clone via FFmpeg `tpad` instead of piping. */
  readonly holdTailFrames?: number;
  /** Encode transparent alpha MOV (`qtrle` ARGB) instead of H.264 MP4. */
  readonly alpha?: boolean;
  /** Optional FFmpeg binary override. */
  readonly ffmpegPath?: string;
  /**
   * Optional frame-state key function. When consecutive frames return the same
   * non-undefined key, `renderFrame` is skipped and the previous pixel buffer is
   * reused directly (avoiding redundant Skia drawing and pixel readback).
   */
  readonly frameKey?: (frameIndex: number, timeSec: number) => string | number | undefined;
}

export interface EncodeFramesFfmpegResult {
  readonly outputPath: string;
  readonly frames: number;
  readonly renderedFrames: number;
  readonly elapsedMs: number;
}

interface BunFileSinkLike {
  write(chunk: Uint8Array): number | Promise<number>;
  flush(): number | Promise<number>;
  end(): number | Promise<number>;
}

interface BunSubprocessLike {
  readonly stdin: BunFileSinkLike;
  readonly stderr: ReadableStream<Uint8Array> | null;
  readonly exited: Promise<number>;
  kill(signal?: string | number): void;
}

interface BunGlobalLike {
  spawn(
    cmd: string[],
    options: {
      stdin: "pipe";
      stdout: "ignore";
      stderr: "pipe";
      cwd?: string;
    },
  ): BunSubprocessLike;
}

function getBunRuntime(): BunGlobalLike | undefined {
  const g = globalThis as { Bun?: BunGlobalLike };
  return typeof g.Bun?.spawn === "function" ? g.Bun : undefined;
}

export function isThenable<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    value !== null &&
    typeof value === "object" &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Stream raw frames into a Node `Writable` stdin pipe using synchronous writes
 * with event-driven `drain` backpressure and zero per-frame Promise allocations.
 */
export function pumpFramesToStream(
  stdin: NodeJS.WritableStream,
  totalFrames: number,
  renderFrame: (frameIdx: number) => Buffer | Uint8Array,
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

function waitForStreamDrain(stdin: NodeJS.WritableStream): Promise<void> {
  return new Promise<void>((resolveDrain, rejectDrain) => {
    const onDrain = (): void => {
      stdin.off("error", onErr);
      resolveDrain();
    };
    const onErr = (err: Error): void => {
      stdin.off("drain", onDrain);
      rejectDrain(err);
    };
    stdin.once("drain", onDrain);
    stdin.once("error", onErr);
  });
}

function pumpAsyncFramesToStream(
  stdin: NodeJS.WritableStream,
  totalFrames: number,
  renderFrame: (frameIdx: number) => Buffer | Uint8Array | Promise<Buffer | Uint8Array>,
  getWriteError?: () => Error | undefined,
  startFrame = 0,
): Promise<void> {
  for (let frame = startFrame; frame < totalFrames; frame += 1) {
    const streamErr = getWriteError?.();
    if (streamErr) return Promise.reject(streamErr);
    const raw = renderFrame(frame);
    if (isThenable(raw)) {
      return raw.then((buf) => {
        const next = stdin.write(buf) ? Promise.resolve() : waitForStreamDrain(stdin);
        return next.then(() =>
          pumpAsyncFramesToStream(stdin, totalFrames, renderFrame, getWriteError, frame + 1),
        );
      });
    }
    if (!stdin.write(raw)) {
      return waitForStreamDrain(stdin).then(() =>
        pumpAsyncFramesToStream(stdin, totalFrames, renderFrame, getWriteError, frame + 1),
      );
    }
  }
  stdin.end();
  return Promise.resolve();
}

async function readReadableStreamTail(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!stream) return "";
  try {
    const text = await new Response(stream).text();
    return text.slice(-2000);
  } catch {
    return "";
  }
}

function flushBunFrame(sink: BunFileSinkLike, buf: Uint8Array): Promise<void> | undefined {
  const written = sink.write(buf);
  if (isThenable(written)) {
    return written.then(() => Promise.resolve(sink.flush()).then(() => undefined));
  }
  const flushed = sink.flush();
  return isThenable(flushed) ? flushed.then(() => undefined) : undefined;
}

function pumpBunFrames(
  sink: BunFileSinkLike,
  totalFrames: number,
  renderFrame: (frameIdx: number) => Buffer | Uint8Array | Promise<Buffer | Uint8Array>,
  startFrame = 0,
): Promise<void> {
  for (let frame = startFrame; frame < totalFrames; frame += 1) {
    const raw = renderFrame(frame);
    if (isThenable(raw)) {
      return raw
        .then((buf) => flushBunFrame(sink, buf))
        .then(() => pumpBunFrames(sink, totalFrames, renderFrame, frame + 1));
    }
    const pending = flushBunFrame(sink, raw);
    if (pending) {
      return pending.then(() => pumpBunFrames(sink, totalFrames, renderFrame, frame + 1));
    }
  }
  const ended = sink.end();
  return isThenable(ended) ? ended.then(() => undefined) : Promise.resolve();
}

async function runWithBunFileSink(bun: BunGlobalLike, opts: FfmpegPipeRunOptions): Promise<void> {
  const proc = bun.spawn([opts.ffmpegBin, ...opts.args], {
    stdin: "pipe",
    stdout: "ignore",
    stderr: "pipe",
    ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
  });
  const stderrPromise = readReadableStreamTail(proc.stderr);
  try {
    await pumpBunFrames(proc.stdin, opts.totalFrames, opts.renderFrame);
    const code = await proc.exited;
    if (code !== 0) {
      throw new Error(`${opts.ffmpegBin} exited with code ${code}:\n${await stderrPromise}`);
    }
  } catch (err) {
    try {
      proc.kill("SIGTERM");
    } catch {
      // Process may already have exited.
    }
    await proc.exited.catch(() => undefined);
    throw err;
  }
}

function waitForChildExit(
  child: ChildProcess,
  ffmpegBin: string,
  getStderr: () => string,
): Promise<void> {
  return new Promise<void>((resolveExit, rejectExit) => {
    child.once("error", (err) => {
      rejectExit(new Error(`${ffmpegBin} failed to start: ${err.message}`));
    });
    child.once("close", (code) => {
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

async function runWithNodeSpawn(opts: FfmpegPipeRunOptions): Promise<void> {
  const child = spawn(opts.ffmpegBin, [...opts.args], {
    stdio: ["pipe", "ignore", "pipe"],
    ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const exitPromise = waitForChildExit(child, opts.ffmpegBin, () => stderr);
  let writeError: Error | undefined;
  child.stdin.on("error", (err) => {
    writeError = err;
  });

  try {
    await pumpAsyncFramesToStream(
      child.stdin,
      opts.totalFrames,
      opts.renderFrame,
      () => writeError,
    );
    await exitPromise;
  } catch (err) {
    child.kill("SIGTERM");
    await exitPromise.catch(() => undefined);
    throw err;
  }
}

/**
 * Spawn FFmpeg and stream raw frames into `stdin`.
 * Uses Bun's native Zig `FileSink` when available (~1.4x faster at 1080p)
 * and falls back cleanly to `node:child_process.spawn` on Node.js.
 */
export function runFfmpegFramePipe(opts: FfmpegPipeRunOptions): Promise<void> {
  const bun = getBunRuntime();
  if (bun) return runWithBunFileSink(bun, opts);
  return runWithNodeSpawn(opts);
}

/** Build FFmpeg CLI args for raw RGBA stdin piping to H.264 MP4 or lossless ARGB MOV. */
export function buildFfmpegRawPipeArgs(
  width: number,
  height: number,
  fps: number,
  outPath: string,
  preset = "veryfast",
  crf = 18,
  holdTailFrames = 0,
  alpha = false,
  threads?: number,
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
  const threadArgs =
    threads !== undefined && threads >= 1 ? ["-threads", String(Math.floor(threads))] : [];
  if (alpha) {
    const holdArgs =
      holdTailFrames > 0
        ? ["-vf", `format=argb,tpad=stop_mode=clone:stop=${Math.round(holdTailFrames)}`]
        : [];
    return [...inputArgs, ...holdArgs, ...threadArgs, "-c:v", "qtrle", "-pix_fmt", "argb", outPath];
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
    ...threadArgs,
    "-movflags",
    "+faststart",
    outPath,
  ];
}

function frameInputToBuffer(input: RawPipeFrameInput): Buffer | Uint8Array {
  if (input instanceof Uint8Array) return input;
  return input.data();
}

/**
 * Render and encode a frame sequence directly to MP4 (or alpha MOV) by piping
 * raw RGBA frames into FFmpeg via Bun's native `FileSink` (or Node streams).
 */
export async function encodeFramesWithFfmpeg(
  opts: EncodeFramesFfmpegOptions,
  renderFrame: (
    frameIndex: number,
    timeSec: number,
  ) => RawPipeFrameInput | Promise<RawPipeFrameInput>,
): Promise<EncodeFramesFfmpegResult> {
  const t0 = Date.now();
  const width = Math.max(2, Math.round(opts.width / 2) * 2);
  const height = Math.max(2, Math.round(opts.height / 2) * 2);
  const fps = Math.max(1, opts.fps);
  const totalFrames = Math.max(1, Math.round(opts.totalFrames));
  const holdTail = Math.max(0, Math.min(totalFrames - 1, Math.round(opts.holdTailFrames ?? 0)));
  const activeFrames = totalFrames - holdTail;
  const resolvedOut = resolve(opts.outputPath);
  await mkdir(dirname(resolvedOut), { recursive: true });

  const ext = opts.alpha ? "mov" : "mp4";
  const tmpPath = `${resolvedOut}.tmp.${process.pid}.${ext}`;
  const ffmpegBin = resolveFfmpegBin(opts.ffmpegPath);
  const args = buildFfmpegRawPipeArgs(
    width,
    height,
    fps,
    tmpPath,
    opts.preset ?? "veryfast",
    opts.crf ?? 18,
    holdTail,
    opts.alpha ?? false,
    opts.threads,
  );

  let renderedFrames = 0;
  let lastKey: string | number | undefined;
  let lastBuf: Buffer | Uint8Array | undefined;

  try {
    await runFfmpegFramePipe({
      ffmpegBin,
      args,
      totalFrames: activeFrames,
      renderFrame: (frameIndex) => {
        const timeSec = frameIndex / fps;
        if (opts.frameKey) {
          const key = opts.frameKey(frameIndex, timeSec);
          if (key !== undefined && lastBuf !== undefined && key === lastKey) {
            return lastBuf;
          }
          lastKey = key;
        }
        renderedFrames += 1;
        const out = renderFrame(frameIndex, timeSec);
        if (isThenable(out)) {
          return out.then((resolved) => {
            const buf = frameInputToBuffer(resolved);
            if (opts.frameKey) lastBuf = buf;
            return buf;
          });
        }
        const buf = frameInputToBuffer(out);
        if (opts.frameKey) lastBuf = buf;
        return buf;
      },
    });
    await rename(tmpPath, resolvedOut);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }

  return {
    outputPath: resolvedOut,
    frames: totalFrames,
    renderedFrames,
    elapsedMs: Date.now() - t0,
  };
}
