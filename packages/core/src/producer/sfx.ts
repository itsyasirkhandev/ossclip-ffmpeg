import { z } from "zod/v4";
import { ProductionSfxSchema, type Transcript, type Word } from "../schema";
import { SFX_MEME_TAG, type LoadedSfxSound } from "../sfx-pack";
import { cappedText, type BeatSheet } from "./beats";
import { momentSceneId } from "./scene-props";
import { formatDirectorContext, type ProducerDirectorContext } from "./director-context";
import type { LlmProvider } from "./provider";

export const SfxLevelSchema = z.enum(["subtle", "normal", "meme"]);
export type SfxLevel = z.infer<typeof SfxLevelSchema>;

/** Model-facing placement schema derived from ProductionSfxSchema with capped rationale. */
export const SfxPlacementSchema = ProductionSfxSchema.shape.placements.element.extend({
  rationale: cappedText(120).optional(),
});
export type SfxPlacement = z.infer<typeof SfxPlacementSchema>;

export const SfxPlanSchema = z.object({
  placements: z.array(SfxPlacementSchema).max(64),
});
export type SfxPlan = z.infer<typeof SfxPlanSchema>;

export const SFX_PROMPT_VERSION = 2;
export const SFX_PER_MIN: Record<SfxLevel, number> = { subtle: 2, normal: 4, meme: 8 };
export const SFX_MIN_PLACEMENTS: Record<SfxLevel, number> = { subtle: 1, normal: 2, meme: 3 };
export const SFX_MIN_SPACING_SEC = 1.5;

export const SfxDropReasonSchema = z.enum([
  "unknown sound",
  "meme level",
  "outside transcript",
  "too close",
  "over budget",
  "invalid",
  "cut word",
  "missing file",
  "scene gone",
  "overlay",
]);
export type SfxDropReason = z.infer<typeof SfxDropReasonSchema>;

const DROP_REASONS: SfxDropReason[] = [
  "cut word",
  "missing file",
  "unknown sound",
  "meme level",
  "outside transcript",
  "too close",
  "over budget",
  "invalid",
  "overlay",
];

export const SfxValidationIssueSchema = z.object({
  placement: z.number().int(),
  reason: SfxDropReasonSchema,
  issue: z.string(),
});
export type SfxValidationIssue = z.infer<typeof SfxValidationIssueSchema>;

export function eligibleSfxSounds(
  sounds: readonly LoadedSfxSound[],
  level: SfxLevel,
): LoadedSfxSound[] {
  if (level === "meme") return [...sounds];
  return sounds.filter((s) => !s.tags.includes(SFX_MEME_TAG));
}

export function sfxSceneIds(sheet: BeatSheet): string[] {
  return sheet.moments.flatMap((m, i) => (m.sceneKind === "none" ? [] : [momentSceneId(i)]));
}

/**
 * The cut timeline SFX placement is judged against (`TimeMap` satisfies it).
 * Optional everywhere: when omitted, the source clock stands in.
 */
export interface SfxTimeline {
  mapWord(w: Word): { start: number; end: number } | null;
  outputDuration: number;
}

function transcriptRuntime(transcript: Transcript): number {
  const words = transcript.words;
  if (words.length === 0) return 0;
  return Math.max(0, words[words.length - 1]!.end - words[0]!.start);
}

export function sfxBudget(
  transcript: Transcript,
  level: SfxLevel,
  timeline?: SfxTimeline,
): { max: number; runtimeSec: number } {
  const runtimeSec = timeline ? timeline.outputDuration : transcriptRuntime(transcript);
  const byRate = Math.floor((SFX_PER_MIN[level] * runtimeSec) / 60 + 1e-6);
  return { max: Math.max(SFX_MIN_PLACEMENTS[level], byRate), runtimeSec };
}

