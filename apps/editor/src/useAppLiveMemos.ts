import { useMemo } from "react";
import {
  applyCaptionEdits,
  applyCaptionLineTiming,
  applyCaptionRangeEdits,
  applyCaptionWordHides,
  applyOverrides,
  atSplitPoints,
  carveKeptTakes,
  defaultTheme,
  dismissedRemovals,
  dropHiddenCues,
  fillPlainCues,
  livePreviewMap,
  mapFromKeptSpans,
  mergeRedactions,
  previewClockMappers,
  resolveRedactions,
  resolveSplitPoints,
  resolveSrcTimingPins,
  resolveTheme,
  retimeForPreview,
  splitCues,
  splitThenDropHidden,
  vetoedRemovals,
  type AppliedCaptionEdits,
  type CaptionLine,
  type KeptSpan,
  type LivePreviewClocks,
  type OverrideDoc,
  type Redaction,
  type ResolvedRedaction,
  type SceneCue,
  type Segment,
  type TimeMap,
} from "@ossclip/core/browser";
import {
  applyWindowsOnLastRenderClock,
  rebuildCaptionTrack,
  type LiveCaptionTrack,
} from "./liveCaptionTrack";
import { liveGradeSpec } from "./colorPanel";
import {
  droppedEditNotices,
  droppedHideNotices,
  droppedLineTimingNotices,
  droppedRangeNotices,
  migrationLossNotices,
  sourceKeyedCaptionEdits,
} from "./captionAnchors";
import {
  previewBackground,
  type PlayerProductionProps,
  type RawRenderProps,
} from "./appTypes";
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

export function safeSpansMap(spans: readonly KeptSpan[] | undefined): TimeMap | null {
  try {
    return spans && spans.length > 0 ? mapFromKeptSpans(spans) : null;
  } catch {
    return null;
  }
}

function applyStagePreviews(
  cues: SceneCue[],
  videoPreview: AppBaseState["videoPreview"],
  graphicPreview: AppBaseState["graphicPreview"],
): SceneCue[] {
  let out = videoPreview
    ? cues.map((c) => (c.id === videoPreview.sceneId ? { ...c, video: { ...c.video, ...videoPreview.patch } } : c))
    : cues;
  if (graphicPreview) {
    out = out.map((c) => (c.id === graphicPreview.sceneId ? { ...c, graphicRect: graphicPreview.rect } : c));
  }
  return out;
}

function selectBaseGraphicCues(renderProps: RawRenderProps): SceneCue[] {
  const raw = renderProps.baseSceneCues ?? renderProps.sceneCues ?? [];
  return raw.filter((c) => c.kind !== "plain");
}

function extractClipStarts(spans: readonly KeptSpan[] | undefined): number[] {
  return (spans ?? []).map((s) => s.outIn);
}

function buildMergedBaseCues(
  renderProps: RawRenderProps,
  doc: OverrideDoc,
  oldClockMap: TimeMap | null,
): SceneCue[] {
  const baseCues = selectBaseGraphicCues(renderProps);
  const oldClockDoc = oldClockMap ? resolveSrcTimingPins(doc, oldClockMap).doc : doc;
  const { cues: graphicCues } = applyOverrides(baseCues, oldClockDoc);
  const { cues: visibleCues } = splitThenDropHidden(graphicCues, doc);
  const filled = fillPlainCues(visibleCues, {
    outputDurationSec: renderProps.outputDurationSec,
    clipStarts: extractClipStarts(renderProps.spans),
  });
  const splitted = splitCues(filled, atSplitPoints(doc.splits));
  const { cues: mergedCues } = applyOverrides(splitted, oldClockDoc);
  return dropHiddenCues(mergedCues, doc).cues;
}

function resolveBaseTheme(renderProps: RawRenderProps) {
  return renderProps.baseTheme ?? renderProps.theme ?? defaultTheme;
}

function resolveCoverField(renderProps: RawRenderProps) {
  if (!renderProps.coverInVideo) return {};
  return {
    coverInVideo: {
      ...renderProps.coverInVideo,
      fileName: `/media/${renderProps.coverInVideo.fileName}`,
    },
  };
}

