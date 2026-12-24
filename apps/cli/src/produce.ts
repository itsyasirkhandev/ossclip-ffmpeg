import { join } from "node:path";
import {
  applyOverrides,
  assembleScenes,
  carveKeptTakes,
  fillPlainCues,
  isAddedKey,
  keptClipStarts,
  pruneHidesInsideCuts,
  reclampPinnedTiming,
  remapSceneOverrides,
  resolveSrcTimingPins,
  resolveTheme,
  splitThenDropHidden,
} from "@clipyk/core";
import { reconcileCaptionEdits } from "./caption-report";
import { editHint } from "./interactive/edit-hint";
import { isInteractive } from "./interactive/tty";
import { overridesWriteLine, writeOverrideDoc } from "./overrides-write";
import { formatPhaseLine } from "./phase-timing";
import { captionChoreographyCacheKey, priorCaptionChoreography } from "./produce/cache-keys";
import { dictionaryFlag, jumpCutsFlag, reviewFlag } from "./produce/editorial-resolvers";
import {
  compileRedactPattern,
  logCaptionThemeResolution,
  redactStyleFlag,
  resolveChoreographCaptions,
  resolveProductionCaptionTheme,
  resolveWatermark,
  sfxFlag,
} from "./produce/flag-resolvers";
import {
  defaultOutPath,
  isRemoteScreenshotSrc,
  isSafeScreenshotSrc,
  orphanEditLine,
  planScreenshotSrcCopy,
  sideImageDestRel,
} from "./produce/fs-helpers";
import {
  renderCancellation,
  renderSignalAction,
  renderSignalPhaseOf,
} from "./produce/render-signals";
import { runAnalyzeStage } from "./produce/stage-analyze";
import {
  applyPass2SplitsAndTakeLooks,
  pass1SplitPoints,
  runCaptionsRetimeAndCutCheck,
} from "./produce/stage-captions-check";
import {
  loadOverridesAndApplyCuts,
  measureFaceAndRouteText,
  validateSceneCopyAndAssets,
} from "./produce/stage-edit-scenes";
import { runIngestStage } from "./produce/stage-ingest";
import { runOverlaysAndSfxStage } from "./produce/stage-overlays";
import { runPostRenderStage } from "./produce/stage-post";
import { applyReviewedCuts, applyScreenPlanAndChapters } from "./produce/deterministic-plans";
import { runProducerStage } from "./produce/stage-producer";
import { runRedactionReportAndMotionStage } from "./produce/stage-redaction";
import { runRenderAndMasterStage } from "./produce/stage-render";
import { runTranscribeStage } from "./produce/stage-transcribe";
import { recordCommandAndResolveMeta } from "./produce/stage-render-props";
import { runVisualsAndPropsStage } from "./produce/stage-visuals";
import type { JumpCutsMode, ProduceOptions, ProduceResult } from "./produce/types";

export {
  captionChoreographyCacheKey,
  compileRedactPattern,
  defaultOutPath,
  dictionaryFlag,
  isRemoteScreenshotSrc,
  isSafeScreenshotSrc,
  jumpCutsFlag,
  planScreenshotSrcCopy,
  priorCaptionChoreography,
  redactStyleFlag,
  renderCancellation,
  renderSignalAction,
  renderSignalPhaseOf,
  resolveChoreographCaptions,
  resolveProductionCaptionTheme,
  reviewFlag,
  sfxFlag,
  sideImageDestRel,
  type JumpCutsMode,
  type ProduceOptions,
  type ProduceResult,
};

function logAll(lines: readonly string[]): void {
  for (const line of lines) console.log(line);
}

function logHidesPruned(count: number): void {
  if (count > 0) {
    console.log(`▸ captions: ${count} hidden-word override(s) retired — their words are cut`);
  }
}

function fillAndCarvePlainTakes(
  reclamped: Parameters<typeof fillPlainCues>[0],
  cleanupVetoed: ReadonlyArray<{ srcIn: number; srcOut: number }>,
  cleanupDismissed: ReadonlyArray<{ srcIn: number; srcOut: number }>,
  map: Parameters<typeof carveKeptTakes>[2],
) {
  const keptRanges = [
    ...cleanupVetoed.map((seg) => ({ srcIn: seg.srcIn, srcOut: seg.srcOut })),
    ...cleanupDismissed.map((seg) => ({ srcIn: seg.srcIn, srcOut: seg.srcOut, dismissed: true })),
  ];
  const filled0 = fillPlainCues(reclamped, {
    outputDurationSec: map.outputDuration,
    clipStarts: keptClipStarts(map, keptRanges),
  });
  const { cues, reports } = carveKeptTakes(filled0, keptRanges, map);
  logAll(reports.map((r) => `  ⚠ ${r}`));
  return cues;
}

