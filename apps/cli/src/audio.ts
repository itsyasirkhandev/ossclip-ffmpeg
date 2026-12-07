import { existsSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  AudioEnhancePresetSchema,
  loadConfig,
  loudnorm,
  type AudioEnhancePreset,
} from "@ossclip/core";
import { ensureParentDir, expandHome } from "./paths";

const AUDIO_ONLY_EXTS = new Set([".wav", ".mp3", ".flac", ".ogg", ".opus", ".aac", ".m4a", ".wma"]);

export interface AudioCommandOptions {
  out?: string;
  preset?: string;
  json?: boolean;
}

export interface AudioCommandResult {
  inputPath: string;
  outPath: string;
  preset: AudioEnhancePreset;
}

function defaultMasteredPath(inputPath: string): string {
  const dir = dirname(inputPath);
  const ext = extname(inputPath);
  const base = basename(inputPath, ext).replace(/_mastered$/i, "");
  const outExt = AUDIO_ONLY_EXTS.has(ext.toLowerCase()) ? ".m4a" : ext || ".mp4";
  return join(dir, `${base}_mastered${outExt}`);
}

export async function runAudioCommand(
  inputPath: string,
  opts: AudioCommandOptions = {},
): Promise<AudioCommandResult> {
  const resolvedInput = resolve(expandHome(inputPath));
  if (!existsSync(resolvedInput)) throw new Error(`no such file: ${resolvedInput}`);

  const preset: AudioEnhancePreset = AudioEnhancePresetSchema.parse(opts.preset ?? "studio");
  const outPath = opts.out
    ? resolve(expandHome(opts.out))
    : defaultMasteredPath(resolvedInput);
  ensureParentDir(outPath);

  const cfg = loadConfig();
  const tools = {
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  };

  await loudnorm(tools, resolvedInput, outPath, { enhance: preset });

  const result: AudioCommandResult = {
    inputPath: resolvedInput,
    outPath,
    preset,
  };

  if (opts.json === true) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `✔ audio mastered:\n` +
        `  preset: ${result.preset}\n` +
        `  output: ${result.outPath}\n`,
    );
  }

  return result;
}
