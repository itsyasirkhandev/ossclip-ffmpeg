import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { applyPostProcessPass, type PostProcessOptions } from "./post-process";

export interface ParallelWorkerPayload {
  workerIndex: number;
  startFrame: number;
  endFrame: number;
  totalFrames: number;
  width: number;
  height: number;
  fps: number;
  segmentPath: string;
  preset: string;
  crf: number;
  /** Arbitrary JSON-serializable scene data forwarded to the worker. */
  sceneData: unknown;
}

export interface ParallelWorkerResult {
  workerIndex: number;
  segmentPath: string;
  framesRendered: number;
  elapsedMs: number;
}

export interface ParallelRenderOptions {
  /** Absolute path to a worker script invoked with `--payload <jsonPath> --result <jsonPath>`. */
  workerScriptPath: string;
  totalFrames: number;
  width: number;
  height: number;
  fps: number;
  outputPath: string;
  /** Optional untouched audio file to mux into the final MP4. */
  audioPath?: string;
  /** Number of concurrent OS worker processes (defaults to CPU count, clamped 1..8). */
  workers?: number;
  preset?: string;
  crf?: number;
  ffmpegPath?: string;
  /** Arbitrary JSON-serializable scene data passed to every worker. */
  sceneData?: unknown;
  /** Optional cinematic post-processing pass run after segment concatenation. */
  postProcess?: PostProcessOptions;
  onWorkerDone?: (result: ParallelWorkerResult) => void;
}

export interface ParallelRenderSummary {
  outputPath: string;
  totalFrames: number;
  workersUsed: number;
  elapsedMs: number;
  effectiveFps: number;
}

/** Partition `[0, totalFrames)` into balanced contiguous frame ranges. */
export function partitionFrameRanges(
  totalFrames: number,
  workerCount: number,
): Array<{ startFrame: number; endFrame: number }> {
  const safeWorkers = Math.max(1, Math.min(workerCount, totalFrames));
  const base = Math.floor(totalFrames / safeWorkers);
  const rem = totalFrames % safeWorkers;
  const ranges: Array<{ startFrame: number; endFrame: number }> = [];
  let cursor = 0;
  for (let i = 0; i < safeWorkers; i++) {
    const count = base + (i < rem ? 1 : 0);
    ranges.push({ startFrame: cursor, endFrame: cursor + count });
    cursor += count;
  }
  return ranges;
}

/** Helper used inside worker scripts to parse CLI `--payload` / `--result` paths. */
export function readParallelWorkerArgs(argv: readonly string[] = process.argv): {
  payload: ParallelWorkerPayload;
  writeResult: (result: ParallelWorkerResult) => void;
} {
  const payloadIdx = argv.indexOf("--payload");
  const resultIdx = argv.indexOf("--result");
  if (payloadIdx === -1 || resultIdx === -1 || !argv[payloadIdx + 1] || !argv[resultIdx + 1]) {
    throw new Error("Worker requires --payload <path> and --result <path> arguments");
  }
  const payloadPath = argv[payloadIdx + 1]!;
  const resultPath = argv[resultIdx + 1]!;
  const payload = JSON.parse(fs.readFileSync(payloadPath, "utf8")) as ParallelWorkerPayload;
  return {
    payload,
    writeResult: (result: ParallelWorkerResult) => {
      fs.writeFileSync(resultPath, JSON.stringify(result), "utf8");
    },
  };
}

async function runFfmpeg(bin: string, args: string[], label: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}

/**
 * Multi-core parallel video renderer using isolated Bun OS worker processes.
 *
 * Uses OS-level worker processes rather than shared-memory threads so native
 * `@napi-rs/canvas` (Skia) and `ffmpeg` child pipes scale across cores with zero
 * N-API thread-lock contention or event-loop deadlocks.
 */
export async function renderParallelVideo(
  opts: ParallelRenderOptions,
): Promise<ParallelRenderSummary> {
  const t0 = Date.now();
  const cpuCount = Math.max(1, os.cpus().length);
  const requestedWorkers = opts.workers ?? Math.min(cpuCount, 8);
  const ranges = partitionFrameRanges(opts.totalFrames, requestedWorkers);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-parallel-"));
  const preset = opts.preset ?? "medium";
  const crf = opts.crf ?? 18;
  const bin = resolveFfmpegBin(opts.ffmpegPath);

  try {
    const segmentPaths = ranges.map((_, idx) =>
      path.join(tmpDir, `seg_${String(idx).padStart(3, "0")}.mp4`),
    );

    await Promise.all(
      ranges.map((range, workerIndex) => {
        const payloadPath = path.join(tmpDir, `payload_${workerIndex}.json`);
        const resultPath = path.join(tmpDir, `result_${workerIndex}.json`);
        const payload: ParallelWorkerPayload = {
          workerIndex,
          startFrame: range.startFrame,
          endFrame: range.endFrame,
          totalFrames: opts.totalFrames,
          width: opts.width,
          height: opts.height,
          fps: opts.fps,
          segmentPath: segmentPaths[workerIndex]!,
          preset,
          crf,
          sceneData: opts.sceneData ?? null,
        };
        fs.writeFileSync(payloadPath, JSON.stringify(payload), "utf8");

        return new Promise<ParallelWorkerResult>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ["run", opts.workerScriptPath, "--payload", payloadPath, "--result", resultPath],
            { stdio: ["ignore", "pipe", "pipe"] },
          );
          let stderr = "";
          child.stderr.on("data", (d: Buffer) => {
            stderr += d.toString("utf8");
          });
          child.on("error", reject);
          child.on("close", (code) => {
            if (code !== 0) {
              reject(new Error(`Worker ${workerIndex} exited (${code}): ${stderr.slice(-800)}`));
              return;
            }
            if (!fs.existsSync(resultPath)) {
              reject(new Error(`Worker ${workerIndex} exited 0 without writing result JSON`));
              return;
            }
            const result = JSON.parse(fs.readFileSync(resultPath, "utf8")) as ParallelWorkerResult;
            opts.onWorkerDone?.(result);
            resolve(result);
          });
        });
      }),
    );

    // Lossless concat of rendered H.264 segments
    const concatListPath = path.join(tmpDir, "segments.txt");
    const concatContent = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n");
    fs.writeFileSync(concatListPath, concatContent, "utf8");

    fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
    const needsPost = Boolean(opts.postProcess);
    const muxTarget = needsPost ? path.join(tmpDir, "concat_muxed.mp4") : opts.outputPath;

    const concatArgs = opts.audioPath
      ? [
          "-y",
          "-hide_banner",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          concatListPath,
          "-i",
          opts.audioPath,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          "-c:a",
          "copy",
          "-shortest",
          "-movflags",
          "+faststart",
          muxTarget,
        ]
      : [
          "-y",
          "-hide_banner",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          concatListPath,
          "-c:v",
          "copy",
          "-movflags",
          "+faststart",
          muxTarget,
        ];

    await runFfmpeg(bin, concatArgs, "parallel concat/mux");

    if (opts.postProcess) {
      await applyPostProcessPass(muxTarget, opts.outputPath, {
        ...opts.postProcess,
        ffmpegPath: opts.ffmpegPath,
      });
    }

    const elapsedMs = Date.now() - t0;
    return {
      outputPath: opts.outputPath,
      totalFrames: opts.totalFrames,
      workersUsed: ranges.length,
      elapsedMs,
      effectiveFps: Number((opts.totalFrames / Math.max(0.001, elapsedMs / 1000)).toFixed(2)),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
