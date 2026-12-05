import type React from "react";
import { useLayoutEffect, useMemo } from "react";
import { captionAnchorOf, type CaptionLine, type CaptionWord } from "@ossclip/core/browser";
import { deleteWordsAllPlanFor } from "./deleteWords";
import { findOccurrences } from "./transcriptSelection";
import { resolveMouseSelectionRange, syncTranscriptMenuPos } from "./transcriptPanelHelpers";
import {
  useTranscriptDraftState,
  useTranscriptMenuRefs,
  useTranscriptTimingUiState,
  type TranscriptPanelProps,
} from "./transcriptPanelState";
import {
  useTranscriptClickAway,
  useTranscriptSearchAndEffects,
  useTranscriptWordData,
} from "./transcriptPanelWordData";

type FlatWord = ReturnType<typeof useTranscriptWordData>["words"][number];

function toDeleteWordEntry(w: FlatWord): { word: CaptionWord; live: string; synthetic: boolean } {
  return { word: w.word, live: w.live, synthetic: w.synthetic };
}

function prevWordEnd(words: readonly FlatWord[], index: number): number | null {
  return index > 0 ? words[index - 1]!.end : null;
}

function canComputeDeleteAll(args: {
  deleteOpen: boolean;
  selLo: number | null;
  selHi: number | null;
  selectedLength: number;
  anySelectedAnchorless: boolean;
}): args is { deleteOpen: true; selLo: number; selHi: number; selectedLength: number; anySelectedAnchorless: false } {
  return (
    args.deleteOpen &&
    args.selLo !== null &&
    args.selHi !== null &&
    args.selectedLength > 0 &&
    !args.anySelectedAnchorless
  );
}

function computeDeleteAllPlan(args: {
  deleteOpen: boolean;
  selLo: number | null;
  selHi: number | null;
  words: readonly FlatWord[];
  selected: readonly FlatWord[];
  anySelectedAnchorless: boolean;
  coveringRangeEntry: (word: CaptionWord) => NonNullable<TranscriptPanelProps["edits"]["doc"]["captionRangeEdits"]>[number] | undefined;
  doc: TranscriptPanelProps["edits"]["doc"];
}) {
  const { deleteOpen, selLo, selHi, words, selected, anySelectedAnchorless, coveringRangeEntry, doc } = args;
  if (!canComputeDeleteAll({ deleteOpen, selLo, selHi, selectedLength: selected.length, anySelectedAnchorless })) {
    return null;
  }
  const found = findOccurrences(words, selLo!, selHi!, coveringRangeEntry);
  if (found.length === 0) return null;
  const occInputs = found.map((o) => ({
    words: words.slice(o.fromIndex, o.toIndex + 1).map(toDeleteWordEntry),
    prevEnd: prevWordEnd(words, o.fromIndex),
  }));
  const plan = deleteWordsAllPlanFor(selected.map(toDeleteWordEntry), prevWordEnd(words, selLo!), occInputs, doc);
  return plan === null ? null : { plan, others: found.length };
}

