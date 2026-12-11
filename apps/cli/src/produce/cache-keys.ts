import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod/v4";
import {
  CaptionChoreographySchema,
  ProductionSfxSchema,
  SfxPlanSchema,
  SfxValidationIssueSchema,
  type CaptionChoreography,
  type CleanupLevel,
  type ClipWindow,
  type FramingContext,
  type LlmEffort,
  type LlmUsage,
  type Production,
  type SceneComponentId,
  type SfxLevel,
  type SfxPlacement,
} from "@ossclip/core";

function hashCacheTuple(items: readonly unknown[]): string {
  return createHash("sha1").update(JSON.stringify(items)).digest("hex").slice(0, 8);
}

export const TranscriptKeySchema = z.object({
  model: z.string(),
  language: z.string().optional(),
  /**
   * The dictionary the whisper `--prompt` was biased with (F4, 2026-08-16) —
   * a changed vocabulary changes what whisper decodes, so it re-keys the
   * cache exactly like the model does. Absent (old key files, no-dictionary
   * runs) means "no biasing".
   */
  dictionary: z.array(z.string()).optional(),
  /**
   * Whether whisper ran its TRANSLATE task (`-tr`, 2026-08-29). It changes
   * the decoded TEXT — Urdu speech comes back as English words — so it
   * re-keys the cache exactly like the language does, or a warm workdir
   * serves the Urdu-script transcript to a translate run. Absent (old key
   * files) means "no translation", the `dictionary` contract.
   */
  translate: z.boolean().optional(),
  /**
   * Which BACKEND decoded it (2026-09-01): `remote:<normalized endpoint>`, or
   * absent for local whisper.cpp — the `dictionary`/`translate` contract, so
   * every key file written before remote existed still reads as local. Two
   * engines on the same audio produce different words, so without this a warm
   * workdir serves the local transcript to a remote run (and vice versa) —
   * the exact staleness `language` and `translate` were added for. The
   * remote MODEL name rides in `model` above, so switching Groq models
   * re-keys through the existing field.
   */
  backend: z.string().optional(),
});
export type TranscriptKey = z.infer<typeof TranscriptKeySchema>;

/**
 * Whether the cached transcript answers the current request. Pure so all
 * four corners (matching key, differing key, keyless + default, keyless +
 * non-default) are testable without a workdir. A missing key means a workdir
 * from before the key existed; every one of those was transcribed with the
 * config-default model and no -l, so it is treated as exactly that — old
 * workdirs must not all re-transcribe spuriously, but a non-default request
 * against a keyless cache must.
 */
export function transcriptCacheReusable(
  recorded: TranscriptKey | null,
  requested: TranscriptKey,
  defaultModel: string,
): { reuse: boolean; recorded: TranscriptKey } {
  const effective = recorded ?? { model: defaultModel };
  return {
    reuse:
      effective.model === requested.model &&
      // "" and absent both mean whisper's en default — program.ts rejects an
      // empty code, but a key file predating that guard must not wedge.
      (effective.language ?? "") === (requested.language ?? "") &&
      // Absent and false are the same "no translation", so pre-flag key
      // files reuse under a non-translate request.
      (effective.translate ?? false) === (requested.translate ?? false) &&
      // Absent means LOCAL on both sides, so every pre-2026-09-01 key file
      // still reuses under a local request — and a remote request against
      // one of them re-transcribes, which is the point.
      (effective.backend ?? "") === (requested.backend ?? "") &&
      // ORDER-SENSITIVE by choice: the dictionary becomes whisper's --prompt
      // text verbatim, so a reordered list genuinely is a different decoder
      // input — treating it as equal would serve a transcript biased by a
      // prompt this run never sent. Absent and [] compare equal (both mean
      // "no biasing"), so pre-dictionary key files reuse under a
      // no-dictionary request.
      JSON.stringify(effective.dictionary ?? []) === JSON.stringify(requested.dictionary ?? []),
    recorded: effective,
  };
}

/**
 * The beat-sheet/scenes cache key: everything that changes the plan — which
 * prompt asked, who was asked, with what editorial steer, about which words,
 * in what frame. Pure and exported so the §78 posture ("a change that changes
 * the answer must change the key") is testable without a workdir.
 *
 * Two of these are new, and only one of them was a live bug:
 *  - `promptVersion` (the caller passes PRODUCER_PROMPT_VERSION) is the §78
 *    fix proper — before it, a warm workdir kept serving a sheet the OLD
 *    prompt wrote, exactly the failure YOUTUBE_PROMPT_VERSION exists for.
 *  - `aspect` is LATENT rather than active: it changes the user prompt (the
 *    LANDSCAPE block, R21 §101), but `--aspect 16:9` also derives its own
 *    `-16x9` workdir and this cache is a file inside it, so a portrait and a
 *    landscape plan of the same source cannot meet today. Keyed anyway —
 *    the collision is one workdir-naming change away, and the key should not
 *    depend on a different module's directory scheme to stay correct.
 */
