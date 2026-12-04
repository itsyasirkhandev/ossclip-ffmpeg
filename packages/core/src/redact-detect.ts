import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { cpus, homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { run } from "./exec";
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

/**
 * Node-only OCR credential detection (`ffmpeg` visual-diff keyframe sampler +
 * `tesseract.js` `--psm 11` sparse OCR + workdir cache). Split from `./redactions`
 * so `@ossclip/core/browser` never pulls in node built-ins or `tesseract.js`.
 */

const CACHE_VERSION = 4;
const DEFAULT_FPS = 2;
const DEFAULT_MAX_SAMPLES = 120;
const DIFF_WIDTH = 320;
const DIFF_HEIGHT = 180;
const DIFF_FRAME_BYTES = DIFF_WIDTH * DIFF_HEIGHT;
const DIFF_TARGET_FPS = 12;
const DIFF_MAX_RAW_FRAMES = 1500;
const MAX_OCR_WORKERS = 4;
const TRAINEDDATA_TIMEOUT_MS = 8000;
const ENG_TRAINEDDATA_URL =
  "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz";

export interface TesseractWordLike {
  text: string;
  confidence?: number;
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface TesseractLineLike {
  words: readonly TesseractWordLike[];
}

export interface TesseractParagraphLike {
  lines: readonly TesseractLineLike[];
}

export interface TesseractBlockLike {
  paragraphs: readonly TesseractParagraphLike[];
}

export interface TesseractPageLike {
  blocks?: readonly TesseractBlockLike[] | null;
  tsv?: string | null;
}

export interface OcrWorkerLike {
  recognize(
    image: string | Buffer,
    options?: Record<string, unknown>,
    output?: { blocks?: boolean; tsv?: boolean; text?: boolean },
  ): Promise<{ data: TesseractPageLike }>;
  setParameters?(params: Record<string, unknown>): Promise<unknown>;
  terminate(): Promise<unknown>;
}

export interface ParseTesseractWordsOptions {
  /** Skip OCR tokens below this confidence (default 0, filtering `-1` markers). */
  minConfidence?: number;
}

/**
 * Pure adapter converting Tesseract OCR output (`Page.blocks` or TSV text) into
 * normalized 0..1 `OcrWord` observations in source-frame coordinates.
 */
export function parseTesseractWords(
  input: string | TesseractPageLike,
  frameWidth: number,
  frameHeight: number,
  opts: ParseTesseractWordsOptions = {},
): OcrWord[] {
  if (
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    frameWidth <= 0 ||
    frameHeight <= 0
  ) {
    return [];
  }
  const minConfidence = opts.minConfidence ?? 0;

  if (typeof input === "string") {
    return parseTesseractTsv(input, frameWidth, frameHeight, minConfidence);
  }
  if (Array.isArray(input.blocks) && input.blocks.length > 0) {
    return parseTesseractBlocks(input.blocks, frameWidth, frameHeight, minConfidence);
  }
  if (typeof input.tsv === "string" && input.tsv.trim().length > 0) {
    return parseTesseractTsv(input.tsv, frameWidth, frameHeight, minConfidence);
  }
  return [];
}

function normalizeBoxWord(
  text: string,
  rawX0: number,
  rawY0: number,
  rawX1: number,
  rawY1: number,
  frameWidth: number,
  frameHeight: number,
  conf: number | undefined,
  minConfidence: number,
  lineId: string,
): OcrWord | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (conf !== undefined && (!Number.isFinite(conf) || conf < minConfidence)) return null;
  if (
    !Number.isFinite(rawX0) ||
    !Number.isFinite(rawY0) ||
    !Number.isFinite(rawX1) ||
    !Number.isFinite(rawY1)
  ) {
    return null;
  }

  const x0 = Math.max(0, Math.min(frameWidth, rawX0));
  const y0 = Math.max(0, Math.min(frameHeight, rawY0));
  const x1 = Math.max(0, Math.min(frameWidth, rawX1));
  const y1 = Math.max(0, Math.min(frameHeight, rawY1));
  if (x1 <= x0 || y1 <= y0) return null;

  return {
    text: trimmed,
    x: x0 / frameWidth,
    y: y0 / frameHeight,
    w: (x1 - x0) / frameWidth,
    h: (y1 - y0) / frameHeight,
    ...(conf !== undefined ? { conf } : {}),
    lineId,
  };
}

function parseTesseractBlocks(
  blocks: readonly TesseractBlockLike[],
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
) {
  const words: OcrWord[] = [];
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b]!;
    for (let p = 0; p < block.paragraphs.length; p++) {
      const para = block.paragraphs[p]!;
      for (let l = 0; l < para.lines.length; l++) {
        const line = para.lines[l]!;
        const lineId = `${b}:${p}:${l}`;
        for (const w of line.words) {
          const parsed = normalizeBoxWord(
            w.text,
            w.bbox.x0,
            w.bbox.y0,
            w.bbox.x1,
            w.bbox.y1,
            frameWidth,
            frameHeight,
            w.confidence,
            minConfidence,
            lineId,
          );
          if (parsed) words.push(parsed);
        }
      }
    }
  }
  return words;
}

