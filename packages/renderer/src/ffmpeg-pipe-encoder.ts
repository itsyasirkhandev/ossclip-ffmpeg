import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Canvas } from "@napi-rs/canvas";
import sharp from "sharp";
import { resolveFfmpegBin } from "./ffmpeg-bin";

export type RawPipeFrameInput = Canvas | Uint8Array | Buffer;

export type OutputFormat = "mp4" | "mov" | "webm" | "gif" | "png-sequence" | "hls";

export type VideoCodec = "h264" | "h265" | "av1" | "vp8" | "vp9" | "prores" | "qtrle" | "gif";

export type ProResProfile = "4444" | "4444xq" | "hq" | "422" | "lt" | "proxy";

export interface FfmpegPipeRunOptions {
  readonly ffmpegBin: string;
  readonly args: readonly string[];
  readonly totalFrames: number;
  readonly renderFrame: (frameIndex: number) => Buffer | Uint8Array | Promise<Buffer | Uint8Array>;
  readonly cwd?: string;
}

export interface MultiFormatPipeArgsOptions {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly outPath: string;
  readonly format?: OutputFormat;
  readonly codec?: VideoCodec;
  readonly preset?: string;
  readonly crf?: number;
  readonly holdTailFrames?: number;
  readonly alpha?: boolean;
  readonly threads?: number;
  readonly proresProfile?: ProResProfile;
  readonly chroma444?: boolean;
  readonly gifLoop?: number;
  readonly hlsSegmentDurationSec?: number;
}

export interface EncodeFramesFfmpegOptions {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly totalFrames: number;
  readonly outputPath: string;
  readonly format?: OutputFormat;
  readonly codec?: VideoCodec;
  readonly proresProfile?: ProResProfile;
  readonly chroma444?: boolean;
  readonly gifLoop?: number;
  readonly hlsSegmentDurationSec?: number;
  readonly preset?: string;
  readonly crf?: number;
  readonly threads?: number;
  readonly holdTailFrames?: number;
  readonly alpha?: boolean;
  readonly ffmpegPath?: string;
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
    options: { stdin: "pipe"; stdout: "ignore"; stderr: "pipe"; cwd?: string },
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
      if (err) rejectDone(err);
      else resolveDone();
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
    return (await new Response(stream).text()).slice(-2000);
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
    child.once("error", (err) =>
      rejectExit(new Error(`${ffmpegBin} failed to start: ${err.message}`)),
    );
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
  return bun ? runWithBunFileSink(bun, opts) : runWithNodeSpawn(opts);
}

const PRORES_PROFILE_MAP: Readonly<Record<ProResProfile, string>> = {
  proxy: "0",
  lt: "1",
  "422": "2",
  hq: "3",
  "4444": "4",
  "4444xq": "5",
};

function makeHoldArgs(pixFmt: string, holdTailFrames: number): string[] {
  return holdTailFrames > 0
    ? ["-vf", `format=${pixFmt},tpad=stop_mode=clone:stop=${holdTailFrames}`]
    : [];
}

