import {
  emptyOverrideDoc,
  type ElementTransform,
  type Layout,
  type OverlayEntrySnapshot,
  type OverlayPlacement,
  type OverlayRect,
  type OverrideDoc,
  type Redaction,
  type RedactionRect,
  type RedactionStyle,
  type RemovalReason,
  type SceneComponentId,
  type SceneTiming,
  type StampMove,
} from "@ossclip/core/browser";

/** A hand-set graphic slot, frame fractions (R11 Task 2). */
export interface GraphicRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditState {
  doc: OverrideDoc;
  /** Snapshots, newest last. Undo is free because the doc is plain JSON. */
  past: OverrideDoc[];
  /** Undone snapshots, next-to-redo last (R17 §80). A NEW commit clears
   * this — the branch you undid away from is gone once you edit again,
   * which is the redo semantics every editor has. */
  future: OverrideDoc[];
  dirty: boolean;
  /** History length at the last save, so undoing past it re-marks dirty. */
  savedAt: number;
  /** The last commit's coalesce key + time — see COALESCE_MS. */
  lastCoalesce: { key: string; at: number } | null;
}

/**
 * Commits carrying the SAME coalesce key within this window collapse into
 * one undo step (PLAN 2026-07-30 Task B5): typing "0.62" into a number field
 * or scrubbing the zoom slider is one gesture, not four. Drags pass no key —
 * each drag is its own step — and two gestures separated by more than this
 * never merge, however identical their keys.
 */
export const COALESCE_MS = 600;