function deriveTranscriptSelectionState(args: {
  sel: { anchor: number; focus: number } | null;
  words: ReturnType<typeof useTranscriptWordData>["words"];
  isHidden: ReturnType<typeof useTranscriptWordData>["isHidden"];
  rangeEditingRaw: ReturnType<typeof useTranscriptDraftState>["rangeEditingRaw"];
  baseLines: CaptionLine[];
  liveLines: CaptionLine[];
  edits: TranscriptPanelProps["edits"];
  bodyRef: React.RefObject<HTMLDivElement | null>;
  menuRef: React.MutableRefObject<HTMLDivElement | null>;
  setMenuPos: React.Dispatch<React.SetStateAction<{ top: number; left: number } | null>>;
  editing: ReturnType<typeof useTranscriptDraftState>["editing"];
  timing: ReturnType<typeof useTranscriptTimingUiState>["timing"];
  coveringRangeEntry: (word: CaptionLine["words"][number]) => NonNullable<TranscriptPanelProps["edits"]["doc"]["captionRangeEdits"]>[number] | undefined;
  setSel: (next: { anchor: number; focus: number } | null | ((prev: { anchor: number; focus: number } | null) => { anchor: number; focus: number } | null)) => void;
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}) {
  const { sel, words, isHidden, rangeEditingRaw, bodyRef, menuRef, setMenuPos, editing, timing, coveringRangeEntry, setSel } = args;
  const [selLo, selHi] = sel === null ? [null, null] : [Math.min(sel.anchor, sel.focus), Math.max(sel.anchor, sel.focus)];
  const rangeEditing =
    rangeEditingRaw && selLo === rangeEditingRaw.selLo && selHi === rangeEditingRaw.selHi
      ? rangeEditingRaw
      : null;
  const selected = selLo !== null ? words.slice(selLo, selHi! + 1) : [];
  // Restore is offered only when EVERY selected word is hidden — a mixed
  // selection reads as "hide the rest", which is what the hide action does.
  const allSelectedHidden = selected.length > 0 && selected.every(isHidden);
  // The same §137 verdict as `openRetype`: a word with no source anchor
  // cannot carry a hide, and the refusal belongs at the gesture — disabled
  // with a reason, not a hide that silently skips a word mid-selection.
  const anySelectedAnchorless = selected.some((w) => captionAnchorOf(w.word) === null);
  // The live rewrite the selection touches, if any — one value so the
  // toolbar's Edit title and the gesture itself (`openRangeEdit`'s
  // expansion) can never disagree about which run a commit will replace.
  const selectionRangeEntry = selected
    .map((w) => coveringRangeEntry(w.word))
    .find((e) => e !== undefined);

  /**
   * Drag-select across words with the mouse, the way every other text surface
   * on the machine works (2026-08-18 round 5) — shift-click stays, but nobody
   * reaches for it first. The browser does the hard half: it already resolved
   * the drag to a Range through the bidi-reordered layout, so mapping its two
   * ENDPOINTS to word spans gives the run the eye swept without this file
   * re-implementing UAX #9 (the `sel` comment's rule — the range is stored in
   * LOGICAL order, and per-word bidi isolation is what keeps that the run the
   * eye saw).
   *
   * The native highlight is then DROPPED (`removeAllRanges`) so exactly one
   * selection is on screen: the panel's yellow band, which is the thing every
   * gesture below acts on. Leaving both would show two ranges disagreeing at
   * the edges (the band snaps to whole words; the native range does not).
   */
  const onBodyMouseUp = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (editing !== null || rangeEditing !== null || timing !== null) return;
    const resolved = resolveMouseSelectionRange(bodyRef.current, e.detail);
    if (resolved === null) return;
    setSel({ anchor: resolved.anchor, focus: resolved.focus });
    resolved.selection.removeAllRanges?.();
  };

  // Capture the bar's anchor when the selection changes — a LAYOUT effect so
  // the read happens before paint (no one-frame flash at a stale position).
  // Content coords via offsetTop/offsetLeft, whose offsetParent is the body
  // itself now that it is `position: relative` — the bar scrolls WITH the
  // words, which is what RETIRED the old close-on-scroll/resize listeners
  // (2026-08-18 round 3): those existed because a frozen viewport rect
  // drifts on scroll, and the playhead-follow `scrollIntoView` above fires
  // the body's scroll event whenever the followed word left the pane — the
  // menu was destroyed within a frame of appearing. The remaining close
  // paths are Escape, the selection clearing, a word-count change, and the
  // gestures themselves. Everything is optional-chained: jsdom reports
  // all-zero offsets, which clamp to a fine in-pane position — tests mock
  // the offsets they assert on. `width` is a dep because a divider drag
  // reflows the wrap under the anchor word; `rangeEditing`/`timing` are deps
  // because those two surfaces REPLACE the bar at this anchor and are much
  // taller — without a re-measure they inherited the bar's placement and
  // hung off the bottom of the pane. `editing` joined them (2026-08-19
  // review): the retype input replaces its word's SPAN, so the anchor this
  // effect measures is gone while the box is open, and without the dep a
  // stale `menuPos` kept the bar floating over the input — where clicking
  // Delete blurred the box (committing the retype through `onBlur`) and
  // opened the delete confirm in the same gesture. The bar's render gate
  // hides it outright; this keeps the position from surviving the box.
  //
  // Two passes by construction (2026-08-18 round 5, replacing the EST_W
  // guess): pass one has no mounted surface to measure, so it places on a
  // zero-size box; the state change mounts it and `menuPos` — itself a dep —
  // re-runs the effect with a real `offsetWidth/offsetHeight`. Both passes
  // are layout effects, so both land before paint; the functional update
  // returns the PREVIOUS object when nothing moved, which is what lets React
  // bail out instead of looping.
  const attachMenuRef = (el: HTMLDivElement | null): void => {
    menuRef.current = el;
    if (el !== null) {
      syncTranscriptMenuPos(bodyRef.current, el, selLo, selHi, setMenuPos);
    }
  };

  return { selLo, selHi, selected, allSelectedHidden, anySelectedAnchorless, rangeEditing, selectionRangeEntry, onBodyMouseUp, attachMenuRef };
}

