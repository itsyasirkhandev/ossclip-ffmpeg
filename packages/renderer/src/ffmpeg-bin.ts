import { loadConfig } from "@clipyk/core";

export function resolveFfmpegBin(explicit?: string): string {
  const envBin = explicit ?? process.env.CLIPYK_FFMPEG;
  if (envBin) return envBin;
  try {
    return loadConfig().ffmpegPath || "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}
