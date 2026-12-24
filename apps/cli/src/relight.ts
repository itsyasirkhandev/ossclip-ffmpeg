import { existsSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  loadConfig,
  RelightConfigSchema,
  type RelightPresetId,
  type ResolvedRelightConfig,
} from "@clipyk/core";
import { runRelightVideo } from "@clipyk/renderer";
import { ensureParentDir, expandHome } from "./paths";

export interface RelightCommandOptions {
  out?: string;
  preset?: string;
  intensity?: number;
  backgroundDim?: number;
  rimStrength?: number;
  dsr?: number;
  json?: boolean;
}

export interface RelightCommandResult {
  inputPath: string;
  outPath: string;
  config: ResolvedRelightConfig;
}

function defaultRelitPath(inputPath: string, preset: RelightPresetId): string {
  const dir = dirname(inputPath);
  const ext = extname(inputPath);
  const base = basename(inputPath, ext).replace(/_relit$/i, "");
  return join(dir, `${base}_${preset}.mp4`);
}

export async function runRelightCommand(
  inputPath: string,
  opts: RelightCommandOptions = {},
): Promise<RelightCommandResult> {
  const resolvedInput = resolve(expandHome(inputPath));
  if (!existsSync(resolvedInput)) throw new Error(`no such file: ${resolvedInput}`);

  const relight = RelightConfigSchema.parse({
    preset: opts.preset ?? "studio-portrait",
    ...(opts.intensity !== undefined ? { intensity: opts.intensity } : {}),
    ...(opts.backgroundDim !== undefined ? { backgroundDim: opts.backgroundDim } : {}),
    ...(opts.rimStrength !== undefined ? { rimStrength: opts.rimStrength } : {}),
  });

  const outPath = opts.out
    ? resolve(expandHome(opts.out))
    : defaultRelitPath(resolvedInput, relight.preset);
  ensureParentDir(outPath);

  const cfg = loadConfig();
  const { config } = await runRelightVideo({
    inputPath: resolvedInput,
    outPath,
    relight,
    ffmpegBin: cfg.ffmpegPath || "ffmpeg",
    dsr: opts.dsr,
  });

  const result: RelightCommandResult = {
    inputPath: resolvedInput,
    outPath,
    config,
  };

  if (opts.json === true) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`✓ Relit (${config.preset}, intensity=${config.intensity}) -> ${outPath}`);
  }
  return result;
}