const LEVEL_GUIDANCE: Record<SfxLevel, string> = {
  subtle:
    "SUBTLE: sound design you notice only if you look for it. Transitions and the single " +
    "biggest payoff, nothing more. When in doubt, place nothing.",
  normal:
    "NORMAL: tasteful punctuation. Graphic entrances, list items landing, the key takeaway. " +
    "Silence is still the default — an effect earns its place or it is noise.",
  meme:
    "MEME: comedic timing is allowed and meme sounds are on the menu. Still one effect per " +
    "beat, never a stack — a meme sound lands because the moment before it was quiet.",
};

export const SFX_SYSTEM = `You are the sound designer for a short video that has already been cut and storyboarded. You receive the sound library you may use, the graphics plan, and a word-indexed transcript.

Your job is PLACEMENT, not authorship: choose sounds FROM THE LIBRARY and anchor each one to the transcript word it should fire on.

Rules:
- Only ids from the library below. Never invent a sound.
- One anchor word per placement. The effect fires at that word and plays for its own length.
- Effects punctuate; they do not score. Long stretches with no effect are correct.
- Never two effects on top of each other — leave at least ${SFX_MIN_SPACING_SEC} seconds of speech between placements.
- Sync with the graphics plan where it helps: a whoosh on the word a graphic enters on reads as one gesture.
- When a sound marks a GRAPHIC APPEARING, also set "sceneId" to that moment's scene id (shown in brackets beside it). The effect then FOLLOWS that graphic if it is later moved or trimmed. Omit "sceneId" for speech-synced sounds — a sound that lands on what is being said is not a scene's sound. The anchor word is required either way.
- Match the sound to what is being SAID, using its "when to use" line. A confirmation sound on a failure is worse than silence.
- Respect the placement budget stated in the prompt. Fewer, better-placed effects beat hitting the number.`;

export function buildSfxUserPrompt(
  transcript: Transcript,
  sheet: BeatSheet,
  sounds: readonly LoadedSfxSound[],
  level: SfxLevel,
  timeline?: SfxTimeline,
  directorContext?: ProducerDirectorContext,
): string {
  const eligible = eligibleSfxSounds(sounds, level);
  const menu = eligible.map((s) => `- ${s.id}: ${s.whenToUse}`).join("\n");
  const isCutWord = (i: number): boolean =>
    timeline !== undefined && timeline.mapWord(transcript.words[i]!) === null;
  const anyCut = transcript.words.some((_, i) => isCutWord(i));
  const words = transcript.words
    .map((w, i) => (isCutWord(i) ? `[${i}]⟦${w.text}⟧` : `[${i}]${w.text}`))
    .join(" ");
  const { max, runtimeSec } = sfxBudget(transcript, level, timeline);
  const moments = sheet.moments
    .map(
      (m, i) =>
        `- words [${m.startWord}..${m.endWord}] ${m.sceneKind === "none" ? "talking head" : m.sceneKind}` +
        (m.sceneKind === "none" ? "" : ` [${momentSceneId(i)}]: "${m.onScreenCopy}"`) +
        ` — ${m.purpose}`,
    )
    .join("\n");
  const ctxBlock = formatDirectorContext(directorContext, {
    includeIntentAndSpeaker: true,
    includeAspect: false,
    includeLocks: false,
    maxInstructionsChars: 1000,
  });
  return (
    `Level: ${level}\n${LEVEL_GUIDANCE[level]}\n\n` +
    (ctxBlock ? `${ctxBlock}\n\n` : "") +
    `Runtime: ${runtimeSec.toFixed(1)}s. Place AT MOST ${max} sound effects.\n\n` +
    `Sound library (use these ids and nothing else):\n${menu}\n\n` +
    `Graphics plan (hook: "${sheet.hook}") — a graphic ENTERS at its first word, ` +
    `and [scene-N] is the id to put in "sceneId" when a sound marks that entrance:\n${moments}\n\n` +
    (anyCut
      ? "Words wrapped in ⟦ ⟧ were CUT from the video — never anchor an effect on one; " +
        "it would never play.\n\n"
      : "") +
    `Word-indexed transcript (word indices refer to THIS list):\n${words}`
  );
}

