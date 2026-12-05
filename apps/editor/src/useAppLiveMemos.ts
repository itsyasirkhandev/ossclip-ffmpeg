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
    // Nothing loaded yet is not "every edit is stale" — reporting against no
    // lines at all would flash a drop notice for the whole doc between the
    // fetch and the first render.
    if (!renderProps) return { lines: [], dropped: [] };
    const base = renderProps.baseCaptionLines ?? renderProps.captionLines ?? [];
    // SOURCE-KEYED ONLY. The doc keeps the edits the load-time migration could
    // not place (final review, Important 5) and their keys are POSITIONS,
    // which address no word — passing them here would report each one as "no
    // word in this cut sits at that moment any more" on every render, which is
    // both the wrong diagnosis and a second banner for something the migration
    // notice already named.
    return applyCaptionEdits(base, sourceKeyedCaptionEdits(edits.doc.captions));
  }, [renderProps, edits.doc.captions]);

  // The RANGE layer, on top of the per-word retypes — `applyCaptionLayers`'
  // order, still composed manually here (the legacy-key filtering above is
  // why the composer can't be handed the doc whole). This intermediate —
  // post-range, PRE-hide — is what the Transcript panel renders when no live
  // clock is up (since the cut-review rework a rebuilt track's own
  // intermediate takes over — `rebuildCaptionTrack`): range edits
  // change word COUNT, so a panel fed pre-range lines would have flat
  // indices and text that diverge from the run the user just typed, while a
  // hidden word must still render struck-through (the pre-hide rule below).
  const appliedCaptionRanges = useMemo<AppliedCaptionEdits>(() => {
    // The same null-props guard as `appliedCaptions`, for the same reason:
    // nothing loaded yet is not "every rewrite is stale" — during a project
    // switch the OLD doc is still in state while `renderProps` is null, and
    // running the layer against zero lines would report every entry
    // `found: null`: a false whole-doc drop-banner flash.
    if (!renderProps) return { lines: [], dropped: [] };
    return applyCaptionRangeEdits(appliedCaptions.lines, edits.doc.captionRangeEdits);
  }, [renderProps, appliedCaptions, edits.doc.captionRangeEdits]);

  // The hide layer, applied ON TOP of the rewritten lines — `applyCaptionLayers`'
  // one authoritative order (edits → ranges → hides), composed manually here
  // rather than through the composer for two reasons: the edits layer must be
  // the SOURCE-KEYED subset (the legacy-key filtering `appliedCaptions`
  // explains above, which a doc handed whole to the composer would bypass),
  // and the transcript needs the intermediate PRE-hide lines, which the
  // composer does not return. The order itself is load-bearing: a hide's
  // `was` records the LIVE post-retype text the user saw when they deleted
  // the word, so hides run after retypes or every hide on a retyped word
  // would stale against the base text.
  const appliedCaptionHides = useMemo<AppliedCaptionEdits>(() => {
    // `appliedCaptionRanges`' null-props guard, one layer down — a hide
    // reported against no lines at all is the same false drop flash.
    if (!renderProps) return { lines: [], dropped: [] };
    return applyCaptionWordHides(appliedCaptionRanges.lines, edits.doc.captionWordsHidden);
  }, [renderProps, appliedCaptionRanges, edits.doc.captionWordsHidden]);

  // The LINE TIMING layer, LAST — `applyCaptionLayers`' order (edits → ranges
  // → hides → line timing): it moves the SEAMS between surviving lines, so it
  // runs on the post-hide lines (a hide can re-base a line's window or remove
  // the line outright). The Transcript panel keeps receiving the post-range/
  // PRE-hide lines above; it reads `edits.doc.captionLineTiming` itself for
  // the timing UI, so this memo feeds only the Player and the drop banner —
  // and only while no rebuilt track has taken over both (the live memo's
  // `transcript`, cut-review rework phase 2); the doc-read timing UI is
  // clock-agnostic either way, its keys being source-anchored.
  const appliedCaptionTiming = useMemo<AppliedCaptionEdits>(() => {
    // The same null-props guard as the three layers above, for the same
    // reason: nothing loaded yet is not "every nudge is stale" — reporting
    // against zero lines would flash a false whole-doc drop banner.
    if (!renderProps) return { lines: [], dropped: [] };
    return applyCaptionLineTiming(appliedCaptionHides.lines, edits.doc.captionLineTiming);
  }, [renderProps, appliedCaptionHides, edits.doc.captionLineTiming]);

  // The WINDOW layer, LAST OF ALL — `applyCaptionLayers`' full order at last
  // (edits → ranges → hides → timing → windows; 2026-08-26 carry-over): this
  // chain used to stop one layer short, so on a workdir too old to rebuild
  // the track a PLACED caption previewed at its derived position and rendered
  // at its window. `applyWindowsOnLastRenderClock` owns the clock conversion
  // (the props file's own `spans`) and the no-clock degrade.
  const appliedCaptionWindows = useMemo<AppliedCaptionEdits>(() => {
    // The same null-props guard as the four layers above, for the same
    // reason: nothing loaded yet is not "every placement is stale".
    if (!renderProps) return { lines: [], dropped: [] };
    return applyWindowsOnLastRenderClock(
      appliedCaptionTiming.lines,
      edits.doc.captionLineWindows,
      renderProps.spans ?? [],
    );
  }, [renderProps, appliedCaptionTiming, edits.doc.captionLineWindows]);

  // Both halves of what the user is owed about caption edits: the ones the
  // load-time key migration could not place (an event, held in state) and the
  // ones that do not fit the lines on screen (a live property of the doc).
  const migrationLossLines = useMemo(
    () => migrationLossNotices(captionMigrationLoss),
    [captionMigrationLoss],
  );
  // The live clock (cut review step 4): non-null exactly when the user's
  // cleanup vetoes actually change the timeline — `livePreviewMap` owns the
  // gate (empty choices, a veto already baked into these render-props, and a
  // degenerate proposal all answer null), and null means the `live` memo
  // below hands its props through UNTOUCHED, the regression anchor. The
  // clocks are produce's own functions end to end (`applyCleanupChoices` +
  // `subtractRangesFromCutlist` + `TimeMap`), so the preview's re-cut and
  // the next render's cannot drift.
  return { appliedCaptions, appliedCaptionRanges, appliedCaptionHides, appliedCaptionTiming, appliedCaptionWindows, migrationLossLines };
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

