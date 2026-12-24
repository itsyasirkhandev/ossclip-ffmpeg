import { spawn } from "node:child_process";
import { extname } from "node:path";
import { run } from "./exec";
import { audioMasterFilter, type IngestTools } from "./ingest";
import type { AudioEnhancePreset } from "./schema";

const SYNC_SAMPLE_RATE = 8000;
const DEFAULT_MAX_OFFSET_SEC = 30;
const MIN_EFFECTIVE_OFFSET_MS = 0.5;
const FASTSTART_EXTS = new Set([".mp4", ".m4v", ".mov"]);

export interface AudioOffsetEstimate {
  /**
   * Estimated offset in milliseconds:
   * - Positive: `target` must be delayed (`adelay`) to align with `ref`.
   * - Negative: `target` must be trimmed from the start (`-ss`) to align with `ref`.
   */
  offsetMs: number;
  /** Peak-to-sidelobe confidence in [0, 1]. */
  confidence: number;
}

export interface SyncVideoWithAudioOptions {
  videoPath: string;
  audioPath: string;
  outPath: string;
  maxOffsetSec?: number;
  dryRun?: boolean;
  enhance?: AudioEnhancePreset;
}

export interface SyncVideoWithAudioResult {
  offsetMs: number;
  confidence: number;
  outPath: string;
  dryRun: boolean;
}

interface ComplexBuffer {
  re: Float64Array;
  im: Float64Array;
}

interface PeakLagResult {
  bestLag: number;
  bestVal: number;
  refinedLag: number;
}

function readF64(arr: Float64Array, idx: number): number {
  return arr[idx] ?? 0;
}

function readF32(arr: Float32Array, idx: number): number {
  return arr[idx] ?? 0;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) {
    p *= 2;
  }
  return p;
}

function bitReversePermute(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = readF64(re, i);
      const ti = readF64(im, i);
      re[i] = readF64(re, j);
      im[i] = readF64(im, j);
      re[j] = tr;
      im[j] = ti;
    }
  }
}

function fftButterflyBlock(
  re: Float64Array,
  im: Float64Array,
  start: number,
  half: number,
  wStepRe: number,
  wStepIm: number,
): void {
  let wRe = 1;
  let wIm = 0;
  for (let j = 0; j < half; j++) {
    const uIdx = start + j;
    const vIdx = uIdx + half;
    const uRe = readF64(re, uIdx);
    const uIm = readF64(im, uIdx);
    const vRe = readF64(re, vIdx);
    const vIm = readF64(im, vIdx);

    const tRe = vRe * wRe - vIm * wIm;
    const tIm = vRe * wIm + vIm * wRe;

    re[uIdx] = uRe + tRe;
    im[uIdx] = uIm + tIm;
    re[vIdx] = uRe - tRe;
    im[vIdx] = uIm - tIm;

    const nextWRe = wRe * wStepRe - wIm * wStepIm;
    wIm = wRe * wStepIm + wIm * wStepRe;
    wRe = nextWRe;
  }
}

function fftButterflyPass(re: Float64Array, im: Float64Array, len: number, sign: number): void {
  const n = re.length;
  const half = len >> 1;
  const angle = (sign * 2 * Math.PI) / len;
  const wStepRe = Math.cos(angle);
  const wStepIm = Math.sin(angle);

  for (let i = 0; i < n; i += len) {
    fftButterflyBlock(re, im, i, half, wStepRe, wStepIm);
  }
}

function scaleInverseFft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 0; i < n; i++) {
    re[i] = readF64(re, i) / n;
    im[i] = readF64(im, i) / n;
  }
}

/**
 * In-place iterative Cooley-Tukey radix-2 FFT.
 * `re` and `im` must have identical power-of-two length.
 */
function radix2Fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  if (n <= 1) return;

  bitReversePermute(re, im);

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    fftButterflyPass(re, im, len, sign);
  }

  if (inverse) {
    scaleInverseFft(re, im);
  }
}

function hasSignalEnergy(samples: Float32Array): boolean {
  let energy = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = readF32(samples, i);
    energy += s * s;
  }
  return energy > 1e-12;
}

function circularIndex(lag: number, n: number): number {
  const m = lag % n;
  return m < 0 ? m + n : m;
}

function isValidSyncInput(
  refSamples: Float32Array,
  targetSamples: Float32Array,
  sampleRate: number,
): boolean {
  if (refSamples.length === 0 || targetSamples.length === 0) return false;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return false;
  return hasSignalEnergy(refSamples) && hasSignalEnergy(targetSamples);
}

/** Remove DC bias and zero-pad into an FFT-sized complex buffer. */
function prepareSignalWindow(samples: Float32Array, n: number): ComplexBuffer {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < samples.length; i++) {
    mean += readF32(samples, i);
  }
  mean /= samples.length;
  for (let i = 0; i < samples.length; i++) {
    re[i] = readF32(samples, i) - mean;
  }
  return { re, im };
}