function parseTesseractTsv(
  tsv: string,
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
) {
  const words: OcrWord[] = [];
  for (const rawLine of tsv.split(/\r?\n/)) {
    if (!rawLine) continue;
    const cols = rawLine.split("\t");
    if (cols.length < 12) continue;
    const level = Number(cols[0]);
    if (level !== 5) continue;

    const left = Number(cols[6]);
    const top = Number(cols[7]);
    const wPx = Number(cols[8]);
    const hPx = Number(cols[9]);
    const conf = Number(cols[10]);
    const text = cols.slice(11).join("\t");
    if (!Number.isFinite(wPx) || !Number.isFinite(hPx) || wPx <= 0 || hPx <= 0) continue;

    const lineId = `${cols[1]}:${cols[2]}:${cols[3]}:${cols[4]}`;
    const parsed = normalizeBoxWord(
      text,
      left,
      top,
      left + wPx,
      top + hPx,
      frameWidth,
      frameHeight,
      conf,
      minConfidence,
      lineId,
    );
    if (parsed) words.push(parsed);
  }
  return words;
}

/**
 * Build a balanced binary-tree `select` expression for FFmpeg frame indices.
 *
 * A flat `eq(n,0)+eq(n,1)+...` chain builds a left-associative AST whose depth
 * equals the frame count; FFmpeg's `av_expr_parse` hits its ~100-level
 * recursion limit (`ENOMEM` / exit -12) around 120 keyframes (`DEFAULT_MAX_SAMPLES`).
 * Balancing the `+` tree keeps depth at `O(log2 N)` while evaluating identically.
 */
export function buildSelectFrameExpr(indices: readonly number[]): string {
  if (indices.length === 0) return "0";
  const terms = indices.map((idx) => `eq(n,${idx})`);
  const joinBalanced = (start: number, end: number): string => {
    if (end - start === 1) return terms[start]!;
    const mid = start + Math.floor((end - start) / 2);
    return `(${joinBalanced(start, mid)}+${joinBalanced(mid, end)})`;
  };
  return joinBalanced(0, terms.length);
}

