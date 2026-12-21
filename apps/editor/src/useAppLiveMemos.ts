import { useMemo } from "react";
import {
  applyOverrides,
  applyTakeLooks,
  atSplitPoints,
  carveKeptTakes,
  defaultTheme,
  dismissedRemovals,
  dropHiddenCues,
  fillPlainCues,
  livePreviewMap,
  mapFromKeptSpans,
  pass1SplitPoints,
  previewClockMappers,
  resolveRedactions,
  resolveSplitPoints,
  resolveSrcTimingPins,
  resolveTheme,
  retimeForPreview,
  splitCues,
  splitThenDropHidden,
  survivingLandings,
  vetoedRemovals,
  type CaptionLine,
  type KeptRange,
  type KeptSpan,
  type LivePreviewClocks,
  type OverrideDoc,
  type Redaction,
  type ResolvedRedaction,
  type SceneCue,
  type Segment,
  type TimeMap,
  type Word,
} from "@clipyk/core/browser";
import { addedSkippedRows, previewBaseCues, previewDropCovered } from "./addedGraphics";
import { rebuildCaptionTrack, type LiveCaptionTrack } from "./liveCaptionTrack";
import { liveGradeSpec } from "./colorPanel";
import {
  droppedEditNotices,
  droppedHideNotices,
  droppedLineTimingNotices,
  droppedRangeNotices,
} from "./captionAnchors";
import { previewBackground, type PlayerProductionProps, type RawRenderProps } from "./appTypes";
import { withVideoPreview } from "./takeLookTarget";
import type { AppBaseState } from "./useAppBaseState";
import type { useAppCaptionMemos, useAppRedactionMemos } from "./useAppAuxMemos";

export function safeSpansMap(spans: readonly KeptSpan[] | undefined): TimeMap | null {
  try {
    return spans && spans.length > 0 ? mapFromKeptSpans(spans) : null;
  } catch {
    return null;
  }
}