function buildMergedBaseCues(
  renderProps: RawRenderProps,
  doc: OverrideDoc,
  oldClockMap: TimeMap | null,
): SceneCue[] {
  const baseCues = (renderProps.baseSceneCues ?? renderProps.sceneCues ?? []).filter((c) => c.kind !== "plain");
  const oldClockDoc = oldClockMap ? resolveSrcTimingPins(doc, oldClockMap).doc : doc;
  const { cues: graphicCues } = applyOverrides(baseCues, oldClockDoc);
  const { cues: visibleCues } = splitThenDropHidden(graphicCues, doc);
  const filled = fillPlainCues(visibleCues, {
    outputDurationSec: renderProps.outputDurationSec,
    clipStarts: (renderProps.spans ?? []).map((s) => s.outIn),
  });
  const splitted = splitCues(filled, atSplitPoints(doc.splits));
  const { cues: mergedCues } = applyOverrides(splitted, oldClockDoc);
  return dropHiddenCues(mergedCues, doc).cues;
}

function buildBaseLiveProduction(args: {
  renderProps: RawRenderProps;
  doc: OverrideDoc;
  oldClockMap: TimeMap | null;
  videoPreview: AppBaseState["videoPreview"];
  graphicPreview: AppBaseState["graphicPreview"];
  appliedCaptionLines: CaptionLine[];
}): PlayerProductionProps {
  const { renderProps, doc, oldClockMap, videoPreview, graphicPreview, appliedCaptionLines } = args;
  const cues = buildMergedBaseCues(renderProps, doc, oldClockMap);
  const baseTheme = renderProps.baseTheme ?? renderProps.theme ?? defaultTheme;
  const coverField = renderProps.coverInVideo
    ? { coverInVideo: { ...renderProps.coverInVideo, fileName: `/media/${renderProps.coverInVideo.fileName}` } }
    : {};
  return {
    ...renderProps,
    sceneCues: applyStagePreviews(cues, videoPreview, graphicPreview),
    captionLines: appliedCaptionLines,
    theme: resolveTheme(baseTheme, doc),
    captionsHidden: renderProps.captionsHiddenByFlag === true || doc.captionsHidden === true,
    colorGrade: liveGradeSpec(doc.colorGrade, renderProps.colorGrade),
    frameStyle:
      doc.frameStyle !== undefined
        ? { ...doc.frameStyle, background: previewBackground(doc.frameStyle.background) }
        : undefined,
    videoFileName: `/media/${renderProps.videoFileName}`,
    ...coverField,
  };
}