function finishNoRenderResult(
  opts: ProduceOptions,
  ingest: Awaited<ReturnType<typeof runIngestStage>>,
  sceneCount: number,
  llmProvider: ProduceResult["llmProvider"],
): ProduceResult {
  console.log(formatPhaseLine(ingest.phases.timings(), ingest.phases.totalMs()));
  if (opts.review === true) {
    console.log("▸ review: opening the editor — render once from its Render button");
  } else {
    console.log(
      `▸ skipping render (--no-render). Props at ${join(ingest.work, "render-props.json")}`,
    );
    console.log(editHint(ingest.work));
  }
  return {
    workdir: ingest.work,
    rendered: false,
    sourceDurationSec: ingest.sourceProbe.duration,
    sceneCount,
    llmProvider,
    phaseTimings: ingest.phases.timings(),
  };
}

function logSceneEditSummary(args: {
  hiddenIds: string[];
  adjusted: string[];
  splitsCount: number;
  hiddenHalves: string[];
  orphans: string[];
  editedCount: number;
  sceneCues: Array<{ kind?: string; component?: string; id: string; startSec: number }>;
  graphicCues: Array<{ component?: string; id: string; startSec: number }>;
}): void {
  if (args.hiddenIds.length > 0) {
    console.log(
      `▸ ${args.hiddenIds.length} scene(s) hidden by the edit layer: ${args.hiddenIds.join(", ")}`,
    );
  }
  for (const id of args.adjusted) {
    console.log(
      `  ⚠ pinned timing for ${id} overlapped a re-planned neighbour — clamped back in bounds`,
    );
  }
  if (args.splitsCount > 0) console.log(`▸ ${args.splitsCount} scene split(s) from the edit layer`);
  if (args.hiddenHalves.length > 0) {
    console.log(`▸ ${args.hiddenHalves.length} split half(s) hidden by the edit layer`);
  }
  if (args.editedCount > 0) {
    console.log(
      `▸ applied your edits to ${args.editedCount - args.orphans.length - args.hiddenIds.length} scene(s)`,
    );
  }
  for (const id of args.orphans) {
    console.log(orphanEditLine(id));
  }
  if (args.graphicCues.length > 0) {
    console.log(
      `▸ ${args.graphicCues.length} scene(s) on stage, ` +
        `${args.sceneCues.length - args.graphicCues.length} plain take(s) filling the gaps: ` +
        args.graphicCues.map((c) => `${c.component ?? c.id}@${c.startSec.toFixed(1)}s`).join(", "),
    );
  }
}

function buildCliThemePatch(
  opts: ProduceOptions,
): { accent?: string; accent2?: string } | undefined {
  if (!opts.accent && !opts.accent2) return undefined;
  const patch: { accent?: string; accent2?: string } = {};
  if (opts.accent) patch.accent = opts.accent;
  if (opts.accent2) patch.accent2 = opts.accent2;
  return patch;
}

