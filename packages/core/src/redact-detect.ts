import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MAX_SAMPLES,
  DIFF_MAX_RAW_FRAMES,
  DIFF_TARGET_FPS,
  buildSelectFrameExpr,
  listPngFiles,
  parseShowinfoPtsTimes,
  readPngDimensions,
  sampleDiffKeyframes,
  sampleFixedRateFrames,
  selectChangedFrameIndices,
  type SelectChangedFramesOptions,
} from "./redact-frames";
import {
  createDefaultOcrWorker,
  ensureEngTraineddata,
  parseTesseractWords,
  resolveTraineddataDir,
  type OcrWorkerLike,
  type ParseTesseractWordsOptions,
  type TesseractBlockLike,
  type TesseractLineLike,
  type TesseractPageLike,
  type TesseractParagraphLike,
  type TesseractWordLike,
} from "./redact-ocr";
import {
  REDACTION_MATCHER_VERSION,
  coalesceKeyframeRedactions,
  matchSecretTokens,
  mergeDetectionFrames,
  type DetectedFrameRedaction,
  type OcrWord,
  type Redaction,
  type RedactionStyle,
} from "./redactions";

export {
  buildSelectFrameExpr,
  parseShowinfoPtsTimes,
  parseTesseractWords,
  selectChangedFrameIndices,
  type OcrWorkerLike,
  type ParseTesseractWordsOptions,
  type SelectChangedFramesOptions,
  type TesseractBlockLike,
  type TesseractLineLike,
  type TesseractPageLike,
  type TesseractParagraphLike,
  type TesseractWordLike,
};

const CACHE_VERSION = 4;
const DEFAULT_FPS = 2;
const MAX_OCR_WORKERS = 4;

export interface DetectRedactionsOptions {
  fps?: number;
  maxSamples?: number;
  cacheDir?: string;
  cacheTag?: string;
  cropVf?: string;
  texts?: readonly string[];
  patterns?: readonly RegExp[];
  includeDefaults?: boolean;
  includePii?: boolean;
  style?: RedactionStyle;
  padFrac?: number;
  gapSec?: number;
  iouThreshold?: number;
  minConfidence?: number;
  traineddataDir?: string;
  langPath?: string;
  createOcrWorker?: () => Promise<OcrWorkerLike>;
}

export interface OcrFrameObservation {
  tSec: number;
  words: OcrWord[];
}

export interface DetectRedactionsResult {
  redactions: Redaction[];
  framesSampled: number;
  cached: boolean;
  frames?: OcrFrameObservation[];
  warning?: string;
}

type FrameObservation = OcrFrameObservation;

interface FrameSignature {
  mode?: "diff" | "fixed";
  width: number;
  height: number;
  duration: number;
  fps: number;
  cropVf: string;
  cacheTag: string;
}

interface OptionsSignature {
  matcherVersion?: number;
  texts: string[];
  patterns: string[];
  includeDefaults: boolean;
  includePii: boolean;
  style: RedactionStyle;
  padFrac: number | null;
  gapSec: number;
  edgePadSec?: number;
  iouThreshold: number | null;
  minConfidence: number;
}

interface CachedRedactionsFile {
  version?: number;
  mode?: "diff" | "fixed";
  frameSignature?: FrameSignature;
  optionsSignature?: OptionsSignature;
  framesSampled?: number;
  frames?: FrameObservation[];
  redactions?: Redaction[];
}

