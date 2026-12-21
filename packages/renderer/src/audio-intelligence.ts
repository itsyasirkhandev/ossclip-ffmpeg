import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveFfmpegBin } from "./ffmpeg-bin";

/** Standard Preston Blair / Rhubarb Lip Sync mouth shape codes. */
export type MouthShape = "X" | "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";

export interface AudioFrameBands {
  /** Normalized overall energy [0..1]. */
  rms: number;
  /** Sub-bass energy (20–60 Hz) [0..1]. */
  subBass: number;
  /** Bass energy (60–250 Hz) [0..1]. */
  bass: number;
  /** Mid-range vocal body (250–2000 Hz) [0..1]. */
  mid: number;
  /** Treble / sibilance / hi-hats (2000–8000 Hz) [0..1]. */
  treble: number;
  /** Positive spectral-flux onset impulse [0..1]. */
  beat: number;
  /** True when this frame crosses the adaptive beat/onset threshold. */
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
  /** One Preston Blair mouth shape per video frame. */
  frameMouths: MouthShape[];
  mouthCues: MouthCue[];
  words: WordTimestamp[];
  lipSyncSource: "rhubarb" | "formant-fft";
  whisperSource: "whisper-cli" | "transcript-json" | "none";
}

/**
 * In-place radix-2 Cooley-Tukey FFT on power-of-two real/imaginary buffers.
 * Pure TypeScript so `@clipyk/renderer` requires zero native FFT binaries.
 */
export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`fftRadix2 requires power-of-two length, received ${n}`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; (j & bit) !== 0; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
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

/** Compute per-frame FFT frequency bands + spectral-flux beat detection from mono PCM. */
export function computeFftBandsFromPcm(
  samples: Float32Array,
  sampleRate: number,
  fps: number,
  fftSize = 1024,
): AudioFrameBands[] {
  const samplesPerFrame = sampleRate / fps;
  const frameCount = Math.max(1, Math.ceil(samples.length / samplesPerFrame));
  const halfBins = fftSize / 2;
  const hzPerBin = sampleRate / fftSize;

  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const prevMag = new Float64Array(halfBins);

  const rawRms: number[] = [];
  const rawSub: number[] = [];
  const rawBass: number[] = [];
  const rawMid: number[] = [];
  const rawTreble: number[] = [];
  const rawFlux: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f + 0.5) * samplesPerFrame);
    const start = center - fftSize / 2;

    let sumSq = 0;
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const s = idx >= 0 && idx < samples.length ? samples[idx]! : 0;
      sumSq += s * s;
      re[i] = s * hann[i]!;
      im[i] = 0;
    }

    fftRadix2(re, im);

    let subAcc = 0;
    let subN = 0;
    let bassAcc = 0;
    let bassN = 0;
    let midAcc = 0;
    let midN = 0;
    let trebAcc = 0;
    let trebN = 0;
    let flux = 0;

    for (let b = 1; b < halfBins; b++) {
      const mag = Math.hypot(re[b]!, im[b]!) / fftSize;
      const diff = mag - prevMag[b]!;
      if (diff > 0) flux += diff;
      prevMag[b] = mag;

      const hz = b * hzPerBin;
      if (hz >= 20 && hz < 60) {
        subAcc += mag;
        subN++;
      } else if (hz >= 60 && hz < 250) {
        bassAcc += mag;
        bassN++;
      } else if (hz >= 250 && hz < 2000) {
        midAcc += mag;
        midN++;
      } else if (hz >= 2000 && hz <= 8000) {
        trebAcc += mag;
        trebN++;
      }
    }

    rawRms.push(Math.sqrt(sumSq / fftSize));
    rawSub.push(subN > 0 ? subAcc / subN : 0);
    rawBass.push(bassN > 0 ? bassAcc / bassN : 0);
    rawMid.push(midN > 0 ? midAcc / midN : 0);
    rawTreble.push(trebN > 0 ? trebAcc / trebN : 0);
    rawFlux.push(flux);
  }

  const p95 = (arr: readonly number[]): number => {
    const sorted = arr.toSorted((a, b) => a - b);
    return Math.max(
      1e-6,
      sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 1e-6,
    );
  };

  const normRms = p95(rawRms);
  const normSub = p95(rawSub);
  const normBass = p95(rawBass);
  const normMid = p95(rawMid);
  const normTreb = p95(rawTreble);
  const normFlux = p95(rawFlux);

  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const bands: AudioFrameBands[] = [];

  for (let f = 0; f < frameCount; f++) {
    // Local moving average flux for adaptive onset detection
    let localSum = 0;
    let localCount = 0;
    for (let k = Math.max(0, f - 6); k <= Math.min(frameCount - 1, f + 6); k++) {
      localSum += rawFlux[k]!;
      localCount++;
    }
    const localAvg = localSum / Math.max(1, localCount);
    const beatStrength = clamp((rawFlux[f]! - localAvg * 1.15) / (normFlux * 0.85));
    const bassNorm = clamp(rawBass[f]! / normBass);

    bands.push({
      rms: clamp(rawRms[f]! / normRms),
      subBass: clamp(rawSub[f]! / normSub),
      bass: bassNorm,
      mid: clamp(rawMid[f]! / normMid),
      treble: clamp(rawTreble[f]! / normTreb),
      beat: beatStrength,
      isBeat: beatStrength > 0.42 && bassNorm > 0.35,
    });
  }

  return bands;
}

