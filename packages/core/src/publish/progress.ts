export interface FfmpegProgress {
  outTimeSec?: number;
  speed?: number;
}

function parseNonNegativeNumber(raw: string): number | undefined {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function parseClockTime(value: string): number | undefined {
  const m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(value);
  if (m === null) return undefined;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function applyProgressField(out: FfmpegProgress, key: string, value: string): void {
  if (key === "out_time_us" || key === "out_time_ms") {
    const us = parseNonNegativeNumber(value);
    if (us !== undefined) out.outTimeSec = us / 1_000_000;
    return;
  }
  if (key === "out_time") {
    const sec = parseClockTime(value);
    if (sec !== undefined) out.outTimeSec = sec;
    return;
  }
  if (key === "speed") {
    const speed = parseNonNegativeNumber(value.replace(/x$/i, ""));
    if (speed !== undefined) out.speed = speed;
  }
}

export function parseFfmpegProgress(chunk: string): FfmpegProgress {
  const out: FfmpegProgress = {};
  for (const line of chunk.split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (value.length === 0 || value === "N/A") continue;
    applyProgressField(out, key, value);
  }
  return out;
}

export function encodeEta(durationSec: number, outTimeSec: number, speed: number): number | null {
  if (speed <= 0) return null;
  return Math.max(0, (durationSec - outTimeSec) / speed);
}

export function formatMinSec(sec: number): string {
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
