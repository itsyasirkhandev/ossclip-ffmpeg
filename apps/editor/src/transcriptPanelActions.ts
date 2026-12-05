import type React from "react";
import { captionAnchorOf } from "@ossclip/core/browser";
import { deleteWordsPlanFor, type DeleteWordsPlan, type DeleteWordsTarget } from "./deleteWords";
import type { TranscriptCore } from "./transcriptPanelCore";
import { clearNativeSelectionInRoot, isSingleUncoveredWordRewrite } from "./transcriptPanelHelpers";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import { IDENTITY_SEC } from "./transcriptPanelStyles";

export function createTranscriptEditActions(props: TranscriptPanelProps, core: TranscriptCore) {
  const { liveLines, edits, onDeleteWords } = props;
  const { editing, setRangeEditing, timing, words, sel, setSel, isHidden, commit, openRetype, selLo, selHi, rangeEditing, selected, anySelectedAnchorless, selectionRangeEntry, occurrences, deleteAll } = core;
  const requestDelete = (preferred?: DeleteWordsTarget): void => {
    // The §137 refusal stays at the gesture, unchanged from the old direct
    // hide: a selection with an anchorless word is refused whole (disabled
    // with a reason below), never a delete that silently skips part of it.
    if (selected.length === 0 || anySelectedAnchorless) return;
    const plan = deleteWordsPlanFor(
      // `synthetic` rides along so the plan can withhold the video cut: a
      // minted word's stamps are interpolations, not measured ASR boundaries
      // (`deleteWordsPlanFor` has the full why).
      selected.map((w) => ({ word: w.word, live: w.live, synthetic: w.synthetic })),
      // The flat word BEFORE the selection — its output end is the near cut
      // edge `deleteWordsPlanFor` clamps to; null when the selection starts
      // the transcript.
      selLo !== null && selLo > 0 ? words[selLo - 1]!.end : null,
      edits.doc,
      // The flyout's "Delete + video…" names its target so the modal opens on
      // it; the keyboard path passes none and keeps the safe default.
      preferred,
    );
    // null = nothing left to offer — no empty dialog (`deletePlanFor`).
    if (plan === null) return;
    onDeleteWords(plan);
    // Cleared at the gesture, like the direct hide before it, not on the
    // modal's confirm: the plan already captures everything the confirm
    // needs, and a selection left live under the modal is the same
    // positional-staleness liability the `sel` comment documents — a
    // completed render swapping `liveLines` would clear it mid-dialog
    // anyway. A cancelled modal costs a re-select, which is cheap.
    setSel(null);
  };

  /**
   * Open the free-text range editor — for ANY selection size. A single word
   * opens it too, because splitting a whisper-merged word ("ہوں۔اس") needs a
   * count-changing edit the 1:1 retype box refuses by contract; a one-token
   * commit on one word still routes back to `patchCaption` (`commitRange`),
   * so the stricter path survives untouched. The §137 refusal stays at the
   * gesture, like `openRetype`/`requestDelete`: an anchorless selection is
   * refused whole via the disabled button.
   * Re-editing a REWRITTEN run goes through the covering entry's own pair —
   * see the expansion below for why a partial overlap can never be re-keyed.
   */
  const openRangeEdit = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    // A selection touching an ALREADY-REWRITTEN run expands to that entry's
    // WHOLE run and re-edits it under the entry's OWN pair. Re-keying a
    // partial overlap cannot work: minted anchors exist only while their
    // entry does — the reducer's overlap scrub would delete the old entry in
    // the same commit that stores the new one, the minted words (which only
    // `applyCaptionRangeEdits` of that entry ever produces) then never
    // appear again, and the new entry's endpoints resolve `found: null`
    // forever — BOTH rewrites lost. Committing the entry's own pair instead
    // hits the reducer's equal-pair path: the overlap filter REPLACES the
    // entry and `captionRangeEditWas` inherits the original base `was`. The
    // reducer's overlap scrub stays as a backstop for hand-edited docs.
    const covering = selectionRangeEntry;
    if (covering !== undefined) {
      const lo = Math.min(Number(covering.fromKey.slice(1)), Number(covering.toKey.slice(1)));
      const hi = Math.max(Number(covering.fromKey.slice(1)), Number(covering.toKey.slice(1)));
      const run = words.filter((w) => {
        const anchor = captionAnchorOf(w.word);
        if (anchor === null) return false;
        const ms = Number(anchor.slice(1));
        return ms >= lo && ms <= hi;
      });
      // The entry addresses nothing on screen (its apply already reported a
      // drop) — nothing honest to prefill, so refuse the gesture.
      if (run.length === 0) return;
      setSel({ anchor: run[0]!.index, focus: run[run.length - 1]!.index });
      setRangeEditing({
        draft: run
          .map((w) => w.live)
          .join(" ")
          .normalize("NFC"),
        // The ENTRY's own endpoints, not the run words' srcStarts — the pair
        // is the entry's identity, and its endpoint anchors are re-minted
        // verbatim on every apply, so `w<ms>` inverts to the exact srcStart
        // `captionKeyFor` will re-derive.
        fromSrcStart: Number(covering.fromKey.slice(1)) / 1000,
        toSrcStart: Number(covering.toKey.slice(1)) / 1000,
        // Best-effort base join (minted words have no base text to name and
        // fall back to live) — the reducer's `captionRangeEditWas` inherits
        // the entry's stored base `was` for this same pair anyway, so this
        // value only matters if the entry vanished mid-gesture.
        was: run
          .map((w) => w.base)
          .join(" ")
          .normalize("NFC"),
        // Unused on this branch (`covered` always routes to the range layer,
        // which normalizes both sides) — carried so the capture has one
        // shape and the one-token route can never read an undefined field.
        rawWas: run.map((w) => w.base).join(" "),
        covered: true,
        // The EXPANDED selection just set above — the staleness sweep
        // compares against what the next render derives from it.
        selLo: run[0]!.index,
        selHi: run[run.length - 1]!.index,
      });
      return;
    }
    // NFC before storing: the same composed/decomposed trap the search box
    // normalizes for — the guard is a byte comparison on the other side.
    // A SINGLE word opens this editor too (field case 2026-08-18): whisper
    // merges a terminal `۔` and the next token into one word ("ہوں۔اس"), and
    // splitting it IS a one-word range edit (1 → N tokens; the core's
    // single-word run, `fromKey === toKey`). A one-token draft commits as a
    // plain 1:1 retype instead — see `commitRange`.
    setRangeEditing({
      draft: selected
        .map((w) => w.live)
        .join(" ")
        .normalize("NFC"),
      fromSrcStart: selected[0]!.word.srcStart,
      toSrcStart: selected[selected.length - 1]!.word.srcStart,
      // The BASE texts, never the live join: the commit scrubs every
      // per-word retype inside the interval, so the run the apply-time
      // whole-run guard reads is the base run — a live `was` carrying a
      // retype would drop the rewrite permanently (the `captionEditWas`
      // base-truth rule, run-wide; the action docstring is the contract).
      was: selected
        .map((w) => w.base)
        .join(" ")
        .normalize("NFC"),
      // The RAW base run for the one-token route — the per-word layer
      // compares bytes (see `rawWas`).
      rawWas: selected.map((w) => w.base).join(" "),
      covered: false,
      selLo: selLo!,
      selHi: selHi!,
    });
  };

  const finalizeRangeCommit = (
    open: NonNullable<typeof rangeEditing>,
    apply: (text: string, singleWord: boolean) => void,
  ): void => {
    const text = open.draft.trim();
    if (text) {
      apply(text, isSingleUncoveredWordRewrite(open, text));
      setSel(null);
    }
    setRangeEditing(null);
  };

  const commitRange = (open: NonNullable<typeof rangeEditing>): void =>
    finalizeRangeCommit(open, (text, singleWord) => {
      if (singleWord) edits.patchCaption(open.fromSrcStart, text, open.rawWas);
      else edits.patchCaptionRange(open.fromSrcStart, open.toSrcStart, text, open.was);
    });

  const commitRangeAll = (open: NonNullable<typeof rangeEditing>): void =>
    finalizeRangeCommit(open, (text, singleWord) => {
      if (singleWord) {
        edits.patchCaptionAllOccurrences(
          [
            { srcStart: open.fromSrcStart, was: open.rawWas },
            ...occurrences.map((o) => ({ srcStart: o.fromSrcStart, was: o.rawWas })),
          ],
          text,
        );
      } else {
        edits.patchCaptionRangeAllOccurrences(
          [
            { fromSrcStart: open.fromSrcStart, toSrcStart: open.toSrcStart, was: open.was },
            ...occurrences,
          ],
          text,
        );
      }
    });

  /** Direct caption-only delete from the menu — the same payload the delete
   * modal's caption arm applies (`hideCaptionWords`, LIVE text as `was`:
   * hides apply after retypes), without the modal, because the menu names
   * the caption-only scope right on the item. Anchorable non-hidden words
   * only: the anchorless refusal already disabled the item (§137), and
   * re-hiding a hidden word would be a no-op the reducer guards anyway. */
  const hideSelection = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    edits.hideCaptionWords(
      selected.filter((w) => !isHidden(w)).map((w) => ({ srcStart: w.word.srcStart, was: w.live })),
    );
    setSel(null);
  };

  /** "Delete all captions" — the flyout's direct arm for every occurrence
   * (selection + the sweep's runs). `plan.words` already carries each word's
   * own live text and skips the anchorless (the sweep's exclusion rules), so
   * this is the `hideSelection` payload, just wider. ONE `hideCaptionWords`
   * dispatch, so the whole gesture is one undo step. */
  const hideAllOccurrences = (): void => {
    if (deleteAll === null) return;
    edits.hideCaptionWords(deleteAll.plan.words);
    setSel(null);
  };

  const restoreSelection = (): void => {
    if (selected.length === 0) return;
    edits.restoreCaptionWords(
      // Only hidden words carry a key to delete; a hidden word's anchor is
      // by construction finite (it is a Set member), so this cannot throw.
      selected.filter(isHidden).map((w) => w.word.srcStart),
    );
    setSel(null);
  };

  /** Each RENDERED line's index in the timed (post-hide) track — the one
   * translation every timing surface goes through (`postHideLineIndices`). */
  return {
    requestDelete,
    openRangeEdit,
    commitRange,
    commitRangeAll,
    hideSelection,
    hideAllOccurrences,
    restoreSelection,
  };
}