/** Parse `pts_time:<sec>` entries from `ffmpeg`'s `showinfo` filter output. */
export function parseShowinfoPtsTimes(stderr: string): number[] {
  const times: number[] = [];
  for (const match of stderr.matchAll(/\bpts_time:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const t = Number(match[1]);
    if (Number.isFinite(t) && t >= 0) times.push(t);
  }
  return times;
}

export interface SelectChangedFramesOptions {
  /** Whole-frame mean absolute pixel delta (0..255 scale, default 0.8). */
  madThreshold?: number;
  /** Max 8x6 tile mean delta so tiny local token swaps trigger OCR (default 4.0). */
  tileMadThreshold?: number;
  /** Minimum spacing between picked scroll/burst keyframes in seconds (default 0.12). */
  minIntervalSec?: number;
  /** Hard cap on selected keyframes (default 120). */
  maxSamples?: number;
}

/**
 * Pick visual-change keyframes from a packed grayscale buffer (`width * height`
 * bytes per frame). Checks both whole-frame MAD and an 8x6 tile grid so small
 * token swaps on an otherwise static desktop still trigger OCR (`blur_tokens.py`
 * diff-skipping posture, without skipping localized token updates).
 */
export function selectChangedFrameIndices(
  grayBuf: Buffer,
  width: number,
  height: number,
  frameTimes: readonly number[],
  opts: SelectChangedFramesOptions = {},
): number[] {
  const frameBytes = width * height;
  if (frameBytes <= 0) return [];
  const totalFrames = Math.floor(grayBuf.length / frameBytes);
  if (totalFrames === 0) return [];

  const madThreshold = opts.madThreshold ?? 0.8;
  const tileMadThreshold = opts.tileMadThreshold ?? 4.0;
  // Do not skip changed diff frames during fast scrolls (`minIntervalSec = 0` by default)
  // so 30fps scroll steps never jump past intermediate token positions.
  const minIntervalSec = opts.minIntervalSec ?? 0;
  const maxSamples = Math.max(1, Math.floor(opts.maxSamples ?? DEFAULT_MAX_SAMPLES));

  const cols = 8;
  const rows = 6;
  const tileW = width / cols;
  const tileH = height / rows;
  const tileArea = tileW * tileH;
  const tileSums = new Float64Array(cols * rows);

  const picked: number[] = [0];
  let prevIdx = 0;
  let prevTime = frameTimes[0] ?? 0;

  for (let f = 1; f < totalFrames; f++) {
    const t = frameTimes[f] ?? f / DIFF_TARGET_FPS;
    if (t - prevTime < minIntervalSec) continue;

    const aOff = prevIdx * frameBytes;
    const bOff = f * frameBytes;
    let sum = 0;
    tileSums.fill(0);

    for (let y = 0; y < height; y++) {
      const tr = Math.min(rows - 1, Math.floor(y / tileH));
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const idx = rowOff + x;
        const delta = Math.abs(grayBuf[aOff + idx]! - grayBuf[bOff + idx]!);
        sum += delta;
        const tc = Math.min(cols - 1, Math.floor(x / tileW));
        tileSums[tr * cols + tc]! += delta;
      }
    }

    const mad = sum / frameBytes;
    let maxTileMad = 0;
    for (let i = 0; i < tileSums.length; i++) {
      const tileMad = tileSums[i]! / tileArea;
      if (tileMad > maxTileMad) maxTileMad = tileMad;
    }

    if (mad >= madThreshold || maxTileMad >= tileMadThreshold) {
      picked.push(f);
      prevIdx = f;
      prevTime = t;
    }
  }

  if (picked.length <= maxSamples) return picked;

  // Uniformly thin while preserving the opening and final transition frames.
  const thinned: number[] = [];
  for (let i = 0; i < maxSamples; i++) {
    const pos = Math.round((i * (picked.length - 1)) / Math.max(1, maxSamples - 1));
    const val = picked[pos]!;
    if (thinned.length === 0 || thinned[thinned.length - 1] !== val) {
      thinned.push(val);
    }
  }
  return thinned;
}