export type EditAction =
  | { type: "load"; doc: OverrideDoc }
  | { type: "patchProps"; sceneId: string; patch: Record<string, unknown>; coalesce?: string }
  | {
      type: "patchElement";
      sceneId: string;
      elementId: string;
      patch: ElementTransform;
      coalesce?: string;
    }
  | { type: "clearElement"; sceneId: string; elementId: string }
  /** Soft-delete ONE element (PLAN Task 2) — the element-level mirror of
   * `hideScene`/`restoreScene` below. */
  | { type: "hideElement"; sceneId: string; elementId: string }
  | { type: "restoreElement"; sceneId: string; elementId: string }
  /** The pinned window, in whichever clock the writer resolved at the
   * gesture (`SceneTimingSchema`) — stored VERBATIM: this reducer is not a
   * place where clocks get converted, because it has no map and could only
   * guess at which one the caller meant. */
  | { type: "patchTiming"; sceneId: string; timing: SceneTiming }
  | {
      type: "patchVideo";
      sceneId: string;
      patch: { scale?: number; dy?: number; dx?: number; autoZoom?: boolean; volume?: number };
      coalesce?: string;
    }
  | { type: "clearVideo"; sceneId: string }
  | {
      type: "patchPip";
      sceneId: string;
      patch: { cornerRadius?: number; x?: number; y?: number };
      coalesce?: string;
    }
  | { type: "clearPip"; sceneId: string }
  | { type: "patchCaptionY"; sceneId: string; y: number; coalesce?: string }
  | { type: "patchCaptionScale"; sceneId: string; scale: number; coalesce?: string }
  /** Clears BOTH caption style keys (position and scale) — one Reset. */
  | { type: "clearCaptionStyle"; sceneId: string }
  /** §56b's cheap bulk: ONE commit (one undo step) writing the same caption
   * style to every listed scene — "the captions are too low for this whole
   * video". R16 §64 rides along: scale fans out with position. */
  | { type: "patchCaptionStyleAll"; sceneIds: string[]; y?: number; scale?: number }
  | { type: "addSplit"; at?: number; src?: number }
  | { type: "clearTiming"; sceneId: string }
  /** The global Captions switch (doc-global `captionsHidden`) — one action
   * for both directions rather than a hide/restore pair, because the UI is
   * a single checkbox whose next state it already knows; the reducer keeps
   * the hideScene/restoreScene semantics (write `true` / DELETE the key,
   * no-op guard) either way. */
  | { type: "setCaptionsHidden"; hidden: boolean }
  /** The doc-global Color source/sliders — ONE action for all three states
   * the key can hold (`OverrideDocSchema.colorGrade`): `undefined` DELETES
   * the key (inherit produce's flag/config layers — the `setCaptionsHidden`
   * delete rule, because an absent key is a different decision from `false`
   * here, not just tidier), `false` is the explicit off, an object is the
   * editor's own grade. `coalesce` for the sliders — one scrub, one undo
   * step (B5). */
  | { type: "setColorGrade"; value: OverrideDoc["colorGrade"]; coalesce?: string }
  /** The doc-global background + frame (`OverrideDocSchema.frameStyle`).
   * `undefined` DELETES the key — feature off, byte-identical to a
   * pre-feature overrides.json — and an object seeds or updates it. Sliders
   * pass `coalesce` so one scrub is one undo step (the colorGrade rule).
   * `undefined` is also what the panel's per-section Reset uses when the
   * WHOLE feature turns off; a section reset writes a partial object
   * instead, restoring only that section's ScreenArc defaults. */
  | { type: "setFrameStyle"; value: OverrideDoc["frameStyle"]; coalesce?: string }
  | { type: "hideScene"; sceneId: string }
  | { type: "restoreScene"; sceneId: string }
  /** `startSec`/`endSec` are the OLD-clock historical record; `src` — when
   * the writer could resolve one (cut-review rework, 2026-08-26) — is the
   * SOURCE range, authoritative and live-applied. See the reducer case. */
  | {
      type: "cutChunk";
      startSec: number;
      endSec: number;
      src?: { startSec: number; endSec: number };
    }
  /** `index` is the entry's position in `doc.cuts` at the moment the caller
   * looked it up — identity, not a window match (fix round 2, PLAN
   * 2026-08-04 Task 4c re-review; see the reducer case's own comment). */
  | { type: "restoreChunk"; index: number }
  | { type: "patchGraphicRect"; sceneId: string; rect: GraphicRect; coalesce?: string }
  | { type: "clearGraphicRect"; sceneId: string }
  | { type: "patchComponent"; sceneId: string; component: SceneComponentId }
  | { type: "patchLayout"; sceneId: string; layout: Layout }
  /** `srcStart` is the word's SOURCE start in seconds — never its position,
   * and never its OUTPUT start (§137). Callers must have already established
   * that the word HAS an anchor (`captionAnchorOf`); the reducer derives the
   * key with `captionKeyFor`, which throws on a non-finite one by design. */
  | { type: "patchCaption"; srcStart: number; text: string; was: string }
  /** Free-text rewrite of a contiguous word RUN (`captionRangeEdits`) — the
   * one gesture allowed to change word count. `fromSrcStart`/`toSrcStart`
   * are the endpoints' SOURCE starts (§137, the `patchCaption` anchor
   * contract — callers pre-validate with `captionAnchorOf`); `was` is the
   * NFC-joined BASE texts of the run — never the live (post-retype) join.
   * The reducer scrubs every per-word retype inside the interval in the
   * SAME commit, so at apply time the edits layer no longer rewrites
   * anything inside it and the whole-run guard compares against the base
   * run — a live-joined `was` carrying a retype would fail that guard
   * forever (the `captionEditWas` base-truth rule, applied run-wide). */
  | {
      type: "patchCaptionRange";
      fromSrcStart: number;
      toSrcStart: number;
      text: string;
      was: string;
    }
  /** "Apply to all (n)" for a single-token, single-word rewrite: fold the
   * `patchCaption` case's semantics over EVERY entry against one draft doc —
   * per-key `captionEditWas`, clear-when-text===was — in ONE commit, because
   * "retype every 'helo'" is one gesture and must be one undo step (the
   * `patchCaptionStyleAll` precedent). Same anchor contract as `patchCaption`;
   * each entry's `was` is that occurrence's own BASE text. */
  | {
      type: "patchCaptionAllOccurrences";
      entries: Array<{ srcStart: number; was: string }>;
      text: string;
    }
  /** The multi-word sibling: fold `patchCaptionRange`'s FULL per-interval
   * logic (scrub of captions + hides + overlapping entries, then append;
   * text===was deletes the pair's entry) over every occurrence on one draft
   * doc, ONE commit — one undo step for the whole gesture, selection and
   * occurrences together. Entry `was` values are BASE-joined runs, the same
   * base-truth rule as `patchCaptionRange`'s own docstring. */
  | {
      type: "patchCaptionRangeAllOccurrences";
      entries: Array<{ fromSrcStart: number; toSrcStart: number; was: string }>;
      text: string;
    }
  /** Per-LINE caption TIMING nudge (`captionLineTiming`) — `lead` moves a
   * caption line's OPENING seam, `tail` its CLOSING one, both DELTAS in
   * seconds against the line's derived window, keyed by the LINE's FIRST
   * WORD's SOURCE time (§137, the `patchCaption` anchor contract — callers
   * pre-validate with `captionAnchorOf`, and `captionKeyFor` throwing on a
   * non-finite `srcStart` is by design).
   *
   * BULK BY CONSTRUCTION, with no single-line sibling: one seam is shared by
   * two lines (`applyCaptionLineTiming`), so a drag legitimately writes both
   * sides at once and that is ONE gesture — one undo step (the
   * `hideCaptionWords`/`patchCaptionStyleAll` precedent; a per-line dispatch
   * would make the user press undo twice to put one seam back). Per entry:
   * both deltas under 1ms in magnitude DELETES that key (a line dragged back
   * to base clears itself — the clearVideo/patchCaption clear-override rule),
   * everything else writes, and a fold that changes nothing returns the SAME
   * state rather than minting a phantom undo step. */
  | {
      type: "patchCaptionLineTiming";
      entries: Array<{ srcStart: number; lead: number; tail: number }>;
    }
  /** Per-LINE caption display WINDOWS (`captionLineWindows`) — the audio-first
   * timing tool's write. `window` is an ABSOLUTE span in SOURCE seconds (what
   * the user dragged against the waveform), `srcStart` the LINE's FIRST WORD's
   * source time, i.e. the key (§137, the `patchCaption` anchor contract:
   * callers pre-validate with `captionAnchorOf`, and `captionKeyFor` throwing
   * on a non-finite `srcStart` is by design).
   *
   * BULK, like `patchCaptionLineTiming` above, but for a different reason:
   * windows share no seams — one Apply places EVERY line in the selection, and
   * that is one gesture and one undo step (the `hideCaptionWords` precedent).
   * `window: null` DELETES the key, which is what the widget sends for a line
   * dragged back onto its derived position: an entry that restates the
   * derivation is still an override (the clearVideo/patchCaption
   * clear-override rule), and the caller owns that comparison because only it
   * knows the derived window. A fold that changes nothing returns the SAME
   * state rather than minting a phantom undo step. */
  | {
      type: "patchCaptionLineWindows";
      entries: Array<{
        srcStart: number;
        window: { srcStart: number; srcEnd: number } | null;
      }>;
    }
  /** Hide the selection's words from the captions in ONE commit — one gesture,
   * one undo step (the `patchCaptionStyleAll` precedent). Same anchor contract
   * as `patchCaption` above: callers pre-validate with `captionAnchorOf`, and
   * the reducer's `captionKeyFor` throwing on a non-finite `srcStart` is by
   * design. `was` is the LIVE (post-retype) text — hides apply after retypes
   * (`applyCaptionLayers`). */
  | { type: "hideCaptionWords"; words: Array<{ srcStart: number; was: string }> }
  /** The way back: DELETE the keys (restoreScene's rule), one commit. */
  | { type: "restoreCaptionWords"; srcStarts: number[] }
  /** "Remove captions + video" for a word selection (§59b revisited) — the
   * hide entries AND the `cuts` entries, in ONE commit. Same anchor contract
   * as `hideCaptionWords` above; each window's `startSec`/`endSec` are output
   * seconds of the LAST RENDER's frame and its `src` the resolved SOURCE
   * range, same pair as `cutChunk`. The panel's windows are OLD-clock, so App
   * resolves `src` through `clock.oldToSourceSec`, never the live one.
   *
   * BULK BY CONSTRUCTION since Delete all (2026-09-26): the selection gesture
   * sends one window, "delete every occurrence" sends one per occurrence —
   * same gesture, one commit, one undo step (the `hideCaptionWords`
   * precedent). */
  | {
      type: "cutWords";
      words: Array<{ srcStart: number; was: string }>;
      windows: Array<{
        startSec: number;
        endSec: number;
        src?: { startSec: number; endSec: number };
      }>;
    }
  /** The cleanup veto layer's category switch (cut review step 3) —
   * `enabled: false` writes `cleanup.reasons[reason] = false` ("keep all
   * pauses"); `enabled: true` DELETES the key, never writes `true` (the
   * captionsHidden rule: a true entry restates the default). Since cut
   * review step 4 the preview PLAYS the veto live (App's `liveRecut`) as
   * well as the next produce/Render applying it. */
  | { type: "setReasonEnabled"; reason: RemovalReason; enabled: boolean }
  /** One removal span's individual veto, SOURCE seconds (the schema's
   * recut-immune anchoring). Toggling OFF removes every `cleanup.kept` entry
   * OVERLAPPING the span, not just an exact-endpoint match — the same
   * overlap rule `vetoedRemovals` matches with, so a click always inverts
   * the state the seam is showing. */
  | { type: "toggleKept"; srcIn: number; srcOut: number }
  | { type: "dismissRemoval"; srcIn: number; srcOut: number }
  | { type: "restoreDismissed"; srcIn: number; srcOut: number }
  /**
   * Move every caption record onto the stamps a range re-transcription just
   * corrected (Phase A, 2026-08-26). The mapping is EXACT — it comes out of
   * the splice `/api/retranscribe-range` performed, not out of a search — and
   * the server deliberately does not apply it: `overrides.json` is
   * client-owned, so the re-key has to happen HERE, as one commit, so one ⌘Z
   * takes it back with the keep that triggered it.
   */
  | { type: "rekeyCaptionKeys"; mapping: readonly StampMove[] }
  /**
   * Retime / swap / re-gain ONE planned sound effect (`sfx.edits`, Phase 4),
   * keyed by `sfxPlacementKey` — the PLAN's own `${soundId}@${word}`, never a
   * key derived from the live (already-edited) values: re-keying on every drag
   * is exactly what the content-derived key exists to avoid (the schema's own
   * argument, packages/core/src/overrides.ts).
   *
   * `planned` is the plan's values for this placement, and it is what makes
   * this a PATCH: a field dragged back onto what the model planned DELETES
   * that field rather than storing it (the clearVideo/patchCaption
   * clear-override rule — an override restating the base would keep winning
   * after a re-plan moved the placement underneath it), and an entry left with
   * nothing to say goes entirely. Absent `planned.gain` reads as 1, the same
   * `p.gain ?? 1` the resolver multiplies by.
   */
  | {
      type: "patchSfx";
      key: string;
      patch: { word?: number; soundId?: string; gain?: number };
      planned: { word: number; soundId: string; gain?: number };
      coalesce?: string;
    }
  /** Delete a PLANNED placement: `muted: true` NEGATES it (the plan itself
   * lives in production.json and produce rewrites it every run, so there is
   * nothing to delete there) and the lane keeps a restorable ghost — the
   * `hideScene` contract for a track of instants. */
  | { type: "muteSfx"; key: string }
  /**
   * The way back. Drops `muted`, and DELETES the whole entry when nothing else
   * remains — which for the mute-only entry this normally undoes is exactly
   * the schema's "restore deletes the key" (never `muted: false`, the
   * restoreScene rule). A user who also dragged or re-gained the placement
   * keeps that work: silently discarding an edit the gesture never mentioned
   * would be the §137 failure, a change nobody printed.
   */
  | { type: "restoreSfx"; key: string }
  /** A placement of the user's OWN (`sfx.added`) — id minted here, once, and
   * never recomputed (`mintSfxAddedId`). */
  | { type: "addSfx"; soundId: string; word: number; gain?: number }
  /** The added placement's editor. No `planned` counterpart, because there is
   * no plan to restate: every field of an added placement IS the user's, so a
   * value equal to yesterday's is still the whole record. */
  | {
      type: "patchSfxAdded";
      id: string;
      patch: { word?: number; soundId?: string; gain?: number };
      coalesce?: string;
    }
  /** Delete an ADDED placement: spliced out, not muted — there is no plan
   * entry left behind for a ghost to negate. */
  | { type: "removeSfxAdded"; id: string }
  /**
   * Edit ONE overlay (overlay-library spec §Editor, Inspector + lane drag),
   * whoever placed it. The reducer picks the door by id: an id in
   * `overlays.added` rewrites that record (every field of it is the user's —
   * `patchSfxAdded`'s reasoning), anything else is a MATCH and merges into
   * `overlays.edits[id]`, which `applyOverlayOverrides` keys by placement id.
   * `sound: null` is a value (silent), never a clear. `coalesce: true` folds
   * a slider drag into one undo step under a per-id, per-field key.
   */
  | {
      type: "patchOverlay";
      id: string;
      patch: {
        entryId?: string;
        word?: number;
        look?: "overlay" | "card";
        durationSec?: number;
        sound?: string | null;
        /** A hand-placed box (overlay-transform), frame fractions. */
        rect?: OverlayRect;
      };
      coalesce?: boolean;
    }
  /** The Inspector's duration "default" button: drop the stored duration so
   * the look's default (1.5s overlay / 2.0s card) applies again. A separate
   * action because `patchOverlay`'s fields are values, and the slider has no
   * position meaning "unset" — the `clearProp` / revealSpeed pattern. */
  | { type: "resetOverlayDuration"; id: string }
  /** "Reset position": drop the hand-placed box so the automatic,
   * caption-clearing placement applies again — `resetOverlayDuration`'s shape. */
  | { type: "resetOverlayRect"; id: string }
  /** Delete: a match is NEGATED (`edits[id].removed`, a restorable lane ghost —
   * produce rewrites the plan every run, so there is nothing to delete
   * there); an added placement is spliced out. */
  | { type: "removeOverlay"; id: string }
  /** Un-negate a match; the entry goes entirely when nothing else is stored
   * (the `restoreSfx` rule — never `removed: false`). */
  | { type: "restoreOverlay"; id: string }
  /** A tray pick placed at a word: id minted once (`mintOverlayAddedId`), the
   * entry snapshot upserted into `overlays.entries` (spec "Snapshot": a tray
   * add must outlive the next produce rewriting production.json). */
  | {
      type: "addOverlay";
      entry: OverlayEntrySnapshot;
      word: number;
      source?: "user" | "match";
      /** The logo suggestion this pick answers (logo-finder spec §Editor):
       * stored on the record, it is what hides the suggestion's chip, and an
       * undo of the add brings the chip back for free. */
      fromSuggestion?: string;
    }
  /** Skip a logo suggestion for this video (logo-finder spec §Editor,
   * "Skip"): its id joins `overlays.skippedSuggestions`. One undo step. */
  | { type: "skipSuggestion"; id: string }
  /** The inverse: an emptied list is REMOVED, never kept as `[]` (`withOverlays`). */
  | { type: "unskipSuggestion"; id: string }
  /** "Find library matches" results, ONE undo step. Stored in `added` under
   * MINTED `@`-free ids, keeping `source: "match"` so a cut word still falls
   * forward to the next mention (ruling R5: `entry@word` ids only ever key
   * `edits`). */
  | {
      type: "addOverlayMatches";
      placements: OverlayPlacement[];
      entries: OverlayEntrySnapshot[];
      restoredIds?: string[];
    }
  | { type: "clearRemovedOverlayEntry"; entryId: string }
  /** The tray's swap mode: point placement `id` at `entry` AND upsert its
   * snapshot, in ONE undo step. Not `patchOverlay({entryId})` alone — that
   * would leave an entry id no snapshot in the layer answers to, and a swap
   * to an entry production.json never matched would render nothing (spec
   * "Snapshot": tray-added entries live in `overrides.json.overlays.entries`).
   * A re-pick of the same entry still upserts, because staging re-copied its
   * art and the snapshot's `ext` may have changed with it. */
  | { type: "swapOverlay"; id: string; entry: OverlayEntrySnapshot }
  | { type: "addRedaction"; redaction: Redaction }
  | {
      type: "patchRedaction";
      id: string;
      patch: {
        srcStart?: number;
        srcEnd?: number;
        rect?: RedactionRect;
        style?: RedactionStyle;
        label?: string;
      };
      /** Provided when editing an auto-detected redaction not yet in `doc.redactions`. */
      base?: Redaction;
      coalesce?: string;
    }
  | { type: "removeRedaction"; id: string; isAuto?: boolean }
  | { type: "restoreRedaction"; id: string }
  | { type: "resetRedaction"; id: string }
  | { type: "patchTheme"; patch: Record<string, unknown> }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "saved" };

export const initialEditState = (): EditState => ({
  doc: emptyOverrideDoc(),
  past: [],
  future: [],
  dirty: false,
  savedAt: 0,
  lastCoalesce: null,
});

export type CommitFn = (doc: OverrideDoc, coalesce?: string) => EditState;

export type EditHandlerMap<K extends EditAction["type"] = EditAction["type"]> = {
  [T in K]: (state: EditState, action: Extract<EditAction, { type: T }>, commit: CommitFn) => EditState;
};

export const withScene = (doc: OverrideDoc, id: string) =>
  doc.scenes[id] ?? { props: {}, elements: {} };

export function commitEdit(state: EditState, doc: OverrideDoc, coalesce?: string): EditState {
  const now = Date.now();
  const merge =
    coalesce !== undefined &&
    state.lastCoalesce !== null &&
    state.lastCoalesce.key === coalesce &&
    now - state.lastCoalesce.at < COALESCE_MS;
  return {
    doc,
    past: merge ? state.past : [...state.past, state.doc],
    future: [],
    dirty: true,
    savedAt: state.savedAt,
    lastCoalesce: coalesce !== undefined ? { key: coalesce, at: now } : null,
  };
}
