import { z } from "zod/v4";
import { CaptionThemeIdSchema } from "./captions";
import { ColorGradeSchema } from "./color-grade";
import { RelightConfigSchema } from "./relight";
import { FrameStyleSchema } from "./frame-style";
import { ThemeSchema, type Theme } from "./scene-schema";
import { OverlayEntrySnapshotSchema, OverlayPlacementSchema, RemovalReasonSchema } from "./schema";
import { RedactionSchema } from "./redactions";
import { ZoomRegionSchema } from "./zoom-regions";
import { ScreenFocusCueSchema } from "./screen-focus";
import { AddedSceneSchema } from "./added-scenes";
import { normalizeTakeLooks } from "./take-looks";
import {
  CaptionEditSchema,
  MIN_CAPTION_SEC,
  CaptionRangeEditSchema,
  SceneOverrideSchema,
  SfxAddedPlacementSchema,
  SfxPlacementEditSchema,
  SplitSchema,
} from "./overrides-scene-schema";

const ThemeOverrideSchema = z.object(
  Object.fromEntries(
    Object.entries(ThemeSchema.shape).map(([key, field]) => [
      key,
      (field instanceof z.ZodDefault ? field.unwrap() : field).optional(),
    ]),
  ) as unknown as { [K in keyof typeof ThemeSchema.shape]: z.ZodOptional<z.ZodTypeAny> },
) as z.ZodType<Partial<Theme>>;

const TakeLookEntryInputSchema = z.object({
  srcIn: z.number(),
  srcOut: z.number(),
  look: SceneOverrideSchema.pick({
    video: true,
    pip: true,
    layout: true,
    captionY: true,
    captionScale: true,
  }),
});

