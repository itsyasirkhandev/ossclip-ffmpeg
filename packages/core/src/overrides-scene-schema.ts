import { z } from "zod/v4";
import {
  ElementTransformSchema,
  LayoutSchema,
  SceneAnchorSchema,
  SceneComponentIdSchema,
  sceneVisualOverrideFields,
  type ElementTransform,
} from "./scene-schema";
import type { TimeMap } from "./timemap";

export { ElementTransformSchema, type ElementTransform };

/**
 * A pinned scene window, in one of two clocks — the last unconverted
 * old-clock field in the doc (source-anchoring audit, 2026-08-26).
 *
 *   {startSec, endSec} — LEGACY: absolute OUTPUT seconds on the clock of the
 *     LAST RENDER. Semantics unchanged, and it stays in
 *     `remapOverridesThroughRecut`'s hands: a re-cut moves those numbers.
 *   {srcStart, srcEnd} — SOURCE seconds, the §155 principle ("key on the
 *     property the disruption cannot move") that `cuts[].src`,
 *     `cleanup.kept`, `splits[].src` and the caption keys already anchor on.
 *     RECUT-IMMUNE by construction: the remap passes it through untouched,
 *     and it is resolved onto whichever clock is in hand by
 *     `resolveTimingPin`.
 *
 * The same DELIBERATE divergence `SplitSchema.src` claims applies here: the
 * editor MAY write the src shape. A cut is a RANGE over props the editor did
 * not compute; a pinned window is a pair of POINTS on a clock the editor
 * holds exactly — the drag preview's own clock, converted at the gesture
 * (`previewClockMappers.toSourceSec` under a live veto,
 * `mapFromKeptSpans(spans).toSource` otherwise). That gesture-time
 * conversion IS the fix: with a veto live, the preview seconds spoke the
 * LIVE clock while `timing` spoke the last render's, so a dragged block was
 * stored seconds from where it was dropped and snapped back (or vanished) on
 * the next derive.
 *
 * No third shape and no dual-write: one of these is authoritative, and a
 * doc that recorded both would need a rule for which clock wins after a
 * re-cut moved only one of them.
 */
export const SceneTimingSchema = z.union([
  z.object({
    startSec: z.number().finite().nonnegative(),
    endSec: z.number().finite().nonnegative(),
  }),
  // `.finite()` stated rather than assumed, `SplitSchema`'s reasoning: an
  // overflowing literal (`1e400`) parses to Infinity, and a non-finite
  // source second would resolve through `TimeMap` into a window nothing can
  // render.
  z
    .object({
      srcStart: z.number().finite().nonnegative(),
      srcEnd: z.number().finite().nonnegative(),
    })
    // Ordered, because unlike the legacy arm there is no downstream clamp
    // that could rescue it: `resolveTimingPin` maps both edges through the
    // same map, so an inverted pair stays inverted and reaches `SceneLayer`,
    // which assumes increasing windows.
    .refine((t) => t.srcEnd > t.srcStart, { message: "srcEnd must be after srcStart" }),
]);
export type SceneTiming = z.infer<typeof SceneTimingSchema>;

/** The src-anchored arm of `SceneTimingSchema` — a guard, so no consumer
 * re-derives the discriminant (and gets it subtly wrong on a doc where a
 * legacy entry happens to carry an extra key). */
export function isSrcTiming(timing: SceneTiming): timing is { srcStart: number; srcEnd: number } {
  return "srcStart" in timing;
}

