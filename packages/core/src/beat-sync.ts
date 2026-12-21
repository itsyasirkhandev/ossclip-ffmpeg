export interface BeatDetectOptions {
  hopSamples?: number;
  minBpm?: number;
  maxBpm?: number;
  sensitivity?: number;
}

export interface BeatMarker {
  timeSec: number;
  strength: number;
}

export interface BeatAnalysisResult {
  bpm: number;
  confidence: number;
  durationSec: number;
  beats: BeatMarker[];
}

export function computeEnergyEnvelope(
  samples: Float32Array,
  sampleRate: number,
  hopSamples = 512,
): number[] {
  if (samples.length === 0 || sampleRate <= 0 || hopSamples <= 0) return [];
  const frames = Math.floor(samples.length / hopSamples);
  const envelope: number[] = [];
  for (let f = 0; f < frames; f++) {
    const start = f * hopSamples;
    let sumSq = 0;
    for (let i = 0; i < hopSamples; i++) {
      const s = samples[start + i] ?? 0;
      sumSq += s * s;
    }
    envelope.push(Math.sqrt(sumSq / hopSamples));
  }
  return envelope;
}

function computeOnsetFlux(envelope: readonly number[]): number[] {
  const flux: number[] = [0];
  for (let i = 1; i < envelope.length; i++) {
    flux.push(Math.max(0, envelope[i]! - envelope[i - 1]!));
  }
  return flux;
}

function pickOnsetPeaks(
  flux: readonly number[],
  hopSec: number,
  sensitivity: number,
): BeatMarker[] {
  if (flux.length < 3) return [];
  const mean = flux.reduce((a, b) => a + b, 0) / flux.length;
  const maxVal = Math.max(...flux, 1e-6);
  const threshold = mean * sensitivity;
  const minGapFrames = Math.max(1, Math.round(0.2 / hopSec));
  const beats: BeatMarker[] = [];
  let lastIdx = -minGapFrames;

  for (let i = 1; i < flux.length - 1; i++) {
    const cur = flux[i]!;
    if (cur <= threshold) continue;
    if (cur < flux[i - 1]! || cur < flux[i + 1]!) continue;
    if (i - lastIdx < minGapFrames) continue;
    beats.push({
      timeSec: Number((i * hopSec).toFixed(3)),
      strength: Number((cur / maxVal).toFixed(3)),
    });
    lastIdx = i;
  }
  return beats;
}

function estimateBpmFromFlux(
  flux: readonly number[],
  hopSec: number,
  minBpm: number,
  maxBpm: number,
): { bpm: number; confidence: number } {
  const minLag = Math.max(1, Math.floor(60 / (maxBpm * hopSec)));
  const maxLag = Math.min(flux.length - 1, Math.ceil(60 / (minBpm * hopSec)));
  if (maxLag <= minLag) return { bpm: 120, confidence: 0 };

  let bestLag = minLag;
  let bestScore = -1;
  let sumScore = 0;
  let count = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    const limit = flux.length - lag;
    for (let i = 0; i < limit; i++) {
      dot += flux[i]! * flux[i + lag]!;
    }
    const avg = limit > 0 ? dot / limit : 0;
    sumScore += avg;
    count++;
    if (avg > bestScore) {
      bestScore = avg;
      bestLag = lag;
    }
  }
  const meanScore = count > 0 ? sumScore / count : 0;
  const confidence =
    bestScore > 0 ? Math.min(1, Number((bestScore / (meanScore * 3 + 1e-9)).toFixed(3))) : 0;
  const bpm = Number((60 / (bestLag * hopSec)).toFixed(1));
  return { bpm, confidence };
}

export function detectBeatOnsets(
  samples: Float32Array,
  sampleRate: number,
  opts: BeatDetectOptions = {},
): BeatAnalysisResult {
  const hopSamples = opts.hopSamples ?? 512;
  const minBpm = opts.minBpm ?? 65;
  const maxBpm = opts.maxBpm ?? 180;
  const sensitivity = opts.sensitivity ?? 1.8;
  const durationSec = sampleRate > 0 ? Number((samples.length / sampleRate).toFixed(3)) : 0;
  const envelope = computeEnergyEnvelope(samples, sampleRate, hopSamples);
  if (envelope.length === 0) {
    return { bpm: 0, confidence: 0, durationSec, beats: [] };
  }
  const hopSec = hopSamples / sampleRate;
  const flux = computeOnsetFlux(envelope);
  const beats = pickOnsetPeaks(flux, hopSec, sensitivity);
  const { bpm, confidence } = estimateBpmFromFlux(flux, hopSec, minBpm, maxBpm);
  return { bpm, confidence, durationSec, beats };
}

export function snapTimestampToBeat(
  sec: number,
  beats: readonly number[],
  maxDeltaSec = 0.25,
): number {
  let best = sec;
  let bestDist = maxDeltaSec + 1e-9;
  for (const b of beats) {
    const dist = Math.abs(b - sec);
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }
  return Number(best.toFixed(3));
}

export function snapSceneEntrancesToBeats<T extends { startSec: number; endSec: number }>(
  cues: readonly T[],
  beats: readonly number[],
  maxDeltaSec = 0.25,
): T[] {
  return cues.map((cue) => {
    const snapped = snapTimestampToBeat(cue.startSec, beats, maxDeltaSec);
    if (snapped >= cue.endSec - 0.1) return cue;
    return { ...cue, startSec: snapped };
  });
}