function applyStagePreviews(
  cues: readonly SceneCue[],
  videoPreview: AppBaseState["videoPreview"],
  graphicPreview: AppBaseState["graphicPreview"],
  elementPreview: AppBaseState["elementPreview"] | undefined,
  map: TimeMap | null,
): SceneCue[] {
  let out = withVideoPreview(cues, videoPreview, map);
  if (graphicPreview) {
    out = out.map((c) =>
      c.id === graphicPreview.sceneId ? { ...c, graphicRect: graphicPreview.rect } : c,
    );
  }
  if (elementPreview) {
    out = out.map((c) => {
      if (c.id !== elementPreview.sceneId) return c;
      const prevEl = c.elements?.[elementPreview.elementId] ?? {};
      return {
        ...c,
        elements: {
          ...c.elements,
          [elementPreview.elementId]: { ...prevEl, ...elementPreview.patch },
        },
      };
    });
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

function collectKeptAndDismissedRanges(
  cleanupCutlist: Segment[],
  cleanup: OverrideDoc["cleanup"],
): KeptRange[] {
  const kept = vetoedRemovals(cleanupCutlist, cleanup).map((s) => ({
    srcIn: s.srcIn,
    srcOut: s.srcOut,
  }));
  const dismissed = dismissedRemovals(cleanupCutlist, cleanup).map((s) => ({
    srcIn: s.srcIn,
    srcOut: s.srcOut,
    dismissed: true,
  }));
  return [...kept, ...dismissed];
}

function partitionTakeSplits(
  splits: OverrideDoc["splits"],
  graphicLanded: ReadonlySet<string>,
  carvedRanges: readonly KeptRange[],
  oldClockMap: TimeMap | null,
) {
  const inCarvedRange = (src: number) =>
    carvedRanges.some((r) => src >= r.srcIn && src <= r.srcOut);
  const takePassSplits =
    oldClockMap === null
      ? splits
      : splits.filter(
          (s) =>
            s.at !== undefined &&
            !graphicLanded.has(s.id) &&
            (s.src === undefined || !inCarvedRange(s.src)),
        );
  const postCarveSplits = splits.filter(
    (s) =>
      s.src !== undefined &&
      !graphicLanded.has(s.id) &&
      (s.at === undefined || (oldClockMap !== null && inCarvedRange(s.src))),
  );
  return { takePassSplits, postCarveSplits };
}

function isLandscapeSettings(settings: RawRenderProps["settings"] | undefined): boolean {
  const w = settings ? settings.width : 1080;
  const h = settings ? settings.height : 1920;
  return w > h;
}

function buildMergedBaseCues(
  renderProps: RawRenderProps,
  doc: OverrideDoc,
  oldClockMap: TimeMap | null,
  carvedRanges: readonly KeptRange[],
  words: readonly Word[] | null,
) {
  const addedPreview = previewBaseCues({
    baseCues: selectBaseGraphicCues(renderProps),
    added: doc.addedScenes ?? [],
    issueIds: new Set((renderProps.addedSceneIssues ?? []).map((i) => i.id)),
    words,
    map: oldClockMap,
    landscape: isLandscapeSettings(renderProps.settings),
  });
  const baseCues = addedPreview.cues;
  const oldClockDoc = oldClockMap ? resolveSrcTimingPins(doc, oldClockMap).doc : doc;
  const { cues: graphicCues } = applyOverrides(baseCues, oldClockDoc);
  const { cues: shownCues, landedHost } = splitThenDropHidden(
    graphicCues,
    doc,
    pass1SplitPoints(doc.splits, oldClockMap),
  );
  const covered = previewDropCovered(shownCues);
  const visibleCues = covered.cues;
  const graphicLanded = survivingLandings(landedHost, visibleCues);
  const { takePassSplits, postCarveSplits } = partitionTakeSplits(
    doc.splits,
    graphicLanded,
    carvedRanges,
    oldClockMap,
  );
  const filled = fillPlainCues(visibleCues, {
    outputDurationSec: renderProps.outputDurationSec,
    clipStarts: extractClipStarts(renderProps.spans),
  });
  const takePoints =
    oldClockMap !== null
      ? resolveSplitPoints(takePassSplits, oldClockMap).points
      : atSplitPoints(takePassSplits);
  const { cues: mergedCues } = applyOverrides(splitCues(filled, takePoints), oldClockDoc);
  const { cues: shownTakes } = dropHiddenCues(mergedCues, doc);
  const cues =
    doc.takeLooks !== undefined && oldClockMap !== null
      ? applyTakeLooks(shownTakes, doc.takeLooks, oldClockMap)
      : shownTakes;
  return {
    cues,
    postCarveSplits,
    previewBase: baseCues,
    addedSkipped: [...addedPreview.skipped, ...covered.skipped],
  };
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

function buildBaseLiveProductionWithSplits(args: {
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  oldClockMap: TimeMap | null;
  carvedRanges: readonly KeptRange[];
  words: readonly Word[] | null;
  videoPreview: AppBaseState["videoPreview"];
  graphicPreview: AppBaseState["graphicPreview"];
  elementPreview?: AppBaseState["elementPreview"];
  appliedCaptionLines: CaptionLine[];
}) {
  const {
    renderProps,
    doc,
    oldClockMap,
    carvedRanges,
    words,
    videoPreview,
    graphicPreview,
    elementPreview,
    appliedCaptionLines,
  } = args;
  const { cues, postCarveSplits, previewBase, addedSkipped } = buildMergedBaseCues(
    renderProps,
    doc,
    oldClockMap,
    carvedRanges,
    words,
  );
  const { sfxCues: _bakedSfx, ...baseProps } = renderProps;
  const effectiveCaptionTheme =
    doc.captionTheme ?? renderProps.baseCaptionTheme ?? renderProps.captionTheme;
  const base: PlayerProductionProps = {
    ...baseProps,
    sceneCues: applyStagePreviews(cues, videoPreview, graphicPreview, elementPreview, oldClockMap),
    captionLines: appliedCaptionLines,
    theme: resolveTheme(renderProps.baseTheme ?? renderProps.theme ?? defaultTheme, doc),
    captionTheme: effectiveCaptionTheme,
    captionsHidden: renderProps.captionsHiddenByFlag === true || doc.captionsHidden === true,
    graphicsHidden: doc.graphicsHidden === true,
    colorGrade: liveGradeSpec(doc.colorGrade, renderProps.colorGrade),
    frameStyle: resolveFrameStylePreview(doc),
    videoFileName:
      !renderProps.videoFileName || /^(?:https?|blob|data):/.test(renderProps.videoFileName)
        ? renderProps.videoFileName
        : `/media/${renderProps.videoFileName}`,
    ...resolveCoverField(renderProps),
  };
  return { base, postCarveSplits, previewBase, addedSkipped };
}

function resolveRedactionsForClock(
  mergedRedactions: Redaction[],
  redactionPreview: AppBaseState["redactionPreview"],
  clockMap: TimeMap | null,
  outputDurationSec: number,
): ResolvedRedaction[] {
  const previewed = redactionPreview
    ? mergedRedactions.map((r) =>
        r.id === redactionPreview.id ? { ...r, rect: redactionPreview.rect } : r,
      )
    : mergedRedactions;
  if (previewed.length === 0) return [];
  const map =
    clockMap ??
    (outputDurationSec > 0
      ? mapFromKeptSpans([
          { srcIn: 0, srcOut: outputDurationSec, outIn: 0, outOut: outputDurationSec },
        ])
      : null);
  return map ? resolveRedactions(previewed, map) : [];
}

function attachResolvedRedactions(
  target: PlayerProductionProps,
  resolvedRedactions: ResolvedRedaction[],
  zoomRegions?: OverrideDoc["zoomRegions"],
): PlayerProductionProps {
  const next =
    resolvedRedactions.length > 0
      ? { ...target, redactions: resolvedRedactions }
      : (() => {
          const { redactions: _dropped, ...rest } = target;
          return rest;
        })();
  if (zoomRegions && zoomRegions.length > 0) return { ...next, zoomRegions };
  const { zoomRegions: _zr, ...clean } = next as PlayerProductionProps & {
    zoomRegions?: OverrideDoc["zoomRegions"];
  };
  return clean;
}

function maybeRebuildLiveCaptions(
  transcriptDoc: AppBaseState["transcriptDoc"],
  shouldRebuild: boolean,
  clockMap: TimeMap,
  doc: OverrideDoc,
  finalCues: SceneCue[],
  renderProps: Pick<RawRenderProps, "settings" | "captionChoreography">,
): LiveCaptionTrack | undefined {
  if (!shouldRebuild || transcriptDoc === null) return undefined;
  const breakpoints = finalCues.flatMap((c) => (c.kind === "plain" ? [] : [c.startSec, c.endSec]));
  return rebuildCaptionTrack(transcriptDoc, clockMap, doc, {
    breakpoints,
    landscape: isLandscapeSettings(renderProps.settings),
    choreography: renderProps.captionChoreography,
  });
}

function shouldRebuildCaptions(
  transcriptDoc: AppBaseState["transcriptDoc"],
  carvedRanges: readonly KeptRange[],
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null,
): boolean {
  return transcriptDoc !== null && (carvedRanges.length > 0 || liveRecut !== null);
}

function needsClockFinalize(
  clockMap: TimeMap | null,
  carvedRanges: readonly KeptRange[],
  postCarveSplits: OverrideDoc["splits"],
  rebuildCaptions: boolean,
): clockMap is TimeMap {
  if (clockMap === null) return false;
  return carvedRanges.length > 0 || postCarveSplits.length > 0 || rebuildCaptions;
}

function finishLiveProductionOnClock(args: {
  props: PlayerProductionProps;
  priorReports: string[];
  oldClock: TimeMap | null;
  clockMap: TimeMap | null;
  carvedRanges: readonly KeptRange[];
  postCarveSplits: OverrideDoc["splits"];
  previewBase: SceneCue[];
  addedSkipped: { id: string; reason: string }[];
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  videoPreview: AppBaseState["videoPreview"];
  graphicPreview: AppBaseState["graphicPreview"];
  elementPreview?: AppBaseState["elementPreview"];
  transcriptDoc: AppBaseState["transcriptDoc"];
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null;
  mergedRedactions: Redaction[];
  redactionPreview: AppBaseState["redactionPreview"];
}): {
  props: PlayerProductionProps;
  reports: string[];
  transcript?: LiveCaptionTrack;
  oldClock: TimeMap | null;
  cueClock: TimeMap | null;
  previewBase: SceneCue[];
  addedSkipped: { id: string; reason: string }[];
} {
  const {
    props,
    priorReports,
    oldClock,
    clockMap,
    carvedRanges,
    postCarveSplits,
    previewBase,
    addedSkipped,
    renderProps,
    doc,
    videoPreview,
    graphicPreview,
    elementPreview,
    transcriptDoc,
    liveRecut,
    mergedRedactions,
    redactionPreview,
  } = args;
  const rebuildCaptions = shouldRebuildCaptions(transcriptDoc, carvedRanges, liveRecut);
  const resolvedRedactions = resolveRedactionsForClock(
    mergedRedactions,
    redactionPreview,
    clockMap,
    renderProps.outputDurationSec,
  );
  if (!needsClockFinalize(clockMap, carvedRanges, postCarveSplits, rebuildCaptions)) {
    return {
      props: attachResolvedRedactions(props, resolvedRedactions, doc.zoomRegions),
      reports: priorReports,
      oldClock,
      cueClock: clockMap,
      previewBase,
      addedSkipped,
    };
  }
  const carved = carveKeptTakes(props.sceneCues ?? [], carvedRanges, clockMap);
  const resolved = resolveSplitPoints(postCarveSplits, clockMap);
  const pinned = resolveSrcTimingPins(doc, clockMap);
  const { cues: overridden } = applyOverrides(splitCues(carved.cues, resolved.points), pinned.doc);
  const merged =
    doc.takeLooks !== undefined ? applyTakeLooks(overridden, doc.takeLooks, clockMap) : overridden;
  const { cues: shownFinal } = dropHiddenCues(merged, doc);
  const finalCues = applyStagePreviews(
    shownFinal,
    videoPreview,
    graphicPreview,
    elementPreview,
    clockMap,
  );
  const transcript = maybeRebuildLiveCaptions(
    transcriptDoc,
    rebuildCaptions,
    clockMap,
    doc,
    finalCues,
    renderProps,
  );
  return {
    props: attachResolvedRedactions(
      {
        ...props,
        sceneCues: finalCues,
        captionLines: transcript ? transcript.lines : props.captionLines,
      },
      resolvedRedactions,
    ),
    reports: [...priorReports, ...carved.reports, ...resolved.reports, ...pinned.reports],
    transcript,
    oldClock,
    cueClock: clockMap,
    previewBase,
    addedSkipped,
  };
}

function computeLiveRetimedProduction(args: {
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  words: readonly Word[] | null;
  videoPreview: AppBaseState["videoPreview"];
  graphicPreview: AppBaseState["graphicPreview"];
  elementPreview: AppBaseState["elementPreview"];
  redactionPreview: AppBaseState["redactionPreview"];
  mergedRedactions: Redaction[];
  appliedCaptionLines: CaptionLine[];
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null;
  cleanupCutlist: Segment[];
  transcriptDoc: AppBaseState["transcriptDoc"];
}) {
  const oldClockMap = safeSpansMap(args.renderProps.spans);
  const carvedRanges = collectKeptAndDismissedRanges(args.cleanupCutlist, args.doc.cleanup);
  const { base, postCarveSplits, previewBase, addedSkipped } = buildBaseLiveProductionWithSplits({
    ...args,
    oldClockMap,
    carvedRanges,
  });
  if (!args.liveRecut) {
    return finishLiveProductionOnClock({
      ...args,
      props: base,
      priorReports: [],
      oldClock: oldClockMap,
      clockMap: oldClockMap,
      carvedRanges,
      postCarveSplits,
      previewBase,
      addedSkipped,
    });
  }
  const { fields, reports } = retimeForPreview(base, args.liveRecut.oldMap, args.liveRecut.newMap);
  return finishLiveProductionOnClock({
    ...args,
    props: { ...base, ...fields },
    priorReports: reports,
    oldClock: oldClockMap,
    clockMap: args.liveRecut.newMap,
    carvedRanges,
    postCarveSplits,
    previewBase,
    addedSkipped,
  });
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

export function useAppLiveMemos(
  b: AppBaseState,
  cap: ReturnType<typeof useAppCaptionMemos>,
  red: ReturnType<typeof useAppRedactionMemos>,
) {
  const {
    renderProps,
    edits,
    cleanupCutlist,
    transcriptDoc,
    sfxPlan,
    videoPreview,
    graphicPreview,
    elementPreview,
    redactionPreview,
    dismissedDrops,
  } = b;
  const {
    appliedCaptions,
    appliedCaptionRanges,
    appliedCaptionHides,
    appliedCaptionTiming,
    appliedCaptionWindows,
  } = cap;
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

  const liveRetimed = useMemo(() => {
    if (!renderProps) return null;
    return computeLiveRetimedProduction({
      renderProps,
      doc: edits.doc,
      words: sfxPlan.words,
      videoPreview,
      graphicPreview,
      elementPreview,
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
    sfxPlan.words,
    videoPreview,
    graphicPreview,
    elementPreview,
    redactionPreview,
    mergedRedactions,
    appliedCaptionWindows,
    liveRecut,
    cleanupCutlist,
    transcriptDoc,
  ]);
  const live = liveRetimed === null ? null : liveRetimed.props;
  const liveTranscript = liveRetimed?.transcript;

  const addedSkipped = useMemo(
    () =>
      addedSkippedRows(
        edits.doc.addedScenes ?? [],
        renderProps?.addedSceneIssues ?? [],
        liveRetimed?.addedSkipped ?? [],
        (liveRetimed?.props.sceneCues ?? []).map((c) => c.id),
      ),
    [edits.doc.addedScenes, renderProps, liveRetimed],
  );

  const droppedEditLines = useMemo(() => {
    const lines = [
      ...droppedEditNotices(appliedCaptions.dropped),
      ...droppedRangeNotices(appliedCaptionRanges.dropped),
      ...droppedHideNotices(appliedCaptionHides.dropped),
      ...droppedLineTimingNotices(appliedCaptionTiming.dropped),
      ...droppedLineTimingNotices(appliedCaptionWindows.dropped),
    ];
    const rebuilt = liveRetimed?.transcript
      ? droppedLineTimingNotices(liveRetimed.transcript.dropped)
      : [];
    return appendUniqueNoticeLines(lines, rebuilt);
  }, [
    appliedCaptions,
    appliedCaptionRanges,
    appliedCaptionHides,
    appliedCaptionTiming,
    appliedCaptionWindows,
    liveRetimed,
  ]);

  const dropNoticeSignature = droppedEditLines.join("\n");
  const showDropNotice = droppedEditLines.length > 0 && dropNoticeSignature !== dismissedDrops;
  return {
    liveRecut,
    clock,
    liveRetimed,
    live,
    liveTranscript,
    addedSkipped,
    droppedEditLines,
    dropNoticeSignature,
    showDropNotice,
  };
}