function resolveFrameStylePreview(doc: OverrideDoc) {
  if (doc.frameStyle === undefined) return undefined;
  return { ...doc.frameStyle, background: previewBackground(doc.frameStyle.background) };
}

function isCaptionsHidden(renderProps: RawRenderProps, doc: OverrideDoc): boolean {
  return renderProps.captionsHiddenByFlag === true || doc.captionsHidden === true;
}

export function buildBaseLiveProduction(args: {
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  oldClockMap: TimeMap | null;
  videoPreview: AppBaseState["videoPreview"];
  graphicPreview: AppBaseState["graphicPreview"];
  appliedCaptionLines: CaptionLine[];
}): PlayerProductionProps {
  const { renderProps, doc, oldClockMap, videoPreview, graphicPreview, appliedCaptionLines } = args;
  const cues = buildMergedBaseCues(renderProps, doc, oldClockMap);
  // Editor SFX preview is driven by useSfxPreview (/api/sfx/audio); omit baked
  // sfxCues so Remotion <Player> does not mount 404ing <Html5Audio> tags or
  // exceed its 5-tag shared audio limit and crash the preview.
  const { sfxCues: _bakedSfx, ...baseProps } = renderProps;
  return {
    ...baseProps,
    sceneCues: applyStagePreviews(cues, videoPreview, graphicPreview),
    captionLines: appliedCaptionLines,
    theme: resolveTheme(resolveBaseTheme(renderProps), doc),
    captionsHidden: isCaptionsHidden(renderProps, doc),
    colorGrade: liveGradeSpec(doc.colorGrade, renderProps.colorGrade),
    frameStyle: resolveFrameStylePreview(doc),
    videoFileName: `/media/${renderProps.videoFileName}`,
    ...resolveCoverField(renderProps),
  };
}

function applyRedactionPreview(
  mergedRedactions: Redaction[],
  redactionPreview: AppBaseState["redactionPreview"],
): Redaction[] {
  if (!redactionPreview) return mergedRedactions;
  return mergedRedactions.map((r) =>
    r.id === redactionPreview.id ? { ...r, rect: redactionPreview.rect } : r,
  );
}

function resolveRedactionTimeMap(
  clockMap: TimeMap | null,
  outputDurationSec: number,
): TimeMap | null {
  if (clockMap) return clockMap;
  if (outputDurationSec <= 0) return null;
  return mapFromKeptSpans([
    { srcIn: 0, srcOut: outputDurationSec, outIn: 0, outOut: outputDurationSec },
  ]);
}

function resolveRedactionsForClock(
  mergedRedactions: Redaction[],
  redactionPreview: AppBaseState["redactionPreview"],
  clockMap: TimeMap | null,
  outputDurationSec: number,
): ResolvedRedaction[] {
  const previewed = applyRedactionPreview(mergedRedactions, redactionPreview);
  if (previewed.length === 0) return [];
  const map = resolveRedactionTimeMap(clockMap, outputDurationSec);
  return map ? resolveRedactions(previewed, map) : [];
}

function attachResolvedRedactions(
  target: PlayerProductionProps,
  resolvedRedactions: ResolvedRedaction[],
): PlayerProductionProps {
  if (resolvedRedactions.length > 0) return { ...target, redactions: resolvedRedactions };
  const { redactions: _dropped, ...rest } = target;
  return rest;
}

function collectKeptAndDismissedRanges(cleanupCutlist: Segment[], cleanup: OverrideDoc["cleanup"]) {
  const kept = vetoedRemovals(cleanupCutlist, cleanup).map((s) => ({ srcIn: s.srcIn, srcOut: s.srcOut }));
  const dismissed = dismissedRemovals(cleanupCutlist, cleanup).map((s) => ({
    srcIn: s.srcIn,
    srcOut: s.srcOut,
    dismissed: true,
  }));
  return [...kept, ...dismissed];
}

function isLandscapeSettings(settings: RawRenderProps["settings"] | undefined): boolean {
  const w = settings ? settings.width : 1080;
  const h = settings ? settings.height : 1920;
  return w > h;
}

