import { z } from "zod/v4";
import {
  EntrancePresetSchema,
  LayoutSchema,
  SceneComponentIdSchema,
  SceneTransitionSchema,
  TextAnimationSchema,
} from "../scene-schema";
import { COVER_MAX_WORDS } from "../cover";
import { zoomRegionStyleFields } from "../zoom-regions";

export function cappedText(max: number): z.ZodType<string> {
  return z.preprocess((v) => {
    if (typeof v !== "string" || v.length <= max) return v;
    const cut = v.slice(0, max);
    const lastSpace = cut.lastIndexOf(" ");
    // Only honour a word boundary that keeps most of the budget; a single very
    // long word would otherwise collapse to nothing.
    return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd();
  }, z.string().max(max)) as z.ZodType<string>;
}

/** Call 1 — the editorial call (PHASE1 §4): moments, copy, component picks. */
export const MomentSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  purpose: cappedText(100),
  /** Short on-screen copy for this beat — the fallback TitleCard title. */
  onScreenCopy: cappedText(60),
  /** "none" = plain talking head with captions; otherwise a library component. */
  sceneKind: z.union([SceneComponentIdSchema, z.literal("none")]),
  /**
   * Stage layout for this scene (PLAN Task B). Optional so an older cached
   * beat sheet still parses; omitted means the component's registry default.
   * Feasibility is enforced by `repairMomentLayouts` either way — the schema
   * carries the request, the repair pass is the constraint (§35's lesson).
   */
  layout: LayoutSchema.optional().describe(
    "stage layout for this scene; omit for the component default. NEVER a layout the framing brief marks UNAVAILABLE for these words",
  ),
  transition: SceneTransitionSchema.optional().describe(
    "optional entrance/exit transition for this graphic (none, fade, slide, wipe)",
  ),
  textAnimation: TextAnimationSchema.optional().describe(
    "optional kinetic text style for TitleCard moments (default, typewriter, pop-words)",
  ),
  entrance: EntrancePresetSchema.optional().describe(
    "optional entrance animation preset (default, pop, slide-up, slide-left, fade, none)",
  ),
  rationale: cappedText(120).optional(),
});
export type Moment = z.infer<typeof MomentSchema>;

export const AiZoomRegionSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  ...zoomRegionStyleFields,
  reason: cappedText(100).optional(),
});
export type AiZoomRegion = z.infer<typeof AiZoomRegionSchema>;

export const AiVisualRedactionSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  w: z.number().finite().min(0.01).max(1),
  h: z.number().finite().min(0.01).max(1),
  label: cappedText(60).optional(),
});
export type AiVisualRedaction = z.infer<typeof AiVisualRedactionSchema>;

export const BeatSheetSchema = z.object({
  hook: cappedText(120),
  /**
   * Banner text for the cover image (FINDINGS §31). Written here rather than
   * by a second LLM call, because the producer is already choosing the hook —
   * this is the same editorial judgement, shortened for a thumbnail.
   */
  coverText: cappedText(60)
    .optional()
    .describe(
      `cover banner: at most ${COVER_MAX_WORDS} words, the hook compressed to a thumbnail headline`,
    ),
  /**
   * Raised from 12 to 24 (§118): with the alternation policy above, a cap of
   * 12 moments is a ceiling of ~6 graphics however long the take is. A 64s
   * take enumerating five features needs seven graphic beats — hook, five
   * features, payoff — and therefore ~14 moments to alternate between them.
   * The cap was binding before the coverage budget ever was.
   */
  moments: z.array(MomentSchema).min(1).max(24),
  zoomRegions: z.array(AiZoomRegionSchema).max(16).optional(),
  visualRedactions: z.array(AiVisualRedactionSchema).max(16).optional(),
});
export type BeatSheet = z.infer<typeof BeatSheetSchema>;

/**
 * The `--clip` highlight request (R19 §93d): asked for IN THE SAME editorial
 * call as the beat sheet — the producer is already reading the whole
 * transcript and ranking moments, so the window costs approximately nothing
 * here, and a second call would let two editorial judgements disagree.
 */
export const ClipHighlightSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  // cappedText, not a bare .max(200) (§151): this was the ONE capped string in
  // the beat sheet that REJECTED an overshoot instead of truncating it. That
  // asymmetry is load-bearing now — the agy request drops maxLength from the
  // wire schema precisely because every cap can be absorbed locally, and a
  // single rejecting field would turn a retry loop into a hard failure.
  reason: cappedText(200).describe(
    "one line: why THIS window is the strongest stretch of the take",
  ),
});
export type ClipHighlight = z.infer<typeof ClipHighlightSchema>;

export const ClipBeatSheetSchema = BeatSheetSchema.extend({
  highlight: ClipHighlightSchema.describe(
    "the single contiguous window to produce — every moment above must lie inside it",
  ),
});

/**
 * Bump whenever `producerSystem`/`buildBeatsUserPrompt` change what they ask
 * for: a prompt change changes the answer, so the beat-sheet/scenes cache key
 * carries this (the §78 cache-key posture, same role as
 * YOUTUBE_PROMPT_VERSION) — an old cached sheet must not survive a new prompt.
 *
 * v2: the system prompt stopped calling every output "vertical" (see
 * `producerSystem`).
 */
