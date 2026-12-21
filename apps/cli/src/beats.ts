import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { detectBeatOnsets, snapSceneEntrancesToBeats, type BeatAnalysisResult } from "@clipyk/core";

const PCM_SAMPLE_RATE = 16000;

function extractMonoPcmFloat32(mediaPath: string): Float32Array {
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      mediaPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(PCM_SAMPLE_RATE),
      "-f",
      "f32le",
      "pipe:1",
    ],
    { maxBuffer: 128 * 1024 * 1024 },
  );
  if (res.status !== 0 || !res.stdout || res.stdout.length < 4) {
    return new Float32Array(0);
  }
  const alignedBytes = res.stdout.length - (res.stdout.length % 4);
  const copy = new Uint8Array(alignedBytes);
  copy.set(res.stdout.subarray(0, alignedBytes));
  return new Float32Array(copy.buffer);
}

export function runBeatsCommand(
  mediaPath: string,
  opts: { out?: string; snapScenes?: string; maxDelta?: number; json?: boolean },
): BeatAnalysisResult {
  const samples = extractMonoPcmFloat32(mediaPath);
  const result = detectBeatOnsets(samples, PCM_SAMPLE_RATE);

  if (opts.out) {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(opts.out, JSON.stringify(result, null, 2));
  }
  if (opts.snapScenes) {
    const raw = JSON.parse(readFileSync(opts.snapScenes, "utf8")) as Array<{
      startSec: number;
      endSec: number;
    }>;
    const snapped = snapSceneEntrancesToBeats(
      raw,
      result.beats.map((b) => b.timeSec),
      opts.maxDelta ?? 0.25,
    );
    writeFileSync(opts.snapScenes, JSON.stringify(snapped, null, 2));
  }
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `✓ beats · ${result.bpm} BPM (confidence ${result.confidence}) · ${result.beats.length} beat onsets`,
    );
  }
  return result;
}