export async function produce(inputArg: string, opts: ProduceOptions): Promise<ProduceResult> {
  const ingest = await runIngestStage(inputArg, opts);
  const {
    transcript: initialTranscript,
    requestedKey,
    backend,
  } = await runTranscribeStage({
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    work: ingest.work,
    audioPath: ingest.audioPath,
    folderClipDurations: ingest.folderClipDurations,
    dictionary: ingest.dictionary,
    phases: ingest.phases,
  });

  const analyzed = await runAnalyzeStage({
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    input: ingest.input,
    work: ingest.work,
    audioPath: ingest.audioPath,
    transcript: initialTranscript,
    sourceDuration: ingest.sourceProbe.duration,
    dictionary: ingest.dictionary,
    llmEffort: ingest.llmEffort,
    detection: ingest.detection,
    frame: ingest.frame,
    phases: ingest.phases,
  });

  const produced = await runProducerStage({
    opts,
    cfg: ingest.cfg,
    work: ingest.work,
    inputPath: ingest.input,
    provider: analyzed.provider,
    providerName: analyzed.providerName,
    llmFallbackName: analyzed.llmFallbackName,
    choreographCaptionsOn: analyzed.choreographCaptionsOn,
    llmEffort: ingest.llmEffort,
    framingPlan: analyzed.framingPlan,
    frame: ingest.frame,
    landscape: ingest.landscape,
    clipTargetSec: ingest.clipTargetSec,
    transcript: analyzed.transcript,
    rawTranscript: analyzed.rawTranscript,
    repairs: analyzed.repairs,
    analysis: analyzed.analysis,
    bloops: analyzed.bloops,
    retakesEnabled: analyzed.retakesEnabled,
    retakeGroups: analyzed.retakeGroups,
    retakes: analyzed.retakes,
    cutlist: analyzed.cutlist,
    map: analyzed.map,
    silences: analyzed.silences,
    levels: analyzed.levels,
    sourceDuration: ingest.sourceProbe.duration,
    takeWav: analyzed.takeWav,
    dictionary: ingest.dictionary,
    phases: ingest.phases,
  });

  const reviewed = await applyReviewedCuts(opts.cuts, produced.cutlist, produced.map);
  const cutState = await loadOverridesAndApplyCuts({
    work: ingest.work,
    cutlist: reviewed.cutlist,
    map: reviewed.map,
    initialOverrideDoc: produced.initialOverrideDoc,
  });
  let { overrideDoc } = cutState;
  const {
    overridesPath,
    cutlistProposed,
    cleanupVetoed,
    cleanupDismissed,
    cutResult,
    splitSrcResolved,
    cutlist,
    map,
  } = cutState;

  const hidePrune = pruneHidesInsideCuts(overrideDoc, cutlist);
  overrideDoc = hidePrune.doc;
  const hidesPruned = hidePrune.pruned.length > 0;
  logHidesPruned(hidePrune.pruned.length);

  const { cues: assembled, dropped } = assembleScenes(produced.scenes, produced.transcript, map);
  logAll(dropped.map((d) => `  ⚠ scene ${d.id} dropped: ${d.reason}`));
  const addedSceneIssues = [...produced.addedSceneIssues];
  for (const d of dropped) {
    if (!isAddedKey(d.id)) continue;
    addedSceneIssues.push({ id: d.id, reason: d.reason });
    console.log(`  ⚠ added graphic ${d.id} not shown: ${d.reason}`);
  }

  const sceneRemap = remapSceneOverrides(overrideDoc, assembled);
  overrideDoc = sceneRemap.doc;
  logAll(sceneRemap.notes.map((n) => `  ▸ ${n}`));
  const sceneKeysRemapped = sceneRemap.notes.length > 0;

  const routedState = await measureFaceAndRouteText({
    opts,
    tools: ingest.tools,
    input: ingest.input,
    work: ingest.work,
    sourceProbe: ingest.sourceProbe,
    detection: ingest.detection,
    cropVf: ingest.cropVf,
    framingPlan: analyzed.framingPlan,
    frame: ingest.frame,
    landscape: ingest.landscape,
    map,
    assembled,
  });
  const { routed } = routedState;

  const pinnedDoc = resolveSrcTimingPins(overrideDoc, map);
  logAll(pinnedDoc.reports.map((r) => `  ⚠ ${r}`));
  const { cues: editedCues } = applyOverrides(routed.cues, pinnedDoc.doc);
  const {
    cues: visibleCues,
    hidden: hiddenIds,
    landedHost: pass1LandedHost,
  } = splitThenDropHidden(editedCues, overrideDoc, pass1SplitPoints(overrideDoc.splits, map));
  const cliThemePatch = buildCliThemePatch(opts);
  const theme = resolveTheme(ingest.configBaseTheme, overrideDoc, cliThemePatch);
  const { cues: reclamped, adjusted } = reclampPinnedTiming(visibleCues);

  const filled = fillAndCarvePlainTakes(reclamped, cleanupVetoed, cleanupDismissed, map);

  const pass2 = applyPass2SplitsAndTakeLooks({
    overrideDoc,
    editedCues,
    visibleCues,
    pass1LandedHost,
    filled,
    map,
  });
  overrideDoc = pass2.overrideDoc;
  const {
    sceneCues,
    hiddenHalves,
    rawOrphans,
    splitHalvesChanged,
    splitsReconciled,
    takeLooksMigrated,
  } = pass2;
  const hiddenIdSet = new Set(hiddenIds);
  const orphans = rawOrphans.filter((id) => !hiddenIdSet.has(id));
  const graphicCues = sceneCues.filter((c) => c.kind !== "plain");
  logSceneEditSummary({
    hiddenIds,
    adjusted,
    splitsCount: overrideDoc.splits.length,
    hiddenHalves,
    orphans,
    editedCount: Object.keys(overrideDoc.scenes).length,
    sceneCues,
    graphicCues,
  });

  const { groundingIssues, renderPublicDirPath } = validateSceneCopyAndAssets({
    scenes: produced.scenes,
    graphicCues,
    overrideDoc,
    transcript: produced.transcript,
    speaker: opts.speaker ?? ingest.cfg.speaker,
    isFolder: ingest.isFolder,
    work: ingest.work,
    originalInput: ingest.originalInput,
    input: ingest.input,
    mezzanineWillBuild: routedState.mezzanineWillBuild,
  });

  const { baseCaptionLines, cutCheckLines } = await runCaptionsRetimeAndCutCheck({
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    work: ingest.work,
    audioPath: ingest.audioPath,
    requestedKey,
    backendKind: backend.kind,
    dictionary: ingest.dictionary,
    map,
    cutlist,
    transcript: produced.transcript,
    analysis: produced.analysis,
    thresholdDb: analyzed.levels.thresholdDb,
    sourceDuration: ingest.sourceProbe.duration,
    landscape: ingest.landscape,
    graphicCues,
    captionChoreography: produced.captionChoreography,
    phases: ingest.phases,
  });
  const captionWork = reconcileCaptionEdits(overrideDoc, baseCaptionLines, map);
  overrideDoc = captionWork.doc;
  const captionLines = captionWork.lines;
  const captionKeysReanchored = captionWork.reanchored;
  logAll(captionWork.log);
  const captionThemeRes = resolveProductionCaptionTheme({
    override: overrideDoc.captionTheme,
    flag: opts.captionTheme,
    config: ingest.cfg.captionTheme,
  });
  logCaptionThemeResolution(captionThemeRes);
  const watermark = resolveWatermark(opts.watermark, ingest.cfg.watermark);

  const overlays = await runOverlaysAndSfxStage({
    opts,
    work: ingest.work,
    renderPublicDirPath,
    provider: analyzed.provider,
    sfxOn: produced.sfxOn,
    sfxPlan: produced.sfxPlan,
    sfxSounds: produced.sfxSounds,
    sfxIssues: produced.sfxIssues,
    sfxPlanned: produced.sfxPlanned,
    overrideDoc,
    transcript: produced.transcript,
    map,
    captionLines,
    sceneCues,
    textRegions: routedState.textRegions,
    frame: ingest.frame,
    captionTheme: captionThemeRes.theme,
    faceBox: routedState.faceBox,
    content: routedState.content,
    watermark,
    phases: ingest.phases,
  });

  const motion = await runRedactionReportAndMotionStage({
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    originalInput: ingest.originalInput,
    input: ingest.input,
    work: ingest.work,
    hash: ingest.hash,
    audioPath: ingest.audioPath,
    sourceProbe: ingest.sourceProbe,
    sourceDuration: ingest.sourceProbe.duration,
    faceBox: routedState.faceBox,
    redactEnabled: ingest.redactEnabled,
    redactStyle: ingest.redactStyle,
    compiledRedactPatterns: ingest.compiledRedactPatterns,
    overrideDoc,
    map,
    transcript: produced.transcript,
    rawTranscript: produced.rawTranscript,
    repairs: produced.repairs,
    analysis: produced.analysis,
    cutlist,
    cutlistProposed,
    clipWindow: produced.clipWindow,
    clipTargetSec: ingest.clipTargetSec,
    scenes: produced.scenes,
    sfxPlan: produced.sfxPlan,
    overlayPlan: overlays.overlayPlan,
    producerStamp: produced.producerStamp,
    theme,
    captionTheme: captionThemeRes.theme,
    captionChoreography: produced.captionChoreography,
    output: ingest.output,
    aiVisualRedactions: produced.aiVisualRedactions,
    bloops: produced.bloops,
    retakeGroups: produced.retakeGroups,
    cutResult,
    groundingIssues,
    graphicsLine: produced.graphicsLine,
    beatIssues: produced.beatIssues,
    sfxLine: overlays.sfxLine,
    sfxAllIssues: overlays.sfxAllIssues,
    overlayLine: overlays.overlayLine,
    overlayWarnings: overlays.overlayWarnings,
    logoFinderLine: overlays.logoFinderLine,
    cutCheckLines,
    provider: analyzed.provider,
    framingPlan: analyzed.framingPlan,
  });

  await applyScreenPlanAndChapters({
    screenPlanPath: opts.screenPlan,
    chaptersPath: opts.chapters,
    outPath: ingest.outPath,
    map,
    resolvedScreenFocus: motion.resolvedScreenFocus,
    resolvedRedactions: motion.resolvedRedactions,
  });

  const visuals = await runVisualsAndPropsStage({
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    input: ingest.input,
    work: ingest.work,
    outPath: ingest.outPath,
    renderPublicDirPath,
    framingPlan: analyzed.framingPlan,
    framingTimeline: motion.framingTimeline,
    fitFallback: routedState.fitFallback,
    contentTimeline: ingest.contentTimeline,
    contentRect: routedState.contentRect,
    content: routedState.content,
    sourceProbe: ingest.sourceProbe,
    cropVf: ingest.cropVf,
    mezzanineWillBuild: routedState.mezzanineWillBuild,
    map,
    faceBox: routedState.faceBox,
    frame: ingest.frame,
    production: motion.production,
    theme,
    configBaseTheme: ingest.configBaseTheme,
    overrideDoc,
    aiZoomRegions: produced.aiZoomRegions,
    captionLines,
    baseCaptionLines,
    sceneCues,
    baseSceneCues: routed.cues,
    graphicCues,
    textRegions: routedState.textRegions,
    zoomOff: motion.zoomOff,
    zoomSegments: motion.zoom.segments,
    punch: motion.punch,
    sfxCues: overlays.sfxCues,
    overlayCues: overlays.overlayCues,
    resolvedRedactions: motion.resolvedRedactions,
    resolvedScreenFocus: motion.resolvedScreenFocus,
    addedSceneIssues,
    captionTheme: captionThemeRes.theme,
    baseCaptionTheme: captionThemeRes.baseTheme,
    captionChoreography: produced.captionChoreography,
    beatSheet: produced.beatSheet,
    sourceTextRegions: routedState.sourceText.regions,
    watermark,
  });

  if (
    cutResult.changed ||
    captionKeysReanchored ||
    hidesPruned ||
    sceneKeysRemapped ||
    splitSrcResolved ||
    splitHalvesChanged ||
    takeLooksMigrated ||
    splitsReconciled
  ) {
    await writeOverrideDoc(overridesPath, overrideDoc, { refreshBackup: cutResult.changed });
    console.log(
      overridesWriteLine({
        cutChanged: cutResult.changed,
        captionKeysReanchored,
        hidesPruned,
        sceneKeysRemapped,
        splitSrcResolved,
        splitHalvesChanged,
        takeLooksMigrated,
        splitsReconciled,
      }),
    );
  }

  const meta = await recordCommandAndResolveMeta({
    opts,
    cfg: ingest.cfg,
    work: ingest.work,
    outPath: ingest.outPath,
    provider: analyzed.provider,
    providerName: analyzed.providerName,
    llmEffort: ingest.llmEffort,
    clipWindow: produced.clipWindow,
    watermark: visuals.watermark,
    coverInVideoOn: visuals.coverInVideoOn,
    jumpCutsMode: motion.jumpCutsMode,
    dictionary: ingest.dictionary,
    sfxOn: produced.sfxOn,
    sfxLevel: produced.sfxLevel,
    audioEnhance: produced.audioEnhance,
    baseCaptionTheme: captionThemeRes.baseTheme,
    choreographCaptionsOn: analyzed.choreographCaptionsOn,
  });

  if (!opts.render) {
    return finishNoRenderResult(
      opts,
      ingest,
      produced.scenes.length,
      analyzed.provider ? analyzed.providerName : undefined,
    );
  }

  const interactive = isInteractive();
  const { geminiKey } = await runRenderAndMasterStage({
    interactive,
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    work: ingest.work,
    outPath: ingest.outPath,
    renderPublicDirPath,
    props: visuals.props,
    outputScale: ingest.output.scale,
    map,
    scenes: produced.scenes,
    landscape: ingest.landscape,
    audioEnhance: produced.audioEnhance,
    youtube: meta.youtube,
    portrait: meta.portrait,
    provider: analyzed.provider,
    providerName: analyzed.providerName,
    beatSheet: produced.beatSheet,
    audience: meta.audience,
    thumbnailBrief: meta.thumbnailBrief,
    transcript: produced.transcript,
    phases: ingest.phases,
  });

  return runPostRenderStage({
    opts,
    cfg: ingest.cfg,
    tools: ingest.tools,
    input: ingest.input,
    work: ingest.work,
    outPath: ingest.outPath,
    sourceDuration: ingest.sourceProbe.duration,
    cropVf: ingest.cropVf,
    faceBox: routedState.faceBox,
    frame: ingest.frame,
    theme,
    beatSheet: produced.beatSheet,
    sourceTextRegions: routedState.sourceText.regions,
    youtube: meta.youtube,
    portrait: meta.portrait,
    audience: meta.audience,
    thumbnailBrief: meta.thumbnailBrief,
    geminiKey,
    interactive,
    provider: analyzed.provider,
    providerName: analyzed.providerName,
    llmEffort: ingest.llmEffort,
    transcript: produced.transcript,
    map,
    scenes: produced.scenes,
    skipCoverRender: visuals.coverGenerated,
    phases: ingest.phases,
  });
}