export function hashInstructionsText(instructions: string | undefined): string {
  const trimmed = instructions?.trim();
  if (!trimmed) return "";
  return createHash("sha1").update(trimmed).digest("hex").slice(0, 8);
}

export function beatSheetCacheKey(parts: {
  promptVersion: string;
  providerName: string;
  llmModel: string | null;
  llmEffort?: LlmEffort;
  intent: string;
  cleanup: CleanupLevel;
  forceComponent?: SceneComponentId;
  framing?: FramingContext;
  clipTargetSec?: number;
  clipWindow?: ClipWindow | null;
  words: readonly string[];
  aspect: "9:16" | "16:9" | "original";
  cutWords?: readonly number[];
  instructionsHash?: string;
  redactionsEnabled?: boolean;
}): string {
  return hashCacheTuple([
    parts.promptVersion,
    parts.providerName,
    parts.llmModel,
    parts.intent,
    parts.cleanup,
    parts.forceComponent ?? null,
    parts.framing ?? null,
    parts.clipTargetSec ?? null,
    parts.clipWindow ? `${parts.clipWindow.startWord}:${parts.clipWindow.endWord}` : null,
    ...producerKeyTail(parts),
    ...(parts.instructionsHash ? [parts.instructionsHash] : []),
    ...(parts.redactionsEnabled ? ["redact"] : []),
  ]);
}

function producerKeyTail(parts: {
  words: readonly string[];
  aspect: "9:16" | "16:9" | "original";
  llmEffort?: LlmEffort;
  cutWords?: readonly number[];
}): unknown[] {
  return [
    parts.words,
    parts.aspect,
    ...(parts.llmEffort !== undefined ? [parts.llmEffort] : []),
    ...(parts.cutWords !== undefined && parts.cutWords.length > 0 ? [parts.cutWords] : []),
  ];
}

export function existingProducerStamp(work: string): Production["producer"] | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(work, "production.json"), "utf8")) as {
      producer?: Production["producer"];
    };
    return raw.producer;
  } catch {
    return undefined;
  }
}

/**
 * The `sfx` plan the workdir's LAST run wrote, or undefined (Phase 3).
 *
 * This is how a `--scenes` replay keeps its sound design. The editor's Render
 * pins the reviewed plan with `--scenes` and drops `--produce`
 * (render-replay-args.ts), so the run never reaches the placement call — and
 * the placement call is not what should decide, because the SCENES-REVIEWED
 * doctrine says a render started from the editor must reproduce what the user
 * reviewed. For SFX that reviewed state is exactly `production.json`'s plan
 * plus `overrides.json`'s edits on top of it: re-placing would hand the user a
 * different set of effects than the ones they just dragged, and skipping would
 * hand them silence.
 *
 * Tolerant like `existingProducerStamp` above — a missing, unreadable or
 * sfx-less file all mean "no prior sound design", which is what a first run
 * says too. Parsed through `ProductionSfxSchema`, never cast: production.json
 * is as hand-editable as anything else in the workdir, and a level of "MEME"
 * must not reach the report as a level.
 */
export function priorSfxPlan(work: string): { level: SfxLevel; placements: SfxPlacement[] } | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(work, "production.json"), "utf8")) as {
      sfx?: unknown;
    };
    if (raw.sfx === undefined) return undefined;
    const parsed = ProductionSfxSchema.safeParse(raw.sfx);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `captionChoreography` plan the workdir's LAST run wrote, or undefined.
 *
 * Mirrors `priorSfxPlan`: a `--scenes` replay (the editor's Render) carries
 * the reviewed choreography forward from `production.json` instead of making
 * an LLM call.
 */
export function priorCaptionChoreography(work: string): CaptionChoreography | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(work, "production.json"), "utf8")) as {
      captionChoreography?: unknown;
    };
    if (raw.captionChoreography === undefined) return undefined;
    const parsed = CaptionChoreographySchema.safeParse(raw.captionChoreography);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The caption-choreography cache key (`caption-choreography-<hash>.json`).
 * Keyed on the prompt version, aspect ratio, provider, fastModel, and the
 * surviving words (`text` and `srcStart` in ms) on the base cutlist.
 */
export function captionChoreographyCacheKey(parts: {
  version: number;
  aspect: "9:16" | "16:9";
  providerName: string;
  fastModel?: string;
  words: ReadonlyArray<{ text: string; srcStartMs: number }>;
  intent?: string;
  instructionsHash?: string;
}): string {
  return hashCacheTuple([
    parts.version,
    parts.aspect,
    parts.providerName,
    parts.fastModel ?? "",
    parts.words.map((w) => [w.text, w.srcStartMs]),
    ...(parts.intent ? [parts.intent] : []),
    ...(parts.instructionsHash ? [parts.instructionsHash] : []),
  ]);
}