function isBinaryOnPath(binary: string): boolean {
  const probe = spawnSync("which", [binary], { stdio: "ignore" });
  return probe.status === 0;
}

const VALID_MOUTHS = new Set<string>(["X", "A", "B", "C", "D", "E", "F", "G", "H"]);

function isMouthShape(value: unknown): value is MouthShape {
  return typeof value === "string" && VALID_MOUTHS.has(value);
}

/**
 * Run Rhubarb Lip Sync CLI if installed on PATH, returning exact Preston Blair
 * phoneme mouth cues. Returns `null` if `rhubarb` is not installed.
 */
export function runRhubarbLipSync(mediaPath: string, ffmpegPath?: string): MouthCue[] | null {
  if (!isBinaryOnPath("rhubarb")) return null;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-rhubarb-"));
  const wavPath = path.join(tmpDir, "speech.wav");
  try {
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
    if (conv.status !== 0) return null;

    const res = spawnSync("rhubarb", ["-f", "json", "-r", "phonetic", wavPath], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) return null;

    const parsed: unknown = JSON.parse(res.stdout);
    if (typeof parsed !== "object" || parsed === null || !("mouthCues" in parsed)) {
      return null;
    }
    const rawCues = parsed.mouthCues;
    if (!Array.isArray(rawCues)) return null;

    const cues: MouthCue[] = [];
    for (const item of rawCues) {
      if (
        typeof item === "object" &&
        item !== null &&
        "start" in item &&
        "end" in item &&
        "value" in item &&
        typeof item.start === "number" &&
        typeof item.end === "number" &&
        isMouthShape(item.value)
      ) {
        cues.push({ startSec: item.start, endSec: item.end, value: item.value });
      }
    }
    return cues.length > 0 ? cues : null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Deterministic spectral-formant Preston Blair mouth-shape classifier.
 * Used automatically whenever the external `rhubarb` binary is unavailable,
 * distinguishing silence (`X`), bilabial closures (`A`), narrow sibilants (`B`/`F`),
 * mid vowels (`C`/`E`), and wide open vowels (`D`).
 */
export function classifyFormantMouths(
  bands: readonly AudioFrameBands[],
  fps: number,
): {
  frameMouths: MouthShape[];
  mouthCues: MouthCue[];
} {
  const frameMouths: MouthShape[] = [];
  let prev: MouthShape = "X";

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i]!;
    let shape: MouthShape;

    if (b.rms < 0.11) {
      shape = "X";
    } else if (b.rms < 0.22 && b.mid < 0.25) {
      shape = "A";
    } else if (b.treble > b.mid * 1.15 && b.treble > 0.32) {
      // Bright sibilant / teeth (s, z, t, i)
      shape = "B";
    } else if (b.bass > b.mid * 1.15 && b.treble < 0.28) {
      // Rounded / pursed (oo, oh, w)
      shape = b.rms > 0.55 ? "E" : "F";
    } else if (b.rms > 0.62 && b.mid > 0.52) {
      // Wide open vowel (aa, ah)
      shape = "D";
    } else if (b.mid > 0.34) {
      shape = "C";
    } else {
      shape = "B";
    }

    // Light 1-frame debounce on rapid flickers so mouth shapes read cleanly
    if (i > 0 && i < bands.length - 1 && shape !== prev) {
      const nextRms = bands[i + 1]!.rms;
      if (shape === "X" && nextRms > 0.25) {
        shape = "A";
      }
    }
    frameMouths.push(shape);
    prev = shape;
  }

  const mouthCues: MouthCue[] = [];
  let runStart = 0;
  for (let i = 1; i <= frameMouths.length; i++) {
    if (i === frameMouths.length || frameMouths[i] !== frameMouths[runStart]) {
      mouthCues.push({
        startSec: Number((runStart / fps).toFixed(3)),
        endSec: Number((i / fps).toFixed(3)),
        value: frameMouths[runStart]!,
      });
      runStart = i;
    }
  }

  return { frameMouths, mouthCues };
}

/** Map Rhubarb time-ranged mouth cues onto per-frame Preston Blair shapes. */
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

/**
 * Load word-level timestamps from an existing clipyk transcript JSON or run
 * `whisper-cli` (whisper.cpp) when installed and a GGML model path is provided.
 */
