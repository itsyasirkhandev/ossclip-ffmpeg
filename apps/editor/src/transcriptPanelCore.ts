import type React from "react";
import { useLayoutEffect, useMemo } from "react";
import { captionAnchorOf, type CaptionLine, type CaptionWord } from "@clipyk/core/browser";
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
}): args is {
  deleteOpen: true;
  selLo: number;
  selHi: number;
  selectedLength: number;
  anySelectedAnchorless: false;
} {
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
  coveringRangeEntry: (
    word: CaptionWord,
  ) => NonNullable<TranscriptPanelProps["edits"]["doc"]["captionRangeEdits"]>[number] | undefined;
  doc: TranscriptPanelProps["edits"]["doc"];
}) {
  const {
    deleteOpen,
    selLo,
    selHi,
    words,
    selected,
    anySelectedAnchorless,
    coveringRangeEntry,
    doc,
  } = args;
  if (
    !canComputeDeleteAll({
      deleteOpen,
      selLo,
      selHi,
      selectedLength: selected.length,
      anySelectedAnchorless,
    })
  ) {
    return null;
  }
  const found = findOccurrences(words, selLo!, selHi!, coveringRangeEntry);
  if (found.length === 0) return null;
  const occInputs = found.map((o) => ({
    words: words.slice(o.fromIndex, o.toIndex + 1).map(toDeleteWordEntry),
    prevEnd: prevWordEnd(words, o.fromIndex),
  }));
  const plan = deleteWordsAllPlanFor(
    selected.map(toDeleteWordEntry),
    prevWordEnd(words, selLo!),
    occInputs,
    doc,
  );
  return plan === null ? null : { plan, others: found.length };
}

function isBodySelectionLocked(
  editing: unknown,
  rangeEditing: unknown,
  timing: unknown,
  addGraphicOpen: boolean,
): boolean {
  return editing !== null || rangeEditing !== null || timing !== null || addGraphicOpen;
}

function clearExpandedDomSelection(): void {
  const selection = document.getSelection?.();
  if (selection && !selection.isCollapsed) selection.removeAllRanges?.();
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
  addGraphicOpen: boolean;
  coveringRangeEntry: (
    word: CaptionLine["words"][number],
  ) => NonNullable<TranscriptPanelProps["edits"]["doc"]["captionRangeEdits"]>[number] | undefined;
  setSel: (
    next:
      | { anchor: number; focus: number }
      | null
      | ((
          prev: { anchor: number; focus: number } | null,
        ) => { anchor: number; focus: number } | null),
  ) => void;
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}) {
  const {
    sel,
    words,
    isHidden,
    rangeEditingRaw,
    bodyRef,
    menuRef,
    setMenuPos,
    editing,
    timing,
    addGraphicOpen,
    coveringRangeEntry,
    setSel,
  } = args;
  const [selLo, selHi] =
    sel === null
      ? [null, null]
      : [Math.min(sel.anchor, sel.focus), Math.max(sel.anchor, sel.focus)];
  const rangeEditing =
    rangeEditingRaw && selLo === rangeEditingRaw.selLo && selHi === rangeEditingRaw.selHi
      ? rangeEditingRaw
      : null;
  const selected = selLo !== null ? words.slice(selLo, selHi + 1) : [];
  const allSelectedHidden = selected.length > 0 && selected.every(isHidden);
  const anySelectedAnchorless = selected.some((w) => captionAnchorOf(w.word) === null);
  const selectionRangeEntry = selected
    .map((w) => coveringRangeEntry(w.word))
    .find((e) => e !== undefined);

  const onBodyMouseUp = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (isBodySelectionLocked(editing, rangeEditing, timing, addGraphicOpen)) return;
    if (e.shiftKey) {
      clearExpandedDomSelection();
      return;
    }
    const resolved = resolveMouseSelectionRange(bodyRef.current, e.detail);
    if (resolved === null) return;
    setSel({ anchor: resolved.anchor, focus: resolved.focus });
    resolved.selection.removeAllRanges?.();
  };

  const attachMenuRef = (el: HTMLDivElement | null): void => {
    menuRef.current = el;
    if (el !== null) {
      syncTranscriptMenuPos(bodyRef.current, el, selLo, selHi, setMenuPos);
    }
  };

  return {
    selLo,
    selHi,
    selected,
    allSelectedHidden,
    anySelectedAnchorless,
    rangeEditing,
    selectionRangeEntry,
    onBodyMouseUp,
    attachMenuRef,
  };
}

export function useTranscriptCore(props: TranscriptPanelProps) {
  const { baseLines, liveLines, edits, onDeleteWords, width, workdir } = props;
  const {
    query,
    setQuery,
    editing,
    setEditing,
    selRaw,
    setSelRaw,
    rangeEditingRaw,
    setRangeEditing,
  } = useTranscriptDraftState();
  const {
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
  } = useTranscriptTimingUiState(workdir);
  const {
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
    addGraphicOpen,
    setAddGraphicOpen,
    bodyRef,
    rootRef,
    menuRef,
  } = useTranscriptMenuRefs();
  const { baseByAnchor, words, hiddenKeys, isHidden, panelDir } = useTranscriptWordData(
    baseLines,
    liveLines,
    edits,
  );
  useTranscriptClickAway({
    rootRef,
    selRaw,
    setSelRaw,
    setDeleteOpen,
    setDeleteAllOpen,
    rangeEditingRaw,
    setRangeEditing,
    editing,
    setEditing,
    timing,
    setTiming,
    setTimingDrag,
    timingPlaying,
    timingAudioRef,
    setTimingPlaying,
    setTimingPlayhead,
    addGraphicOpen,
  });
  const { q, matchList, matches, matchCursor, setMatchCursor, scrollToWord, gotoMatch } =
    useTranscriptSearchAndEffects(
      props,
      words,
      panelDir,
      query,
      currentIndex,
      setCurrentIndex,
      setAudioState,
      timing,
      bodyRef,
    );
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
      | ((
          prev: { anchor: number; focus: number } | null,
        ) => { anchor: number; focus: number } | null),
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
    if (text) edits.patchCaption(open.srcStart, text, open.base);
    setEditing(null);
  };

  const openRetype = (w: (typeof words)[number]): void => {
    if (captionAnchorOf(w.word) === null) return;
    if (coveringRangeEntry(w.word) !== undefined) return;
    setEditing({ index: w.index, draft: w.live, srcStart: w.word.srcStart, base: w.base });
  };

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
    selLo,
    selHi,
    selected,
    allSelectedHidden,
    anySelectedAnchorless,
    rangeEditing,
    selectionRangeEntry,
    onBodyMouseUp,
    attachMenuRef,
  } = deriveTranscriptSelectionState({
    sel,
    words,
    isHidden,
    rangeEditingRaw,
    baseLines,
    liveLines,
    edits,
    bodyRef,
    menuRef,
    setMenuPos,
    editing,
    timing,
    addGraphicOpen,
    coveringRangeEntry,
    setSel,
    onDeleteWords,
  });
  useLayoutEffect(() => {
    syncTranscriptMenuPos(bodyRef.current, menuRef.current, selLo, selHi, setMenuPos);
  }, [selLo, selHi, width, editing, rangeEditing, timing, bodyRef, menuRef, setMenuPos]);

  const occurrences = useMemo(
    () =>
      rangeEditing !== null && selLo !== null && selHi !== null
        ? findOccurrences(words, selLo, selHi, coveringRangeEntry)
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeEditing, selLo, selHi, words, edits.doc.captionRangeEdits],
  );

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
    addGraphicOpen,
    setAddGraphicOpen,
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
