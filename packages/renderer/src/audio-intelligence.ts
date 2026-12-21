import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveFfmpegBin } from "./ffmpeg-bin";

/** Standard Preston Blair / Rhubarb Lip Sync mouth shape codes. */
export type MouthShape = "X" | "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";

export interface AudioFrameBands {
  rms: number;
  subBass: number;
  bass: number;
  mid: number;
  treble: number;
  beat: number;
  isBeat: boolean;
}

export interface MouthCue {
  startSec: number;
  endSec: number;
  value: MouthShape;
}

export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface AudioIntelligenceResult {
  fps: number;
  sampleRate: number;
  durationSec: number;
  frames: number;
  bands: AudioFrameBands[];
  frameMouths: MouthShape[];
  mouthCues: MouthCue[];
  words: WordTimestamp[];
  lipSyncSource: "rhubarb" | "formant-fft";
  whisperSource: "whisper-cli" | "transcript-json" | "none";
}

function reverseBits(value: number, bitCount: number): number {
  let out = 0;
  let v = value;
  for (let b = 0; b < bitCount; b++) {
    out = (out << 1) | (v & 1);
    v >>= 1;
  }
  return out;
}

function bitReversePermute(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  const bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) {
    const rev = reverseBits(i, bits);
    if (i < rev) {
      [re[i], re[rev]] = [re[rev]!, re[i]!];
      [im[i], im[rev]] = [im[rev]!, im[i]!];
    }
  }
}

function runButterflyStage(re: Float64Array, im: Float64Array, len: number): void {
  const half = len >> 1;
  const ang = (-2 * Math.PI) / len;
  const wLenRe = Math.cos(ang);
  const wLenIm = Math.sin(ang);
  for (let i = 0; i < re.length; i += len) {
    let wRe = 1;
    let wIm = 0;
    for (let j = 0; j < half; j++) {
      const uRe = re[i + j]!;
      const uIm = im[i + j]!;
      const vRe = re[i + j + half]! * wRe - im[i + j + half]! * wIm;
      const vIm = re[i + j + half]! * wIm + im[i + j + half]! * wRe;
      re[i + j] = uRe + vRe;
      im[i + j] = uIm + vIm;
      re[i + j + half] = uRe - vRe;
      im[i + j + half] = uIm - vIm;
      const nextRe = wRe * wLenRe - wIm * wLenIm;
      wIm = wRe * wLenIm + wIm * wLenRe;
      wRe = nextRe;
    }
  }
}

/** In-place radix-2 Cooley-Tukey FFT on power-of-two real/imaginary buffers. */
export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`fftRadix2 requires power-of-two length, received ${n}`);
  }
  bitReversePermute(re, im);
  for (let len = 2; len <= n; len <<= 1) {
    runButterflyStage(re, im, len);
  }
}

/** Decode any audio/video file to 16 kHz mono signed 16-bit PCM floats in [-1, 1]. */
export function decodeAudioMonoPcm(
  mediaPath: string,
  sampleRate = 16000,
  ffmpegPath?: string,
): Float32Array {
  const bin = resolveFfmpegBin(ffmpegPath);
  const res = spawnSync(
    bin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      mediaPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "s16le",
      "pipe:1",
    ],
    { maxBuffer: 256 * 1024 * 1024 },
  );

  if (res.status !== 0 || !res.stdout) {
    const errText = res.stderr?.toString("utf8") ?? "unknown ffmpeg error";
    throw new Error(`decodeAudioMonoPcm failed for ${mediaPath}: ${errText}`);
  }

  const buf = res.stdout;
  const sampleCount = Math.floor(buf.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = buf.readInt16LE(i * 2) / 32768;
  }
  return out;
}

interface RawFrameMetrics {
  rms: number;
  sub: number;
  bass: number;
  mid: number;
  treble: number;
  flux: number;
}

function bandIndexForHz(hz: number): number {
  if (hz < 20 || hz > 8000) return -1;
  if (hz < 60) return 0;
  if (hz < 250) return 1;
  return hz < 2000 ? 2 : 3;
}

function safeAvg(sum: number, count: number): number {
  return count > 0 ? sum / count : 0;
}

