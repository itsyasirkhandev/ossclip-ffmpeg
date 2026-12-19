import type { MotionSfxCue } from "@ossclip/core";

const DEFAULT_SAMPLE_RATE = 48_000;

function seededNoise(seed: number): () => number {
  let state = seed | 0 || 42;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

function addSample(buf: Float32Array, index: number, value: number): void {
  if (index >= 0 && index < buf.length) {
    buf[index] = (buf[index] ?? 0) + value;
  }
}

function synthBoom(buf: Float32Array, cue: MotionSfxCue, sr: number, noise: () => number): void {
  const startFreq = cue.freq ?? 62;
  const len = cue.len ?? 1.4;
  const startIdx = Math.floor(cue.at * sr);
  const count = Math.floor(len * sr);
  let phase = 0;

  for (let i = 0; i < count; i += 1) {
    const t = i / sr;
    const freq = startFreq * Math.exp(-t * 2.2) + 28;
    phase += (2 * Math.PI * freq) / sr;
    const env = Math.exp(-t * 3.1);
    const click = t < 0.012 ? noise() * (1 - t / 0.012) * 0.45 : 0;
    addSample(buf, startIdx + i, (Math.sin(phase) * env + click) * 0.85 * cue.gain);
  }
}

function synthHit(buf: Float32Array, cue: MotionSfxCue, sr: number, noise: () => number): void {
  const len = cue.len ?? 0.35;
  const startIdx = Math.floor(cue.at * sr);
  const count = Math.floor(len * sr);
  let phase = 0;

  for (let i = 0; i < count; i += 1) {
    const t = i / sr;
    phase += (2 * Math.PI * (140 * Math.exp(-t * 16) + 45)) / sr;
    const thump = Math.sin(phase) * Math.exp(-t * 12);
    const bright = noise() * Math.exp(-t * 20) * 0.5;
    addSample(buf, startIdx + i, (thump + bright) * 0.75 * cue.gain);
  }
}

function synthTick(buf: Float32Array, at: number, len: number, gain: number, sr: number): void {
  const startIdx = Math.floor(at * sr);
  const count = Math.max(1, Math.floor(len * sr));
  for (let i = 0; i < count; i += 1) {
    const t = i / sr;
    const env = Math.exp(-t * 160);
    addSample(buf, startIdx + i, Math.sin(2 * Math.PI * 1900 * t) * env * 0.45 * gain);
  }
}

function synthPluck(buf: Float32Array, cue: MotionSfxCue, sr: number): void {
  const freq = cue.freq ?? 880;
  const len = cue.len ?? 0.9;
  const startIdx = Math.floor(cue.at * sr);
  const count = Math.floor(len * sr);
  for (let i = 0; i < count; i += 1) {
    const t = i / sr;
    const env = Math.exp(-t * 5.2);
    const wave =
      Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.25;
    addSample(buf, startIdx + i, wave * env * 0.5 * cue.gain);
  }
}

function synthWhoosh(buf: Float32Array, cue: MotionSfxCue, sr: number, noise: () => number): void {
  const len = cue.len ?? 0.6;
  const reverse = (cue.freq ?? 1) < 0;
  const startIdx = Math.floor(cue.at * sr);
  const count = Math.floor(len * sr);
  let lp = 0;
  for (let i = 0; i < count; i += 1) {
    const rawU = i / Math.max(1, count - 1);
    const u = reverse ? 1 - rawU : rawU;
    const env = Math.sin(Math.PI * rawU) * Math.sin(Math.PI * rawU);
    const alpha = 0.04 + 0.35 * u;
    lp += alpha * (noise() - lp);
    addSample(buf, startIdx + i, lp * env * 1.1 * cue.gain);
  }
}

function synthRise(buf: Float32Array, cue: MotionSfxCue, sr: number, noise: () => number): void {
  const startFreq = cue.freq ?? 120;
  const len = cue.len ?? 1.2;
  const startIdx = Math.floor(cue.at * sr);
  const count = Math.floor(len * sr);
  let phase = 0;
  for (let i = 0; i < count; i += 1) {
    const u = i / Math.max(1, count - 1);
    const freq = startFreq * Math.pow(8, u);
    phase += (2 * Math.PI * freq) / sr;
    const env = u * u * (1 - Math.pow(Math.max(0, (u - 0.92) / 0.08), 2));
    addSample(buf, startIdx + i, (Math.sin(phase) * 0.4 + noise() * 0.22 * u) * env * cue.gain);
  }
}

function synthBed(buf: Float32Array, cue: MotionSfxCue, durationSec: number, sr: number): void {
  const freq = cue.freq ?? 55;
  const end = cue.to ?? durationSec;
  const startIdx = Math.floor(cue.at * sr);
  const count = Math.max(0, Math.floor((end - cue.at) * sr));
  const fadeSamples = Math.min(Math.floor(0.4 * sr), Math.floor(count / 2));

  for (let i = 0; i < count; i += 1) {
    const t = i / sr;
    let env = 1;
    if (fadeSamples > 0 && i < fadeSamples) env = i / fadeSamples;
    else if (fadeSamples > 0 && i > count - fadeSamples) env = (count - i) / fadeSamples;
    const wave =
      Math.sin(2 * Math.PI * freq * t) * 0.6 + Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.35;
    addSample(buf, startIdx + i, wave * env * 0.2 * cue.gain);
  }
}

export function synthesizeMotionSfx(
  cues: readonly MotionSfxCue[],
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
): Float32Array {
  const totalSamples = Math.max(1, Math.ceil(durationSec * sampleRate));
  const out = new Float32Array(totalSamples);
  const noise = seededNoise(20261219);

  for (const cue of cues) {
    switch (cue.kind) {
      case "boom":
        synthBoom(out, cue, sampleRate, noise);
        break;
      case "hit":
        synthHit(out, cue, sampleRate, noise);
        break;
      case "tick":
        synthTick(out, cue.at, cue.len ?? 0.03, cue.gain, sampleRate);
        break;
      case "pluck":
        synthPluck(out, cue, sampleRate);
        break;
      case "whoosh":
        synthWhoosh(out, cue, sampleRate, noise);
        break;
      case "rise":
        synthRise(out, cue, sampleRate, noise);
        break;
      case "typing": {
        const step = Math.max(0.02, cue.len ?? 0.055);
        const end = cue.to ?? Math.min(durationSec, cue.at + 1.0);
        for (let t = cue.at; t <= end; t += step) {
          synthTick(out, t, 0.025, cue.gain * 0.65, sampleRate);
        }
        break;
      }
      case "bed":
        synthBed(out, cue, durationSec, sampleRate);
        break;
      default: {
        const _exhaustive: never = cue.kind;
        throw new Error(`Unsupported SFX kind: ${String(_exhaustive)}`);
      }
    }
  }

  // Prevent clipping while preserving dynamics if peak exceeds 0.95.
  let peak = 0;
  for (let i = 0; i < out.length; i += 1) {
    const abs = Math.abs(out[i] ?? 0);
    if (abs > peak) peak = abs;
  }
  if (peak > 0.95) {
    const scale = 0.95 / peak;
    for (let i = 0; i < out.length; i += 1) {
      out[i] = (out[i] ?? 0) * scale;
    }
  }

  return out;
}

export function encodeMonoWav16(samples: Float32Array, sampleRate = DEFAULT_SAMPLE_RATE): Buffer {
  const numBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + numBytes);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + numBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(numBytes, 40);

  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  return buffer;
}