function maybeRebuildLiveCaptions(
  transcriptDoc: AppBaseState["transcriptDoc"],
  shouldRebuild: boolean,
  clockMap: TimeMap,
  doc: OverrideDoc,
  finalCues: SceneCue[],
  settings: RawRenderProps["settings"],
): LiveCaptionTrack | undefined {
  if (!shouldRebuild || transcriptDoc === null) return undefined;
  const breakpoints = finalCues
    .filter((c) => c.kind !== "plain")
    .flatMap((c) => [c.startSec, c.endSec]);
  return rebuildCaptionTrack(transcriptDoc, clockMap, doc, {
    breakpoints,
    landscape: isLandscapeSettings(settings),
  });
}

function shouldSkipClockFinalPass(
  clockMap: TimeMap | null,
  rangesLen: number,
  srcOnlyLen: number,
  rebuildCaptions: boolean,
): boolean {
  if (clockMap === null) return true;
  return rangesLen === 0 && srcOnlyLen === 0 && !rebuildCaptions;
}

function shouldRebuildLiveCaptions(
  transcriptDoc: AppBaseState["transcriptDoc"],
  rangesLen: number,
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null,
): boolean {
  if (transcriptDoc === null) return false;
  return rangesLen > 0 || liveRecut !== null;
}

function resolveFinalCaptionLines(
  transcript: LiveCaptionTrack | undefined,
  fallback: CaptionLine[],
): CaptionLine[] {
  return transcript ? transcript.lines : fallback;
}

function finishLiveProductionOnClock(args: {
  props: PlayerProductionProps;
  priorReports: string[];
  clockMap: TimeMap | null;
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  cleanupCutlist: Segment[];
  transcriptDoc: AppBaseState["transcriptDoc"];
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null;
  mergedRedactions: Redaction[];
  redactionPreview: AppBaseState["redactionPreview"];
}): { props: PlayerProductionProps; reports: string[]; transcript?: LiveCaptionTrack } {
  const { props, priorReports, clockMap, renderProps, doc, cleanupCutlist, transcriptDoc, liveRecut, mergedRedactions, redactionPreview } = args;
  const ranges = collectKeptAndDismissedRanges(cleanupCutlist, doc.cleanup);
  const srcOnly = doc.splits.filter((s) => s.at === undefined && s.src !== undefined);
  const rebuildCaptions = shouldRebuildLiveCaptions(transcriptDoc, ranges.length, liveRecut);
  const resolvedRedactions = resolveRedactionsForClock(mergedRedactions, redactionPreview, clockMap, renderProps.outputDurationSec);
  if (shouldSkipClockFinalPass(clockMap, ranges.length, srcOnly.length, rebuildCaptions)) {
    return { props: attachResolvedRedactions(props, resolvedRedactions), reports: priorReports };
  }
  const activeMap = clockMap!;
  const carved = carveKeptTakes(props.sceneCues ?? [], ranges, activeMap);
  const resolved = resolveSplitPoints(srcOnly, activeMap);
  const pinned = resolveSrcTimingPins(doc, activeMap);
  const { cues: finalCues } = applyOverrides(splitCues(carved.cues, resolved.points), pinned.doc);
  const transcript = maybeRebuildLiveCaptions(transcriptDoc, rebuildCaptions, activeMap, doc, finalCues, renderProps.settings);
  return {
    props: attachResolvedRedactions(
      { ...props, sceneCues: finalCues, captionLines: resolveFinalCaptionLines(transcript, props.captionLines) },
      resolvedRedactions,
    ),
    reports: [...priorReports, ...carved.reports, ...resolved.reports, ...pinned.reports],
    transcript,
  };
}

function computeLiveRetimedProduction(args: {
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  videoPreview: AppBaseState["videoPreview"];
  graphicPreview: AppBaseState["graphicPreview"];
  redactionPreview: AppBaseState["redactionPreview"];
  mergedRedactions: Redaction[];
  appliedCaptionLines: CaptionLine[];
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null;
  cleanupCutlist: Segment[];
  transcriptDoc: AppBaseState["transcriptDoc"];
}) {
  const oldClockMap = safeSpansMap(args.renderProps.spans);
  const base = buildBaseLiveProduction({ ...args, oldClockMap });
  if (!args.liveRecut) {
    return finishLiveProductionOnClock({ ...args, props: base, priorReports: [], clockMap: oldClockMap });
  }
  const { fields, reports } = retimeForPreview(base, args.liveRecut.oldMap, args.liveRecut.newMap);
  return finishLiveProductionOnClock({ ...args, props: { ...base, ...fields }, priorReports: reports, clockMap: args.liveRecut.newMap });
}