/** Read pixel dimensions from a PNG IHDR chunk, returning null for non-PNG data. */
function readPngDimensions(buf: Buffer) {
  if (
    buf.length < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

export interface DetectRedactionsOptions {
  /** Frame sampling rate in Hz (default 1 fps). */
  fps?: number;
  /** Hard ceiling on sampled frames to keep long videos bounded (default 300). */
  maxSamples?: number;
  /** Workdir for `redactions.json` cache. */
  cacheDir?: string;
  /** Extra cache key (e.g. baked source identity) when source geometry changes. */
  cacheTag?: string;
  /** Optional ffmpeg crop filter prepended before sampling. */
  cropVf?: string;
  /** Exact literal secret substrings to redact in addition to defaults. */
  texts?: readonly string[];
  /** Custom regexes to run alongside `DEFAULT_SECRET_PATTERNS`. */
  patterns?: readonly RegExp[];
  /** Whether to include `DEFAULT_SECRET_PATTERNS` (default true). */
  includeDefaults?: boolean;
  /** Redaction visual style applied to detected regions (default `"blur"`). */
  style?: RedactionStyle;
  /** Normalized padding added around each matched box. */
  padFrac?: number;
  /** Max time gap (seconds) to merge consecutive frame hits. */
  gapSec?: number;
  /** Minimum IoU to match boxes across frames. */
  iouThreshold?: number;
  /** Minimum Tesseract confidence (default 0). */
  minConfidence?: number;
  /** Directory to cache `eng.traineddata` (default `~/.ossclip/tesseract`). */
  traineddataDir?: string;
  /** Custom `langPath` passed to `tesseract.js` `createWorker`. */
  langPath?: string;
  /** Injectable worker factory so unit tests run offline without traineddata. */
  createOcrWorker?: () => Promise<OcrWorkerLike>;
}

export interface DetectRedactionsResult {
  redactions: Redaction[];
  framesSampled: number;
  cached: boolean;
  /** Set when ffmpeg or OCR degraded gracefully (e.g. offline/missing traineddata). */
  warning?: string;
}

interface FrameObservation {
  tSec: number;
  words: OcrWord[];
}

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

function buildRedactionsFromFrames(
  frames: readonly FrameObservation[],
  opts: DetectRedactionsOptions,
  mode: "diff" | "fixed",
  durationSec: number,
  gapSec: number,
  edgePadSec: number,
) {
  const style = opts.style ?? "blur";
  const detected: DetectedFrameRedaction[] = frames.map((frame) => ({
    tSec: frame.tSec,
    rects: matchSecretTokens(frame.words, {
      texts: opts.texts,
      patterns: opts.patterns,
      includeDefaults: opts.includeDefaults,
      padFrac: opts.padFrac,
    }),
    style,
  }));
  if (mode === "diff") {
    return coalesceKeyframeRedactions(detected, durationSec, {
      iouThreshold: opts.iouThreshold,
    });
  }
  return mergeDetectionFrames(detected, {
    gapSec,
    iouThreshold: opts.iouThreshold,
    edgePadSec,
  });
}

async function resolveTraineddataDir(override?: string) {
  if (override) {
    await mkdir(override, { recursive: true });
    return override;
  }
  const preferred = join(homedir(), ".ossclip", "tesseract");
  try {
    await mkdir(preferred, { recursive: true });
    return preferred;
  } catch {
    const fallback = join(tmpdir(), "ossclip-tesseract");
    await mkdir(fallback, { recursive: true });
    return fallback;
  }
}

/**
 * Ensure `eng.traineddata` is present locally before spawning tesseract's
 * worker thread. tesseract.js v7 leaves its internal `worker_threads.Worker`
 * alive and hangs `createWorker` if CDN fetch fails, so pre-fetching with a
 * bounded timeout lets offline runs degrade cleanly without dangling threads.
 */
async function ensureEngTraineddata(cachePath: string) {
  const dest = join(cachePath, "eng.traineddata");
  if (existsSync(dest)) return;
  if (process.env.OSSCLIP_OCR_OFFLINE === "1") {
    throw new Error("OCR traineddata unavailable (OSSCLIP_OCR_OFFLINE=1)");
  }
  const resp = await fetch(ENG_TRAINEDDATA_URL, {
    signal: AbortSignal.timeout(TRAINEDDATA_TIMEOUT_MS),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch eng.traineddata (${resp.status})`);
  }
  const gz = Buffer.from(await resp.arrayBuffer());
  const raw = gunzipSync(gz);
  const tmpFile = `${dest}.${process.pid}.tmp`;
  await writeFile(tmpFile, raw);
  await rename(tmpFile, dest);
}

async function createDefaultOcrWorker(opts: DetectRedactionsOptions): Promise<OcrWorkerLike> {
  const cachePath = await resolveTraineddataDir(opts.traineddataDir);
  if (!opts.langPath) {
    await ensureEngTraineddata(cachePath);
  }
  const { createWorker, PSM } = await import("tesseract.js");

  // tesseract.js v7 swallows loadLanguage/initialize errors in its promise
  // chain and emits them via `errorHandler` instead of rejecting `createWorker`.
  const worker = await new Promise<OcrWorkerLike>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    createWorker("eng", undefined, {
      cachePath,
      ...(opts.langPath ? { langPath: opts.langPath } : {}),
      errorHandler: (err) => fail(err),
    })
      .then((w) => {
        if (settled) {
          void w.terminate().catch(() => {});
          return;
        }
        settled = true;
        resolve(w);
      })
      .catch(fail);
  });

  // PSM 11 (sparse text) catches isolated tokens in dark code/UI boxes that
  // default column layout (--psm 3) often misses (`blur_tokens.py` posture).
  await worker.setParameters?.({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }).catch(() => {});
  return worker;
}

function toErrorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Sample source frames via `ffmpeg`, extract word boxes via `tesseract.js`,
 * match credential patterns/custom strings, coalesce consecutive hits into
 * source-anchored `Redaction` spans, and cache results in `redactions.json`.
 */
export async function detectRedactions(
  tools: { ffmpegPath: string },
  videoPath: string,
  probe: { width: number; height: number; duration: number },
  opts: DetectRedactionsOptions = {},
): Promise<DetectRedactionsResult> {
  if (
    !Number.isFinite(probe.width) ||
    !Number.isFinite(probe.height) ||
    !Number.isFinite(probe.duration) ||
    probe.width <= 0 ||
    probe.height <= 0 ||
    probe.duration <= 0
  ) {
    return { redactions: [], framesSampled: 0, cached: false };
  }

  const explicitFps = opts.fps !== undefined && Number.isFinite(opts.fps) && opts.fps > 0;
  const maxSamples =
    opts.maxSamples !== undefined && Number.isFinite(opts.maxSamples) && opts.maxSamples > 0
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

  const frameSignature: FrameSignature = {
    mode: samplingMode,
    width: probe.width,
    height: probe.height,
    duration: Math.round(probe.duration * 1000) / 1000,
    fps: Number((samplingMode === "diff" ? diffFps : effectiveFps).toFixed(4)),
    cropVf: opts.cropVf ?? "",
    cacheTag: opts.cacheTag ?? "",
  };
  const optionsSignature: OptionsSignature = {
    matcherVersion: REDACTION_MATCHER_VERSION,
    texts: [...(opts.texts ?? [])],
    patterns: (opts.patterns ?? []).map((p) => `/${p.source}/${p.flags}`),
    includeDefaults: opts.includeDefaults ?? true,
    style: opts.style ?? "blur",
    padFrac: opts.padFrac ?? null,
    gapSec,
    edgePadSec,
    iouThreshold: opts.iouThreshold ?? null,
    minConfidence: opts.minConfidence ?? 0,
  };
  const frameSigJson = JSON.stringify(frameSignature);
  const optsSigJson = JSON.stringify(optionsSignature);

  const cachePath = opts.cacheDir ? join(opts.cacheDir, "redactions.json") : null;
  if (cachePath && existsSync(cachePath)) {
    try {
      const cached = JSON.parse(await readFile(cachePath, "utf8")) as CachedRedactionsFile;
      if (
        cached.version === CACHE_VERSION &&
        JSON.stringify(cached.frameSignature) === frameSigJson
      ) {
        if (
          JSON.stringify(cached.optionsSignature) === optsSigJson &&
          Array.isArray(cached.redactions)
        ) {
          return {
            redactions: cached.redactions,
            framesSampled: cached.framesSampled ?? cached.frames?.length ?? 0,
            cached: true,
          };
        }
        // Raw OCR word observations are option-independent; re-matching against
        // them avoids re-running ffmpeg + Tesseract when only patterns/texts change.
        if (Array.isArray(cached.frames)) {
          const cachedMode = cached.mode ?? samplingMode;
          const redactions = buildRedactionsFromFrames(
            cached.frames,
            opts,
            cachedMode,
            probe.duration,
            gapSec,
            edgePadSec,
          );
          await writeFile(
            cachePath,
            JSON.stringify(
              {
                version: CACHE_VERSION,
                mode: cachedMode,
                frameSignature,
                optionsSignature,
                framesSampled: cached.frames.length,
                frames: cached.frames,
                redactions,
              },
              null,
              2,
            ),
          );
          return {
            redactions,
            framesSampled: cached.frames.length,
            cached: true,
          };
        }
      }
    } catch {
      // Corrupt or unreadable cache falls through to fresh detection.
    }
  }

  const tmpDir = await mkdtemp(join(tmpdir(), "ossclip-redact-"));
  try {
    let activeMode: "diff" | "fixed" = samplingMode;
    let frameTimes: number[] = [];

    if (samplingMode === "diff") {
      const diffGrayPath = join(tmpDir, "diff.gray");
      const diffVf = [
        ...(opts.cropVf ? [opts.cropVf] : []),
        `fps=${diffFps.toFixed(4)}`,
        `scale=${DIFF_WIDTH}:${DIFF_HEIGHT}`,
        "format=gray",
        "showinfo",
      ].join(",");
      try {
        const diffRes = await run(tools.ffmpegPath, [
          "-v", "info",
          "-i", videoPath,
          "-vf", diffVf,
          "-f", "rawvideo",
          "-y", diffGrayPath,
        ]);

        if (existsSync(diffGrayPath)) {
          const rawGray = await readFile(diffGrayPath);
          const totalGrayFrames = Math.floor(rawGray.length / DIFF_FRAME_BYTES);
          if (totalGrayFrames > 0) {
            const ptsTimes = parseShowinfoPtsTimes(diffRes.stderr);
            const allTimes = Array.from({ length: totalGrayFrames }, (_, idx) =>
              Math.min(probe.duration, ptsTimes[idx] ?? idx / diffFps),
            );
            const selected = selectChangedFrameIndices(
              rawGray,
              DIFF_WIDTH,
              DIFF_HEIGHT,
              allTimes,
              { maxSamples },
            );
            frameTimes = selected.map((idx) => allTimes[idx]!);

            const selectExpr = buildSelectFrameExpr(selected);
            const extractVf = [
              ...(opts.cropVf ? [opts.cropVf] : []),
              `fps=${diffFps.toFixed(4)}`,
              `select='${selectExpr}'`,
            ].join(",");
            await run(tools.ffmpegPath, [
              "-v", "error",
              "-i", videoPath,
              "-vf", extractVf,
              "-fps_mode", "vfr",
              "-y", join(tmpDir, "frame-%06d.png"),
            ]);
          }
        }
      } catch (err) {
        return {
          redactions: [],
          framesSampled: 0,
          cached: false,
          warning: `OCR frame sampling failed: ${toErrorMessage(err)}`,
        };
      }
    }

    let frameFiles = (await readdir(tmpDir)).filter((f) => f.endsWith(".png")).sort();
    if (frameFiles.length === 0) {
      activeMode = "fixed";
      const vfParts = [
        ...(opts.cropVf ? [opts.cropVf] : []),
        `fps=${effectiveFps.toFixed(4)}`,
      ];
      try {
        await run(tools.ffmpegPath, [
          "-v", "error",
          "-i", videoPath,
          "-vf", vfParts.join(","),
          "-y", join(tmpDir, "frame-%06d.png"),
        ]);
      } catch (err) {
        return {
          redactions: [],
          framesSampled: 0,
          cached: false,
          warning: `OCR frame sampling failed: ${toErrorMessage(err)}`,
        };
      }
      frameFiles = (await readdir(tmpDir)).filter((f) => f.endsWith(".png")).sort();
    } else if (frameTimes.length !== frameFiles.length) {
      // Mocked tests write `frame-*.png` directly without `diff.gray`.
      activeMode = "fixed";
    }
    if (frameFiles.length === 0) {
      return { redactions: [], framesSampled: 0, cached: false };
    }

    // Pre-ensure eng.traineddata once before spawning parallel workers so they
    // never race fetching/writing ~/.ossclip/tesseract/eng.traineddata.
    if (!opts.createOcrWorker && !opts.langPath) {
      try {
        const cachePath = await resolveTraineddataDir(opts.traineddataDir);
        await ensureEngTraineddata(cachePath);
      } catch (err) {
        return {
          redactions: [],
          framesSampled: frameFiles.length,
          cached: false,
          warning: `OCR initialization failed: ${toErrorMessage(err)}`,
        };
      }
    }

    const workerCount = opts.createOcrWorker
      ? 1
      : Math.min(frameFiles.length, MAX_OCR_WORKERS, Math.max(2, cpus().length - 1));

    const workers: OcrWorkerLike[] = [];
    try {
      const created = await Promise.all(
        Array.from({ length: workerCount }, () =>
          opts.createOcrWorker ? opts.createOcrWorker!() : createDefaultOcrWorker(opts),
        ),
      );
      workers.push(...created);
    } catch (err) {
      await Promise.all(workers.map((w) => w.terminate().catch(() => {})));
      return {
        redactions: [],
        framesSampled: frameFiles.length,
        cached: false,
        warning: `OCR initialization failed: ${toErrorMessage(err)}`,
      };
    }

    const observations: Array<FrameObservation | null> = new Array(frameFiles.length).fill(null);
    let failedFrames = 0;
    let lastRecognizeErr = "";
    let nextIdx = 0;

    try {
      await Promise.all(
        workers.map(async (worker) => {
          while (true) {
            const i = nextIdx++;
            if (i >= frameFiles.length) break;
            const framePath = join(tmpDir, frameFiles[i]!);
            const buf = await readFile(framePath);
            const dims = readPngDimensions(buf) ?? { width: probe.width, height: probe.height };
            try {
              const res = await worker.recognize(framePath, undefined, { blocks: true });
              const words = parseTesseractWords(res.data, dims.width, dims.height, {
                minConfidence: opts.minConfidence,
              });
              observations[i] = {
                tSec:
                  activeMode === "diff"
                    ? frameTimes[i]!
                    : Math.min(probe.duration, i / effectiveFps),
                words,
              };
            } catch (err) {
              failedFrames++;
              lastRecognizeErr = toErrorMessage(err);
            }
          }
        }),
      );
    } finally {
      await Promise.all(workers.map((w) => w.terminate().catch(() => {})));
    }
    const rawFrames = observations.filter((f): f is FrameObservation => f !== null);

    if (rawFrames.length === 0 && failedFrames > 0) {
      return {
        redactions: [],
        framesSampled: frameFiles.length,
        cached: false,
        warning: `OCR recognition failed: ${lastRecognizeErr}`,
      };
    }

    const redactions = buildRedactionsFromFrames(
      rawFrames,
      opts,
      activeMode,
      probe.duration,
      gapSec,
      edgePadSec,
    );
    if (cachePath) {
      await mkdir(opts.cacheDir!, { recursive: true });
      await writeFile(
        cachePath,
        JSON.stringify(
          {
            version: CACHE_VERSION,
            mode: activeMode,
            frameSignature,
            optionsSignature,
            framesSampled: rawFrames.length,
            frames: rawFrames,
            redactions,
          },
          null,
          2,
        ),
      );
    }

    return {
      redactions,
      framesSampled: rawFrames.length,
      cached: false,
      ...(failedFrames > 0
        ? { warning: `OCR failed on ${failedFrames}/${frameFiles.length} frame(s): ${lastRecognizeErr}` }
        : {}),
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
