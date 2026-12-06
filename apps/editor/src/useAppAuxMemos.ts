import { useMemo } from "react";
import {
  applyCaptionEdits,
  applyCaptionLineTiming,
  applyCaptionRangeEdits,
  applyCaptionWordHides,
  mergeRedactions,
  type AppliedCaptionEdits,
} from "@ossclip/core/browser";
import { applyWindowsOnLastRenderClock } from "./liveCaptionTrack";
import { migrationLossNotices, sourceKeyedCaptionEdits } from "./captionAnchors";
import type { AppBaseState } from "./useAppBaseState";

export function useAppCaptionMemos(b: AppBaseState) {
  const { renderProps, edits, captionMigrationLoss } = b;
  const appliedCaptions = useMemo<AppliedCaptionEdits>(() => {
    if (!renderProps) return { lines: [], dropped: [] };
    const base = renderProps.baseCaptionLines ?? renderProps.captionLines ?? [];
    return applyCaptionEdits(base, sourceKeyedCaptionEdits(edits.doc.captions));
  }, [renderProps, edits.doc.captions]);

  const appliedCaptionRanges = useMemo<AppliedCaptionEdits>(() => {
    if (!renderProps) return { lines: [], dropped: [] };
    return applyCaptionRangeEdits(appliedCaptions.lines, edits.doc.captionRangeEdits);
  }, [renderProps, appliedCaptions, edits.doc.captionRangeEdits]);

  const appliedCaptionHides = useMemo<AppliedCaptionEdits>(() => {
    if (!renderProps) return { lines: [], dropped: [] };
    return applyCaptionWordHides(appliedCaptionRanges.lines, edits.doc.captionWordsHidden);
  }, [renderProps, appliedCaptionRanges, edits.doc.captionWordsHidden]);

  const appliedCaptionTiming = useMemo<AppliedCaptionEdits>(() => {
    if (!renderProps) return { lines: [], dropped: [] };
    return applyCaptionLineTiming(appliedCaptionHides.lines, edits.doc.captionLineTiming);
  }, [renderProps, appliedCaptionHides, edits.doc.captionLineTiming]);

  const appliedCaptionWindows = useMemo<AppliedCaptionEdits>(() => {
    if (!renderProps) return { lines: [], dropped: [] };
    return applyWindowsOnLastRenderClock(
      appliedCaptionTiming.lines,
      edits.doc.captionLineWindows,
      renderProps.spans ?? [],
    );
  }, [renderProps, appliedCaptionTiming, edits.doc.captionLineWindows]);

  const migrationLossLines = useMemo(
    () => migrationLossNotices(captionMigrationLoss),
    [captionMigrationLoss],
  );
  return {
    appliedCaptions,
    appliedCaptionRanges,
    appliedCaptionHides,
    appliedCaptionTiming,
    appliedCaptionWindows,
    migrationLossLines,
  };
}

export function useAppRedactionMemos(b: AppBaseState) {
  const { autoRedactions, edits } = b;
  const mergedRedactions = useMemo(
    () => mergeRedactions(autoRedactions, edits.doc.redactions, edits.doc.hiddenRedactions),
    [autoRedactions, edits.doc.redactions, edits.doc.hiddenRedactions],
  );
  const autoRedactionIds = useMemo(
    () => new Set(autoRedactions.map((r) => r.id)),
    [autoRedactions],
  );
  const manualRedactionIds = useMemo(
    () => new Set(edits.doc.redactions.map((r) => r.id)),
    [edits.doc.redactions],
  );
  const hiddenAutoRedactions = useMemo(() => {
    const hidden = new Set(edits.doc.hiddenRedactions ?? []);
    return autoRedactions.filter((r) => hidden.has(r.id));
  }, [autoRedactions, edits.doc.hiddenRedactions]);

  return { mergedRedactions, autoRedactionIds, manualRedactionIds, hiddenAutoRedactions };
}
