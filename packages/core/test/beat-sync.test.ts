import { describe, expect, it } from "vite-plus/test";
import {
  computeEnergyEnvelope,
  detectBeatOnsets,
  snapSceneEntrancesToBeats,
  snapTimestampToBeat,
} from "../src/beat-sync";

describe("beat-sync audio analysis", () => {
  it("detects synthetic 120 BPM pulse train and snaps timestamps to nearest beat", () => {
    const sampleRate = 16000;
    const durationSec = 4;
    const samples = new Float32Array(sampleRate * durationSec);
    // 120 BPM = beat every 0.5s at 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5
    for (let beat = 1; beat <= 7; beat++) {
      const center = Math.round(beat * 0.5 * sampleRate);
      for (let i = 0; i < 600 && center + i < samples.length; i++) {
        samples[center + i] = Math.exp(-i / 180) * Math.sin((2 * Math.PI * 120 * i) / sampleRate);
      }
    }

    const env = computeEnergyEnvelope(samples, sampleRate, 256);
    expect(env.length).toBeGreaterThan(100);

    const res = detectBeatOnsets(samples, sampleRate, { hopSamples: 256 });
    expect(res.bpm).toBeGreaterThanOrEqual(112);
    expect(res.bpm).toBeLessThanOrEqual(128);
    expect(res.beats.length).toBeGreaterThanOrEqual(5);

    const beatTimes = res.beats.map((b) => b.timeSec);
    const snapped = snapTimestampToBeat(1.06, beatTimes, 0.15);
    expect(Math.abs(snapped - 1.0)).toBeLessThan(0.06);

    const cues = snapSceneEntrancesToBeats([{ startSec: 1.06, endSec: 2.5 }], beatTimes, 0.15);
    expect(cues[0]!.startSec).toBe(snapped);
  });

  it("handles empty audio buffers gracefully", () => {
    const res = detectBeatOnsets(new Float32Array(0), 16000);
    expect(res).toEqual({ bpm: 0, confidence: 0, durationSec: 0, beats: [] });
  });
});