function buildGifArgs(opts: MultiFormatPipeArgsOptions, holdTailFrames: number): string[] {
  const holdPrefix = holdTailFrames > 0 ? `tpad=stop_mode=clone:stop=${holdTailFrames},` : "";
  const loop = Math.max(0, Math.min(65535, Math.round(opts.gifLoop ?? 0)));
  return [
    "-vf",
    `${holdPrefix}split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
    "-loop",
    String(loop),
    opts.outPath,
  ];
}

function buildWebmArgs(
  opts: MultiFormatPipeArgsOptions,
  holdTailFrames: number,
  threadArgs: readonly string[],
): string[] {
  const codec = opts.codec === "vp8" ? "libvpx" : "libvpx-vp9";
  const pixFmt = opts.alpha ? "yuva420p" : "yuv420p";
  const vpArgs =
    codec === "libvpx-vp9"
      ? ["-b:v", "0", "-crf", String(opts.crf ?? 28), "-deadline", "good", "-cpu-used", "4"]
      : ["-b:v", "2M", "-crf", String(opts.crf ?? 10)];
  return [
    ...makeHoldArgs(pixFmt, holdTailFrames),
    "-c:v",
    codec,
    "-pix_fmt",
    pixFmt,
    ...(opts.alpha ? ["-auto-alt-ref", "0"] : []),
    ...vpArgs,
    ...threadArgs,
    opts.outPath,
  ];
}

function buildProresArgs(
  opts: MultiFormatPipeArgsOptions,
  holdTailFrames: number,
  threadArgs: readonly string[],
): string[] {
  const profile = opts.proresProfile ?? (opts.alpha ? "4444" : "hq");
  const isAlphaProfile = profile === "4444" || profile === "4444xq";
  const pixFmt = opts.alpha && isAlphaProfile ? "yuva444p10le" : "yuv422p10le";
  const alphaArgs = isAlphaProfile ? ["-alpha_bits", opts.alpha ? "8" : "0"] : [];
  return [
    ...makeHoldArgs(pixFmt, holdTailFrames),
    "-c:v",
    "prores_ks",
    "-profile:v",
    PRORES_PROFILE_MAP[profile],
    "-pix_fmt",
    pixFmt,
    ...alphaArgs,
    "-vendor",
    "apl0",
    ...threadArgs,
    opts.outPath,
  ];
}

function buildMovArgs(
  opts: MultiFormatPipeArgsOptions,
  holdTailFrames: number,
  threadArgs: readonly string[],
): string[] {
  if (opts.codec === "prores") return buildProresArgs(opts, holdTailFrames, threadArgs);
  return [
    ...makeHoldArgs("argb", holdTailFrames),
    ...threadArgs,
    "-c:v",
    "qtrle",
    "-pix_fmt",
    "argb",
    opts.outPath,
  ];
}

function buildHlsArgs(
  opts: MultiFormatPipeArgsOptions,
  holdTailFrames: number,
  threadArgs: readonly string[],
): string[] {
  const segDur = Math.max(1, Math.round(opts.hlsSegmentDurationSec ?? 4));
  return [
    ...makeHoldArgs("yuv420p", holdTailFrames),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    opts.preset ?? "veryfast",
    "-crf",
    String(opts.crf ?? 18),
    ...threadArgs,
    "-f",
    "hls",
    "-hls_time",
    String(segDur),
    "-hls_playlist_type",
    "vod",
    "-hls_segment_filename",
    join(dirname(opts.outPath), "seg_%03d.ts"),
    opts.outPath,
  ];
}

function buildAv1Args(
  opts: MultiFormatPipeArgsOptions,
  holdTailFrames: number,
  threadArgs: readonly string[],
): string[] {
  return [
    ...makeHoldArgs("yuv420p", holdTailFrames),
    "-c:v",
    "libsvtav1",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    String(opts.crf ?? 30),
    "-preset",
    "8",
    ...threadArgs,
    "-movflags",
    "+faststart",
    opts.outPath,
  ];
}

function buildMp4Args(
  opts: MultiFormatPipeArgsOptions,
  holdTailFrames: number,
  threadArgs: readonly string[],
): string[] {
  if (opts.codec === "av1") return buildAv1Args(opts, holdTailFrames, threadArgs);
  const isHevc = opts.codec === "h265";
  const pixFmt = opts.chroma444 ? "yuv444p" : "yuv420p";
  const defaultCrf = isHevc ? 23 : 18;
  return [
    ...makeHoldArgs(pixFmt, holdTailFrames),
    "-c:v",
    isHevc ? "libx265" : "libx264",
    ...(isHevc ? ["-tag:v", "hvc1"] : []),
    "-pix_fmt",
    pixFmt,
    "-preset",
    opts.preset ?? "veryfast",
    "-crf",
    String(opts.crf ?? defaultCrf),
    ...threadArgs,
    "-movflags",
    "+faststart",
    opts.outPath,
  ];
}

/**
 * Build FFmpeg CLI args for piping raw RGBA frames into MP4 (H.264/H.265/AV1),
 * MOV (ProRes 4444/HQ/422 or lossless ARGB qtrle), WebM (VP9/VP8 with optional alpha),
 * animated palette GIF, or HLS VOD playlists.
 */
export function buildMultiFormatPipeArgs(opts: MultiFormatPipeArgsOptions): string[] {
  const format: OutputFormat = opts.format ?? (opts.alpha ? "mov" : "mp4");
  const holdTailFrames = Math.max(0, Math.round(opts.holdTailFrames ?? 0));
  const inputArgs = [
    "-y",
    "-f",
    "rawvideo",
    "-vcodec",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "-s",
    `${opts.width}x${opts.height}`,
    "-r",
    String(opts.fps),
    "-i",
    "pipe:0",
  ];
  const threadArgs =
    opts.threads !== undefined && opts.threads >= 1
      ? ["-threads", String(Math.floor(opts.threads))]
      : [];

  if (format === "gif") return [...inputArgs, ...buildGifArgs(opts, holdTailFrames)];
  if (format === "webm") return [...inputArgs, ...buildWebmArgs(opts, holdTailFrames, threadArgs)];
  if (format === "mov") return [...inputArgs, ...buildMovArgs(opts, holdTailFrames, threadArgs)];
  if (format === "hls") return [...inputArgs, ...buildHlsArgs(opts, holdTailFrames, threadArgs)];
  return [...inputArgs, ...buildMp4Args(opts, holdTailFrames, threadArgs)];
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
  return buildMultiFormatPipeArgs({
    width,
    height,
    fps,
    outPath,
    format: alpha ? "mov" : "mp4",
    preset,
    crf,
    holdTailFrames,
    alpha,
    threads,
  });
}

function frameInputToBuffer(input: RawPipeFrameInput): Buffer | Uint8Array {
  return input instanceof Uint8Array ? input : input.data();
}

async function encodePngSequence(
  opts: EncodeFramesFfmpegOptions,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  resolvedOut: string,
  renderFrame: (
    frameIndex: number,
    timeSec: number,
  ) => RawPipeFrameInput | Promise<RawPipeFrameInput>,
): Promise<EncodeFramesFfmpegResult> {
  const t0 = Date.now();
  await mkdir(resolvedOut, { recursive: true });
  let renderedFrames = 0;
  let lastKey: string | number | undefined;
  let lastPng: Buffer | undefined;

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
    const timeSec = frameIndex / fps;
    const key = opts.frameKey?.(frameIndex, timeSec);
    let pngBuf: Buffer;
    if (key !== undefined && lastPng !== undefined && key === lastKey) {
      pngBuf = lastPng;
    } else {
      renderedFrames += 1;
      const out = await renderFrame(frameIndex, timeSec);
      pngBuf =
        out instanceof Uint8Array
          ? await sharp(out, { raw: { width, height, channels: 4 } })
              .png({ compressionLevel: 6 })
              .toBuffer()
          : await out.encode("png");
      if (key !== undefined) {
        lastKey = key;
        lastPng = pngBuf;
      }
    }
    await writeFile(
      join(resolvedOut, `frame_${String(frameIndex + 1).padStart(6, "0")}.png`),
      pngBuf,
    );
  }
  return {
    outputPath: resolvedOut,
    frames: totalFrames,
    renderedFrames,
    elapsedMs: Date.now() - t0,
  };
}

function extensionForFormat(format: OutputFormat): string {
  if (format === "mov") return "mov";
  if (format === "webm") return "webm";
  if (format === "gif") return "gif";
  if (format === "hls") return "m3u8";
  return "mp4";
}

function createCachedFrameRenderer(
  opts: EncodeFramesFfmpegOptions,
  fps: number,
  renderFrame: (
    frameIndex: number,
    timeSec: number,
  ) => RawPipeFrameInput | Promise<RawPipeFrameInput>,
): {
  readonly nextFrame: (frameIndex: number) => Buffer | Uint8Array | Promise<Buffer | Uint8Array>;
  readonly getRenderedCount: () => number;
} {
  let renderedFrames = 0;
  let lastKey: string | number | undefined;
  let lastBuf: Buffer | Uint8Array | undefined;
  return {
    getRenderedCount: () => renderedFrames,
    nextFrame(frameIndex) {
      const timeSec = frameIndex / fps;
      if (opts.frameKey) {
        const key = opts.frameKey(frameIndex, timeSec);
        if (key !== undefined && lastBuf !== undefined && key === lastKey) return lastBuf;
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
  };
}

/**
 * Render and encode a frame sequence to MP4 (H.264/H.265/AV1), MOV (ProRes/qtrle),
 * WebM (VP9/VP8 alpha), animated GIF, lossless PNG sequence, or HLS VOD.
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
  const format: OutputFormat = opts.format ?? (opts.alpha ? "mov" : "mp4");
  const resolvedOut = resolve(opts.outputPath);

  if (format === "png-sequence") {
    return encodePngSequence(opts, width, height, fps, totalFrames, resolvedOut, renderFrame);
  }

  const holdTail = Math.max(0, Math.min(totalFrames - 1, Math.round(opts.holdTailFrames ?? 0)));
  await mkdir(dirname(resolvedOut), { recursive: true });
  const useDirectTarget = format === "hls";
  const tmpPath = useDirectTarget
    ? resolvedOut
    : `${resolvedOut}.tmp.${process.pid}.${extensionForFormat(format)}`;
  const args = buildMultiFormatPipeArgs({
    ...opts,
    width,
    height,
    fps,
    outPath: tmpPath,
    format,
    preset: opts.preset ?? "veryfast",
    crf: opts.crf ?? 18,
    holdTailFrames: holdTail,
    alpha: opts.alpha ?? false,
  });
  const cached = createCachedFrameRenderer(opts, fps, renderFrame);

  try {
    await runFfmpegFramePipe({
      ffmpegBin: resolveFfmpegBin(opts.ffmpegPath),
      args,
      totalFrames: totalFrames - holdTail,
      renderFrame: cached.nextFrame,
    });
    if (!useDirectTarget) await rename(tmpPath, resolvedOut);
  } catch (err) {
    if (!useDirectTarget) await unlink(tmpPath).catch(() => undefined);
    throw err;
  }

  return {
    outputPath: resolvedOut,
    frames: totalFrames,
    renderedFrames: cached.getRenderedCount(),
    elapsedMs: Date.now() - t0,
  };
}