export const SceneOverrideSchema = z.object({
  /** Merged over the producer's props, key by key. */
  props: z.record(z.string(), z.unknown()).default({}),
  /** Per-element nudges, keyed by the component's `data-edit-id`. */
  elements: z.record(z.string(), ElementTransformSchema).default({}),
  /**
   * An absolute window. Setting this PINS the scene: it stops tracking the
   * words it was anchored to, which is why the UI has to say so out loud.
   * `SceneTimingSchema` above owns which clock the numbers speak.
   */
  timing: SceneTimingSchema.optional(),
  /**
   * Component/layout swaps (design spec Scope: v1 in-scope). Optional — most
   * scenes never touch these — and validated against the same enums the
   * producer itself is constrained to, so an override can't name a component
   * or layout that doesn't exist in the registry.
   */
  component: SceneComponentIdSchema.optional(),
  layout: LayoutSchema.optional(),
  /**
   * How the VIDEO sits inside this scene's slot, when the automatic
   * face-aware crop gets it wrong.
   *
   * The motivating case: a `pip-bubble` fed a portrait canvas is cover-cropped
   * width-first, which puts the head at ~120% of the circle's diameter — and
   * that ratio is fixed no matter how large the bubble is, so no constant can
   * fix it. Zooming out inside a round mask would leave crescent gaps, so the
   * automatic path leaves it and this is the escape hatch: `scale` below 1
   * shows more of the source (the gap fills with the stage backdrop), `dy`
   * nudges the crop up or down.
   *
   * Deliberately per SCENE, not global: it is a property of one layout meeting
   * one moment's framing, which is exactly what the editor is for.
   */
  ...sceneVisualOverrideFields,
  /**
   * The graphic slot, reshaped by hand (PLAN 2026-07-31 Task 2) — frame
   * fractions like every other rect. Validated HERE even though
   * `SceneCueSchema.graphicRect` is not: this one is hand-editable user
   * data, and §35's lesson is that validators are the constraint. The
   * renderer additionally clamps into the platform-safe area at draw time.
   */
  graphicRect: z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      w: z.number().min(0.08).max(1),
      h: z.number().min(0.05).max(1),
    })
    .optional(),
  /**
   * The word range of the cue this edit was made against, stamped by the
   * editor at save time (stampSceneAnchors). This is the edit's IDENTITY
   * across a re-plan: ids are positional (`scene-${i}`) and a re-plan can
   * hand an id to a different moment — matching on the anchor instead is
   * what stops that edit landing there silently (handoff-edit-anchoring).
   * Optional: docs written before this field keep id-only behaviour, the
   * same no-retroactive-protection posture §137 took for captions.
   */
  anchor: SceneAnchorSchema.optional(),
  /**
   * The scene is deleted — SOFTLY (PLAN 2026-07-30 Task C): the cue drops
   * from the render (`dropHiddenCues`) and its window becomes a plain take,
   * but the plan still has the scene and the timeline shows a restorable
   * ghost. Restore DELETES this key rather than writing `false`, matching
   * `clearVideo`/`clearTiming`: an explicit `hidden: false` would still be
   * an override with nothing to say.
   */
  hidden: z.boolean().optional(),
});
export type SceneOverride = z.infer<typeof SceneOverrideSchema>;

/**
 * One retyped caption word (PLAN 2026-07-29 Task 7, scope (a) — decided with
 * the author: 1:1 in-place retype, timing untouched).
 *
 * Keyed by the word's SOURCE time since §137 (`captionKeyFor` below — the
 * original positional key is what a user cut broke), GUARDED by the text that
 * was there when the edit was made — the same verification-anchor pattern as
 * `AppliedRepair.heard` (§17). Captions are derived (repaired transcript
 * through the TimeMap), so a changed cleanup level or repair set can still
 * re-word the stream under an anchor that survived; the guard means a stale
 * edit is DROPPED WITH A LOG rather than silently landing on the wrong word.
 */
export const CaptionEditSchema = z.object({
  /** The replacement text. */
  text: z.string().min(1).max(80),
  /** The word this edit replaced — the stale-index guard. */
  was: z.string(),
});
export type CaptionEdit = z.infer<typeof CaptionEditSchema>;

/**
 * A free-text rewrite of a contiguous caption word RUN (2026-08-18) — the one
 * deliberate relaxation of the 1:1 retype contract, for range edits only.
 * Single-word retype (`CaptionEditSchema` above) is untouched, and
 * `transcript.words` is NEVER spliced — scene anchors are raw indices into it
 * — so everything happens on the derived `CaptionLine[]`
 * (`applyCaptionRangeEdits` below).
 *
 * Endpoints are anchored by §137 source-time keys (`captionKeyFor`), so a
 * user cut elsewhere cannot shift the run. `was` is the NFC-normalized,
 * space-joined BASE text of the run — the `captionEditWas` base-truth rule,
 * run-wide: the reducer scrubs every per-word retype inside the interval in
 * the same commit that stores the entry, so the run `applyCaptionRangeEdits`
 * reads at apply time IS the base run, and a live (post-retype) join would
 * fail the guard forever. A WHOLE-RUN stale guard: if any word in the run is
 * re-worded or cut later, the entire edit is reported dropped, never
 * partially guessed at. Identity is the `(fromKey, toKey)`
 * pair — retyping the run back to its `was` DELETES the entry (the
 * clearVideo/`patchCaption` rule). An array like `cuts`, `.default([])` so
 * every pre-existing overrides.json parses byte-identically. NEVER
 * legacy-keyed: the field postdates §137, so `migrateCaptionKeys` must not
 * process it — there are no positional range edits to upgrade.
 */