function resolveRedactionsForClock(
  mergedRedactions: Redaction[],
  redactionPreview: AppBaseState["redactionPreview"],
  clockMap: TimeMap | null,
  outputDurationSec: number,
): ResolvedRedaction[] {
  const previewed = redactionPreview
    ? mergedRedactions.map((r) => (r.id === redactionPreview.id ? { ...r, rect: redactionPreview.rect } : r))
    : mergedRedactions;
  if (previewed.length === 0) return [];
  const fallbackMap =
    outputDurationSec > 0
      ? mapFromKeptSpans([{ srcIn: 0, srcOut: outputDurationSec, outIn: 0, outOut: outputDurationSec }])
      : null;
  const map = clockMap ?? fallbackMap;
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
  const dismissed = dismissedRemovals(cleanupCutlist, cleanup).map((s) => ({ srcIn: s.srcIn, srcOut: s.srcOut, dismissed: true }));
  return [...kept, ...dismissed];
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
  const breakpoints = finalCues.filter((c) => c.kind !== "plain").flatMap((c) => [c.startSec, c.endSec]);
  const landscape = (settings?.width ?? 1080) > (settings?.height ?? 1920);
  return rebuildCaptionTrack(transcriptDoc, clockMap, doc, { breakpoints, landscape });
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
  const rebuildCaptions = transcriptDoc !== null && (ranges.length > 0 || liveRecut !== null);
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
    props: attachResolvedRedactions({ ...props, sceneCues: finalCues, captionLines: transcript?.lines ?? props.captionLines }, resolvedRedactions),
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

export function useAppLiveMemos(b: AppBaseState, cap: ReturnType<typeof useAppCaptionMemos>, red: ReturnType<typeof useAppRedactionMemos>) {
  const { renderProps, edits, cleanupCutlist, transcriptDoc, videoPreview, graphicPreview, redactionPreview, dismissedDrops, autoRedactions } = b;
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

  // The two clocks as POINT mappers (step 4 follow-up): `retimeForPreview`
  // below moves the player's PROPS onto the new clock in one batch, but three
  // surfaces still spoke single instants against the OLD one — the
  // transcript's word times, the ghost cues' windows, and the cover panel's
  // playhead — each offset by exactly the revived seconds before it while a
  // veto was live. One derivation, threaded as plain functions, so no
  // consumer learns the recut machinery; identity (literally `(sec) => sec`)
  // whenever `liveRecut` is null, the same regression anchor as the memo
  // below — a session with no veto computes bit-identical values to before.
  const clock = useMemo(() => {
    // The identity case still needs live-output → SOURCE for ⌘B's
    // `splits[].src` dual-write (SplitSchema's anchor): with no veto live
    // the player's clock IS the last render's, and its spans define the
    // conversion exactly. Guarded — malformed spans degrade to at-only
    // splits, never a thrown clock.
    let identityToSource: ((sec: number) => number) | undefined;
    try {
      const spans = renderProps?.spans ?? [];
      if (spans.length > 0) {
        const m = mapFromKeptSpans(spans);
        identityToSource = (sec: number) => m.toSource(sec);
      }
    } catch {
      identityToSource = undefined;
    }
    return previewClockMappers(liveRecut, { identityToSource });
  }, [liveRecut, renderProps]);

  // DECIDE (PLAN 2026-08-04 Task 4c, revised by cut review step 4 and again
  // by the cut-review rework, 2026-08-26): both original refusals are now
  // spent. "The editor has no client-side TimeMap to rebuild a post-cut
  // version from" died at step 4 — `livePreviewMap` above builds exactly
  // that. "User cuts stay marked-not-applied because a fresh cut's `src` is
  // produce's alone to resolve" died with the schema rule it cited: the cut
  // writers resolve `src` at the gesture off `clock` above, and
  // `livePreviewMap` SUBTRACTS every src-carrying entry, so a cut the user
  // just made genuinely stops playing here. Only LEGACY src-less entries are
  // still marked-not-applied (the struck band, effective on the next
  // produce/Render) — nothing in the editor writes one any more unless no
  // source mapper exists at all. "A second EDL implementation in the
  // browser" stays refused, and always will: the live clock is the SAME
  // `applyCleanupChoices`/`TimeMap`/`remapPoint` produce runs, imported from
  // core, one implementation with two callers.
  // `transcript` is present exactly when the caption track was REBUILT on the
  // live clock (cut-review rework phase 2) — and it is the one signal that
  // decides which clock the Transcript panel's word times speak, so the panel
  // wiring and the `cutWords` write below both route on its presence, never
  // on a second, re-derived predicate that could disagree with this memo.
  const liveRetimed = useMemo<{
    props: PlayerProductionProps;
    reports: string[];
    transcript?: LiveCaptionTrack;
  } | null>(() => {
    if (!renderProps) return null;
    // The LAST RENDER's clock, from its own spans. Declared here (it used to
    // sit just above its single use at the bottom of this memo) because the
    // override passes below now need it too — malformed spans degrade to
    // `null`, never a thrown clock, the `identityToSource` guard's rule.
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
  }, [renderProps, edits.doc, videoPreview, graphicPreview, redactionPreview, mergedRedactions, appliedCaptionWindows, liveRecut, cleanupCutlist, transcriptDoc]);
  const live = liveRetimed === null ? null : liveRetimed.props;
  // ONE boolean for the two surfaces that must agree about which clock the
  // Transcript panel speaks (cut-review rework phase 2): the panel wiring
  // below and the `cutWords` write in the DeleteWordsModal. Two independently
  // re-derived predicates here is how a delete would resolve `src` on a clock
  // the plan's window was never measured in — off by exactly the revived (or
  // cut) seconds, silently, since nothing downstream can tell.
  const liveTranscript = liveRetimed?.transcript;

  // BELOW the live memo since phase 2, not above with the caption layers it
  // mostly reads: the REBUILT track's timing layer reports here too, and a
  // `useMemo` factory runs during render, so reading `liveRetimed` from above
  // its own declaration is a TDZ crash, not a stale value.
  const droppedEditLines = useMemo(
    // All three caption layers' reports through the one dismissible banner —
    // a range rewrite or hide that could not land is the same silent-revert
    // failure §137 removed for retypes, each with its own phrasing because
    // the fix gesture differs (retype / re-select and Edit / re-select and
    // hide).
    () => {
      const lines = [
        ...droppedEditNotices(appliedCaptions.dropped),
        ...droppedRangeNotices(appliedCaptionRanges.dropped),
        ...droppedHideNotices(appliedCaptionHides.dropped),
        ...droppedLineTimingNotices(appliedCaptionTiming.dropped),
        // The window layer's reports, same channel and phrasing as the
        // nudges — the rebuilt track already merges its window drops into
        // `dropped` below, so this only adds the fallback chain's own.
        ...droppedLineTimingNotices(appliedCaptionWindows.dropped),
      ];
      // The rebuilt track's own dropped nudges (cut-review rework phase 2).
      // A live clock re-PACKS the caption lines, so a stored nudge's key can
      // stop being any line's first word even though its word is still on
      // screen — the notice then says "no longer exists", which is true of
      // the CAPTION the nudge addressed if not of the word. Dropping it with
      // a report beats dropping it silently (§137's rule), and re-anchoring
      // a nudge across a re-pack is a design question nobody has answered.
      // Appended, never merged: the old-clock chain above still feeds the
      // Player's fallback lines, and only the entries it did NOT already
      // print are added, so a nudge lost on both tracks is said once.
      const seen = new Set(lines);
      for (const line of droppedLineTimingNotices(liveRetimed?.transcript?.dropped ?? [])) {
        if (!seen.has(line)) {
          seen.add(line);
          lines.push(line);
        }
      }
      return lines;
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
  // The SFX lane's data (Phase 4), BELOW the live memo for the same reason
  // `droppedEditLines` is: it reads `liveRecut`, and a memo factory runs
  // during render, so reading it from above its declaration is a TDZ crash.
  //
  // The clock is the one the RULER draws — `liveRecut.newMap` while a veto or
  // a live cut is in play, the render-props spans otherwise — because a marker
  // is placed against the timeline the user is looking at. Malformed spans
  // degrade to no map (the `identityToSource` guard's never-throw rule), which
  // yields no anchors and an empty lane rather than a wall of markers at zero.
  const dropNoticeSignature = droppedEditLines.join("\n");
  const showDropNotice = droppedEditLines.length > 0 && dropNoticeSignature !== dismissedDrops;
  return { liveRecut, clock, liveRetimed, live, liveTranscript, droppedEditLines, dropNoticeSignature, showDropNotice };
}