export function beatCacheKeyCandidates(
  parts: Omit<Parameters<typeof beatSheetCacheKey>[0], "providerName">,
  providerName: string,
  fallbackName: string | undefined,
): string[] {
  const keys = [beatSheetCacheKey({ ...parts, providerName })];
  if (fallbackName && fallbackName !== providerName) {
    keys.push(beatSheetCacheKey({ ...parts, providerName: fallbackName }));
  }
  return keys;
}

/**
 * The clip-window cache key (`clipwindow-<hash>.json`), which answers a
 * different question — WHICH ~Ns of the take to keep (R19 §93) — but asks it
 * with the SAME producer prompt, via `produceScenes(…, clip: {…})`. So it
 * carries the same two fields `beatSheetCacheKey` gained, for the same
 * reasons:
 *  - `promptVersion`: without it, editing the producer prompt leaves every
 *    warm workdir serving a window that was resolved under the OLD prompt —
 *    the §78 failure mode, one call above where it was just fixed. The
 *    tradeoff is accepted deliberately: a version bump DOES throw away an
 *    already-resolved window and costs one LLM call to re-select it. That is
 *    the correct price. Planning a whole video against a window the current
 *    prompt would not have chosen is worse than an LLM call.
 *  - `aspect`: LATENT today, exactly as it is one function down — `--aspect
 *    16:9` derives its own `-16x9` workdir and this cache is a file inside
 *    it, so a portrait and a landscape selection of the same source cannot
 *    meet. Keyed anyway: the aspect reaches the prompt (both halves of it
 *    since the producerSystem change), and the key should not depend on a
 *    different module's directory scheme to stay correct.
 *
 * Deliberately NOT keyed, matching what the call site passes to the selection
 * call: cleanup, forced component and the clip window itself. The first two
 * do not reach this prompt, and the third is what it returns.
 */
export function clipWindowCacheKey(parts: {
  promptVersion: string;
  providerName: string;
  llmModel: string | null;
  llmEffort?: LlmEffort;
  intent: string;
  clipTargetSec: number;
  framing?: FramingContext;
  words: readonly string[];
  aspect: "9:16" | "16:9" | "original";
  cutWords?: readonly number[];
}): string {
  return hashCacheTuple([
    parts.promptVersion,
    parts.providerName,
    parts.llmModel,
    parts.intent,
    parts.clipTargetSec,
    parts.framing ?? null,
    ...producerKeyTail(parts),
  ]);
}

export function actualProvider(
  usage: readonly LlmUsage[],
  schemaName: string,
  defaultName: string,
): string {
  for (let i = usage.length - 1; i >= 0; i--) {
    if (usage[i]!.schemaName === schemaName) return usage[i]!.provider;
  }
  return defaultName;
}


export const SfxPlanCacheSchema = SfxPlanSchema.extend({
  planned: z.number().int().nonnegative().default(0),
  issues: z.array(SfxValidationIssueSchema).default([]),
});

/**
 * The placement-plan cache key: everything that changes the PLAN — which
 * prompt asked, about which words, against which beat sheet, at what level,
 * over which library. The §78 posture the beat sheet's key carries, and pure
 * for the same reason: "a change that changes the answer must change the key"
 * has to be assertable without a workdir or an LLM.
 *
 * `beatKey` folds the whole beat-sheet key in (provider, model, intent,
 * framing, clip window…) rather than restating it: the graphics plan is IN the
 * placement prompt, so a re-plan of the beats is a different question about
 * the same words. `libraryHash` is pack METADATA only (`sfxLibraryHash`), so
 * dropping a user pack in `~/.ossclip/sfx` invalidates while re-encoding an
 * mp3 does not.
 */
export function sfxCacheKey(parts: {
  promptVersion: number;
  beatKey: string;
  level: SfxLevel;
  libraryHash: string;
  /** The repaired transcript's TEXT — the beat key's rule, for the same reason. */
  words: readonly string[];
  intent?: string;
  instructionsHash?: string;
}): string {
  return createHash("sha1")
    .update(
      JSON.stringify([
        parts.promptVersion,
        parts.beatKey,
        parts.level,
        parts.libraryHash,
        parts.words,
        ...(parts.intent ? [parts.intent] : []),
        ...(parts.instructionsHash ? [parts.instructionsHash] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 8);
}

/**
 * Where the cover image lives right now, most-specific first — the EDITOR
 * panel's ladder (`currentCoverImage` in edit.ts), deliberately the same one:
 * the destination the last cover render used (`cover.json`'s `out`), else
 * this run's `<out>.cover.jpg`. Two surfaces disagreeing about which file IS
 * the project's cover is how the overlay would end up showing a stale image
 * the panel says was replaced.
 *
 * Pure — the caller owns the `existsSync` walk — so the ladder is assertable
 * without a workdir. Note what it CANNOT return: the cover this run is about
 * to write, which does not exist yet (produce renders the cover after the
 * video). See the staging site for why that is the intended behavior.
 */