function whitenCrossSpectrum(
  crossRe: Float64Array,
  crossIm: Float64Array,
  mags: Float64Array,
  maxMag: number,
): void {
  const eps = Math.max(1e-12, maxMag * 1e-6);
  for (let k = 0; k < crossRe.length; k++) {
    const denom = readF64(mags, k) + eps;
    crossRe[k] = readF64(crossRe, k) / denom;
    crossIm[k] = readF64(crossIm, k) / denom;
  }
}

/** Compute PHAT-whitened cross-power spectrum G[k] = X_ref[k] * conj(X_target[k]). */
function computeGccPhatSpectrum(ref: ComplexBuffer, tgt: ComplexBuffer): ComplexBuffer | null {
  const n = ref.re.length;
  const crossRe = new Float64Array(n);
  const crossIm = new Float64Array(n);
  const mags = new Float64Array(n);
  let maxMag = 0;

  for (let k = 0; k < n; k++) {
    const xr = readF64(ref.re, k);
    const xi = readF64(ref.im, k);
    const yr = readF64(tgt.re, k);
    const yi = readF64(tgt.im, k);
    const gr = xr * yr + xi * yi;
    const gi = xi * yr - xr * yi;
    const mag = Math.hypot(gr, gi);
    crossRe[k] = gr;
    crossIm[k] = gi;
    mags[k] = mag;
    if (mag > maxMag) {
      maxMag = mag;
    }
  }

  if (maxMag <= 1e-15) return null;
  whitenCrossSpectrum(crossRe, crossIm, mags, maxMag);
  return { re: crossRe, im: crossIm };
}

function resolveMaxLag(
  n: number,
  refLen: number,
  targetLen: number,
  sampleRate: number,
  maxOffsetSec?: number,
): number {
  const halfMax = Math.floor(n / 2) - 1;
  const maxPossibleLag = Math.min(halfMax, Math.max(refLen, targetLen) - 1);
  if (maxOffsetSec === undefined || !Number.isFinite(maxOffsetSec) || maxOffsetSec < 0) {
    return maxPossibleLag;
  }
  return Math.min(Math.floor(maxOffsetSec * sampleRate), maxPossibleLag);
}

function refineParabolicPeak(
  crossRe: Float64Array,
  n: number,
  bestLag: number,
  bestVal: number,
  maxLag: number,
): number {
  if (bestLag <= -maxLag || bestLag >= maxLag) return bestLag;
  const yPrev = readF64(crossRe, circularIndex(bestLag - 1, n));
  const yNext = readF64(crossRe, circularIndex(bestLag + 1, n));
  const denom = yPrev - 2 * bestVal + yNext;
  if (denom >= -1e-15) return bestLag;
  const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (yPrev - yNext)) / denom));
  return bestLag + delta;
}

function findPeakLag(crossRe: Float64Array, n: number, maxLag: number): PeakLagResult {
  let bestLag = 0;
  let bestVal = Number.NEGATIVE_INFINITY;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const val = readF64(crossRe, circularIndex(lag, n));
    if (val > bestVal) {
      bestVal = val;
      bestLag = lag;
    }
  }

  const refinedLag = refineParabolicPeak(crossRe, n, bestLag, bestVal, maxLag);
  return { bestLag, bestVal, refinedLag };
}

function computePeakConfidence(
  crossRe: Float64Array,
  n: number,
  maxLag: number,
  bestLag: number,
  bestVal: number,
  sampleRate: number,
): number {
  if (bestVal <= 0) return 0;

  const guardSamples = Math.max(4, Math.floor(sampleRate * 0.01));
  let bgSum = 0;
  let bgSqSum = 0;
  let bgCount = 0;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    if (Math.abs(lag - bestLag) <= guardSamples) continue;
    const val = readF64(crossRe, circularIndex(lag, n));
    bgSum += val;
    bgSqSum += val * val;
    bgCount++;
  }

  if (bgCount === 0) return 1;
  const mean = bgSum / bgCount;
  const variance = Math.max(0, bgSqSum / bgCount - mean * mean);
  const std = Math.sqrt(variance);
  if (std <= 1e-12) return 1;
  const psr = (bestVal - mean) / std;
  return Math.max(0, Math.min(1, 1 - Math.exp(-Math.max(0, psr - 3) / 6)));
}

/**
 * Estimate the time offset between a reference audio track (`refSamples`) and
 * a target audio track (`targetSamples`) using GCC-PHAT cross-correlation.
 *
 * Sign convention: `ref[n] ≈ target[n - lag]`.
 * - Positive `offsetMs`: `target` leads `ref` and must be delayed (`adelay`).
 * - Negative `offsetMs`: `target` lags `ref` and must be trimmed from the start (`-ss`).
 */
