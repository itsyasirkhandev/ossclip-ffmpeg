import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { run } from "../exec";
import type { IngestTools } from "../ingest";
import { TranscriptSchema, type Transcript, type Word } from "../schema";
import { normalizeWords } from "./provider";

/** 10-minute default chunks (~2.4 MB at 32 kbps opus, well under Groq's 25 MB cap). */
const DEFAULT_CHUNK_DURATION_SEC = 600;

export interface AudioChunkPlan {
  index: number;
  startSec: number;
  durationSec: number;
}

export interface EncodedAudioChunk extends AudioChunkPlan {
  path: string;
}

export interface SplitAudioIntoOpusChunksOptions {
  audioPath: string;
  outDir: string;
  tools?: Partial<IngestTools>;
  chunkDurationSec?: number;
  totalDurationSec?: number;
}

/** Seconds formatted cleanly for ffmpeg CLI args without float noise. */
const secArg = (sec: number): string => String(Number(sec.toFixed(3)));

/**
 * Pure: partition a recording of `totalDurationSec` into contiguous chunks of
 * at most `chunkDurationSec` seconds with exact end coverage.
 */
export function planAudioChunks(
  totalDurationSec: number,
  chunkDurationSec: number = DEFAULT_CHUNK_DURATION_SEC,
): AudioChunkPlan[] {
  if (!Number.isFinite(chunkDurationSec) || chunkDurationSec <= 0) {
    throw new RangeError(
      `chunkDurationSec must be a positive finite number, got ${chunkDurationSec}`,
    );
  }
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return [];
  }
  const chunks: AudioChunkPlan[] = [];
  let index = 0;
  while (true) {
    const startSec = index * chunkDurationSec;
    if (startSec >= totalDurationSec) break;
    const durationSec = Math.min(chunkDurationSec, totalDurationSec - startSec);
    chunks.push({ index, startSec, durationSec });
    index += 1;
  }
  return chunks;
}

/**
 * Shift each chunk's word timestamps by its `startSec` offset, preserve the
 * detected language, and enforce monotonic word ordering across seams.
 */
export function mergeChunkTranscripts(
  chunks: ReadonlyArray<{ startSec: number; transcript: Transcript }>,
): Transcript {
  const ordered = [...chunks].toSorted((a, b) => a.startSec - b.startSec);
  const language =
    ordered.find((chunk) => chunk.transcript.language.trim().length > 0)?.transcript.language ??
    "en";
  const shifted: Word[] = [];
  for (const { startSec, transcript } of ordered) {
    for (const w of transcript.words) {
      shifted.push({
        text: w.text,
        start: Math.max(0, w.start + startSec),
        end: Math.max(0, w.end + startSec),
        ...(w.conf !== undefined ? { conf: w.conf } : {}),
      });
    }
  }
  return TranscriptSchema.parse({
    language,
    words: normalizeWords(shifted),
  });
}

async function probeAudioDurationSec(ffprobePath: string, audioPath: string): Promise<number> {
  const { stdout } = await run(ffprobePath, [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    audioPath,
  ]);
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`could not determine audio duration of ${audioPath}`);
  }
  return duration;
}

function opusChunkArgs(audioPath: string, outPath: string, chunk: AudioChunkPlan): string[] {
  return [
    "-y",
    "-ss",
    secArg(chunk.startSec),
    "-i",
    audioPath,
    "-t",
    secArg(chunk.durationSec),
    "-vn",
    "-c:a",
    "libopus",
    "-b:a",
    "32k",
    "-ar",
    "16000",
    "-ac",
    "1",
    outPath,
  ];
}

/**
 * Split an audio file into sequential 32 kbps mono 16 kHz Opus chunks so each
 * upload stays comfortably under Groq's per-file upload cap.
 */
export async function splitAudioIntoOpusChunks(
  opts: SplitAudioIntoOpusChunksOptions,
): Promise<EncodedAudioChunk[]> {
  const ffmpegPath = opts.tools?.ffmpegPath ?? "ffmpeg";
  const ffprobePath = opts.tools?.ffprobePath ?? "ffprobe";
  const totalDurationSec =
    opts.totalDurationSec ?? (await probeAudioDurationSec(ffprobePath, opts.audioPath));
  const plan = planAudioChunks(totalDurationSec, opts.chunkDurationSec);
  if (plan.length === 0) {
    throw new Error(
      `cannot split audio with non-positive duration (${totalDurationSec}s): ${opts.audioPath}`,
    );
  }
  await mkdir(opts.outDir, { recursive: true });
  const encoded: EncodedAudioChunk[] = [];
  for (const chunk of plan) {
    const outPath = join(opts.outDir, `chunk-${String(chunk.index).padStart(3, "0")}.ogg`);
    await run(ffmpegPath, opusChunkArgs(opts.audioPath, outPath, chunk));
    encoded.push({ ...chunk, path: outPath });
  }
  return encoded;
}
