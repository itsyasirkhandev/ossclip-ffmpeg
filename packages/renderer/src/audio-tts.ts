import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { SKRSContext2D } from "@napi-rs/canvas";
import type { AudioFrameBands } from "./audio-intelligence";
import { encodeMonoWav16 } from "./motion-sfx";

// --- Audio Waveform & Spectrum Visualizers (@remotion/media-utils parity) ---

export interface WaveformOptions {
  /** Number of output samples across the window (default: 64). */
  readonly numberOfSamples?: number;
  /** Optional start time in seconds (default: 0). */
  readonly startSec?: number;
  /** Optional window duration in seconds (default: entire PCM buffer). */
  readonly windowSec?: number;
  /** Normalize peak to 1.0 (default: true). */
  readonly normalize?: boolean;
}

/**
 * Compute deterministic time-domain RMS waveform buckets in `[0, 1]` from mono PCM.
 */
export function visualizeAudioWaveform(
  pcm: Float32Array,
  sampleRate: number,
  opts: WaveformOptions = {},
): number[] {
  const count = Math.max(1, Math.round(opts.numberOfSamples ?? 64));
  if (pcm.length === 0) return Array.from({ length: count }, () => 0);

  const startIdx = Math.max(0, Math.floor((opts.startSec ?? 0) * sampleRate));
  const totalLen =
    opts.windowSec !== undefined
      ? Math.min(pcm.length - startIdx, Math.max(1, Math.floor(opts.windowSec * sampleRate)))
      : Math.max(1, pcm.length - startIdx);
  const bucketSize = Math.max(1, totalLen / count);
  const raw: number[] = [];
  let maxVal = 0;

  for (let i = 0; i < count; i += 1) {
    const s = startIdx + Math.floor(i * bucketSize);
    const e = Math.min(pcm.length, Math.max(s + 1, startIdx + Math.floor((i + 1) * bucketSize)));
    let sumSq = 0;
    for (let j = s; j < e; j += 1) {
      const v = pcm[j]!;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, e - s));
    raw.push(rms);
    if (rms > maxVal) maxVal = rms;
  }

  return opts.normalize !== false && maxVal > 1e-6 ? raw.map((v) => Math.min(1, v / maxVal)) : raw;
}

/**
 * Convert normalized `[0, 1]` waveform samples into a smooth quadratic-bezier SVG path.
 */