function accumulateBandEnergies(
  re: Float64Array,
  im: Float64Array,
  prevMag: Float64Array,
  hzPerBin: number,
  fftSize: number,
): Omit<RawFrameMetrics, "rms"> {
  const sums = [0, 0, 0, 0];
  const counts = [0, 0, 0, 0];
  let flux = 0;
  const halfBins = fftSize / 2;

  for (let b = 1; b < halfBins; b++) {
    const mag = Math.hypot(re[b]!, im[b]!) / fftSize;
    if (mag > prevMag[b]!) flux += mag - prevMag[b]!;
    prevMag[b] = mag;

    const bandIdx = bandIndexForHz(b * hzPerBin);
    if (bandIdx >= 0) {
      sums[bandIdx] = sums[bandIdx]! + mag;
      counts[bandIdx] = counts[bandIdx]! + 1;
    }
  }

  return {
    sub: safeAvg(sums[0]!, counts[0]!),
    bass: safeAvg(sums[1]!, counts[1]!),
    mid: safeAvg(sums[2]!, counts[2]!),
    treble: safeAvg(sums[3]!, counts[3]!),
    flux,
  };
}

function percentile95(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return Math.max(1e-6, sorted[idx] ?? 1e-6);
}

function localFluxAverage(metrics: readonly RawFrameMetrics[], frameIdx: number): number {
  const lo = Math.max(0, frameIdx - 6);
  const hi = Math.min(metrics.length - 1, frameIdx + 6);
  let sum = 0;
  for (let k = lo; k <= hi; k++) sum += metrics[k]!.flux;
  return sum / Math.max(1, hi - lo + 1);
}

function clampUnit(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** Compute per-frame FFT frequency bands + spectral-flux beat detection from mono PCM. */
export function computeFftBandsFromPcm(
  samples: Float32Array,
  sampleRate: number,
  fps: number,
  fftSize = 1024,
): AudioFrameBands[] {
  const samplesPerFrame = sampleRate / fps;
  const frameCount = Math.max(1, Math.ceil(samples.length / samplesPerFrame));
  const hzPerBin = sampleRate / fftSize;

  const hann = Float64Array.from(
    { length: fftSize },
    (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1))),
  );
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const prevMag = new Float64Array(fftSize / 2);
  const metrics: RawFrameMetrics[] = [];

  for (let f = 0; f < frameCount; f++) {
    const start = Math.floor((f + 0.5) * samplesPerFrame) - fftSize / 2;
    let sumSq = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = samples[start + i] ?? 0;
      sumSq += s * s;
      re[i] = s * hann[i]!;
      im[i] = 0;
    }
    fftRadix2(re, im);
    const spec = accumulateBandEnergies(re, im, prevMag, hzPerBin, fftSize);
    metrics.push({ rms: Math.sqrt(sumSq / fftSize), ...spec });
  }

  const norms = {
    rms: percentile95(metrics.map((m) => m.rms)),
    sub: percentile95(metrics.map((m) => m.sub)),
    bass: percentile95(metrics.map((m) => m.bass)),
    mid: percentile95(metrics.map((m) => m.mid)),
    treble: percentile95(metrics.map((m) => m.treble)),
    flux: percentile95(metrics.map((m) => m.flux)),
  };

  return metrics.map((m, idx) => {
    const localAvg = localFluxAverage(metrics, idx);
    const beat = clampUnit((m.flux - localAvg * 1.15) / (norms.flux * 0.85));
    const bass = clampUnit(m.bass / norms.bass);
    return {
      rms: clampUnit(m.rms / norms.rms),
      subBass: clampUnit(m.sub / norms.sub),
      bass,
      mid: clampUnit(m.mid / norms.mid),
      treble: clampUnit(m.treble / norms.treble),
      beat,
      isBeat: beat > 0.42 && bass > 0.35,
    };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBinaryOnPath(binary: string): boolean {
  return spawnSync("which", [binary], { stdio: "ignore" }).status === 0;
}

function convertToMonoWav16k(mediaPath: string, wavPath: string, ffmpegPath?: string): boolean {
  const bin = resolveFfmpegBin(ffmpegPath);
  const conv = spawnSync(
    bin,
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      mediaPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      wavPath,
    ],
    { stdio: "ignore" },
  );
  return conv.status === 0;
}

const VALID_MOUTHS = new Set<string>(["X", "A", "B", "C", "D", "E", "F", "G", "H"]);

function isMouthShape(value: unknown): value is MouthShape {
  return typeof value === "string" && VALID_MOUTHS.has(value);
}

function parseRhubarbCueItem(item: unknown): MouthCue | null {
  if (!isRecord(item)) return null;
  if (typeof item.start !== "number" || typeof item.end !== "number" || !isMouthShape(item.value)) {
    return null;
  }
  return { startSec: item.start, endSec: item.end, value: item.value };
}

function parseRhubarbOutput(jsonText: string): MouthCue[] | null {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed) || !Array.isArray(parsed.mouthCues)) return null;
  const cues = parsed.mouthCues.map(parseRhubarbCueItem).filter((c): c is MouthCue => c !== null);
  return cues.length > 0 ? cues : null;
}