export const OverrideDocSchema = z.object({
  /** Global style tokens — the look is a system, so these are not per-element. */
  theme: ThemeOverrideSchema.default({}),
  /**
   * Optional per-project caption theme preset (`default`, `founder`, `punch`,
   * `boxed`, `minimal`). Wins over `--caption-theme` and `~/.clipyk/config.json`.
   */
  captionTheme: CaptionThemeIdSchema.optional(),
  /**
   * Doc-global color grade — the `ColorGradeSchema` shape, or `false` for
   * "explicitly no grade on this project". Doc-global like `theme`: a grade
   * is one decision about the whole output, not a per-scene key. Optional
   * with NO default (the `captionsHidden` rule) so every overrides.json
   * written before the key existed parses byte-identically — but UNLIKE
   * `captionsHidden`, an explicit `false` is meaningful and kept: it
   * disables a config-level default grade for this one project, which
   * deleting the key cannot express (absent means "let the flag, then the
   * config, decide" — `resolveProductionColorGrade` in produce.ts owns that
   * precedence). Schema-valid is not yet USABLE: an unknown preset id passes
   * here (the schema cannot list what exists without going stale) and is
   * caught by `resolveColorGrade` at the consumer, where it warns and falls
   * through to the next layer instead of failing the whole doc. Timeless —
   * no seconds anywhere — so `remapOverridesThroughRecut`'s `...doc` spreads
   * carry it through a recut untouched.
   */
  colorGrade: z.union([ColorGradeSchema, z.literal(false)]).optional(),
  /**
   * Doc-global local RVM studio relighting (Tier 1 Pro).
   * Absent means inherit CLI/default (off); `false` disables relighting for this project.
   */
  relight: z.union([RelightConfigSchema, z.literal(false)]).optional(),
  /**
   * Captions OFF for the whole video. Doc-global like `theme`, deliberately
   * NOT a per-scene key: visibility is one decision about the output —
   * `captionY`/`captionScale` (per scene, above) style captions, this one
   * removes the track. Optional with NO default so every overrides.json
   * written before the key existed parses byte-identically; absent means
   * visible, and the editor DELETES the key rather than writing `false`
   * (the clearVideo/restoreScene rule — an explicit false is still an
   * override with nothing to say). Produce ORs this with `--no-captions`
   * (`resolveCaptionsHidden`, apps/cli/src/produce.ts): either surface can
   * hide, neither can force captions back on over the other.
   */
  captionsHidden: z.boolean().optional(),
  /**
   * Global graphics OFF switch: leaves out every graphic cue and image
   * overlay in the preview and the render. Absent means visible.
   */
  graphicsHidden: z.boolean().optional(),
  zoomRegions: z.array(ZoomRegionSchema).optional(),
  /**
   * Doc-global frame styling — background plus the padding/radius/shadow/
   * border chrome. Doc-global like `theme`: the frame around the picture is
   * one decision about the whole output, not a per-scene key.
   *
   * Optional with NO default, so every overrides.json written before the key
   * existed parses byte-identically, and ABSENT MEANS OFF: a run that never
   * touched it writes no `frameStyle` into render-props.json and renders
   * pixels identical to a pre-feature one. Present-but-empty is a full set of
   * values, because FrameStyleSchema defaults every field — the editor writes
   * `{}` when the user first reaches for the panel ("seed on first use") and
   * reset writes it back.
   *
   * Unlike `colorGrade` there is no `false` form: `colorGrade` needs one
   * because a config-level default grade must be defeatable, and there is no
   * config layer here to defeat.
   */
  frameStyle: FrameStyleSchema.optional(),
  scenes: z.record(z.string(), SceneOverrideSchema).default({}),
  /** Retyped caption words, keyed by the word's source time (§137). */
  captions: z.record(z.string(), CaptionEditSchema).default({}),
  /**
   * Per-word caption HIDES ("delete word from captions") — non-destructive:
   * the word stays in the transcript and in the video's audio; only the
   * rendered caption drops it. Keyed by the word's source time
   * (`captionKeyFor`, §137) like `captions` above, so a user cut never
   * shifts a hide onto a different word. `was` is the LIVE (post-retype)
   * text at hide time — hides apply AFTER retypes (`applyCaptionLayers`
   * below) — the same stale-guard contract as `CaptionEditSchema.was`:
   * a re-derived stream under a surviving anchor drops the hide WITH A
   * REPORT rather than deleting the wrong word. Restore DELETES the key
   * (the restoreScene/captionsHidden rule — an entry with nothing to say is
   * still an override), and `.default({})` keeps every pre-existing
   * overrides.json parsing byte-identically. This field NEVER existed in
   * the legacy positional-key era, so `migrateCaptionKeys` must NOT process
   * it — there are no legacy hides to upgrade.
   */
  captionWordsHidden: z.record(z.string(), z.object({ was: z.string() })).default({}),
  /**
   * Multi-word free-text rewrites — see `CaptionRangeEditSchema` for the
   * whole contract (endpoint anchoring, the whole-run `was` guard, identity
   * by pair, why it is never legacy-keyed). Applied between per-word retypes
   * and hides (`applyCaptionLayers`).
   */
  captionRangeEdits: z.array(CaptionRangeEditSchema).default([]),
  /**
   * Per-LINE caption TIMING nudges — "when does this caption appear, and when
   * does it leave". Stored as DELTAS against the DERIVED window (`lead` moves
   * the line's OPENING seam, `tail` its CLOSING seam), keyed by the LINE's
   * FIRST WORD's SOURCE time (`captionKeyFor`, §137). Deltas over source keys
   * make the record recut-immune for free: a recut rebuilds every derived
   * `start`/`end` through the new TimeMap and the deltas simply re-apply on
   * top — zero work in `remapOverridesThroughRecut`, the same property every
   * other caption record leans on (captions.ts:14-20: `srcStart` is the one
   * field a re-cut cannot move). Restore DELETES the key, and a patch whose
   * deltas are both under 1ms in magnitude also deletes (the clearVideo/
   * patchCaption clear-override rule — a nudge of nothing is still an
   * override). `.default({})` keeps every pre-existing overrides.json parsing
   * byte-identically, and the field NEVER existed in the legacy
   * positional-key era, so `migrateCaptionKeys` must not process it.
   *
   * PER LINE, NOT PER WORD, and that is the whole point of the field. It
   * replaces `captionWordTiming` (deleted 2026-08-18), which stored the same
   * shape against individual WORDS and was measured to be MATHEMATICALLY
   * INERT: on a live workdir (117 lines / 301 words) 116/116 inter-line gaps
   * were exactly 0.0, 184/184 intra-line word boundaries exactly 0.0,
   * `line.start === words[0].start` 117/117 and `line.end === lastWord.end`
   * 117/117 — `transcribe.ts` chains words (`next.start = w.end`) and
   * `captions.ts:203-213`'s hold pass clamps each line's end to the next
   * line's start, so the caption stream is a GAP-FREE PARTITION. A per-word
   * clamp of `[max(lineStart, prevEnd), min(lineEnd, nextStart)]` therefore
   * collapsed to exactly `[w.start, w.end]` for EVERY word: the user dragged,
   * every stored delta came back zero, and the reducer's sub-ms rule deleted
   * them again. Do not reintroduce word-level clamping against a packed
   * stream. Word stamps also only drive the karaoke highlight INSIDE a line's
   * `<Sequence>` window (CaptionTrack.tsx:228-229, 387) — "when a caption
   * appears" IS `line.start`/`line.end`, so timing has to move LINE windows.
   * The ±30s range is per SEAM, which is why it is wider than the old
   * per-word ±10s: a line may be dragged well clear of its neighbours, and
   * `applyCaptionLineTiming`'s sweep — not the schema — is what keeps seams
   * ordered and inside the track.
   */
  captionLineTiming: z
    .record(
      z.string(),
      z.object({
        lead: z.number().min(-30).max(30),
        tail: z.number().min(-30).max(30),
      }),
    )
    .default({}),
  /**
   * Per-LINE caption display WINDOWS — "show this caption from HERE to HERE",
   * an ABSOLUTE span in SOURCE seconds, keyed by the LINE's FIRST WORD's
   * SOURCE time (`captionKeyFor`, §137) like `captionLineTiming` above.
   * Written by the editor's audio-first timing tool, which does all of its
   * arithmetic against the waveform — SOURCE audio, the one clock a re-cut
   * cannot move — so what the user heard while dragging is literally what is
   * stored. Applied by `applyCaptionLineWindows` AFTER the nudge layer, which
   * is what makes a window the LAST word on a line it is stored for.
   *
   * ABSOLUTE, NOT A DELTA, and that is the difference from `captionLineTiming`
   * rather than a duplication of it. A nudge asks the derived window to move a
   * bit and therefore has to be interpreted against whatever the derivation
   * produced this run; a window states the answer. That is why this record
   * needs NO SWEEP, NO COINCIDENCE RULE AND NO NEIGHBOUR WRITES: the sweep in
   * `applyCaptionLineTiming` exists to keep SEAM edits ordered, and an
   * absolute window is not a seam edit — the user placed it against the audio
   * and only the user gets to say two captions may not share a moment.
   * OVERLAP IS THEREFORE LEGAL here (the renderer mounts overlapping
   * `<Sequence>`s happily, `CaptionTrack.tsx`); the editor TINTS a conflict
   * instead of resolving it, because the neighbour it would have to move is
   * material the user may be about to place too.
   *
   * Recut-immune BY CONSTRUCTION — both the key and the value are source
   * seconds, so there is nothing in this record for `remapOverridesThroughRecut`
   * to re-anchor and it deliberately has no entry there (the `splits[].src`
   * property, and the reason the deltas above need none either). It DOES get
   * re-keyed by `rekeyCaptionRecords` when a range re-transcription moves the
   * stamps under it (Phase A): the KEY names a word whose stamp moved, and the
   * value is a window the user placed against audio that did not.
   *
   * The floor and the ordering are the schema's, not a clamp: a window
   * narrower than `MIN_CAPTION_SEC` is a delete wearing a timing gesture's
   * clothes (the constant's own docstring) and an inverted one would mirror
   * the line's word order through `scaleWordsIntoWindow`. The layer clamps
   * once more in OUTPUT seconds anyway, because a cut INSIDE the window can
   * narrow it however wide the source span was. `.default({})` keeps every
   * pre-existing overrides.json parsing byte-identically, and the field never
   * existed in the legacy positional-key era, so `migrateCaptionKeys` must not
   * process it.
   */
  captionLineWindows: z
    .record(
      z.string(),
      z
        .object({ srcStart: z.number(), srcEnd: z.number() })
        // The message states the floor literally rather than interpolating
        // the constant: this schema is built at module load, `MIN_CAPTION_SEC`
        // is declared further down, and a template literal here would read it
        // in its temporal dead zone (the refine CALLBACK runs at parse time,
        // long after, so it may name it).
        .refine((w) => w.srcEnd - w.srcStart >= MIN_CAPTION_SEC, {
          message:
            "caption window must be at least 50ms (MIN_CAPTION_SEC) wide, ordered start → end",
        }),
    )
    .default({}),
  /**
   * Scene split points (R16 §61 — Cmd/Ctrl+B at the playhead). Since the
   * cut-review rework (2026-08-26) `src` — SOURCE seconds — is the
   * authoritative anchor when present (recut-immune, the `cleanup.kept`
   * trick; see SplitSchema for the three shapes and the editor-may-write-src
   * divergence). `at` is the old-clock output second: authoritative only on
   * src-less legacy entries, where it still moves under
   * `remapOverridesThroughRecut`. `id` is minted once when the split is
   * created and NEVER recomputed (§137). The split half is named
   * `${rootId}@${id}`, so re-anchoring cannot rename the half out from under
   * a `hidden` (or any other) override on it — the bug that resurrected a
   * deleted scene in the field case.
   *
   * Time-anchored rather than scene-anchored on purpose: a re-plan can
   * rename or move scenes, and WHERE to cut is a decision about a MOMENT of
   * the footage. Applied by `splitCues` (over `resolveSplitPoints` /
   * `atSplitPoints`) after the plain fill, so a split lands on graphic cues
   * and takes alike.
   */
  splits: z.array(SplitSchema).default([]),
  /**
   * User cuts — ranges of the OUTPUT to remove, in the output seconds of the
   * CURRENT render-props (what the user saw when they cut) (PLAN 2026-08-04
   * Task 4). Optional-with-default like `splits` above, so an `overrides.json`
   * written before this field existed still parses unchanged. Consumed by
   * `produce.ts` (subtracted from the automatic cutlist's keep-spans) and by
   * `recut.ts`'s `remapOverridesThroughRecut`, which re-anchors every OTHER
   * absolute-output-seconds value in this doc through the resulting re-cut —
   * see that module's docstring for why a bare "shift everything after the
   * cut point" is not the actual rule.
   *
   * `src` (review fix wave, PLAN 2026-08-04 Task 4): a cut's `startSec`/
   * `endSec` alone are meaningless without knowing WHICH render-props they
   * were drawn against — a bare output-seconds pair has no faithful
   * representation once its own cut has happened (Task 4b's Bug A: remapping
   * it through the very recut it caused collapses it to a zero-width point).
   * `src` is the cut's resolved SOURCE-time range, computed once — the first
   * produce run that sees a `src`-less cut resolves it against the
   * render-props the user was looking at, and the write-back records it here
   * — and used directly, unconverted, on every run after that. `startSec`/
   * `endSec` are left exactly as the user drew them even once `src` exists:
   * a historical record of what render-props they were looking at, never
   * authoritative again once `src` is present.
   *
   * The editor MAY write `src` (cut-review rework, 2026-08-26 — the same
   * divergence `SplitSchema` documents for `splits[].src`, and it retires
   * this field's original editor-never-writes-src rule). The premise behind
   * that rule was that only produce can resolve a cut's source range; that
   * died with the client-side clock: `livePreviewMap`/`previewClockMappers`
   * (retime-preview.ts) build the SAME `TimeMap` over the render-props' own
   * `spans` that produce would resolve through, so the writer converts its
   * window at the gesture and stores the answer. Produce then consumes it
   * VERBATIM (`resolveCutSourceRanges`, recut.ts) — the arriving `src` wins,
   * exactly as it does for a src produce itself resolved — and the priorMap
   * fallback stays for legacy src-less entries, which is what keeps every
   * overrides.json written before this reading identically.
   *
   * Three shapes, all meaningful:
   *   {startSec, endSec}      — legacy/no-mapper: marked-only, produce
   *                             resolves `src` on the next run.
   *   {startSec, endSec, src} — the editor's normal write: the record plus
   *                             the anchor, resolved at write time.
   *   The record may be CLAMPED (or absent-in-spirit) when the window sits
   *   in revived material with no old-clock image — historical, never
   *   authoritative once `src` exists, so a clamped record is honest.
   *
   * `src` present also means LIVE-APPLIED in the editor: the preview
   * subtracts those ranges and genuinely stops playing the material
   * (retime-preview.ts's module doc). The rest of the original rule stands:
   * if a cut's range is ever edited/moved (not currently exposed, but the
   * rule holds for any future gesture that would), its `src` is DELETED
   * rather than carried forward, so the next produce re-resolves it against
   * the render-props current at that point rather than an anchor drawn for a
   * range that no longer means the same thing; Restore removes the WHOLE
   * entry, `src` included — there is no "not cut" state for one array entry
   * to hold.
   */
  cuts: z
    .array(
      z.object({
        startSec: z.number().nonnegative(),
        endSec: z.number().nonnegative(),
        src: z
          .object({ startSec: z.number().nonnegative(), endSec: z.number().nonnegative() })
          .optional(),
      }),
    )
    .default([]),
  /**
   * The user's VETO over the automatic cutlist (cut review step 3). `cuts`
   * above is the user ADDING a removal; this is the user DECLINING one the
   * pipeline proposed — opposite directions, deliberately not merged.
   * Consumed by `applyCleanupChoices` (cutlist.ts, which owns the matching
   * semantics), in produce and in the editor alike.
   *
   * `reasons` are the category master switches ("keep all pauses"). Only
   * `false` is ever WRITTEN — a `true` entry restates the default, and the
   * editor DELETES the key instead (the `hidden`/`captionsHidden` rule: an
   * override with nothing to say). A `true` on disk is still parsed and
   * means default, tolerantly. `user` and `clip` keys parse but are inert
   * (`cleanupVetoable`): declining your own cut is Restore on the cut, and
   * "keeping" the --clip window's removal would silently un-clip the video.
   *
   * `kept` are individual vetoes, in SOURCE seconds — and that anchoring is
   * the whole trick, same as `cuts[].src` above: a bare output-seconds pair
   * is meaningless once its own re-cut has happened, while source time is
   * stable across every re-cut. This layer is therefore RECUT-IMMUNE BY
   * CONSTRUCTION and — unlike `splits` and `scenes[*].timing` — needs NO
   * entry in `remapOverridesThroughRecut`. Matching against the (possibly
   * re-produced) cutlist is by OVERLAP, never float equality of endpoints;
   * `vetoedRemovals` (cutlist.ts) states why.
   *
   * Optional-with-default like `splits`/`cuts`, so every overrides.json
   * written before the key existed parses byte-identically; absent means
   * today's behaviour exactly.
   */
  cleanup: z
    .object({
      reasons: z.partialRecord(RemovalReasonSchema, z.boolean()).default({}),
      kept: z
        .array(z.object({ srcIn: z.number().nonnegative(), srcOut: z.number().nonnegative() }))
        .default([]),
      /**
       * DISMISSED proposals ("not a retake", cut-review rework 2026-08-26) —
       * the user says the classification itself was wrong: the marker leaves
       * the lane, the material is ordinary footage, and the state survives
       * re-produce (buildCutlist re-proposes, the overlap match suppresses).
       * SOURCE seconds and overlap-matched exactly like `kept` — recut-immune
       * by construction. Distinct from `kept` on purpose: a veto says "remove
       * proposed, I decline it (this once)", a dismissal says "there was
       * nothing to remove"; `vetoedRemovals` must not paint a dismissed
       * marker as "kept · retake". One state per range: the editor's dismiss
       * action deletes any overlapping `kept` entry. `user`/`clip` spans are
       * never dismissible (`cleanupVetoable`). Optional-with-default like
       * `kept` — absent parses byte-identically to today.
       */
      dismissed: z
        .array(z.object({ srcIn: z.number().nonnegative(), srcOut: z.number().nonnegative() }))
        .default([]),
    })
    .default({ reasons: {}, kept: [], dismissed: [] }),
  /**
   * The user's layer over the `--sfx` placement plan (2026-08-29): retime,
   * swap, gain and mute on what the model planned, plus placements of the
   * user's own. Applied by `applySfxOverrides` in produce, between loading the
   * plan and resolving it to cues.
   *
   * ONE record, in overrides.json, and deliberately NOT a `sfx-reviewed.json`
   * beside `scenes-reviewed.json`: scene review needed its own file because it
   * predates the override doc, and SFX has this doc from day one. So there is
   * exactly one write path (the editor's `PUT /api/overrides`) and exactly one
   * thing a render replays.
   *
   * Optional with NO default, the `captionsHidden` rule: every overrides.json
   * written before this key existed parses byte-identically, and a project
   * that never touched a sound effect grows no key. Absent means "the plan, as
   * planned".
   *
   * RECUT-IMMUNE BY CONSTRUCTION, so it deliberately has no entry in
   * `remapOverridesThroughRecut` (the `cleanup.kept`/`captionLineWindows`
   * property): every value in here is a WORD INDEX or an id, and
   * `transcript.words` is never spliced — a re-cut moves output seconds, which
   * this record does not hold. The output instant is re-derived through the
   * new TimeMap on every run (`resolveSfxCues`).
   */
  sfx: z
    .object({
      /** Keyed by `sfxPlacementKey` — see `SfxPlacementEditSchema`. */
      edits: z.record(z.string(), SfxPlacementEditSchema).default({}),
      added: z.array(SfxAddedPlacementSchema).default([]),
    })
    .optional(),
  /**
   * User-edited or manual credential redaction regions, anchored in SOURCE
   * seconds and normalized 0..1 source-frame coordinates.
   *
   * Source-anchored like `cleanup.kept` and `captionLineWindows`, so this
   * array is recut-immune by construction: `remapOverridesThroughRecut`'s
   * `...doc` spread passes it through untouched, and `resolveRedactions`
   * re-projects each `[srcStart, srcEnd]` through the active `TimeMap` on
   * every render. `.default([])` keeps pre-existing `overrides.json` files
   * parsing unchanged.
   */
  redactions: z.array(RedactionSchema).default([]),
  /**
   * Auto-detected redaction ids the user explicitly dismissed/deleted in the
   * web editor. Optional with no default so pre-existing overrides.json files
   * stay byte-identical when unused.
   */
  hiddenRedactions: z.array(z.string()).optional(),
  screenFocus: z.array(ScreenFocusCueSchema).optional(),
  hiddenScreenFocus: z.array(z.string()).optional(),
  overlays: z
    .object({
      edits: z
        .record(
          z.string(),
          OverlayPlacementSchema.pick({
            look: true,
            durationSec: true,
            sound: true,
            rect: true,
          }).extend({
            entryId: z.string().optional(),
            word: z.number().int().nonnegative().optional(),
            removed: z.boolean().optional(),
          }),
        )
        .default({}),
      added: z
        .array(OverlayPlacementSchema.extend({ id: z.string().regex(/^[A-Za-z0-9_-]+$/) }))
        .default([]),
      entries: z.array(OverlayEntrySnapshotSchema).default([]),
      skippedSuggestions: z.array(z.string()).optional(),
    })
    .optional(),
  /** Template graphics the author added in the editor. */
  addedScenes: z.array(AddedSceneSchema).optional(),
  /** Take looks attached to SOURCE time, normalized on parse. */
  takeLooks: z
    .array(z.unknown())
    .transform((raw) =>
      normalizeTakeLooks(
        raw.flatMap((item) => {
          const parsed = TakeLookEntryInputSchema.safeParse(item);
          return parsed.success ? [parsed.data] : [];
        }),
      ),
    )
    .optional(),
});
export type OverrideDoc = z.infer<typeof OverrideDocSchema>;

export const emptyOverrideDoc = (): OverrideDoc => OverrideDocSchema.parse({});