export const CaptionRangeEditSchema = z.object({
  fromKey: z.string().regex(/^w\d+$/),
  toKey: z.string().regex(/^w\d+$/),
  text: z.string().min(1).max(400),
  was: z.string(),
});
export type CaptionRangeEdit = z.infer<typeof CaptionRangeEditSchema>;

/**
 * The `was` a caption edit should store (R15 §59). The FIRST edit's `was` is
 * the base truth (the word as transcribed); every later re-edit of the same
 * index sees the LIVE (already-edited) text, and storing that as `was` would
 * make `applyCaptionEdits`' stale-guard drop the edit against the base lines.
 * Preserving the existing entry's `was` keeps the guard anchored to the base
 * — and makes "retyped back to the original" detectable, which is when the
 * override should clear entirely.
 */
export function captionEditWas(
  captions: Record<string, CaptionEdit>,
  key: string,
  seen: string,
): string {
  return captions[key]?.was ?? seen;
}

/**
 * The `was` a RANGE edit should store — `captionEditWas` for the
 * `(fromKey, toKey)` pair. The first edit's `was` is the base truth; a
 * re-edit of the SAME run (its endpoints are re-minted verbatim, see
 * `applyCaptionRangeEdits`' srcStart minting) sees the LIVE, already-rewritten
 * text, and storing that as `was` would stale the guard against the base
 * lines the next apply runs on. Preserving the existing pair's `was` keeps
 * the guard anchored to the base — and makes "retyped back to the original"
 * detectable, which is when the entry should clear entirely.
 */
export function captionRangeEditWas(
  rangeEdits: readonly CaptionRangeEdit[],
  fromKey: string,
  toKey: string,
  seen: string,
): string {
  return rangeEdits.find((e) => e.fromKey === fromKey && e.toKey === toKey)?.was ?? seen;
}

/**
 * The id a pre-§137 split gets when it is upgraded: the output milliseconds of
 * whatever `at` the file holds NOW.
 *
 * Load-bearing for the migration — a saved doc hiding `scene-0@600` should
 * still match that half after the upgrade — but ONLY for a doc that has not
 * already been through a re-anchoring produce run, and the distinction is not
 * cosmetic (final review, Important 3). `at` is the one thing a re-cut moves,
 * so on a doc the §137 bug already damaged this reproduces the CURRENT time,
 * not the original: the field workdir's live `overrides.json` holds
 * `splits: [0]`, mints id `"0"`, and its saved `scene-0@600` matches nothing.
 * There is no better derivation available — the original ms is genuinely gone
 * from a re-anchored file, and nothing on disk records it — so the honest
 * statement is that a doc damaged BEFORE this fix landed cannot recover its
 * split-half overrides, and only `overrides.json.bak` can (which is why
 * `produce`'s write gate must not spend it; final review, Critical 2).
 */
export function legacySplitId(at: number): string {
  return String(Math.round(at * 1000));
}

export const SplitSchema = z.union([
  // `.finite()` is stated rather than assumed. JSON has no Infinity literal
  // but an overflowing one (`1e400`) parses to it, and a non-finite `at`
  // would derive `id: "Infinity"` — one shared name for every such split,
  // the same garbage-derived-key failure `captionKeyFor` refuses for caption
  // words. zod v4's `z.number()` already rejects non-finite where v3's did
  // not, so this is a requirement written down at the site instead of a
  // default that has already changed once underneath this file.
  //
  // `src` (cut-review rework, 2026-08-26) is the split's SOURCE second — the
  // §155 principle ("key on the property the disruption cannot move")
  // applied to splits, the way `cuts[].src`, `cleanup.kept` and the caption
  // keys already anchor. When present it is AUTHORITATIVE and the split is
  // recut-immune (`remapOverridesThroughRecut` passes it through untouched);
  // `at` then survives only as the historical old-clock record, the
  // `cuts[].startSec` posture. Three shapes, all meaningful:
  //   {at}       — legacy doc; produce backfills `src` once via priorMap.
  //   {at, src}  — a normal ⌘B: the editor dual-writes both.
  //   {src}      — ⌘B INSIDE revived material (a kept cleanup removal): no
  //                old-clock image exists, and none is invented.
  //
  // DELIBERATE divergence from the `cuts[].src` editor-never-writes rule:
  // the editor MAY write `splits[].src`. A cut is a RANGE drawn on props the
  // editor did not compute, resolvable only against produce's priorMap; a
  // split is a POINT on a clock the editor itself holds exactly —
  // `newMap.toSource(liveSec)` under a live veto (`livePreviewMap` builds
  // that very map client-side), `mapFromKeptSpans(spans).toSource` otherwise.
  z
    .object({
      at: z.number().finite().nonnegative().optional(),
      src: z.number().finite().nonnegative().optional(),
      id: z.string().min(1),
      ownFraming: z.boolean().optional(),
    })
    .refine((s) => s.at !== undefined || s.src !== undefined, {
      message: "a split needs `at` or `src`",
    }),
  // Legacy: a bare number, upgraded in place so every overrides.json written
  // before §137 parses and keeps its split-half overrides attached.
  z
    .number()
    .finite()
    .nonnegative()
    // `src: undefined` spelled out so both union arms share one output
    // shape — consumers read `s.src` without narrowing the arm first.
    .transform((at) => ({
      at: at as number | undefined,
      src: undefined as number | undefined,
      id: legacySplitId(at),
      ownFraming: undefined as boolean | undefined,
    })),
]);
export type Split = z.infer<typeof SplitSchema>;

