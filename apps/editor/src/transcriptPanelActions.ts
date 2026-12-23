import type React from "react";
import { captionAnchorOf } from "@clipyk/core/browser";
import { deleteWordsPlanFor, type DeleteWordsTarget } from "./deleteWords";
import type { TranscriptCore } from "./transcriptPanelCore";
import { isSingleUncoveredWordRewrite } from "./transcriptPanelHelpers";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import { IDENTITY_SEC } from "./transcriptPanelStyles";

export function createTranscriptEditActions(props: TranscriptPanelProps, core: TranscriptCore) {
  const { edits, onDeleteWords, onAddGraphic } = props;
  const {
    setRangeEditing,
    setDeleteOpen,
    setAddGraphicOpen,
    bodyRef,
    words,
    setSel,
    isHidden,
    selLo,
    selHi,
    rangeEditing,
    selected,
    anySelectedAnchorless,
    selectionRangeEntry,
    occurrences,
    deleteAll,
  } = core;

  const requestDelete = (preferred?: DeleteWordsTarget): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    const plan = deleteWordsPlanFor(
      selected.map((w) => ({ word: w.word, live: w.live, synthetic: w.synthetic })),
      selLo !== null && selLo > 0 ? words[selLo - 1]!.end : null,
      edits.doc,
      preferred,
    );
    if (plan === null) return;
    onDeleteWords(plan);
    setSel(null);
  };

  const openAddGraphic = (): void => {
    if (onAddGraphic === undefined || selected.length === 0 || anySelectedAnchorless) return;
    setDeleteOpen(false);
    setAddGraphicOpen(true);
    onAddGraphic(
      selected.map((w) => ({
        srcStart: w.word.srcStart,
        start: w.start,
        end: w.end,
        text: w.live,
      })),
      (added) => {
        setAddGraphicOpen(false);
        if (added) setSel(null);
        bodyRef.current?.focus({ preventScroll: true });
      },
    );
  };

  const openRangeEdit = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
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
      if (run.length === 0) return;
      setSel({ anchor: run[0]!.index, focus: run[run.length - 1]!.index });
      setRangeEditing({
        draft: run
          .map((w) => w.live)
          .join(" ")
          .normalize("NFC"),
        fromSrcStart: Number(covering.fromKey.slice(1)) / 1000,
        toSrcStart: Number(covering.toKey.slice(1)) / 1000,
        was: run
          .map((w) => w.base)
          .join(" ")
          .normalize("NFC"),
        rawWas: run.map((w) => w.base).join(" "),
        covered: true,
        selLo: run[0]!.index,
        selHi: run[run.length - 1]!.index,
      });
      return;
    }
    setRangeEditing({
      draft: selected
        .map((w) => w.live)
        .join(" ")
        .normalize("NFC"),
      fromSrcStart: selected[0]!.word.srcStart,
      toSrcStart: selected[selected.length - 1]!.word.srcStart,
      was: selected
        .map((w) => w.base)
        .join(" ")
        .normalize("NFC"),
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

  const hideSelection = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    edits.hideCaptionWords(
      selected.filter((w) => !isHidden(w)).map((w) => ({ srcStart: w.word.srcStart, was: w.live })),
    );
    setSel(null);
  };

  const hideAllOccurrences = (): void => {
    if (deleteAll === null) return;
    edits.hideCaptionWords(deleteAll.plan.words);
    setSel(null);
  };

  const restoreSelection = (): void => {
    if (selected.length === 0) return;
    edits.restoreCaptionWords(selected.filter(isHidden).map((w) => w.word.srcStart));
    setSel(null);
  };

  return {
    requestDelete,
    openAddGraphic,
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
