import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  loadConfig,
  readStudioTasteMarkdown,
  resolveStudioDir,
  type OverrideDoc,
  type ProducerDirectorContext,
  type SfxLevel,
} from "@clipyk/core";
import { expandHome } from "../paths";
import { hashInstructionsText } from "./cache-keys";
import { resolveProductionCaptionTheme, resolveProductionColorGrade } from "./flag-resolvers";
import { loadOverrideDoc } from "./stage-edit-scenes";
import type { ProduceOptions } from "./types";

async function readInstructionsFile(path: string | undefined): Promise<string | undefined> {
  if (!path) return undefined;
  const resolvedPath = resolve(expandHome(path));
  if (existsSync(resolvedPath)) return readFile(resolvedPath, "utf8");
  console.log(`  ⚠ instructions file not found: ${path}`);
  return undefined;
}

function resolveColorGradeLabel(
  override: OverrideDoc["colorGrade"],
  flag: ProduceOptions["colorGrade"],
  config: unknown,
): string | undefined {
  if (override === false || flag === false) return "off";
  const resolved = resolveProductionColorGrade({ override, flag, config });
  return resolved.grade?.preset ?? resolved.grade?.lut;
}

export async function buildProducerDirectorContext(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  landscape: boolean;
  sfxOn: boolean;
  sfxLevel: SfxLevel;
  choreographCaptionsOn: boolean;
}) {
  const { opts, cfg, work, landscape, sfxOn, sfxLevel, choreographCaptionsOn } = args;
  const [initialOverrideDoc, explicitInstructions, studioTaste] = await Promise.all([
    loadOverrideDoc(join(work, "overrides.json")),
    readInstructionsFile(opts.instructions),
    readStudioTasteMarkdown(resolveStudioDir(undefined, cfg.studioDir)),
  ]);
  const instructionsText =
    [studioTaste, explicitInstructions].filter(Boolean).join("\n\n") || undefined;
  const instructionsHash = hashInstructionsText(instructionsText);
  const captionThemeRes = resolveProductionCaptionTheme({
    override: initialOverrideDoc.captionTheme,
    flag: opts.captionTheme,
    config: cfg.captionTheme,
  });
  const colorGradeLabel = resolveColorGradeLabel(
    initialOverrideDoc.colorGrade,
    opts.colorGrade,
    cfg.colorGrade,
  );
  const directorContext: ProducerDirectorContext = {
    intent: opts.intent,
    speaker: opts.speaker ?? cfg.speaker,
    aspect: landscape ? "16:9" : "9:16",
    instructions: instructionsText,
    locked: {
      captionsEnabled: opts.captions !== false,
      captionTheme: captionThemeRes.theme,
      captionThemeLocked: captionThemeRes.source !== undefined,
      jumpCutsEnabled: opts.jumpCuts !== false,
      forceComponent: opts.forceComponent,
      sfxEnabled: sfxOn,
      sfxLevel: sfxOn ? sfxLevel : undefined,
      choreographCaptions: choreographCaptionsOn && opts.captions !== false,
      redactionsEnabled:
        opts.redact === true || opts.redactPii === true || opts.screenTaste === true,
      ...(colorGradeLabel ? { colorGrade: colorGradeLabel } : {}),
    },
  };
  return { initialOverrideDoc, directorContext, instructionsHash };
}
