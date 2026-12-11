import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  loadConfig,
  type ProducerDirectorContext,
  type SfxLevel,
} from "@ossclip/core";
import { expandHome } from "../paths";
import { hashInstructionsText } from "./cache-keys";
import { resolveProductionCaptionTheme, resolveProductionColorGrade } from "./flag-resolvers";
import { loadOverrideDoc } from "./stage-edit-scenes";
import type { ProduceOptions } from "./types";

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
  const initialOverrideDoc = await loadOverrideDoc(join(work, "overrides.json"));
  let instructionsText: string | undefined;
  if (opts.instructions) {
    const resolvedInstructions = resolve(expandHome(opts.instructions));
    if (existsSync(resolvedInstructions)) {
      instructionsText = await readFile(resolvedInstructions, "utf8");
    } else {
      console.log(`  ⚠ instructions file not found: ${opts.instructions}`);
    }
  }
  const instructionsHash = hashInstructionsText(instructionsText);
  const captionThemeRes = resolveProductionCaptionTheme({
    override: initialOverrideDoc.captionTheme,
    flag: opts.captionTheme,
    config: cfg.captionTheme,
  });
  const colorGradeRes = resolveProductionColorGrade({
    override: initialOverrideDoc.colorGrade,
    flag: opts.colorGrade,
    config: cfg.colorGrade,
  });
  const colorGradeLabel =
    initialOverrideDoc.colorGrade === false || opts.colorGrade === false
      ? "off"
      : colorGradeRes.grade?.preset ?? colorGradeRes.grade?.lut;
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
      redactionsEnabled: opts.redact === true || opts.redactPii === true || opts.screenTaste === true,
      ...(colorGradeLabel ? { colorGrade: colorGradeLabel } : {}),
    },
  };
  return { initialOverrideDoc, directorContext, instructionsHash };
}
