import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { estimateAudioOffsetMs, syncVideoWithAudio } from "./audio-sync";
import { run } from "./exec";

const SAMPLE_RATE = 8000;

/**
 * Deterministic multi-tone + swept chirp signal with a windowed burst so the
 * autocorrelation has a sharp, unambiguous main peak.
 */
function makeSyntheticSignal(durationSec: number, sampleRate: number): Float32Array {
  const length = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envelope = Math.sin((Math.PI * i) / length);
    const chirp = Math.sin(2 * Math.PI * (220 * t + 320 * t * t));
    const multiTone =
      0.5 * Math.sin(2 * Math.PI * 440 * t) +
      0.35 * Math.sin(2 * Math.PI * 880 * t) +
      0.25 * Math.sin(2 * Math.PI * 1320 * t);
    out[i] = envelope * (0.6 * chirp + 0.4 * multiTone);
  }
  return out;
}

/**
 * Create a `(ref, target)` pair where `target` must be shifted by `offsetMs`
 * to align with `ref`:
 * - Positive `offsetMs`: event occurs later in `ref` than in `target` (target needs `adelay`).
 * - Negative `offsetMs`: event occurs earlier in `ref` than in `target` (target needs `-ss`).
 */
function makeShiftedPair(
  base: Float32Array,
  offsetMs: number,
  sampleRate: number,
): { ref: Float32Array; target: Float32Array } {
  const shiftSamples = Math.round((offsetMs / 1000) * sampleRate);
  const pad = Math.abs(shiftSamples) + Math.floor(0.5 * sampleRate);
  const totalLen = base.length + 2 * pad;
  const ref = new Float32Array(totalLen);
  const target = new Float32Array(totalLen);

  const targetStart = pad;
  const refStart = pad + shiftSamples;

  ref.set(base, refStart);
  target.set(base, targetStart);
  return { ref, target };
}

function hasFfmpeg(): boolean {
  const res = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return res.status === 0;
}

describe("estimateAudioOffsetMs", () => {
  const base = makeSyntheticSignal(2.0, SAMPLE_RATE);

  it("estimates a +250 ms offset within 5 ms with high confidence", () => {
    const { ref, target } = makeShiftedPair(base, 250, SAMPLE_RATE);
    const result = estimateAudioOffsetMs(ref, target, SAMPLE_RATE, 2);
    expect(Math.abs(result.offsetMs - 250)).toBeLessThan(5);
    expect(result.confidence).toBeGreaterThan(0.8);
  });

  it("estimates a -180 ms offset within 5 ms with high confidence", () => {
    const { ref, target } = makeShiftedPair(base, -180, SAMPLE_RATE);
    const result = estimateAudioOffsetMs(ref, target, SAMPLE_RATE, 2);
    expect(Math.abs(result.offsetMs - -180)).toBeLessThan(5);
    expect(result.confidence).toBeGreaterThan(0.8);
  });

  it("estimates a 0 ms offset within 5 ms with high confidence", () => {
    const { ref, target } = makeShiftedPair(base, 0, SAMPLE_RATE);
    const result = estimateAudioOffsetMs(ref, target, SAMPLE_RATE, 2);
    expect(Math.abs(result.offsetMs)).toBeLessThan(5);
    expect(result.confidence).toBeGreaterThan(0.8);
  });

  it("returns zero offset and zero confidence for silent or empty inputs", () => {
    const empty = estimateAudioOffsetMs(new Float32Array(0), base, SAMPLE_RATE);
    expect(empty).toEqual({ offsetMs: 0, confidence: 0 });

    const silent = estimateAudioOffsetMs(new Float32Array(1024), base, SAMPLE_RATE);
    expect(silent).toEqual({ offsetMs: 0, confidence: 0 });
  });
});

describe("syncVideoWithAudio", () => {
  it.runIf(hasFfmpeg())(
    "estimates offset in dryRun mode on a real ffmpeg-generated video/audio pair",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "ossclip-audio-sync-test-"));
      try {
        const videoPath = join(dir, "video.mp4");
        const audioPath = join(dir, "external.wav");
        const outPath = join(dir, "synced.mp4");

        // Video has a 2-second swept chirp delayed by 200 ms relative to external audio.
        await run("ffmpeg", [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=black:s=160x120:r=15:d=2.5",
          "-f",
          "lavfi",
          "-i",
          "aevalsrc=sin(2*PI*(300*t+250*t*t)):s=16000:d=2.0",
          "-af",
          "adelay=200:all=1,apad=pad_dur=0.5",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-shortest",
          videoPath,
        ]);

        await run("ffmpeg", [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "aevalsrc=sin(2*PI*(300*t+250*t*t)):s=16000:d=2.0",
          "-af",
          "apad=pad_dur=0.5",
          "-t",
          "2.5",
          "-c:a",
          "pcm_s16le",
          audioPath,
        ]);

        const result = await syncVideoWithAudio(
          { ffmpegPath: "ffmpeg" },
          { videoPath, audioPath, outPath, maxOffsetSec: 2, dryRun: true },
        );

        expect(result.dryRun).toBe(true);
        expect(result.outPath).toBe(outPath);
        expect(Math.abs(result.offsetMs - 200)).toBeLessThan(15);
        expect(result.confidence).toBeGreaterThan(0.7);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