interface IndexedPlacement {
  index: number;
  placement: SfxPlacement;
}

function stripUnknownSceneId(
  placement: SfxPlacement,
  index: number,
  knownScenes: ReadonlySet<string>,
  issues: SfxValidationIssue[],
): SfxPlacement {
  if (placement.sceneId === undefined || knownScenes.has(placement.sceneId)) return placement;
  const { sceneId: _unknown, ...withoutScene } = placement;
  issues.push({
    placement: index,
    reason: "scene gone",
    issue:
      `"${placement.soundId}" names scene ${placement.sceneId}, which this beat sheet has no graphic for — ` +
      `keeping it on word ${placement.word}`,
  });
  return withoutScene;
}

function validateSfxSound(
  placement: SfxPlacement,
  byId: ReadonlyMap<string, LoadedSfxSound>,
  level: SfxLevel,
): Omit<SfxValidationIssue, "placement"> | null {
  const sound = byId.get(placement.soundId);
  if (!sound) {
    return { reason: "unknown sound", issue: `unknown soundId "${placement.soundId}"` };
  }
  if (level !== "meme" && sound.tags.includes(SFX_MEME_TAG)) {
    return {
      reason: "meme level",
      issue: `"${placement.soundId}" is meme-tagged; level is ${level}`,
    };
  }
  return null;
}

function validateSfxAnchor(
  placement: SfxPlacement,
  transcript: Transcript,
  timeline?: SfxTimeline,
): Omit<SfxValidationIssue, "placement"> | null {
  const maxIndex = transcript.words.length - 1;
  if (!Number.isInteger(placement.word) || placement.word < 0 || placement.word > maxIndex) {
    return {
      reason: "outside transcript",
      issue: `word ${placement.word} beyond transcript (${Math.max(0, maxIndex)})`,
    };
  }
  if (timeline && timeline.mapWord(transcript.words[placement.word]!) === null) {
    return {
      reason: "cut word",
      issue: `"${placement.soundId}" anchors on word ${placement.word}, which the cut removes`,
    };
  }
  return null;
}

function validateSfxCandidate(
  placement: SfxPlacement,
  index: number,
  byId: ReadonlyMap<string, LoadedSfxSound>,
  knownScenes: ReadonlySet<string>,
  level: SfxLevel,
  transcript: Transcript,
  issues: SfxValidationIssue[],
  timeline?: SfxTimeline,
): IndexedPlacement | undefined {
  const rejected =
    validateSfxSound(placement, byId, level) ?? validateSfxAnchor(placement, transcript, timeline);
  if (rejected) {
    issues.push({ placement: index, ...rejected });
    return undefined;
  }
  return { index, placement: stripUnknownSceneId(placement, index, knownScenes, issues) };
}

function placementClockStart(
  placement: SfxPlacement,
  transcript: Transcript,
  timeline?: SfxTimeline,
): number {
  const word = transcript.words[placement.word]!;
  return timeline ? (timeline.mapWord(word)?.start ?? word.start) : word.start;
}

function enforceSfxSpacing(
  sorted: readonly IndexedPlacement[],
  transcript: Transcript,
  issues: SfxValidationIssue[],
  timeline?: SfxTimeline,
): IndexedPlacement[] {
  const spaced: IndexedPlacement[] = [];
  for (const entry of sorted) {
    const prev = spaced[spaced.length - 1];
    const currStart = placementClockStart(entry.placement, transcript, timeline);
    if (prev) {
      const gap = currStart - placementClockStart(prev.placement, transcript, timeline);
      if (gap < SFX_MIN_SPACING_SEC - 1e-6) {
        issues.push({
          placement: entry.index,
          reason: "too close",
          issue:
            `"${entry.placement.soundId}" at word ${entry.placement.word} is ` +
            `${gap.toFixed(2)}s after "${prev.placement.soundId}" (min ${SFX_MIN_SPACING_SEC}s)`,
        });
        continue;
      }
    }
    spaced.push(entry);
  }
  return spaced;
}

