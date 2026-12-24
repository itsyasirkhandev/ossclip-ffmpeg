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

/** Multi-core parallel video renderer using isolated Bun OS worker processes. */
export async function renderParallelVideo(
  opts: ParallelRenderOptions,
): Promise<ParallelRenderSummary> {
  const t0 = Date.now();
  const cpuCount = Math.max(1, os.cpus().length);
  const ranges = partitionFrameRanges(opts.totalFrames, opts.workers ?? Math.min(cpuCount, 8));
  const threadsPerWorker = Math.max(1, Math.floor(cpuCount / ranges.length));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-parallel-"));
  const preset = opts.preset ?? "veryfast";
  const crf = opts.crf ?? 18;
  const bin = resolveFfmpegBin(opts.ffmpegPath);

  try {
    const segmentPaths = ranges.map((_, idx) =>
      path.join(tmpDir, `seg_${String(idx).padStart(3, "0")}.mp4`),
    );

    await Promise.all(
      ranges.map(async (range, workerIndex) => {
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
          threads: threadsPerWorker,
          sceneData: opts.sceneData ?? null,
        };
        fs.writeFileSync(payloadPath, JSON.stringify(payload), "utf8");
        const result = await runWorkerProcess(
          opts.workerScriptPath,
          payloadPath,
          resultPath,
          workerIndex,
        );
        opts.onWorkerDone?.(result);
        return result;
      }),
    );

    const concatListPath = path.join(tmpDir, "segments.txt");
    const concatContent = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n");
    fs.writeFileSync(concatListPath, concatContent, "utf8");

    fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
    const muxTarget = opts.postProcess ? path.join(tmpDir, "concat_muxed.mp4") : opts.outputPath;
    await runCheckedProcess(
      bin,
      buildConcatArgs(concatListPath, muxTarget, opts.audioPath),
      "parallel concat/mux",
    );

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