interface DetectionPlan {
  samplingMode: "diff" | "fixed";
  maxSamples: number;
  effectiveFps: number;
  diffFps: number;
  gapSec: number;
  edgePadSec: number;
  frameSignature: FrameSignature;
  optionsSignature: OptionsSignature;
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isValidProbe(probe: { width: number; height: number; duration: number }): boolean {
  return (
    Number.isFinite(probe.width) &&
    Number.isFinite(probe.height) &&
    Number.isFinite(probe.duration) &&
    probe.width > 0 &&
    probe.height > 0 &&
    probe.duration > 0
  );
}

function isPositiveFinite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

function buildFrameSignature(
  probe: { width: number; height: number; duration: number },
  opts: DetectRedactionsOptions,
  samplingMode: "diff" | "fixed",
  diffFps: number,
  effectiveFps: number,
): FrameSignature {
  return {
    mode: samplingMode,
    width: probe.width,
    height: probe.height,
    duration: Math.round(probe.duration * 1000) / 1000,
    fps: Number((samplingMode === "diff" ? diffFps : effectiveFps).toFixed(4)),
    cropVf: opts.cropVf ?? "",
    cacheTag: opts.cacheTag ?? "",
  };
}

function buildOptionsSignature(
  opts: DetectRedactionsOptions,
  gapSec: number,
  edgePadSec: number,
): OptionsSignature {
  const {
    texts = [],
    patterns = [],
    includeDefaults = true,
    includePii = false,
    style = "blur",
    padFrac = null,
    iouThreshold = null,
    minConfidence = 0,
  } = opts;
  return {
    matcherVersion: REDACTION_MATCHER_VERSION,
    texts: [...texts],
    patterns: patterns.map((p) => `/${p.source}/${p.flags}`),
    includeDefaults,
    includePii,
    style,
    padFrac,
    gapSec,
    edgePadSec,
    iouThreshold,
    minConfidence,
  };
}

function buildDetectionPlan(
  probe: { width: number; height: number; duration: number },
  opts: DetectRedactionsOptions,
): DetectionPlan {
  const explicitFps = isPositiveFinite(opts.fps);
  const maxSamples = isPositiveFinite(opts.maxSamples)
    ? Math.floor(opts.maxSamples)
    : DEFAULT_MAX_SAMPLES;
  const requestedFps = explicitFps ? opts.fps! : DEFAULT_FPS;
  const effectiveFps = Math.max(
    0.05,
    Math.min(requestedFps, maxSamples / Math.max(0.1, probe.duration)),
  );
  const diffFps = Math.max(
    1,
    Math.min(DIFF_TARGET_FPS, DIFF_MAX_RAW_FRAMES / Math.max(1, probe.duration)),
  );
  const samplingMode: "diff" | "fixed" = explicitFps ? "fixed" : "diff";
  const gapSec = opts.gapSec ?? Math.max(1.5, 1.5 / effectiveFps);
  const edgePadSec = 1.5 / effectiveFps;

  return {
    samplingMode,
    maxSamples,
    effectiveFps,
    diffFps,
    gapSec,
    edgePadSec,
    frameSignature: buildFrameSignature(probe, opts, samplingMode, diffFps, effectiveFps),
    optionsSignature: buildOptionsSignature(opts, gapSec, edgePadSec),
  };
}

function buildRedactionsFromFrames(
  frames: readonly FrameObservation[],
  opts: DetectRedactionsOptions,
  mode: "diff" | "fixed",
  durationSec: number,
  gapSec: number,
  edgePadSec: number,
): Redaction[] {
  const style = opts.style ?? "blur";
  const detected: DetectedFrameRedaction[] = frames.map((frame) => ({
    tSec: frame.tSec,
    rects: matchSecretTokens(frame.words, {
      texts: opts.texts,
      patterns: opts.patterns,
      includeDefaults: opts.includeDefaults,
      includePii: opts.includePii,
      padFrac: opts.padFrac,
    }),
    style,
  }));
  if (mode === "diff") {
    return coalesceKeyframeRedactions(detected, durationSec, { iouThreshold: opts.iouThreshold });
  }
  return mergeDetectionFrames(detected, { gapSec, iouThreshold: opts.iouThreshold, edgePadSec });
}

async function writeCacheFile(cachePath: string, payload: CachedRedactionsFile): Promise<void> {
  await writeFile(cachePath, JSON.stringify(payload, null, 2));
}

function readExactCachedHit(
  cached: CachedRedactionsFile,
  plan: DetectionPlan,
): DetectRedactionsResult | null {
  const sameOptions =
    JSON.stringify(cached.optionsSignature) === JSON.stringify(plan.optionsSignature);
  if (!sameOptions || !Array.isArray(cached.redactions)) return null;
  return {
    redactions: cached.redactions,
    framesSampled: cached.framesSampled ?? cached.frames?.length ?? 0,
    cached: true,
    ...(Array.isArray(cached.frames) ? { frames: cached.frames } : {}),
  };
}

async function rematchCachedFrames(
  cachePath: string,
  cached: CachedRedactionsFile,
  plan: DetectionPlan,
  probeDuration: number,
  opts: DetectRedactionsOptions,
): Promise<DetectRedactionsResult | null> {
  if (!Array.isArray(cached.frames)) return null;
  const cachedMode = cached.mode ?? plan.samplingMode;
  const redactions = buildRedactionsFromFrames(
    cached.frames,
    opts,
    cachedMode,
    probeDuration,
    plan.gapSec,
    plan.edgePadSec,
  );
  await writeCacheFile(cachePath, {
    version: CACHE_VERSION,
    mode: cachedMode,
    frameSignature: plan.frameSignature,
    optionsSignature: plan.optionsSignature,
    framesSampled: cached.frames.length,
    frames: cached.frames,
    redactions,
  });
  return { redactions, framesSampled: cached.frames.length, cached: true, frames: cached.frames };
}

async function tryReadCachedRedactions(
  cachePath: string | null,
  plan: DetectionPlan,
  probeDuration: number,
  opts: DetectRedactionsOptions,
): Promise<DetectRedactionsResult | null> {
  if (!cachePath || !existsSync(cachePath)) return null;
  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8")) as CachedRedactionsFile;
    const sameFrames =
      cached.version === CACHE_VERSION &&
      JSON.stringify(cached.frameSignature) === JSON.stringify(plan.frameSignature);
    if (!sameFrames) return null;
    return (
      readExactCachedHit(cached, plan) ??
      (await rematchCachedFrames(cachePath, cached, plan, probeDuration, opts))
    );
  } catch {
    return null;
  }
}

