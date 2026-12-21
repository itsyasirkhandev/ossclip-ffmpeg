import type { Canvas } from "@napi-rs/canvas";
import { Mp4Muxer, VideoEncoder, VideoFrame } from "@napi-rs/webcodecs";
import fs from "node:fs";
import path from "node:path";

export interface WebCodecsMp4Options {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** WebCodecs codec string (default: "avc1.420028" — H.264 Baseline/Main up to 1080p). */
  readonly codec?: string;
  /** Target bitrate in bits/sec (default: 6_000_000). */
  readonly bitrate?: number;
  /** Force a keyframe every N frames (default: fps * 2). */
  readonly keyFrameInterval?: number;
  /** Place MP4 moov atom at the start for fast web playback (default: true). */
  readonly fastStart?: boolean;
  /** Hardware acceleration preference (default: "no-preference"). */
  readonly hardwareAcceleration?: "no-preference" | "prefer-hardware" | "prefer-software";
}

export interface InProcessMp4Encoder {
  /** Encode an `@napi-rs/canvas` Canvas frame directly in memory (zero pipe overhead). */
  encodeCanvas(canvas: Canvas, frameIndex: number, keyFrame?: boolean): void;
  /** Encode a raw RGBA pixel buffer (`width * height * 4` bytes) directly in memory. */
  encodeRgba(rgba: Uint8Array, frameIndex: number, keyFrame?: boolean): void;
  /** Flush the encoder, finalize the MP4 container, and return the complete MP4 bytes. */
  finish(): Promise<Uint8Array>;
  /** Finalize the MP4 and write it directly to `outputPath`, returning byte length. */
  finishToFile(outputPath: string): Promise<number>;
  /** Number of encoded video chunks emitted so far. */
  readonly chunkCount: number;
}

export interface EncodeFramesWebCodecsOptions extends WebCodecsMp4Options {
  readonly totalFrames: number;
  readonly outputPath: string;
}

export type FrameInput = Canvas | Uint8Array;

function frameTimestampsUs(
  frameIndex: number,
  fps: number,
): { timestamp: number; duration: number } {
  const duration = Math.round(1_000_000 / fps);
  return { timestamp: Math.round((frameIndex * 1_000_000) / fps), duration };
}

/**
 * Create an in-process H.264 + MP4 encoder backed by `@napi-rs/webcodecs`.
 * Accepts `@napi-rs/canvas` instances or raw RGBA buffers directly without
 * spawning an FFmpeg subprocess per worker.
 */
export function createInProcessMp4Encoder(opts: WebCodecsMp4Options): InProcessMp4Encoder {
  const width = Math.max(2, Math.round(opts.width / 2) * 2);
  const height = Math.max(2, Math.round(opts.height / 2) * 2);
  const fps = Math.max(1, opts.fps);
  const codec = opts.codec ?? "avc1.420028";
  const bitrate = opts.bitrate ?? 6_000_000;
  const keyFrameInterval = Math.max(1, Math.round(opts.keyFrameInterval ?? fps * 2));

  const muxer = new Mp4Muxer({ fastStart: opts.fastStart ?? true });
  muxer.addVideoTrack({ codec, width, height, framerate: fps });

  let encodeError: Error | null = null;
  let chunks = 0;

  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      muxer.addVideoChunk(chunk, metadata);
      chunks++;
    },
    error: (err) => {
      encodeError = new Error(`WebCodecs VideoEncoder error: ${err.message}`);
    },
  });

  encoder.configure({
    codec,
    width,
    height,
    bitrate,
    framerate: fps,
    hardwareAcceleration: opts.hardwareAcceleration ?? "no-preference",
    latencyMode: "quality",
  });

  function checkError(): void {
    if (encodeError) throw encodeError;
  }

  function submitFrame(frame: VideoFrame, frameIndex: number, keyFrame?: boolean): void {
    checkError();
    const isKey = keyFrame ?? frameIndex % keyFrameInterval === 0;
    try {
      encoder.encode(frame, { keyFrame: isKey });
    } finally {
      frame.close();
    }
  }

  return {
    encodeCanvas(canvas, frameIndex, keyFrame) {
      const { timestamp, duration } = frameTimestampsUs(frameIndex, fps);
      const frame = new VideoFrame(canvas, { timestamp, duration });
      submitFrame(frame, frameIndex, keyFrame);
    },

    encodeRgba(rgba, frameIndex, keyFrame) {
      const { timestamp, duration } = frameTimestampsUs(frameIndex, fps);
      const frame = new VideoFrame(rgba, {
        format: "RGBA",
        codedWidth: width,
        codedHeight: height,
        timestamp,
        duration,
      });
      submitFrame(frame, frameIndex, keyFrame);
    },

    async finish() {
      checkError();
      await encoder.flush();
      checkError();
      encoder.close();
      muxer.flush();
      const mp4 = muxer.finalize();
      muxer.close();
      return mp4;
    },

    async finishToFile(outputPath) {
      const mp4 = await this.finish();
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, mp4);
      return mp4.byteLength;
    },

    get chunkCount() {
      return chunks;
    },
  };
}

function encodeFrameInput(
  encoder: InProcessMp4Encoder,
  input: FrameInput,
  frameIndex: number,
): void {
  if (input instanceof Uint8Array) {
    encoder.encodeRgba(input, frameIndex);
  } else {
    encoder.encodeCanvas(input, frameIndex);
  }
}

function runFrameSequence(
  totalFrames: number,
  fps: number,
  encoder: InProcessMp4Encoder,
  renderFrame: (frameIndex: number, timeSec: number) => FrameInput | Promise<FrameInput>,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let nextIndex = 0;

    const step = (): void => {
      if (nextIndex >= totalFrames) {
        resolve();
        return;
      }
      const frameIndex = nextIndex++;
      try {
        Promise.resolve(renderFrame(frameIndex, frameIndex / fps)).then((input) => {
          try {
            encodeFrameInput(encoder, input, frameIndex);
            step();
          } catch (err) {
            reject(err);
          }
        }, reject);
      } catch (err) {
        reject(err);
      }
    };

    step();
  });
}

/**
 * Render and encode a full frame sequence directly to MP4 in-process using
 * `@napi-rs/webcodecs` (accepts either `@napi-rs/canvas` or raw RGBA buffers).
 */
export async function encodeFramesWithWebCodecs(
  opts: EncodeFramesWebCodecsOptions,
  renderFrame: (frameIndex: number, timeSec: number) => FrameInput | Promise<FrameInput>,
): Promise<{ outputPath: string; bytes: number; frames: number; chunks: number }> {
  const encoder = createInProcessMp4Encoder(opts);
  const totalFrames = Math.max(1, Math.round(opts.totalFrames));

  await runFrameSequence(totalFrames, opts.fps, encoder, renderFrame);

  const bytes = await encoder.finishToFile(opts.outputPath);
  return {
    outputPath: opts.outputPath,
    bytes,
    frames: totalFrames,
    chunks: encoder.chunkCount,
  };
}