function appendUniqueNoticeLines(base: string[], extra: readonly string[]): string[] {
  const seen = new Set(base);
  for (const line of extra) {
    if (!seen.has(line)) {
      seen.add(line);
      base.push(line);
    }
  }
  return base;
}

function rebuiltTrackDroppedNotices(
  liveRetimed: { transcript?: LiveCaptionTrack } | null,
): string[] {
  if (!liveRetimed || !liveRetimed.transcript) return [];
  return droppedLineTimingNotices(liveRetimed.transcript.dropped);
}

export function useAppLiveMemos(
  b: AppBaseState,
  cap: ReturnType<typeof useAppCaptionMemos>,
  red: ReturnType<typeof useAppRedactionMemos>,
) {
  const { renderProps, edits, cleanupCutlist, transcriptDoc, videoPreview, graphicPreview, redactionPreview, dismissedDrops } = b;
  const { appliedCaptions, appliedCaptionRanges, appliedCaptionHides, appliedCaptionTiming, appliedCaptionWindows } = cap;
  const { mergedRedactions } = red;
  const liveRecut = useMemo<LivePreviewClocks | null>(() => {
    if (!renderProps) return null;
    return livePreviewMap(
      cleanupCutlist,
      edits.doc.cleanup,
      edits.doc.cuts,
      renderProps.spans ?? [],
    );
  }, [renderProps, cleanupCutlist, edits.doc.cleanup, edits.doc.cuts]);

  const clock = useMemo(() => {
    const map = renderProps ? safeSpansMap(renderProps.spans) : null;
    const identityToSource = map ? (sec: number) => map.toSource(sec) : undefined;
    return previewClockMappers(liveRecut, { identityToSource });
  }, [liveRecut, renderProps]);

  const liveRetimed = useMemo<{
    props: PlayerProductionProps;
    reports: string[];
    transcript?: LiveCaptionTrack;
  } | null>(() => {
    if (!renderProps) return null;
    return computeLiveRetimedProduction({
      renderProps,
      doc: edits.doc,
      videoPreview,
      graphicPreview,
      redactionPreview,
      mergedRedactions,
      appliedCaptionLines: appliedCaptionWindows.lines,
      liveRecut,
      cleanupCutlist,
      transcriptDoc,
    });
  }, [
    renderProps,
    edits.doc,
    videoPreview,
    graphicPreview,
    redactionPreview,
    mergedRedactions,
    appliedCaptionWindows,
    liveRecut,
    cleanupCutlist,
    transcriptDoc,
  ]);
  const live = liveRetimed === null ? null : liveRetimed.props;
  const liveTranscript = liveRetimed?.transcript;

  const droppedEditLines = useMemo(
    () => {
      const lines = [
        ...droppedEditNotices(appliedCaptions.dropped),
        ...droppedRangeNotices(appliedCaptionRanges.dropped),
        ...droppedHideNotices(appliedCaptionHides.dropped),
        ...droppedLineTimingNotices(appliedCaptionTiming.dropped),
        ...droppedLineTimingNotices(appliedCaptionWindows.dropped),
      ];
      return appendUniqueNoticeLines(lines, rebuiltTrackDroppedNotices(liveRetimed));
    },
    [
      appliedCaptions,
      appliedCaptionRanges,
      appliedCaptionHides,
      appliedCaptionTiming,
      appliedCaptionWindows,
      liveRetimed,
    ],
  );

  const dropNoticeSignature = droppedEditLines.join("\n");
  const showDropNotice = droppedEditLines.length > 0 && dropNoticeSignature !== dismissedDrops;
  return { liveRecut, clock, liveRetimed, live, liveTranscript, droppedEditLines, dropNoticeSignature, showDropNotice };
}