async function extractCandidateFrames(args: {
  ffmpegPath: string;
  videoPath: string;
  tmpDir: string;
  duration: number;
  plan: DetectionPlan;
  cropVf?: string;
}): Promise<
  | { kind: "ok"; activeMode: "diff" | "fixed"; frameFiles: string[]; frameTimes: number[] }
  | { kind: "error"; warning: string }
> {
  let activeMode: "diff" | "fixed" = args.plan.samplingMode;
  let frameTimes: number[] = [];

  if (args.plan.samplingMode === "diff") {
    try {
      frameTimes = await sampleDiffKeyframes({
        ffmpegPath: args.ffmpegPath,
        videoPath: args.videoPath,
        tmpDir: args.tmpDir,
        duration: args.duration,
        diffFps: args.plan.diffFps,
        maxSamples: args.plan.maxSamples,
        cropVf: args.cropVf,
      });
    } catch (err) {
      return { kind: "error", warning: `OCR frame sampling failed: ${toErrorMessage(err)}` };
    }
  }

  let frameFiles = await listPngFiles(args.tmpDir);
  if (frameFiles.length === 0) {
    activeMode = "fixed";
    try {
      frameFiles = await sampleFixedRateFrames({
        ffmpegPath: args.ffmpegPath,
        videoPath: args.videoPath,
        tmpDir: args.tmpDir,
        effectiveFps: args.plan.effectiveFps,
        cropVf: args.cropVf,
      });
    } catch (err) {
      return { kind: "error", warning: `OCR frame sampling failed: ${toErrorMessage(err)}` };
    }
  } else if (frameTimes.length !== frameFiles.length) {
    activeMode = "fixed";
  }

  return { kind: "ok", activeMode, frameFiles, frameTimes };
}

async function createOcrWorkerPool(
  frameCount: number,
  opts: DetectRedactionsOptions,
): Promise<{ kind: "ok"; workers: OcrWorkerLike[] } | { kind: "error"; warning: string }> {
  if (!opts.createOcrWorker && !opts.langPath) {
    try {
      const cachePath = await resolveTraineddataDir(opts.traineddataDir);
      await ensureEngTraineddata(cachePath);
    } catch (err) {
      return { kind: "error", warning: `OCR initialization failed: ${toErrorMessage(err)}` };
    }
  }

  const workerCount = opts.createOcrWorker
    ? 1
    : Math.min(frameCount, MAX_OCR_WORKERS, Math.max(2, cpus().length - 1));
  const workers: OcrWorkerLike[] = [];
  try {
    const created = await Promise.all(
      Array.from({ length: workerCount }, () =>
        opts.createOcrWorker ? opts.createOcrWorker() : createDefaultOcrWorker(opts),
      ),
    );
    workers.push(...created);
    return { kind: "ok", workers };
  } catch (err) {
    await Promise.all(workers.map((w) => w.terminate().catch(() => {})));
    return { kind: "error", warning: `OCR initialization failed: ${toErrorMessage(err)}` };
  }
}