export function extractWordTimestamps(
  mediaPath: string,
  opts: { transcriptJsonPath?: string; whisperModelPath?: string; ffmpegPath?: string } = {},
): { words: WordTimestamp[]; source: "whisper-cli" | "transcript-json" | "none" } {
  if (opts.transcriptJsonPath && fs.existsSync(opts.transcriptJsonPath)) {
    const parsed: unknown = JSON.parse(fs.readFileSync(opts.transcriptJsonPath, "utf8"));
    const rawWords =
      typeof parsed === "object" &&
      parsed !== null &&
      "words" in parsed &&
      Array.isArray(parsed.words)
        ? parsed.words
        : Array.isArray(parsed)
          ? parsed
          : [];
    const words: WordTimestamp[] = [];
    for (const item of rawWords) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      const text =
        typeof rec.word === "string" ? rec.word : typeof rec.text === "string" ? rec.text : null;
      const start =
        typeof rec.start === "number"
          ? rec.start
          : typeof rec.startSec === "number"
            ? rec.startSec
            : null;
      const end =
        typeof rec.end === "number" ? rec.end : typeof rec.endSec === "number" ? rec.endSec : null;
      if (text !== null && start !== null && end !== null) {
        words.push({ word: text.trim(), startSec: start, endSec: end });
      }
    }
    if (words.length > 0) return { words, source: "transcript-json" };
  }

  const whisperBin = isBinaryOnPath("whisper-cli")
    ? "whisper-cli"
    : isBinaryOnPath("whisper-cpp")
      ? "whisper-cpp"
      : null;

  if (!whisperBin || !opts.whisperModelPath || !fs.existsSync(opts.whisperModelPath)) {
    return { words: [], source: "none" };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-whisper-"));
  const wavPath = path.join(tmpDir, "audio.wav");
  const outPrefix = path.join(tmpDir, "out");
  try {
    const bin = resolveFfmpegBin(opts.ffmpegPath);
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
    if (conv.status !== 0) return { words: [], source: "none" };

    const res = spawnSync(
      whisperBin,
      ["-m", opts.whisperModelPath, "-f", wavPath, "-ojf", "-of", outPrefix],
      { stdio: "ignore" },
    );
    const jsonFile = `${outPrefix}.json`;
    if (res.status !== 0 || !fs.existsSync(jsonFile)) return { words: [], source: "none" };

    const parsed: unknown = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    const words: WordTimestamp[] = [];
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "transcription" in parsed &&
      Array.isArray(parsed.transcription)
    ) {
      for (const seg of parsed.transcription) {
        if (
          typeof seg !== "object" ||
          seg === null ||
          !("tokens" in seg) ||
          !Array.isArray(seg.tokens)
        ) {
          continue;
        }
        for (const tok of seg.tokens) {
          if (typeof tok !== "object" || tok === null) continue;
          const rec = tok as Record<string, unknown>;
          const text = typeof rec.text === "string" ? rec.text.trim() : "";
          const offsets = rec.offsets as Record<string, unknown> | undefined;
          if (
            text.length > 0 &&
            !text.startsWith("[") &&
            offsets &&
            typeof offsets.from === "number" &&
            typeof offsets.to === "number"
          ) {
            words.push({
              word: text,
              startSec: offsets.from / 1000,
              endSec: offsets.to / 1000,
            });
          }
        }
      }
    }
    return { words, source: words.length > 0 ? "whisper-cli" : "none" };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface AnalyzeAudioOptions {
  fps?: number;
  sampleRate?: number;
  ffmpegPath?: string;
  transcriptJsonPath?: string;
  whisperModelPath?: string;
  disableRhubarb?: boolean;
}

/**
 * Full audio-intelligence pass: FFT bands + beat/onset detection + Rhubarb/formant
 * Preston Blair lip-sync + optional Whisper.cpp/transcript word timestamps.
 */
export function analyzeAudioIntelligence(
  mediaPath: string,
  opts: AnalyzeAudioOptions = {},
): AudioIntelligenceResult {
  const fps = opts.fps ?? 30;
  const sampleRate = opts.sampleRate ?? 16000;
  const pcm = decodeAudioMonoPcm(mediaPath, sampleRate, opts.ffmpegPath);
  const durationSec = pcm.length / sampleRate;
  const bands = computeFftBandsFromPcm(pcm, sampleRate, fps);

  const rhubarbCues = opts.disableRhubarb ? null : runRhubarbLipSync(mediaPath, opts.ffmpegPath);
  let frameMouths: MouthShape[];
  let mouthCues: MouthCue[];
  let lipSyncSource: "rhubarb" | "formant-fft";

  if (rhubarbCues) {
    mouthCues = rhubarbCues;
    frameMouths = rasterizeMouthCues(rhubarbCues, bands.length, fps);
    lipSyncSource = "rhubarb";
  } else {
    const formant = classifyFormantMouths(bands, fps);
    frameMouths = formant.frameMouths;
    mouthCues = formant.mouthCues;
    lipSyncSource = "formant-fft";
  }

  const wordResult = extractWordTimestamps(mediaPath, {
    transcriptJsonPath: opts.transcriptJsonPath,
    whisperModelPath: opts.whisperModelPath,
    ffmpegPath: opts.ffmpegPath,
  });

  return {
    fps,
    sampleRate,
    durationSec,
    frames: bands.length,
    bands,
    frameMouths,
    mouthCues,
    words: wordResult.words,
    lipSyncSource,
    whisperSource: wordResult.source,
  };
}