export function useTranscriptCore(props: TranscriptPanelProps) {
  const { baseLines, liveLines, edits, onDeleteWords, width, workdir } = props;
  const { query, setQuery, editing, setEditing, selRaw, setSelRaw, rangeEditingRaw, setRangeEditing } = useTranscriptDraftState();
  const { timing, setTiming, timingPlaying, setTimingPlaying, timingLoop, setTimingLoop, timingPlayhead, setTimingPlayhead, audioState, setAudioState, audio, audioDuration, setAudioDuration, timingCanvasRef, timingAudioRef, timingDrag, setTimingDrag } = useTranscriptTimingUiState(workdir);
  const { currentIndex, setCurrentIndex, helpOpen, setHelpOpen, menuPos, setMenuPos, deleteOpen, setDeleteOpen, deleteAllOpen, setDeleteAllOpen, bodyRef, rootRef, menuRef } = useTranscriptMenuRefs();
  const { baseByAnchor, words, hiddenKeys, isHidden, panelDir } = useTranscriptWordData(baseLines, liveLines, edits);
  useTranscriptClickAway({ rootRef, selRaw, setSelRaw, setDeleteOpen, setDeleteAllOpen, rangeEditingRaw, setRangeEditing, editing, setEditing, timing, setTiming, setTimingDrag, timingPlaying, timingAudioRef, setTimingPlaying, setTimingPlayhead });
  const { q, matchList, matches, matchCursor, setMatchCursor, scrollToWord, gotoMatch } = useTranscriptSearchAndEffects(props, words, panelDir, query, currentIndex, setCurrentIndex, setAudioState, timing, bodyRef);
  const closeTiming = (): void => {
    setTiming(null);
    setTimingDrag(null);
    if (timingPlaying) {
      timingAudioRef.current?.pause();
      setTimingPlaying(false);
      setTimingPlayhead(null);
    }
  };
  const sel = selRaw !== null && selRaw.wordsLen === words.length ? selRaw : null;
  const setSel = (
    next:
      | { anchor: number; focus: number }
      | null
      | ((prev: { anchor: number; focus: number } | null) => { anchor: number; focus: number } | null),
  ): void => {
    setDeleteOpen(false);
    setDeleteAllOpen(false);
    closeTiming();
    setSelRaw((prev) => {
      const cur =
        prev !== null && prev.wordsLen === words.length
          ? { anchor: prev.anchor, focus: prev.focus }
          : null;
      const resolved = typeof next === "function" ? next(cur) : next;
      return resolved === null ? null : { ...resolved, wordsLen: words.length };
    });
  };

  const commit = (open: NonNullable<typeof editing>): void => {
    const text = open.draft.trim();
    // Empty is a cancel: a word cannot be deleted here — 1:1 is the contract.
    // The anchor needs no re-check: `openRetype` below refuses to open on a
    // word that has none, so nothing unanchorable can reach `patchCaption`
    // (which would throw in `captionKeyFor`).
    if (text) edits.patchCaption(open.srcStart, text, open.base);
    setEditing(null);
  };

  /**
   * Open the retype box — or refuse (§137). A word with no SOURCE anchor
   * cannot carry an edit, and the refusal belongs HERE rather than at the
   * commit: gating at the commit let the user type a correction, press Enter,
   * and watch the word revert with no explanation, which is precisely the
   * silent-discard experience this whole change exists to remove. `Overlay`'s
   * stage double-click already refuses to open; the two paths agree.
   *
   * `captionAnchorOf` is core's single definition of "anchorable" — the same
   * verdict `CaptionTrack` gates its `data-caption-src` on, so the transcript
   * and the stage can never disagree about which words are editable.
   */
  const openRetype = (w: (typeof words)[number]): void => {
    if (captionAnchorOf(w.word) === null) return;
    // A word covered by a LIVE range rewrite refuses the 1:1 retype too —
    // neither outcome of committing one is the edit the user meant. Equal
    // count: the retype changes the run's live text, so the range entry's
    // whole-run `was` guard stales and the ENTIRE rewrite drops. Count
    // changed: the retype keys to a minted anchor, and the edits layer runs
    // BEFORE ranges (`applyCaptionLayers`), so no word ever carries that
    // anchor when it looks — the edit never applies. The gesture for a
    // covered word is the range editor; its title says so.
    if (coveringRangeEntry(w.word) !== undefined) return;
    setEditing({ index: w.index, draft: w.live, srcStart: w.word.srcStart, base: w.base });
  };

  // The LIVE range entry COVERING a word, if any. Coverage is by interval —
  // the word's anchor ms inside the entry's `[fromMs, toMs]` — because that
  // is the one test that catches every word of a rewritten run: verbatim
  // endpoint anchors sit ON the interval's edges, and minted anchors were
  // interpolated strictly inside it by construction. One helper feeds the
  // title, the retype refusal (a covered word cannot carry a per-word edit)
  // and the Edit expansion (a covered selection re-edits the ENTRY's run).
  const coveringRangeEntry = (
    w: CaptionWord,
  ): (typeof edits.doc.captionRangeEdits)[number] | undefined => {
    const anchor = captionAnchorOf(w);
    if (anchor === null) return undefined;
    const ms = Number(anchor.slice(1));
    return edits.doc.captionRangeEdits.find((e) => {
      const lo = Number(e.fromKey.slice(1));
      const hi = Number(e.toKey.slice(1));
      return ms >= Math.min(lo, hi) && ms <= Math.max(lo, hi);
    });
  };

  const {
    selLo, selHi, selected, allSelectedHidden, anySelectedAnchorless, rangeEditing,
    selectionRangeEntry, onBodyMouseUp, attachMenuRef,
  } = deriveTranscriptSelectionState({
    sel, words, isHidden, rangeEditingRaw, baseLines, liveLines, edits, bodyRef, menuRef, setMenuPos,
    editing, timing, coveringRangeEntry, setSel, onDeleteWords,
  });
  useLayoutEffect(() => {
    syncTranscriptMenuPos(bodyRef.current, menuRef.current, selLo, selHi, setMenuPos);
  }, [selLo, selHi, width, editing, rangeEditing, timing, bodyRef, menuRef, setMenuPos]);

  // The Delete ▾ flyout never outlives the selection it was opened for — a
  // flyout that survived a selection change would offer its rows for words
  // the user is no longer looking at. The timing popover closes on the same
  // sweep and for the same reason: it is anchored to the selection, and its
  // capture describes the word that WAS selected — a selection that moved
  // (including the null a word-count change forces via the `sel` effect
  // above) must drop it rather than let Apply nudge the previous word.


  // Belt-and-braces behind the word click handlers' explicit close (the
  // `rangeEditing.selLo/selHi` comment above): if the selection moved by ANY
  // path while the editor is open, the capture no longer describes what is
  // on screen — drop it rather than let Apply rewrite the previous run.


  // "Apply to all (n)" candidates, recomputed while the popover is open so
  // the count tracks the doc (an occurrence just rewritten by another entry
  // stops being offered). The search itself is pure — transcriptSelection.ts
  // owns the window sweep and its exclusion rules.
  const occurrences = useMemo(
    () =>
      rangeEditing !== null && selLo !== null && selHi !== null
        ? findOccurrences(words, selLo, selHi, coveringRangeEntry)
        : [],
    // coveringRangeEntry is remade per render; its only input that matters
    // here is the doc's range entries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeEditing, selLo, selHi, words, edits.doc.captionRangeEdits],
  );

  // The Delete ▾ flyout's "Delete all" section — computed while the flyout is
  // open, the `occurrences` memo's rule. The same `findOccurrences` sweep
  // feeds the same "every other place" semantics as Apply to all; the
  // planner (deleteWords.ts) owns every target guard, so the flyout only
  // renders what is on the table. `others` is the sweep's count — the
  // flyout's "(n)" and the one number a collapsed run cannot shrink the way
  // `plan.windows` can. Null hides the whole section.
  const deleteAll = useMemo(
    () =>
      computeDeleteAllPlan({
        deleteOpen,
        selLo,
        selHi,
        words,
        selected,
        anySelectedAnchorless,
        coveringRangeEntry,
        doc: edits.doc,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deleteOpen, selLo, selHi, words, selected, anySelectedAnchorless, edits.doc],
  );

  return {
    query,
    setQuery,
    editing,
    setEditing,
    selRaw,
    setSelRaw,
    rangeEditingRaw,
    setRangeEditing,
    timing,
    setTiming,
    timingPlaying,
    setTimingPlaying,
    timingLoop,
    setTimingLoop,
    timingPlayhead,
    setTimingPlayhead,
    audioState,
    setAudioState,
    audio,
    audioDuration,
    setAudioDuration,
    timingCanvasRef,
    timingAudioRef,
    timingDrag,
    setTimingDrag,
    currentIndex,
    setCurrentIndex,
    helpOpen,
    setHelpOpen,
    menuPos,
    setMenuPos,
    deleteOpen,
    setDeleteOpen,
    deleteAllOpen,
    setDeleteAllOpen,
    bodyRef,
    rootRef,
    menuRef,
    baseByAnchor,
    words,
    closeTiming,
    sel,
    setSel,
    hiddenKeys,
    isHidden,
    panelDir,
    q,
    matchList,
    matches,
    matchCursor,
    setMatchCursor,
    scrollToWord,
    gotoMatch,
    commit,
    openRetype,
    coveringRangeEntry,
    selLo,
    selHi,
    rangeEditing,
    selected,
    allSelectedHidden,
    anySelectedAnchorless,
    selectionRangeEntry,
    onBodyMouseUp,
    attachMenuRef,
    occurrences,
    deleteAll,
  };
}

export type TranscriptCore = ReturnType<typeof useTranscriptCore>;

