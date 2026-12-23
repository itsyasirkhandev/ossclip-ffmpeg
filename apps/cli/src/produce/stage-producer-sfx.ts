import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ProductionSfxSchema,
  SFX_PROMPT_VERSION,
  generateSfxPlan,
  loadConfig,
  loadSfxLibrary,
  resolveSfxBundledPack,
  sfxLibraryHash,
  type BeatSheet,
  type LlmProvider,
  type ProducerDirectorContext,
  type LoadedSfxSound,
  type SfxLevel,
  type SfxPlacement,
  type SfxValidationIssue,
  type TimeMap,
  type Transcript,
} from "@clipyk/core";
import { PhaseTimer } from "../phase-timing";
import { SfxPlanCacheSchema, priorSfxPlan, sfxCacheKey } from "./cache-keys";
import { resolveAudioEnhance, resolveSfx, resolveSfxLevel } from "./flag-resolvers";
import type { ProduceOptions } from "./types";

function loadUsableSfxLibrary(sfxLoad: { includeBundled: boolean }): LoadedSfxSound[] | null {
  const library = loadSfxLibrary(sfxLoad);
  for (const issue of library.issues) console.log(`  ⚠ sfx pack ${issue.pack}: ${issue.issue}`);
  if (library.sounds.length === 0) {
    console.log("  ⚠ sfx: no usable sounds in the library — skipping sound effects");
    return null;
  }
  return library.sounds;
}

export function resolveSfxAndAudioConfig(opts: ProduceOptions, cfg: ReturnType<typeof loadConfig>) {
  const sfxOn = resolveSfx(opts.sfx, cfg.sfx);
  const sfxLevelResolved = resolveSfxLevel(opts.sfxLevel, cfg.sfxLevel);
  if (sfxOn && sfxLevelResolved.warning) console.log(sfxLevelResolved.warning);
  const sfxBundled = resolveSfxBundledPack(cfg.sfxBundledPack);
  if (sfxOn && sfxBundled.warning) console.log(sfxBundled.warning);
  const audioEnhanceResolved = resolveAudioEnhance(opts.audioEnhance, cfg.audioEnhance);
  if (audioEnhanceResolved.warning) console.log(audioEnhanceResolved.warning);
  return {
    sfxOn,
    sfxLevel: sfxLevelResolved.level,
    sfxLoad: { includeBundled: sfxBundled.include },
    audioEnhance: audioEnhanceResolved.enhance,
  };
}

export async function runSfxPlacementStep(args: {
  work: string;
  hitKey: string;
  sfxLevel: SfxLevel;
  sfxLoad: { includeBundled: boolean };
  words: string[];
  provider: LlmProvider;
  transcript: Transcript;
  fullSheet: BeatSheet | undefined;
  map: TimeMap;
  directorContext?: ProducerDirectorContext;
  instructionsHash?: string;
  phases: PhaseTimer;
}) {
  const sounds = loadUsableSfxLibrary(args.sfxLoad);
  if (!sounds) {
    return {
      sfxSounds: [] as LoadedSfxSound[],
      sfxPlan: undefined,
      sfxPlanned: 0,
      sfxIssues: [] as SfxValidationIssue[],
    };
  }
  const sfxKey = sfxCacheKey({
    promptVersion: SFX_PROMPT_VERSION,
    beatKey: args.hitKey,
    level: args.sfxLevel,
    libraryHash: sfxLibraryHash(sounds),
    words: args.words,
    intent: args.directorContext?.intent,
    instructionsHash: args.instructionsHash,
  });
  const sfxCache = join(args.work, `sfx-${sfxKey}.json`);
  let sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
  let sfxPlanned = 0;
  let sfxIssues: SfxValidationIssue[] = [];

  if (existsSync(sfxCache)) {
    const cached = SfxPlanCacheSchema.safeParse(JSON.parse(await readFile(sfxCache, "utf8")));
    if (cached.success) {
      sfxPlan = { level: args.sfxLevel, placements: cached.data.placements };
      sfxPlanned = cached.data.planned;
      sfxIssues = cached.data.issues;
      console.log(
        `▸ sfx cached (${sfxPlan.placements.length} placement(s), level ${args.sfxLevel})`,
      );
    }
  }
  if (!sfxPlan && args.fullSheet === undefined) {
    console.log(
      "  ⚠ sfx: this workdir's cached plan has no beat sheet to place against — " +
        "re-plan (delete its scenes-*.json) to get sound effects",
    );
  } else if (!sfxPlan) {
    console.log(`▸ placing sound effects (level ${args.sfxLevel})…`);
    const result = await args.phases.time("llm", () =>
      generateSfxPlan(
        args.provider,
        args.transcript,
        args.fullSheet!,
        sounds,
        args.sfxLevel,
        args.map,
        args.directorContext,
      ),
    );
    sfxPlan = { level: args.sfxLevel, placements: result.plan.placements };
    sfxPlanned = result.planned;
    sfxIssues = result.issues;
    await writeFile(
      sfxCache,
      JSON.stringify(
        { placements: sfxPlan.placements, planned: sfxPlanned, issues: sfxIssues },
        null,
        2,
      ),
    );
  }
  for (const issue of sfxIssues)
    console.log(`  ⚠ sfx placement ${issue.placement}: ${issue.issue}`);
  return { sfxSounds: sounds, sfxPlan, sfxPlanned, sfxIssues };
}

export function carryForwardPriorSfx(work: string, sfxLoad: { includeBundled: boolean }) {
  const prior = priorSfxPlan(work);
  if (prior === undefined) {
    console.log(
      "  ⚠ sfx: sound effects are placed against the producer's beat sheet — " +
        "add --produce (the editor's re-plan) to get them",
    );
    return { sfxSounds: [] as LoadedSfxSound[], sfxPlan: undefined, sfxPlanned: 0 };
  }
  const sounds = loadUsableSfxLibrary(sfxLoad);
  if (!sounds) return { sfxSounds: [] as LoadedSfxSound[], sfxPlan: undefined, sfxPlanned: 0 };
  console.log(
    `▸ sfx carried forward from the reviewed plan (${prior.placements.length} placement(s), level ${prior.level})`,
  );
  return { sfxSounds: sounds, sfxPlan: prior, sfxPlanned: prior.placements.length };
}

export async function loadSfxPlanFile(sfxPlanPath: string, sfxLoad: { includeBundled: boolean }) {
  const raw = JSON.parse(await readFile(sfxPlanPath, "utf8"));
  const sfxPlan = ProductionSfxSchema.parse(raw);
  const sounds = loadUsableSfxLibrary(sfxLoad);
  if (!sounds) {
    return { sfxSounds: [] as LoadedSfxSound[], sfxPlan: undefined, sfxPlanned: 0 };
  }
  console.log(
    `▸ sfx plan loaded (${sfxPlan.placements.length} placement(s), level ${sfxPlan.level})`,
  );
  return { sfxSounds: sounds, sfxPlan, sfxPlanned: sfxPlan.placements.length };
}