/** Run Rhubarb Lip Sync CLI if installed on PATH, returning exact Preston Blair mouth cues. */
function resolveRhubarbBin(): string | null {
  return isBinaryOnPath("rhubarb") ? "rhubarb" : null;
}

export function runRhubarbLipSync(mediaPath: string, ffmpegPath?: string): MouthCue[] | null {
  const rhubarbBin = resolveRhubarbBin();
  if (!rhubarbBin) return null;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-rhubarb-"));
  const wavPath = path.join(tmpDir, "speech.wav");
  try {
    if (!convertToMonoWav16k(mediaPath, wavPath, ffmpegPath)) return null;
    const res = spawnSync(rhubarbBin, ["-f", "json", "-r", "phonetic", wavPath], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) return null;
    return parseRhubarbOutput(res.stdout);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function pickVowelShape(b: AudioFrameBands): MouthShape {
  if (b.bass > b.mid * 1.15 && b.treble < 0.28) return b.rms > 0.55 ? "E" : "F";
  if (b.rms > 0.62 && b.mid > 0.52) return "D";
  return b.mid > 0.34 ? "C" : "B";
}

function pickFormantShape(b: AudioFrameBands): MouthShape {
  if (b.rms < 0.11) return "X";
  if (b.rms < 0.22 && b.mid < 0.25) return "A";
  if (b.treble > b.mid * 1.15 && b.treble > 0.32) return "B";
  return pickVowelShape(b);
}

function collapseMouthRuns(frameMouths: readonly MouthShape[], fps: number): MouthCue[] {
  const cues: MouthCue[] = [];
  let runStart = 0;
  for (let i = 1; i <= frameMouths.length; i++) {
    if (i === frameMouths.length || frameMouths[i] !== frameMouths[runStart]) {
      cues.push({
        startSec: Number((runStart / fps).toFixed(3)),
        endSec: Number((i / fps).toFixed(3)),
        value: frameMouths[runStart]!,
      });
      runStart = i;
    }
  }
  return cues;
}

/** Deterministic spectral-formant Preston Blair mouth-shape classifier. */
export function classifyFormantMouths(
  bands: readonly AudioFrameBands[],
  fps: number,
): { frameMouths: MouthShape[]; mouthCues: MouthCue[] } {
  const frameMouths: MouthShape[] = [];
  for (let i = 0; i < bands.length; i++) {
    let shape = pickFormantShape(bands[i]!);
    const nextRms = bands[i + 1]?.rms ?? 0;
    if (i > 0 && shape === "X" && nextRms > 0.25) {
      shape = "A";
    }
    frameMouths.push(shape);
  }
  return { frameMouths, mouthCues: collapseMouthRuns(frameMouths, fps) };
}

/** Map time-ranged mouth cues onto per-frame Preston Blair shapes using frame midpoints. */
export function rasterizeMouthCues(
  cues: readonly MouthCue[],
  frameCount: number,
  fps: number,
): MouthShape[] {
  const out: MouthShape[] = Array.from({ length: frameCount }, () => "X");
  let cueIdx = 0;
  for (let f = 0; f < frameCount; f++) {
    const t = (f + 0.5) / fps;
    while (cueIdx < cues.length - 1 && cues[cueIdx]!.endSec <= t) {
      cueIdx++;
    }
    const cue = cues[cueIdx];
    if (cue && t >= cue.startSec && t <= cue.endSec) {
      out[f] = cue.value;
    }
  }
  return out;
}

function readFirstString(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const k of keys) {
    if (typeof rec[k] === "string") return rec[k];
  }
  return null;
}

function readFirstNumber(rec: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const k of keys) {
    if (typeof rec[k] === "number") return rec[k];
  }
  return null;
}

function parseTranscriptWordItem(item: unknown): WordTimestamp | null {
  if (!isRecord(item)) return null;
  const text = readFirstString(item, ["word", "text"]);
  const start = readFirstNumber(item, ["start", "startSec"]);
  const end = readFirstNumber(item, ["end", "endSec"]);
  if (text === null || start === null || end === null) return null;
  return { word: text.trim(), startSec: start, endSec: end };
}

function loadTranscriptJsonWords(transcriptJsonPath: string): WordTimestamp[] {
  const parsed: unknown = JSON.parse(fs.readFileSync(transcriptJsonPath, "utf8"));
  const rawList =
    isRecord(parsed) && Array.isArray(parsed.words)
      ? parsed.words
      : Array.isArray(parsed)
        ? parsed
        : [];
  return rawList.map(parseTranscriptWordItem).filter((w): w is WordTimestamp => w !== null);
}

