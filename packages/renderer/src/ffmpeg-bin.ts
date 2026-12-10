import { loadConfig } from "@ossclip/core";

export function resolveFfmpegBin(explicit?: string): string {
  const envBin = explicit ?? process.env.OSSCLIP_FFMPEG;
  if (envBin) return envBin;
  try {
    return loadConfig().ffmpegPath || "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}