/** A split resolved onto ONE clock — what `splitCues` actually consumes.
 * `resolveSplitPoints` (src-aware, needs a TimeMap) and `atSplitPoints`
 * (old-clock, no map needed) both produce this. */
export interface ResolvedSplitPoint {
  at: number;
  id: string;
}

/** The splits that carry an old-clock `at` — the editor's pass-1 input (its
 * cue windows speak the last render's clock) and the no-map fallback. A
 * src-only split is NOT here by definition; it applies via
 * `resolveSplitPoints` on the clock the map defines. */
export function atSplitPoints(splits: readonly Split[]): ResolvedSplitPoint[] {
  return splits.flatMap((s) => (s.at !== undefined ? [{ at: s.at, id: s.id }] : []));
}

/**
 * The graphic pass's points: `atSplitPoints` minus every split whose `src` is
 * in material `map` removes.
 */
export function pass1SplitPoints(
  splits: readonly Split[],
  map: TimeMap | null,
): ResolvedSplitPoint[] {
  const live =
    map === null
      ? splits
      : splits.filter((s) => s.src === undefined || map.toOutput(s.src) !== null);
  return atSplitPoints(live);
}

/**
 * Resolve every split onto the clock `map` defines. `src` wins when present
 * (the authoritative anchor); a src whose `toOutput` is null sits inside
 * material the CURRENT cut removes — the split is INERT this run, skipped
 * with a report, never clamped to a seam (`cleanup.kept`'s inert-entry
 * posture: the doc keeps it, and it wakes up when that material is kept
 * again). A src-less split passes its old-clock `at` through — meaningful
 * only when `map` IS that old clock, which is produce's situation after
 * `remapOverridesThroughRecut` re-anchored it, and the editor's pass-1.
 */
export function resolveSplitPoints(
  splits: readonly Split[],
  map: TimeMap,
): { points: ResolvedSplitPoint[]; reports: string[] } {
  const points: ResolvedSplitPoint[] = [];
  const reports: string[] = [];
  for (const s of splits) {
    if (s.src !== undefined) {
      const at = map.toOutput(s.src);
      if (at === null) {
        reports.push(
          `split "${s.id}" sits in removed material (source ${s.src.toFixed(3)}s) — ` +
            `inert until that material is kept again`,
        );
        continue;
      }
      points.push({ at, id: s.id });
    } else if (s.at !== undefined) {
      points.push({ at: s.at, id: s.id });
    }
  }
  return { points, reports };
}

/**
 * A split id that no split in `existing` already holds.
 *
 * Uniqueness is load-bearing (§137): the id is the ONLY thing tying an
 * override to a split half — `splitCues` names the half `${rootId}@${id}` and
 * `dropHiddenCues` filters on that exact string — so two splits sharing an id
 * mint two cues with one name, and deleting one half deletes both, as does
 * any framing or timing edit on it.
 *
 * Decoupling `id` from `at` is what made this reachable. While the id was
 * recomputed from the time, two ids could only collide if two splits sat
 * within 0.5ms of each other, which `SPLIT_MIN_PIECE_SEC` forbids. Now a
 * split minted at 1.2s and re-anchored to 0.6s by a re-cut still holds
 * `"1200"`, so ⌘B at 1.2s again asks for an id that is taken — and
 * `addSplit`'s dedupe cannot see it, because that compares `at` and 0.6 is
 * nowhere near 1.2.
 *
 * The suffix is a COUNTER, deliberately, not a nonce or a timestamp: this
 * value is persisted in the user's `overrides.json` and names a cue, so it
 * has to be reproducible from the doc alone.
 */