export type TranscriptEditActions = ReturnType<typeof createTranscriptEditActions>;


export function handleTranscriptWordClick(
  e: React.MouseEvent,
  w: TranscriptCore["words"][number],
  props: TranscriptPanelProps,
  core: TranscriptCore,
): void {
  const toPlayerSec = props.toPlayerSec ?? IDENTITY_SEC;
  if (core.rangeEditing !== null) core.setRangeEditing(null);
  if (core.timing !== null) core.closeTiming();
  if (e.shiftKey) {
    core.setSel((prev) =>
      prev === null ? { anchor: w.index, focus: w.index } : { ...prev, focus: w.index },
    );
    return;
  }
  props.playerRef.current?.seekTo(Math.ceil(toPlayerSec(w.start) * props.fps));
  core.setSel({ anchor: w.index, focus: w.index });
}


function handleTranscriptSelectionKey(
  e: React.KeyboardEvent,
  args: {
    allSelectedHidden: boolean;
    clearSelection: () => void;
    restoreSelection: () => void;
    requestDelete: () => void;
  },
): void {
  if (e.key === "Escape") {
    e.stopPropagation();
    args.clearSelection();
    return;
  }
  if (e.key !== "Delete" && e.key !== "Backspace") return;
  e.preventDefault();
  e.stopPropagation();
  if (args.allSelectedHidden) args.restoreSelection();
  else args.requestDelete();
}

export function handleTranscriptBodyKeyDown(
  e: React.KeyboardEvent,
  args: {
    editing: unknown;
    rangeEditing: unknown;
    timing: unknown;
    sel: unknown;
    allSelectedHidden: boolean;
    closeTiming: () => void;
    clearSelection: () => void;
    restoreSelection: () => void;
    requestDelete: () => void;
  },
): void {
  if (args.editing !== null || args.rangeEditing !== null) return;
  if (args.timing !== null) {
    if (e.key === "Escape") {
      e.stopPropagation();
      args.closeTiming();
    }
    return;
  }
  if (args.sel !== null) handleTranscriptSelectionKey(e, args);
}