function parseWhisperToken(tok: unknown): WordTimestamp | null {
  if (!isRecord(tok) || !isRecord(tok.offsets)) return null;
  const text = typeof tok.text === "string" ? tok.text.trim() : "";
  const from = tok.offsets.from;
  const to = tok.offsets.to;
  if (!text || text.startsWith("[") || typeof from !== "number" || typeof to !== "number") {
    return null;
  }
  return { word: text, startSec: from / 1000, endSec: to / 1000 };
}

function extractSegmentTokens(seg: unknown): WordTimestamp[] {
  if (!isRecord(seg) || !Array.isArray(seg.tokens)) return [];
  return seg.tokens.map(parseWhisperToken).filter((w): w is WordTimestamp => w !== null);
}

function parseWhisperJsonWords(jsonFile: string): WordTimestamp[] {
  const parsed: unknown = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
  if (!isRecord(parsed) || !Array.isArray(parsed.transcription)) return [];
  return parsed.transcription.flatMap(extractSegmentTokens);
}

function resolveWhisperBin(): string | null {
  if (isBinaryOnPath("whisper-cli")) return "whisper-cli";
  return isBinaryOnPath("whisper-cpp") ? "whisper-cpp" : null;
}

function runWhisperCliWords(
  whisperBin: string,
  modelPath: string,
  mediaPath: string,
  ffmpegPath?: string,
): WordTimestamp[] {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-whisper-"));
  const wavPath = path.join(tmpDir, "audio.wav");
  const outPrefix = path.join(tmpDir, "out");
  try {
    if (!convertToMonoWav16k(mediaPath, wavPath, ffmpegPath)) return [];
    const res = spawnSync(whisperBin, ["-m", modelPath, "-f", wavPath, "-ojf", "-of", outPrefix], {
      stdio: "ignore",
    });
    const jsonFile = `${outPrefix}.json`;
    return res.status === 0 && fs.existsSync(jsonFile) ? parseWhisperJsonWords(jsonFile) : [];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Load word-level timestamps from an existing clipyk transcript JSON or run
 * `whisper-cli` (whisper.cpp) when installed and a GGML model path is provided.
 */
export function extractWordTimestamps(
  mediaPath: string,
  opts: { transcriptJsonPath?: string; whisperModelPath?: string; ffmpegPath?: string } = {},
): { words: WordTimestamp[]; source: "whisper-cli" | "transcript-json" | "none" } {
  if (opts.transcriptJsonPath && fs.existsSync(opts.transcriptJsonPath)) {
    const words = loadTranscriptJsonWords(opts.transcriptJsonPath);
    if (words.length > 0) return { words, source: "transcript-json" };
  }

  const whisperBin = resolveWhisperBin();
  if (!whisperBin || !opts.whisperModelPath || !fs.existsSync(opts.whisperModelPath)) {
    return { words: [], source: "none" };
  }

  const words = runWhisperCliWords(whisperBin, opts.whisperModelPath, mediaPath, opts.ffmpegPath);
  return { words, source: words.length > 0 ? "whisper-cli" : "none" };
}

export interface AnalyzeAudioOptions {
  fps?: number;
  sampleRate?: number;
  ffmpegPath?: string;
  transcriptJsonPath?: string;
  whisperModelPath?: string;
  disableRhubarb?: boolean;
}

/** Full audio-intelligence pass: FFT bands, beats, lip-sync, and word timestamps. */
export function analyzeAudioIntelligence(
  mediaPath: string,
  opts: AnalyzeAudioOptions = {},
): AudioIntelligenceResult {
  const fps = opts.fps ?? 30;
  const sampleRate = opts.sampleRate ?? 16000;
  const pcm = decodeAudioMonoPcm(mediaPath, sampleRate, opts.ffmpegPath);
  const bands = computeFftBandsFromPcm(pcm, sampleRate, fps);

  const rhubarbCues = opts.disableRhubarb ? null : runRhubarbLipSync(mediaPath, opts.ffmpegPath);
  const lipSync = rhubarbCues
    ? {
        mouthCues: rhubarbCues,
        frameMouths: rasterizeMouthCues(rhubarbCues, bands.length, fps),
        source: "rhubarb" as const,
      }
    : { ...classifyFormantMouths(bands, fps), source: "formant-fft" as const };

  const wordResult = extractWordTimestamps(mediaPath, {
    transcriptJsonPath: opts.transcriptJsonPath,
    whisperModelPath: opts.whisperModelPath,
    ffmpegPath: opts.ffmpegPath,
  });

  return {
    fps,
    sampleRate,
    durationSec: pcm.length / sampleRate,
    frames: bands.length,
    bands,
    frameMouths: lipSync.frameMouths,
    mouthCues: lipSync.mouthCues,
    words: wordResult.words,
    lipSyncSource: lipSync.source,
    whisperSource: wordResult.source,
  };
}