async function runOcrAcrossFrames(args: {
  workers: OcrWorkerLike[];
  frameFiles: readonly string[];
  frameTimes: readonly number[];
  activeMode: "diff" | "fixed";
  tmpDir: string;
  probe: { width: number; height: number; duration: number };
  effectiveFps: number;
  minConfidence?: number;
}): Promise<{ rawFrames: FrameObservation[]; failedFrames: number; lastError: string }> {
  const observations: Array<FrameObservation | null> = Array.from(
    { length: args.frameFiles.length },
    () => null,
  );
  let failedFrames = 0;
  let lastError = "";
  let nextIdx = 0;

  try {
    await Promise.all(
      args.workers.map(async (worker) => {
        while (true) {
          const i = nextIdx++;
          if (i >= args.frameFiles.length) break;
          const framePath = join(args.tmpDir, args.frameFiles[i]!);
          const buf = await readFile(framePath);
          const dims = readPngDimensions(buf) ?? {
            width: args.probe.width,
            height: args.probe.height,
          };
          try {
            const res = await worker.recognize(framePath, undefined, { blocks: true });
            const words = parseTesseractWords(res.data, dims.width, dims.height, {
              minConfidence: args.minConfidence,
            });
            observations[i] = {
              tSec:
                args.activeMode === "diff"
                  ? args.frameTimes[i]!
                  : Math.min(args.probe.duration, i / args.effectiveFps),
              words,
            };
          } catch (err) {
            failedFrames++;
            lastError = toErrorMessage(err);
          }
        }
      }),
    );
  } finally {
    await Promise.all(args.workers.map((w) => w.terminate().catch(() => {})));
  }

  return {
    rawFrames: observations.filter((f): f is FrameObservation => f !== null),
    failedFrames,
    lastError,
  };
}

export async function detectRedactions(
  tools: { ffmpegPath: string },
  videoPath: string,
  probe: { width: number; height: number; duration: number },
  opts: DetectRedactionsOptions = {},
): Promise<DetectRedactionsResult> {
  if (!isValidProbe(probe)) return { redactions: [], framesSampled: 0, cached: false };

  const plan = buildDetectionPlan(probe, opts);
  const cachePath = opts.cacheDir ? join(opts.cacheDir, "redactions.json") : null;
  const cachedResult = await tryReadCachedRedactions(cachePath, plan, probe.duration, opts);
  if (cachedResult) return cachedResult;

  const tmpDir = await mkdtemp(join(tmpdir(), "clipyk-redact-"));
  try {
    const sampled = await extractCandidateFrames({
      ffmpegPath: tools.ffmpegPath,
      videoPath,
      tmpDir,
      duration: probe.duration,
      plan,
      cropVf: opts.cropVf,
    });
    if (sampled.kind === "error") {
      return { redactions: [], framesSampled: 0, cached: false, warning: sampled.warning };
    }
    if (sampled.frameFiles.length === 0) {
      return { redactions: [], framesSampled: 0, cached: false };
    }

    const pool = await createOcrWorkerPool(sampled.frameFiles.length, opts);
    if (pool.kind === "error") {
      return {
        redactions: [],
        framesSampled: sampled.frameFiles.length,
        cached: false,
        warning: pool.warning,
      };
    }

    const ocr = await runOcrAcrossFrames({
      workers: pool.workers,
      frameFiles: sampled.frameFiles,
      frameTimes: sampled.frameTimes,
      activeMode: sampled.activeMode,
      tmpDir,
      probe,
      effectiveFps: plan.effectiveFps,
      minConfidence: opts.minConfidence,
    });
    if (ocr.rawFrames.length === 0 && ocr.failedFrames > 0) {
      return {
        redactions: [],
        framesSampled: sampled.frameFiles.length,
        cached: false,
        warning: `OCR recognition failed: ${ocr.lastError}`,
      };
    }

    const redactions = buildRedactionsFromFrames(
      ocr.rawFrames,
      opts,
      sampled.activeMode,
      probe.duration,
      plan.gapSec,
      plan.edgePadSec,
    );
    if (cachePath) {
      await mkdir(opts.cacheDir!, { recursive: true });
      await writeCacheFile(cachePath, {
        version: CACHE_VERSION,
        mode: sampled.activeMode,
        frameSignature: plan.frameSignature,
        optionsSignature: plan.optionsSignature,
        framesSampled: ocr.rawFrames.length,
        frames: ocr.rawFrames,
        redactions,
      });
    }

    return {
      redactions,
      framesSampled: ocr.rawFrames.length,
      cached: false,
      frames: ocr.rawFrames,
      ...(ocr.failedFrames > 0
        ? {
            warning: `OCR failed on ${ocr.failedFrames}/${sampled.frameFiles.length} frame(s): ${ocr.lastError}`,
          }
        : {}),
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