export function mintSplitId(at: number, existing: readonly Split[]): string {
  const base = legacySplitId(at);
  const taken = new Set(existing.map((s) => s.id));
  let suffix = 1;
  let candidate = base;
  while (taken.has(candidate)) {
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

/**
 * The key an SFX edit is stored under: `${soundId}@${word}` of the PLANNED
 * placement it edits.
 *
 * Content-derived, not positional, for §137's reason applied to a track of
 * instants: an index into `production.json`'s `sfx.placements` is exactly the
 * key a re-plan renumbers, and the placement a user muted would come back as
 * the placement after it. The pair (which sound, which word) IS the identity
 * of a placement — the plan cannot hold two of them (`normalizeSfxPlan`'s
 * spacing pass drops the second effect within 1.5s, and two placements on one
 * word are 0s apart) — so the key survives a re-plan whenever the placement
 * itself does, and stales exactly when it does not.
 *
 * `@` is the separator the split-half namespace already uses (`splitCues`),
 * and it is why an ADDED placement's id may not contain one (see
 * `SfxAddedPlacementSchema`): the two namespaces share this record's
 * vocabulary in the editor, and one spelling must never read as the other.
 */
export function sfxPlacementKey(placement: { soundId: string; word: number }): string {
  return `${placement.soundId}@${placement.word}`;
}

/**
 * One edited planned placement. Every field is optional and ABSENT MEANS
 * "as planned" — this is a patch over the plan, not a replacement for it, so
 * a user who only dragged a marker stores `{word}` and still inherits a later
 * re-plan's gain for that sound.
 *
 * `muted` NEGATES a planned placement rather than deleting the entry (the
 * plan's own record is in production.json and produce rewrites it every run,
 * so there is nothing to delete there): the placement drops out of the render
 * and the editor still has something to show as a restorable ghost, the
 * `SceneOverrideSchema.hidden` contract. Restore DELETES the key rather than
 * writing `muted: false` — an override with nothing to say (the
 * clearVideo/restoreScene rule).
 *
 * `gain` shares the sound library's own 0–2 range (`SfxSoundSchema.gain`), and
 * the two multiply at resolve time (`resolveSfxCues` does the ONE
 * multiplication).
 */
export const SfxPlacementEditSchema = z.object({
  /** Retimed to another transcript word — word indices, never seconds. */
  word: z.number().int().nonnegative().optional(),
  /** Swapped for another sound in the library. */
  soundId: z.string().min(1).optional(),
  gain: z.number().min(0).max(2).optional(),
  muted: z.boolean().optional(),
});
export type SfxPlacementEdit = z.infer<typeof SfxPlacementEditSchema>;

/**
 * A placement the USER added, which the model never planned.
 *
 * It carries its own `id` because it has no plan entry to be keyed against:
 * `${soundId}@${word}` would re-key itself the moment the user dragged or
 * swapped it, and an array index would renumber on every delete —
 * `mintSplitId`'s reasoning, and the id is a persisted name for the same
 * reason (it must be reproducible from the doc alone, so it is minted once and
 * never recomputed).
 *
 * The pattern forbids `@` deliberately: `sfxPlacementKey` builds planned keys
 * with it, and an added id that could spell one would let a stale-key report
 * name something that is not a plan key at all — the kept-takes rule ("minting
 * `@` names here would collide with the split-id namespace"). It also forbids
 * `/`, `.` and everything else that could read as a path: this id is a NAME,
 * and nothing may ever resolve a file against it.
 *
 * Uniqueness is the minter's job, not the schema's: nothing in this module
 * indexes by the id (an added placement is a plain array entry here), so a
 * duplicate costs the editor a confused selection, and REFUSING the document
 * would cost the user their whole edit layer — produce throws on an invalid
 * overrides.json by design.
 */
export const SfxAddedPlacementSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  soundId: z.string().min(1),
  word: z.number().int().nonnegative(),
  gain: z.number().min(0).max(2).optional(),
});
export type SfxAddedPlacement = z.infer<typeof SfxAddedPlacementSchema>;

export const MIN_CAPTION_SEC = 0.05;
