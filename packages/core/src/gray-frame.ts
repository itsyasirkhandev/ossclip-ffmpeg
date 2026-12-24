import { readFile, unlink } from "node:fs/promises";
import { run } from "./exec";

export interface ExtractGrayFrameOptions {
  ffmpegPath: string;
  videoPath: string;
  timeSec: number;
  vf: string;
  framePath: string;
}

/**
 * Extract a single grayscale rawvideo frame via ffmpeg into a temp path,
 * read its bytes, and clean up the scratch file.
 */
export async function extractGrayFrame(opts: ExtractGrayFrameOptions): Promise<Uint8Array> {
  await run(opts.ffmpegPath, [
    "-v",
    "error",
    "-ss",
    opts.timeSec.toFixed(3),
    "-i",
    opts.videoPath,
    "-frames:v",
    "1",
    "-vf",
    opts.vf,
    "-pix_fmt",
    "gray",
    "-f",
    "rawvideo",
    "-y",
    opts.framePath,
  ]);
  const pixels = new Uint8Array(await readFile(opts.framePath));
  await unlink(opts.framePath).catch(() => {});
  return pixels;
}

export function buildScaledGrayVf(width: number, cropVf?: string): string {
  return `${cropVf ? `${cropVf},` : ""}scale=${width}:-2`;
}