export function estimateAudioOffsetMs(
  refSamples: Float32Array,
  targetSamples: Float32Array,
  sampleRate: number,
  maxOffsetSec?: number,
): AudioOffsetEstimate {
  if (!isValidSyncInput(refSamples, targetSamples, sampleRate)) {
    return { offsetMs: 0, confidence: 0 };
  }

  const n = Math.max(2, nextPow2(refSamples.length + targetSamples.length - 1));
  const ref = prepareSignalWindow(refSamples, n);
  const tgt = prepareSignalWindow(targetSamples, n);

  radix2Fft(ref.re, ref.im, false);
  radix2Fft(tgt.re, tgt.im, false);

  const cross = computeGccPhatSpectrum(ref, tgt);
  if (cross === null) {
    return { offsetMs: 0, confidence: 0 };
  }

  radix2Fft(cross.re, cross.im, true);

  const maxLag = resolveMaxLag(
    n,
    refSamples.length,
    targetSamples.length,
    sampleRate,
    maxOffsetSec,
  );
  const { bestLag, bestVal, refinedLag } = findPeakLag(cross.re, n, maxLag);
  const confidence = computePeakConfidence(cross.re, n, maxLag, bestLag, bestVal, sampleRate);

  return {
    offsetMs: (refinedLag / sampleRate) * 1000,
    confidence,
  };
}

function extractMonoF32Pcm(
  ffmpegPath: string,
  inputPath: string,
  sampleRate: number,
  maxDurationSec: number,
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args = [
      "-v",
      "error",
      "-i",
      inputPath,
      "-t",
      String(maxDurationSec),
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "f32le",
      "-acodec",
      "pcm_f32le",
      "pipe:1",
    ];
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      reject(new Error(`${ffmpegPath} failed to start: ${err.message}`));
    });
    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `${ffmpegPath} ${args.join(" ")} failed (exit ${code}):\n${stderr.slice(-2000)}`,
          ),
        );
        return;
      }
      const combined = Buffer.concat(chunks);
      const sampleCount = Math.floor(combined.byteLength / 4);
      const samples = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        samples[i] = combined.readFloatLE(i * 4);
      }
      resolve(samples);
    });
  });
}

function buildSyncMuxArgs(opts: SyncVideoWithAudioOptions, offsetMs: number): string[] {
  const outExt = extname(opts.outPath).toLowerCase();
  const faststart = FASTSTART_EXTS.has(outExt);
  const audioFilters: string[] = [];

  if (offsetMs > MIN_EFFECTIVE_OFFSET_MS) {
    audioFilters.push(`adelay=${Math.round(offsetMs)}:all=1`);
  }
  if (opts.enhance !== undefined && opts.enhance !== "off") {
    audioFilters.push(audioMasterFilter(opts.enhance));
  }

  const trimArgs =
    offsetMs < -MIN_EFFECTIVE_OFFSET_MS ? ["-ss", (Math.abs(offsetMs) / 1000).toFixed(3)] : [];

  return [
    "-y",
    "-i",
    opts.videoPath,
    ...trimArgs,
    "-i",
    opts.audioPath,
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c:v",
    "copy",
    ...(audioFilters.length > 0 ? ["-af", audioFilters.join(",")] : []),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-avoid_negative_ts",
    "make_zero",
    ...(faststart ? ["-movflags", "+faststart"] : []),
    "-shortest",
    opts.outPath,
  ];
}

/**
 * Align an external audio track to a video's reference audio using GCC-PHAT
 * at 8 kHz mono f32le PCM, then mux the stream-copied video with the aligned
 * external audio (unless `dryRun` is true).
 */
export async function syncVideoWithAudio(
  tools: Pick<IngestTools, "ffmpegPath">,
  opts: SyncVideoWithAudioOptions,
): Promise<SyncVideoWithAudioResult> {
  const maxOffsetSec = opts.maxOffsetSec ?? DEFAULT_MAX_OFFSET_SEC;
  const maxDurationSec = Math.max(60, Math.ceil(maxOffsetSec * 3));

  const [refSamples, targetSamples] = await Promise.all([
    extractMonoF32Pcm(tools.ffmpegPath, opts.videoPath, SYNC_SAMPLE_RATE, maxDurationSec),
    extractMonoF32Pcm(tools.ffmpegPath, opts.audioPath, SYNC_SAMPLE_RATE, maxDurationSec),
  ]);

  const { offsetMs, confidence } = estimateAudioOffsetMs(
    refSamples,
    targetSamples,
    SYNC_SAMPLE_RATE,
    maxOffsetSec,
  );

  const dryRun = opts.dryRun === true;
  if (!dryRun) {
    const args = buildSyncMuxArgs(opts, offsetMs);
    await run(tools.ffmpegPath, args);
  }

  return {
    offsetMs,
    confidence,
    outPath: opts.outPath,
    dryRun,
  };
}