export function createSmoothSvgPath(
  samples: readonly number[],
  width: number,
  height: number,
  baseline: "bottom" | "center" = "center",
): string {
  if (samples.length === 0) return "";
  const stepX = samples.length > 1 ? width / (samples.length - 1) : 0;
  const pts = samples.map((val, i) => {
    const clamped = Math.max(0, Math.min(1, val));
    const y =
      baseline === "bottom" ? height - clamped * height : height / 2 - clamped * (height / 2);
    return { x: i * stepX, y };
  });

  const parts = [`M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const mx = (curr.x + next.x) / 2;
    const my = (curr.y + next.y) / 2;
    parts.push(`Q ${curr.x.toFixed(2)} ${curr.y.toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`);
  }
  const last = pts[pts.length - 1]!;
  parts.push(`L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`);
  return parts.join(" ");
}

/**
 * Expand `AudioFrameBands` into `barCount` smooth audio-reactive bar heights in `[0, 1]`.
 */
export function visualizeAudioBars(
  bands: AudioFrameBands,
  barCount = 24,
  opts: { readonly minHeight?: number; readonly mirror?: boolean } = {},
): number[] {
  const n = Math.max(4, Math.round(barCount));
  const minH = Math.max(0, Math.min(0.5, opts.minHeight ?? 0.06));
  const anchors = [bands.subBass, bands.bass, bands.mid, bands.treble, bands.rms];
  const bars: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const pos = opts.mirror ? Math.abs((i / (n - 1)) * 2 - 1) : i / (n - 1);
    const scaled = pos * (anchors.length - 1);
    const lo = Math.floor(scaled);
    const hi = Math.min(anchors.length - 1, lo + 1);
    const frac = scaled - lo;
    const val = anchors[lo]! * (1 - frac) + anchors[hi]! * frac + (bands.isBeat ? 0.14 : 0);
    bars.push(Math.max(minH, Math.min(1, val)));
  }
  return bars;
}

export interface DrawAudioSpectrumOptions {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly barCount?: number;
  readonly color?: string;
  readonly gapPx?: number;
  readonly radiusPx?: number;
  readonly style?: "bars" | "mirror" | "radial";
}

function drawRadialSpectrum(
  ctx: SKRSContext2D,
  bars: readonly number[],
  opts: DrawAudioSpectrumOptions,
): void {
  const cx = opts.x + opts.width / 2;
  const cy = opts.y + opts.height / 2;
  const baseR = Math.min(opts.width, opts.height) * 0.28;
  const maxLen = Math.min(opts.width, opts.height) * 0.2;
  ctx.strokeStyle = opts.color ?? "#38bdf8";
  ctx.lineWidth = Math.max(2, (Math.PI * 2 * baseR) / (bars.length * 2.2));
  ctx.lineCap = "round";
  for (let i = 0; i < bars.length; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / bars.length;
    const len = bars[i]! * maxLen;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * baseR, cy + Math.sin(a) * baseR);
    ctx.lineTo(cx + Math.cos(a) * (baseR + len), cy + Math.sin(a) * (baseR + len));
    ctx.stroke();
  }
}

/** Draw an audio-reactive spectrum visualizer directly onto Skia Canvas 2D. */
export function drawAudioSpectrum(
  ctx: SKRSContext2D,
  bands: AudioFrameBands,
  opts: DrawAudioSpectrumOptions,
): void {
  const barCount = Math.max(4, Math.round(opts.barCount ?? 24));
  const style = opts.style ?? "bars";
  const bars = visualizeAudioBars(bands, barCount, { mirror: style === "mirror" });
  ctx.save();
  ctx.fillStyle = opts.color ?? "#38bdf8";

  if (style === "radial") {
    drawRadialSpectrum(ctx, bars, opts);
    ctx.restore();
    return;
  }

  const gap = opts.gapPx ?? 4;
  const barW = Math.max(2, (opts.width - gap * (barCount - 1)) / barCount);
  const radius = Math.min(opts.radiusPx ?? barW / 2, barW / 2);
  for (let i = 0; i < bars.length; i += 1) {
    const h = Math.max(2, bars[i]! * opts.height);
    const bx = opts.x + i * (barW + gap);
    const by = style === "mirror" ? opts.y + (opts.height - h) / 2 : opts.y + opts.height - h;
    ctx.beginPath();
    ctx.roundRect(bx, by, barW, h, radius);
    ctx.fill();
  }
  ctx.restore();
}

// --- Pluggable Text-to-Speech (TTS) Engine ---

export type TtsProvider = "auto" | "local" | "openai" | "elevenlabs" | "synthetic";

export interface SynthesizeSpeechOptions {
  readonly text: string;
  readonly outputPath: string;
  readonly provider?: TtsProvider;
  readonly voice?: string;
  readonly model?: string;
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly sampleRate?: number;
}

export interface SynthesizeSpeechResult {
  readonly outputPath: string;
  readonly providerUsed: Exclude<TtsProvider, "auto">;
  readonly durationSec: number;
}

function commandExists(cmd: string): boolean {
  const res = spawnSync(process.platform === "win32" ? "where" : "which", [cmd], {
    stdio: "ignore",
  });
  return res.status === 0;
}

function estimateSpeechDuration(text: string): number {
  return Math.max(0.5, text.split(/\s+/).filter(Boolean).length * 0.35);
}

/** Generate a deterministic offline speech-cadence WAV for tests and air-gapped previews. */
function synthesizeOfflineCadenceWav(
  text: string,
  sampleRate: number,
): { readonly wav: Buffer; readonly durationSec: number } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const durationSec = Math.max(0.4, Math.min(30, words.length * 0.32));
  const totalSamples = Math.round(durationSec * sampleRate);
  const pcm = new Float32Array(totalSamples);
  const wordSpan = totalSamples / Math.max(1, words.length);

  for (let w = 0; w < words.length; w += 1) {
    const word = words[w]!;
    const start = Math.floor(w * wordSpan);
    const end = Math.min(totalSamples, Math.floor((w + 0.82) * wordSpan));
    const baseFreq = 135 + ((word.charCodeAt(0) || 65) % 45) * 2.5;
    for (let i = start; i < end; i += 1) {
      const env = Math.sin((Math.PI * (i - start)) / Math.max(1, end - start)) * 0.35;
      const t = i / sampleRate;
      pcm[i] =
        env *
        (0.65 * Math.sin(2 * Math.PI * baseFreq * t) +
          0.25 * Math.sin(2 * Math.PI * baseFreq * 2 * t) +
          0.1 * Math.sin(2 * Math.PI * baseFreq * 3 * t));
    }
  }
  return { wav: encodeMonoWav16(pcm, sampleRate), durationSec };
}

interface LocalTtsCandidate {
  readonly bin: string;
  readonly darwinOnly?: boolean;
  readonly buildArgs: (text: string, outPath: string, voice?: string) => string[];
}

const LOCAL_TTS_CANDIDATES: readonly LocalTtsCandidate[] = [
  {
    bin: "kokoro-tts",
    buildArgs: (text, out, voice) => [
      "--text",
      text,
      "--output",
      out,
      ...(voice ? ["--voice", voice] : []),
    ],
  },
  {
    bin: "espeak-ng",
    buildArgs: (text, out, voice) => ["-w", out, ...(voice ? ["-v", voice] : []), text],
  },
  {
    bin: "say",
    darwinOnly: true,
    buildArgs: (text, out, voice) => [
      "-o",
      out,
      "--data-format=LEI16@24000",
      ...(voice ? ["-v", voice] : []),
      text,
    ],
  },
];

function tryLocalTtsCli(text: string, resolvedOut: string, voice?: string): boolean {
  for (const candidate of LOCAL_TTS_CANDIDATES) {
    if (candidate.darwinOnly && process.platform !== "darwin") continue;
    if (!commandExists(candidate.bin)) continue;
    const res = spawnSync(candidate.bin, candidate.buildArgs(text, resolvedOut, voice), {
      stdio: "pipe",
    });
    if (res.status === 0) return true;
  }
  return false;
}

async function fetchTtsAudioToFile(
  url: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
  resolvedOut: string,
  label: string,
): Promise<void> {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`${label} TTS failed (${resp.status}): ${await resp.text()}`);
  await writeFile(resolvedOut, new Uint8Array(await resp.arrayBuffer()));
}

async function synthesizeViaOpenAi(
  opts: SynthesizeSpeechOptions,
  text: string,
  resolvedOut: string,
): Promise<SynthesizeSpeechResult> {
  const apiKey = opts.apiKey ?? process.env["OPENAI_API_KEY"];
  if (!apiKey) throw new Error("OpenAI TTS requires apiKey or OPENAI_API_KEY");
  const baseUrl = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
  await fetchTtsAudioToFile(
    `${baseUrl}/audio/speech`,
    { Authorization: `Bearer ${apiKey}` },
    {
      model: opts.model ?? "gpt-4o-mini-tts",
      voice: opts.voice ?? "alloy",
      input: text,
      response_format: resolvedOut.endsWith(".mp3") ? "mp3" : "wav",
    },
    resolvedOut,
    "OpenAI",
  );
  return {
    outputPath: resolvedOut,
    providerUsed: "openai",
    durationSec: estimateSpeechDuration(text),
  };
}

async function synthesizeViaElevenLabs(
  opts: SynthesizeSpeechOptions,
  text: string,
  resolvedOut: string,
): Promise<SynthesizeSpeechResult> {
  const apiKey = opts.apiKey ?? process.env["ELEVENLABS_API_KEY"];
  if (!apiKey) throw new Error("ElevenLabs TTS requires apiKey or ELEVENLABS_API_KEY");
  const voiceId = opts.voice ?? "21m00Tcm4TlvDq8ikWAM";
  await fetchTtsAudioToFile(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
    { "xi-api-key": apiKey },
    { text, model_id: opts.model ?? "eleven_multilingual_v2" },
    resolvedOut,
    "ElevenLabs",
  );
  return {
    outputPath: resolvedOut,
    providerUsed: "elevenlabs",
    durationSec: estimateSpeechDuration(text),
  };
}

/**
 * Synthesize narration audio via local CLI (`kokoro-tts` / `espeak-ng` / macOS `say`),
 * OpenAI-compatible TTS API, ElevenLabs API, or deterministic `"synthetic"` offline cadence.
 */
function resolveTtsProvider(
  opts: SynthesizeSpeechOptions,
): Exclude<TtsProvider, "auto"> | "auto-local" {
  const p = opts.provider ?? "auto";
  if (p !== "auto") return p;
  if (opts.apiKey || process.env["OPENAI_API_KEY"]) return "openai";
  if (process.env["ELEVENLABS_API_KEY"]) return "elevenlabs";
  return "auto-local";
}

export async function synthesizeSpeech(
  opts: SynthesizeSpeechOptions,
): Promise<SynthesizeSpeechResult> {
  const text = opts.text.trim();
  if (!text) throw new Error("TTS text must not be empty");
  const resolvedOut = resolve(opts.outputPath);
  await mkdir(dirname(resolvedOut), { recursive: true });
  const target = resolveTtsProvider(opts);

  if (target === "openai") return synthesizeViaOpenAi(opts, text, resolvedOut);
  if (target === "elevenlabs") return synthesizeViaElevenLabs(opts, text, resolvedOut);
  if (target === "local" || target === "auto-local") {
    if (tryLocalTtsCli(text, resolvedOut, opts.voice)) {
      return {
        outputPath: resolvedOut,
        providerUsed: "local",
        durationSec: estimateSpeechDuration(text),
      };
    }
    if (target === "local") {
      throw new Error(
        "No local TTS engine found (install kokoro-tts or espeak-ng, or use --provider openai|elevenlabs|synthetic)",
      );
    }
  }
  const { wav, durationSec } = synthesizeOfflineCadenceWav(text, opts.sampleRate ?? 24000);
  await writeFile(resolvedOut, wav);
  return { outputPath: resolvedOut, providerUsed: "synthetic", durationSec };
}