function enforceSfxBudget(
  spaced: readonly IndexedPlacement[],
  max: number,
  level: SfxLevel,
  issues: SfxValidationIssue[],
): IndexedPlacement[] {
  for (const over of spaced.slice(max)) {
    issues.push({
      placement: over.index,
      reason: "over budget",
      issue: `"${over.placement.soundId}" at word ${over.placement.word} over the ${max} placement budget (level ${level})`,
    });
  }
  return spaced.slice(0, max);
}

function parseSurvivingPlacements(
  kept: readonly IndexedPlacement[],
  issues: SfxValidationIssue[],
): SfxPlacement[] {
  const placements: SfxPlacement[] = [];
  for (const entry of kept) {
    const parsed = SfxPlacementSchema.safeParse(entry.placement);
    if (!parsed.success) {
      issues.push({
        placement: entry.index,
        reason: "invalid",
        issue: `placement failed validation: ${parsed.error.message}`,
      });
      continue;
    }
    placements.push(parsed.data);
  }
  return placements;
}

export function normalizeSfxPlan(
  plan: SfxPlan,
  transcript: Transcript,
  sounds: readonly LoadedSfxSound[],
  level: SfxLevel,
  sheet: BeatSheet,
  timeline?: SfxTimeline,
): { plan: SfxPlan; issues: SfxValidationIssue[] } {
  const issues: SfxValidationIssue[] = [];
  const byId = new Map(sounds.map((s) => [s.id, s]));
  const knownScenes = new Set(sfxSceneIds(sheet));

  const kept: IndexedPlacement[] = [];
  for (let i = 0; i < plan.placements.length; i++) {
    const valid = validateSfxCandidate(
      plan.placements[i]!,
      i,
      byId,
      knownScenes,
      level,
      transcript,
      issues,
      timeline,
    );
    if (valid) kept.push(valid);
  }

  kept.sort((a, b) => a.placement.word - b.placement.word || a.index - b.index);
  const spaced = enforceSfxSpacing(kept, transcript, issues, timeline);
  const budgeted = enforceSfxBudget(
    spaced,
    sfxBudget(transcript, level, timeline).max,
    level,
    issues,
  );
  const placements = parseSurvivingPlacements(budgeted, issues);
  return { plan: { placements }, issues };
}

export function formatSfxAccounting(
  placed: number,
  planned: number,
  level: SfxLevel,
  issues: readonly SfxValidationIssue[],
): string {
  const counts = new Map<SfxDropReason, number>();
  for (const i of issues) counts.set(i.reason, (counts.get(i.reason) ?? 0) + 1);
  const breakdown = DROP_REASONS.filter((r) => counts.has(r))
    .map((r) => `${counts.get(r)} ${r}`)
    .join(", ");
  const dropped = Math.max(0, planned - placed);
  return (
    `sfx: ${placed} of ${planned} planned placed (level ${level}` +
    (dropped > 0 ? `, ${dropped} dropped${breakdown ? `: ${breakdown}` : ""}` : "") +
    ")"
  );
}

export async function generateSfxPlan(
  provider: LlmProvider,
  transcript: Transcript,
  sheet: BeatSheet,
  sounds: readonly LoadedSfxSound[],
  level: SfxLevel,
  timeline?: SfxTimeline,
  directorContext?: ProducerDirectorContext,
): Promise<{ plan: SfxPlan; issues: SfxValidationIssue[]; planned: number }> {
  const raw = await provider.complete({
    system: SFX_SYSTEM,
    user: buildSfxUserPrompt(transcript, sheet, sounds, level, timeline, directorContext),
    schema: SfxPlanSchema,
    schemaName: "sfx_plan",
    tier: "mechanical",
  });
  return {
    ...normalizeSfxPlan(raw, transcript, sounds, level, sheet, timeline),
    planned: raw.placements.length,
  };
}
