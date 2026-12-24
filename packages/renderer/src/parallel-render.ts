import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { applyPostProcessPass, runCheckedProcess, type PostProcessOptions } from "./post-process";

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
  /** Recommended per-worker FFmpeg `-threads` budget to prevent CPU oversubscription. */
  threads: number;
  sceneData: unknown;
}

export interface ParallelWorkerResult {
  workerIndex: number;
  segmentPath: string;
  framesRendered: number;
  elapsedMs: number;
}

export interface DistributedRenderPlan {
  readonly totalFrames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly chunks: readonly ParallelWorkerPayload[];
}

export interface ParallelRenderOptions {
  workerScriptPath: string;
  totalFrames: number;
  width: number;
  height: number;
  fps: number;
  outputPath: string;
  audioPath?: string;
  workers?: number;
  preset?: string;
  crf?: number;
  ffmpegPath?: string;
  sceneData?: unknown;
  postProcess?: PostProcessOptions;
  /**
   * Optional custom chunk dispatcher (e.g. AWS Lambda, GCP Cloud Run, GitHub Actions,
   * or remote HTTP worker pool). When omitted, executes isolated local Bun worker processes.
   */
  dispatchChunk?: (payload: ParallelWorkerPayload) => Promise<ParallelWorkerResult>;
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

/**
 * Build a portable JSON-serializable chunked render plan suitable for local workers,
 * AWS Lambda Step Functions, GCP Cloud Run Workflows, or CI matrix jobs.
 */
export function createDistributedRenderPlan(opts: {
  readonly totalFrames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly chunks: number;
  readonly segmentDir: string;
  readonly preset?: string;
  readonly crf?: number;
  readonly threadsPerChunk?: number;
  readonly sceneData?: unknown;
}): DistributedRenderPlan {
  const ranges = partitionFrameRanges(opts.totalFrames, opts.chunks);
  const preset = opts.preset ?? "veryfast";
  const crf = opts.crf ?? 18;
  const threads = Math.max(1, opts.threadsPerChunk ?? 1);
  const chunks: ParallelWorkerPayload[] = ranges.map((range, workerIndex) => ({
    workerIndex,
    startFrame: range.startFrame,
    endFrame: range.endFrame,
    totalFrames: opts.totalFrames,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    segmentPath: path.join(opts.segmentDir, `seg_${String(workerIndex).padStart(3, "0")}.mp4`),
    preset,
    crf,
    threads,
    sceneData: opts.sceneData ?? null,
  }));
  return {
    totalFrames: opts.totalFrames,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    chunks,
  };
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
  const payload = JSON.parse(
    fs.readFileSync(argv[payloadIdx + 1]!, "utf8"),
  ) as ParallelWorkerPayload;
  const resultPath = argv[resultIdx + 1]!;
  return {
    payload,
    writeResult: (result: ParallelWorkerResult) => {
      fs.writeFileSync(resultPath, JSON.stringify(result), "utf8");
    },
  };
}

async function runWorkerProcess(
  workerScriptPath: string,
  payloadPath: string,
  resultPath: string,
  workerIndex: number,
): Promise<ParallelWorkerResult> {
  await runCheckedProcess(
    process.execPath,
    ["run", workerScriptPath, "--payload", payloadPath, "--result", resultPath],
    `Worker ${workerIndex}`,
  );
  if (!fs.existsSync(resultPath)) {
    throw new Error(`Worker ${workerIndex} exited 0 without writing result JSON`);
  }
  return JSON.parse(fs.readFileSync(resultPath, "utf8")) as ParallelWorkerResult;
}

function buildConcatArgs(concatListPath: string, targetPath: string, audioPath?: string): string[] {
  const base = ["-y", "-hide_banner", "-f", "concat", "-safe", "0", "-i", concatListPath];
  if (audioPath) {
    return [
      ...base,
      "-i",
      audioPath,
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
      targetPath,
    ];
  }
  return [...base, "-c:v", "copy", "-movflags", "+faststart", targetPath];
}

/** Concatenate rendered chunk segments with optional audio mux and post-process pass. */
export async function assembleRenderedSegments(
  segmentPaths: readonly string[],
  outputPath: string,
  opts: {
    readonly audioPath?: string;
    readonly postProcess?: PostProcessOptions;
    readonly ffmpegPath?: string;
  } = {},
): Promise<void> {
  const bin = resolveFfmpegBin(opts.ffmpegPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-assemble-"));
  try {
    const concatListPath = path.join(tmpDir, "segments.txt");
    const concatContent = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n");
    fs.writeFileSync(concatListPath, concatContent, "utf8");

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const muxTarget = opts.postProcess ? path.join(tmpDir, "concat_muxed.mp4") : outputPath;
    await runCheckedProcess(
      bin,
      buildConcatArgs(concatListPath, muxTarget, opts.audioPath),
      "parallel concat/mux",
    );

    if (opts.postProcess) {
      await applyPostProcessPass(muxTarget, outputPath, {
        ...opts.postProcess,
        ffmpegPath: opts.ffmpegPath,
      });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Multi-core parallel (or custom distributed) video renderer. */
export async function renderParallelVideo(
  opts: ParallelRenderOptions,
): Promise<ParallelRenderSummary> {
  const t0 = Date.now();
  const cpuCount = Math.max(1, os.cpus().length);
  const workerCount = opts.workers ?? Math.min(cpuCount, 8);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-parallel-"));
  const threadsPerWorker = Math.max(1, Math.floor(cpuCount / Math.max(1, workerCount)));
  const plan = createDistributedRenderPlan({
    totalFrames: opts.totalFrames,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    chunks: workerCount,
    segmentDir: tmpDir,
    preset: opts.preset,
    crf: opts.crf,
    threadsPerChunk: threadsPerWorker,
    sceneData: opts.sceneData,
  });

  try {
    const results = await Promise.all(
      plan.chunks.map(async (payload) => {
        if (opts.dispatchChunk) {
          const result = await opts.dispatchChunk(payload);
          opts.onWorkerDone?.(result);
          return result;
        }
        const payloadPath = path.join(tmpDir, `payload_${payload.workerIndex}.json`);
        const resultPath = path.join(tmpDir, `result_${payload.workerIndex}.json`);
        fs.writeFileSync(payloadPath, JSON.stringify(payload), "utf8");
        const result = await runWorkerProcess(
          opts.workerScriptPath,
          payloadPath,
          resultPath,
          payload.workerIndex,
        );
        opts.onWorkerDone?.(result);
        return result;
      }),
    );

    results.sort((a, b) => a.workerIndex - b.workerIndex);
    await assembleRenderedSegments(
      results.map((r) => r.segmentPath),
      opts.outputPath,
      {
        audioPath: opts.audioPath,
        postProcess: opts.postProcess,
        ffmpegPath: opts.ffmpegPath,
      },
    );

    const elapsedMs = Date.now() - t0;
    return {
      outputPath: opts.outputPath,
      totalFrames: opts.totalFrames,
      workersUsed: plan.chunks.length,
      elapsedMs,
      effectiveFps: Number((opts.totalFrames / Math.max(0.001, elapsedMs / 1000)).toFixed(2)),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
