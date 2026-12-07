import { existsSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import {
  AudioEnhancePresetSchema,
  loadConfig,
  syncVideoWithAudio,
  type AudioEnhancePreset,
  type SyncVideoWithAudioResult,
} from "@ossclip/core";
import { ensureParentDir, expandHome } from "./paths";

export interface SyncCommandOptions {
  out?: string;
  maxOffset?: number;
  dryRun?: boolean;
  json?: boolean;
  audioEnhance?: string;
}

interface ResolvedSyncPaths {
  videoPath: string;
  audioPath: string;
  outPath: string;
}

function defaultSyncPath(video: string): string {
  const { dir, name, ext } = parse(video);
  return join(dir, `${name.replace(/(_silent|_synced)$/i, "")}_synced${ext}`);
}

function formatSignedMs(offsetMs: number): string {
  const rounded = offsetMs.toFixed(1);
  return offsetMs >= 0 ? `+${rounded} ms` : `${rounded} ms`;
}

function resolveSyncPaths(videoPath: string, audioPath: string, out?: string): ResolvedSyncPaths {
  const resolvedVideo = resolve(expandHome(videoPath));
  const resolvedAudio = resolve(expandHome(audioPath));
  if (!existsSync(resolvedVideo)) throw new Error(`no such file: ${resolvedVideo}`);
  if (!existsSync(resolvedAudio)) throw new Error(`no such file: ${resolvedAudio}`);
  const outPath = out ? resolve(expandHome(out)) : defaultSyncPath(resolvedVideo);
  return { videoPath: resolvedVideo, audioPath: resolvedAudio, outPath };
}

function printSyncResult(result: SyncVideoWithAudioResult, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const status = result.dryRun ? "dry-run (no file written)" : "synced";
  console.log(
    `✔ ${status}:\n` +
      `  offset:     ${formatSignedMs(result.offsetMs)}\n` +
      `  confidence: ${result.confidence.toFixed(3)}\n` +
      `  output:     ${result.outPath}\n`,
  );
}

export async function runSyncCommand(
  videoPath: string,
  audioPath: string,
  opts: SyncCommandOptions = {},
): Promise<SyncVideoWithAudioResult> {
  const paths = resolveSyncPaths(videoPath, audioPath, opts.out);

  if (opts.maxOffset !== undefined && (!Number.isFinite(opts.maxOffset) || opts.maxOffset <= 0)) {
    throw new Error(`--max-offset must be a positive number (got ${String(opts.maxOffset)})`);
  }

  const enhance: AudioEnhancePreset | undefined =
    opts.audioEnhance !== undefined ? AudioEnhancePresetSchema.parse(opts.audioEnhance) : undefined;

  const dryRun = opts.dryRun === true;
  if (!dryRun) {
    ensureParentDir(paths.outPath);
  }

  const ffmpegPath = loadConfig().ffmpegPath || "ffmpeg";
  const result = await syncVideoWithAudio(
    { ffmpegPath },
    {
      ...paths,
      ...(opts.maxOffset !== undefined ? { maxOffsetSec: opts.maxOffset } : {}),
      dryRun,
      ...(enhance !== undefined ? { enhance } : {}),
    },
  );

  printSyncResult(result, opts.json === true);
  return result;
}
