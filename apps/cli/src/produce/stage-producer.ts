import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  AGY_PRINT_TIMEOUT,
  PRODUCER_PROMPT_VERSION,
  SceneSchema,
  TimeMap,
  ZOOM_MAX_SCALE,
  addedSceneToScene,
  analyze,
  buildDirectorProxyVideo,
  canonicalizeDictionaryCasing,
  cutWordIndices,
  findBloopSpans,
  findRetakeGroups,
  isAddedKey,
  loadConfig,
  measureLevels,
  parseClipWindowPin,
  produceScenes,
  reconcileCopy,
  type Analysis,
  type AppliedRepair,
  type AiVisualRedaction,
  type BeatSheet,
  type BeatsValidationIssue,
  type ClipWindow,
  type FramingContext,
  type LlmEffort,
  type LlmProvider,
  type LoadedSfxSound,
  type NormalizePlan,
  type OverrideDoc,
  type ProducerDirectorContext,
  type ProviderName,
  type Scene,
  type Segment,
  type SfxLevel,
  type SfxPlacement,
  type SfxValidationIssue,
  type Transcript,
  type ZoomRegion,
} from "@clipyk/core";
import type { Wav16Mono } from "../wav";
import { expandHome } from "../paths";
import { PhaseTimer } from "../phase-timing";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import { actualProvider, beatCacheKeyCandidates, beatSheetCacheKey } from "./cache-keys";
import {
  adoptAndCacheScenesResult,
  applyLandscapeLayoutVariety,
  loadCachedBeatSheet,
  recordUsageAndStamp,
} from "./stage-producer-cache";
import { buildProducerDirectorContext } from "./stage-producer-context";
import { retakeCutsFor } from "./editorial-resolvers";
import { layoutSlotAspects } from "./fs-helpers";
import { AGY_SLOW_NOTICE_MS } from "./render-signals";
import { resolveClipWindowStep, sliceStateToClipWindow } from "./stage-producer-clip";
import { loadOverrideDoc } from "./stage-edit-scenes";
import { resolveCaptionChoreographyStep } from "./stage-producer-choreography";
import {
  carryForwardPriorSfx,
  loadSfxPlanFile,
  resolveSfxAndAudioConfig,
  runSfxPlacementStep,
} from "./stage-producer-sfx";
import type { ProduceOptions } from "./types";

function buildFramingCtx(
  framingPlan: NormalizePlan | null,
  frame: { width: number; height: number },
): FramingContext | undefined {
  if (!framingPlan) return undefined;
  return {
    windows: framingPlan.segments.map((s, i) => ({
      startSec: s.startSec,
      endSec: s.endSec,
      faceFracOfCanvas: framingPlan.faceFracOfCanvas[i] ?? 0,
    })),
    canvasAspect: framingPlan.canvas.width / framingPlan.canvas.height,
    layouts: layoutSlotAspects(frame),
    zoom: ZOOM_MAX_SCALE,
  };
}

async function runFreshProduceScenes(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  inputPath?: string;
  provider: LlmProvider;
  providerName: ProviderName;
  transcript: Transcript;
  outputDuration: number;
  framingCtx: FramingContext | undefined;
  landscape: boolean;
  planCut: ReadonlySet<number>;
  directorContext: ProducerDirectorContext;
  phases: PhaseTimer;
}) {
  const {
    opts,
    cfg,
    work,
    inputPath,
    provider,
    providerName,
    transcript,
    outputDuration,
    framingCtx,
    landscape,
    planCut,
    directorContext,
    phases,
  } = args;
  const aiAnim = isInteractive()
    ? new StageAnimator(
        "AI SCENE SYNTHESIZER",
        `Planning editorial beats & graphics with ${providerName === "gemini" ? (opts.llmModel ?? "Gemini 4 Hydrogen (low)") : providerName}...`,
        "ai",
      ).start()
    : null;
  if (!aiAnim) console.log(`▸ producing scenes (${providerName})…`);
  if (opts.forceComponent) console.log(`▸ forcing every graphic to ${opts.forceComponent}`);
  const slowNotice =
    aiAnim && providerName === "antigravity"
      ? setTimeout(
          () => aiAnim.update(`agy not replying — falling back at ${AGY_PRINT_TIMEOUT}...`),
          AGY_SLOW_NOTICE_MS,
        )
      : undefined;
  const result = await phases
    .time("llm", () =>
      (async () => {
        const supportsVideo = providerName === "gemini" || providerName === "antigravity";
        const proxyPath =
          supportsVideo && inputPath
            ? await buildDirectorProxyVideo(inputPath, join(work, "director-proxy.mp4"))
            : null;
        return produceScenes(provider, {
          transcript,
          outputDuration,
          intent: opts.intent,
          speaker: opts.speaker ?? cfg.speaker,
          forceComponent: opts.forceComponent,
          framing: framingCtx,
          aspect: landscape ? "16:9" : "9:16",
          cut: planCut,
          directorContext,
          ...(proxyPath ? { media: [{ filePath: proxyPath, mimeType: "video/mp4" }] } : {}),
        });
      })(),
    )
    .finally(() => clearTimeout(slowNotice));
  if (aiAnim) aiAnim.stop();
  return result;
}

async function loadOrPlanBeatSheet(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  inputPath?: string;
  provider: LlmProvider;
  providerName: ProviderName;
  llmFallbackName: ProviderName | undefined;
  framingCtx: FramingContext | undefined;
  landscape: boolean;
  clipFresh: Awaited<ReturnType<typeof produceScenes>> | null;
  transcript: Transcript;
  outputDuration: number;
  beatKeyParts: Parameters<typeof beatCacheKeyCandidates>[0];
  cacheKey: string;
  hitKey: string;
  planCut: ReadonlySet<number>;
  directorContext: ProducerDirectorContext;
  phases: PhaseTimer;
}) {
  const {
    work,
    provider,
    providerName,
    llmFallbackName,
    clipFresh,
    transcript,
    beatKeyParts,
    cacheKey,
    hitKey,
  } = args;
  if (clipFresh) {
    const adoptKey = beatSheetCacheKey({
      ...beatKeyParts,
      providerName: actualProvider(provider.usage, "clip_beat_sheet", providerName),
    });
    return adoptAndCacheScenesResult({ result: clipFresh, transcript, work, cacheKey: adoptKey });
  }
  const sceneCache = join(work, `scenes-${hitKey}.json`);
  if (existsSync(sceneCache)) {
    const scenes = z.array(SceneSchema).parse(JSON.parse(await readFile(sceneCache, "utf8")));
    console.log(
      hitKey === cacheKey
        ? `▸ scenes cached (${scenes.length})`
        : `▸ scenes cached (${scenes.length}) — planned by ${llmFallbackName}, which ${providerName} fell back to`,
    );
    return {
      scenes,
      ...(await loadCachedBeatSheet(
        join(work, `beatsheet-${hitKey}.json`),
        args.directorContext.locked?.redactionsEnabled === true,
      )),
    };
  }
  const fresh = await runFreshProduceScenes({
    opts: args.opts,
    cfg: args.cfg,
    work,
    inputPath: args.inputPath,
    provider,
    providerName,
    transcript,
    outputDuration: args.outputDuration,
    framingCtx: args.framingCtx,
    landscape: args.landscape,
    planCut: args.planCut,
    directorContext: args.directorContext,
    phases: args.phases,
  });
  const freshKey = beatSheetCacheKey({
    ...beatKeyParts,
    providerName: actualProvider(provider.usage, "beat_sheet", providerName),
  });
  return adoptAndCacheScenesResult({ result: fresh, transcript, work, cacheKey: freshKey });
}

function buildBeatKeyParts(args: {
  opts: ProduceOptions;
  llmEffort: LlmEffort | undefined;
  framingCtx: FramingContext | undefined;
  clipTargetSec: number | undefined;
  clipWindow: ClipWindow | null;
  words: string[];
  landscape: boolean;
  planCut: ReadonlySet<number>;
  instructionsHash: string;
  redactionsEnabled: boolean;
}) {
  return {
    promptVersion: PRODUCER_PROMPT_VERSION,
    llmModel: args.opts.llmModel ?? null,
    llmEffort: args.llmEffort,
    intent: args.opts.intent ?? "",
    cleanup: args.opts.cleanup,
    forceComponent: args.opts.forceComponent,
    framing: args.framingCtx,
    clipTargetSec: args.clipTargetSec,
    clipWindow: args.clipWindow,
    words: [...args.words],
    aspect: args.opts.aspect ?? (args.landscape ? "16:9" : "9:16"),
    cutWords: [...args.planCut],
    ...(args.instructionsHash ? { instructionsHash: args.instructionsHash } : {}),
    ...(args.redactionsEnabled ? { redactionsEnabled: true } : {}),
  };
}

async function resolveProducedScenesAndSfx(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  inputPath?: string;
  provider: LlmProvider;
  providerName: ProviderName;
  llmFallbackName: ProviderName | undefined;
  llmEffort: LlmEffort | undefined;
  framingPlan: NormalizePlan | null;
  frame: { width: number; height: number };
  landscape: boolean;
  clipTargetSec: number | undefined;
  clipFresh: Awaited<ReturnType<typeof produceScenes>> | null;
  clipWindow: ClipWindow | null;
  transcript: Transcript;
  cutlist: Segment[];
  map: TimeMap;
  sfxOn: boolean;
  sfxLevel: SfxLevel;
  sfxLoad: { includeBundled: boolean };
  directorContext: ProducerDirectorContext;
  instructionsHash: string;
  phases: PhaseTimer;
}) {
  const {
    opts,
    work,
    provider,
    providerName,
    llmFallbackName,
    llmEffort,
    framingPlan,
    frame,
    landscape,
    clipTargetSec,
    clipWindow,
    transcript,
    cutlist,
    map,
    sfxOn,
    sfxLevel,
    sfxLoad,
    phases,
  } = args;
  const framingCtx = buildFramingCtx(framingPlan, frame);
  const planCut = cutWordIndices(transcript.words, cutlist);
  const beatKeyParts = buildBeatKeyParts({
    opts,
    llmEffort,
    framingCtx,
    clipTargetSec,
    clipWindow,
    words: transcript.words.map((w) => w.text),
    landscape,
    planCut,
    instructionsHash: args.instructionsHash,
    redactionsEnabled: args.directorContext.locked?.redactionsEnabled === true,
  });
  const cacheKeys = beatCacheKeyCandidates(beatKeyParts, providerName, llmFallbackName);
  const cacheKey = cacheKeys[0]!;
  const hitKey = cacheKeys.find((k) => existsSync(join(work, `scenes-${k}.json`))) ?? cacheKey;

  const planned = await loadOrPlanBeatSheet({
    ...args,
    outputDuration: map.outputDuration,
    framingCtx,
    beatKeyParts,
    cacheKey,
    hitKey,
    planCut,
  });
  const sfxOut = sfxOn
    ? await runSfxPlacementStep({
        work,
        hitKey,
        sfxLevel,
        sfxLoad,
        words: beatKeyParts.words,
        provider,
        transcript,
        fullSheet: planned.fullSheet,
        map,
        directorContext: args.directorContext,
        instructionsHash: args.instructionsHash,
        phases,
      })
    : {
        sfxSounds: [] as LoadedSfxSound[],
        sfxPlan: undefined,
        sfxPlanned: 0,
        sfxIssues: [] as SfxValidationIssue[],
      };

  return { ...planned, ...sfxOut };
}

type ProducerStageArgs = Parameters<typeof runProducerStage>[0];

interface ProducerMediaState {
  transcript: Transcript;
  rawTranscript: Transcript;
  repairs: AppliedRepair[];
  analysis: Analysis;
  bloops: ReturnType<typeof findBloopSpans>;
  retakeGroups: ReturnType<typeof findRetakeGroups>;
  retakes: ReturnType<typeof retakeCutsFor>;
  cutlist: Segment[];
  map: TimeMap;
  scenes: Scene[];
  beatSheet: { hook: string; coverText?: string } | undefined;
  fullSheet: BeatSheet | undefined;
  graphicsLine: string | undefined;
  beatIssues: BeatsValidationIssue[];
  sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
  sfxSounds: LoadedSfxSound[];
  sfxIssues: SfxValidationIssue[];
  sfxPlanned: number;
  sfxAttempted: boolean;
  clipWindow: ClipWindow | null;
  aiZoomRegions?: ZoomRegion[];
  aiVisualRedactions?: AiVisualRedaction[];
}

async function loadInjectedScenesStep(
  args: ProducerStageArgs,
  state: ProducerMediaState,
  scenesPath: string,
): Promise<ProducerMediaState> {
  const scenes = z
    .array(SceneSchema)
    .parse(JSON.parse(await readFile(resolve(expandHome(scenesPath)), "utf8")));
  console.log(`▸ scenes injected from ${scenesPath} (${scenes.length})`);
  if (args.opts.clipWindow === undefined) return { ...state, scenes };
  const clipWindow = parseClipWindowPin(state.transcript, args.opts.clipWindow);
  console.log(
    `▸ clip window pinned by the recorded command: words ${clipWindow.startWord}–${clipWindow.endWord}`,
  );
  const sliced = sliceStateToClipWindow({
    clipWindow,
    opts: args.opts,
    rawTranscript: state.rawTranscript,
    transcript: state.transcript,
    repairs: state.repairs,
    silences: args.silences,
    levels: args.levels,
    sourceDuration: args.sourceDuration,
    retakesEnabled: args.retakesEnabled,
    takeWav: args.takeWav,
  });
  return { ...state, ...sliced, scenes, clipWindow };
}

async function runAiProducerStep(
  args: ProducerStageArgs,
  state: ProducerMediaState,
  provider: LlmProvider,
  sfxConfig: { sfxOn: boolean; sfxLevel: SfxLevel; sfxLoad: { includeBundled: boolean } },
  directorContext: ProducerDirectorContext,
  instructionsHash: string,
): Promise<ProducerMediaState> {
  let next = state;
  let clipFresh: Awaited<ReturnType<typeof produceScenes>> | null = null;
  if (args.clipTargetSec !== undefined) {
    const clipped = await resolveClipWindowStep({
      opts: args.opts,
      cfg: args.cfg,
      work: args.work,
      provider,
      providerName: args.providerName,
      llmEffort: args.llmEffort,
      clipTargetSec: args.clipTargetSec,
      framingCtx: buildFramingCtx(args.framingPlan, args.frame),
      landscape: args.landscape,
      transcript: next.transcript,
      rawTranscript: next.rawTranscript,
      repairs: next.repairs,
      silences: args.silences,
      levels: args.levels,
      cutlist: next.cutlist,
      sourceDuration: args.sourceDuration,
      retakesEnabled: args.retakesEnabled,
      takeWav: args.takeWav,
      directorContext,
      phases: args.phases,
    });
    clipFresh = clipped.clipFresh;
    next = { ...next, ...clipped };
  }
  const produced = await resolveProducedScenesAndSfx({
    opts: args.opts,
    cfg: args.cfg,
    work: args.work,
    inputPath: args.inputPath,
    provider,
    providerName: args.providerName,
    llmFallbackName: args.llmFallbackName,
    llmEffort: args.llmEffort,
    framingPlan: args.framingPlan,
    frame: args.frame,
    landscape: args.landscape,
    clipTargetSec: args.clipTargetSec,
    clipFresh,
    clipWindow: next.clipWindow,
    transcript: next.transcript,
    cutlist: next.cutlist,
    map: next.map,
    ...sfxConfig,
    directorContext,
    instructionsHash,
    phases: args.phases,
  });
  return { ...next, ...produced, sfxAttempted: sfxConfig.sfxOn };
}

function reconcileSceneCopy(
  transcript: Transcript,
  scenes: Scene[],
  repairs: AppliedRepair[],
  dictionary: string[],
  skipReconcile: boolean,
): { scenes: Scene[]; transcript: Transcript; repairs: AppliedRepair[] } {
  const filteredScenes = scenes.filter((s) => !isAddedKey(s.id));
  let nextTranscript = transcript;
  let nextRepairs = repairs;
  if (!skipReconcile && filteredScenes.length > 0) {
    const reconciled = reconcileCopy(nextTranscript, filteredScenes);
    nextTranscript = reconciled.transcript;
    nextRepairs = [...nextRepairs, ...reconciled.applied];
    for (const r of reconciled.applied) {
      console.log(`  ▸ caption "${r.heard}" → "${r.correction}" (matches the on-screen copy)`);
    }
  }
  return {
    scenes: filteredScenes,
    transcript: canonicalizeDictionaryCasing(nextTranscript, dictionary),
    repairs: nextRepairs,
  };
}

async function loadInitialOverridesAndAddedScenes(
  work: string,
  transcript: Transcript,
  scenes: Scene[],
): Promise<{
  overridesPath: string;
  initialOverrideDoc: OverrideDoc;
  addedSceneIssues: { id: string; reason: string }[];
}> {
  const overridesPath = join(work, "overrides.json");
  const initialOverrideDoc = await loadOverrideDoc(overridesPath);
  const addedSceneIssues: { id: string; reason: string }[] = [];
  const addedEntries = initialOverrideDoc.addedScenes ?? [];
  if (addedEntries.length > 0) {
    const sourceWords = transcript.words.map((w) => ({ srcStart: w.start }));
    for (const entry of addedEntries) {
      const converted = addedSceneToScene(entry, sourceWords);
      if ("scene" in converted) scenes.push(converted.scene);
      else addedSceneIssues.push({ id: entry.id, reason: converted.skipped });
    }
    for (const issue of addedSceneIssues)
      console.log(`  ⚠ added graphic ${issue.id} not shown: ${issue.reason}`);
  }
  return { overridesPath, initialOverrideDoc, addedSceneIssues };
}

async function executeProducerAndChoreography(input: {
  args: ProducerStageArgs;
  state: ProducerMediaState;
  effectiveProvider: LlmProvider | null;
  skipLlm: boolean;
  sfxConfig: { sfxOn: boolean; sfxLevel: SfxLevel; sfxLoad: { includeBundled: boolean } };
  directorContext: ProducerDirectorContext;
  instructionsHash: string;
}) {
  const { args, effectiveProvider, skipLlm, sfxConfig, directorContext, instructionsHash } = input;
  const { opts, cfg, work, providerName, landscape } = args;
  let state = input.state;
  const runChoreo = (s: ProducerMediaState) =>
    skipLlm && !opts.scenes
      ? Promise.resolve(undefined)
      : resolveCaptionChoreographyStep({
          opts,
          cfg,
          work,
          provider: effectiveProvider,
          providerName,
          llmFallbackName: args.llmFallbackName,
          choreographCaptionsOn: args.choreographCaptionsOn,
          landscape,
          transcript: s.transcript,
          map: s.map,
          directorContext,
          instructionsHash,
          phases: args.phases,
        });

  if (opts.scenes) {
    state = await loadInjectedScenesStep(args, state, opts.scenes);
    return { state, captionChoreography: await runChoreo(state) };
  }
  if (effectiveProvider && opts.produce === true && args.clipTargetSec === undefined) {
    const [nextState, captionChoreography] = await Promise.all([
      runAiProducerStep(
        args,
        state,
        effectiveProvider,
        sfxConfig,
        directorContext,
        instructionsHash,
      ),
      runChoreo(state),
    ]);
    return { state: nextState, captionChoreography };
  }
  if (effectiveProvider && opts.produce === true) {
    state = await runAiProducerStep(
      args,
      state,
      effectiveProvider,
      sfxConfig,
      directorContext,
      instructionsHash,
    );
  }
  return { state, captionChoreography: await runChoreo(state) };
}

export async function runProducerStage(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  inputPath?: string;
  provider: LlmProvider | null;
  providerName: ProviderName;
  llmFallbackName: ProviderName | undefined;
  choreographCaptionsOn: boolean;
  llmEffort: LlmEffort | undefined;
  framingPlan: NormalizePlan | null;
  frame: { width: number; height: number };
  landscape: boolean;
  clipTargetSec: number | undefined;
  transcript: Transcript;
  rawTranscript: Transcript;
  repairs: AppliedRepair[];
  analysis: Analysis;
  bloops: ReturnType<typeof findBloopSpans>;
  retakesEnabled: boolean;
  retakeGroups: ReturnType<typeof findRetakeGroups>;
  retakes: ReturnType<typeof retakeCutsFor>;
  cutlist: Segment[];
  map: TimeMap;
  silences: Parameters<typeof analyze>[1];
  levels: Awaited<ReturnType<typeof measureLevels>>;
  sourceDuration: number;
  takeWav: Wav16Mono | null;
  dictionary: string[];
  phases: PhaseTimer;
}) {
  const { opts, cfg, work, provider, providerName, landscape } = args;
  const { sfxOn, sfxLevel, sfxLoad, audioEnhance } = resolveSfxAndAudioConfig(opts, cfg);
  let state: ProducerMediaState = {
    transcript: args.transcript,
    rawTranscript: args.rawTranscript,
    repairs: args.repairs,
    analysis: args.analysis,
    bloops: args.bloops,
    retakeGroups: args.retakeGroups,
    retakes: args.retakes,
    cutlist: args.cutlist,
    map: args.map,
    scenes: [],
    beatSheet: undefined,
    fullSheet: undefined,
    graphicsLine: undefined,
    beatIssues: [],
    sfxPlan: undefined,
    sfxSounds: [],
    sfxIssues: [],
    sfxPlanned: 0,
    sfxAttempted: false,
    clipWindow: null,
  };
  const skipLlm = opts.noLlm === true;
  const skipReconcile = skipLlm || opts.noRepair === true || opts.repair === false;
  const effectiveProvider = skipLlm ? null : provider;

  const { initialOverrideDoc, directorContext, instructionsHash } =
    await buildProducerDirectorContext({
      opts,
      cfg,
      work,
      landscape,
      sfxOn,
      sfxLevel,
      choreographCaptionsOn: args.choreographCaptionsOn,
    });
  const executed = await executeProducerAndChoreography({
    args,
    state,
    effectiveProvider,
    skipLlm,
    sfxConfig: { sfxOn, sfxLevel, sfxLoad },
    directorContext,
    instructionsHash,
  });
  state = executed.state;
  if (
    opts.noLlm === true &&
    opts.scenes === undefined &&
    opts.clipWindow !== undefined &&
    state.clipWindow === null
  ) {
    const clipWindow = parseClipWindowPin(state.transcript, opts.clipWindow);
    console.log(
      `▸ clip window pinned for --no-llm: words ${clipWindow.startWord}–${clipWindow.endWord}`,
    );
    const sliced = sliceStateToClipWindow({
      clipWindow,
      opts,
      rawTranscript: state.rawTranscript,
      transcript: state.transcript,
      repairs: state.repairs,
      silences: args.silences,
      levels: args.levels,
      sourceDuration: args.sourceDuration,
      retakesEnabled: args.retakesEnabled,
      takeWav: args.takeWav,
    });
    state = { ...state, ...sliced, clipWindow };
  }
  const captionChoreography = executed.captionChoreography;
  if (opts.sfxPlan) {
    const loadedSfx = await loadSfxPlanFile(opts.sfxPlan, sfxLoad);
    state = { ...state, ...loadedSfx, sfxAttempted: true };
  } else if (sfxOn && !state.sfxAttempted) {
    state = { ...state, ...carryForwardPriorSfx(work, sfxLoad) };
  }

  const producerStamp = effectiveProvider
    ? await recordUsageAndStamp(work, effectiveProvider, providerName, cfg)
    : undefined;
  const copy = reconcileSceneCopy(
    state.transcript,
    state.scenes,
    state.repairs,
    args.dictionary,
    skipReconcile,
  );
  const {
    overridesPath,
    initialOverrideDoc: _loadedOverrideDoc,
    addedSceneIssues,
  } = await loadInitialOverridesAndAddedScenes(work, copy.transcript, copy.scenes);
  if (landscape) applyLandscapeLayoutVariety(copy.scenes);

  return {
    transcript: copy.transcript,
    rawTranscript: state.rawTranscript,
    repairs: copy.repairs,
    analysis: state.analysis,
    bloops: state.bloops,
    retakeGroups: state.retakeGroups,
    retakes: state.retakes,
    cutlist: state.cutlist,
    map: state.map,
    scenes: copy.scenes,
    beatSheet: state.beatSheet,
    fullSheet: state.fullSheet,
    graphicsLine: state.graphicsLine,
    beatIssues: state.beatIssues,
    sfxOn,
    sfxLevel,
    sfxLoad,
    sfxPlan: state.sfxPlan,
    sfxSounds: state.sfxSounds,
    sfxIssues: state.sfxIssues,
    sfxPlanned: state.sfxPlanned,
    audioEnhance,
    producerStamp,
    captionChoreography,
    clipWindow: state.clipWindow,
    overridesPath,
    initialOverrideDoc,
    addedSceneIssues,
    aiZoomRegions: state.aiZoomRegions,
    aiVisualRedactions: state.aiVisualRedactions,
  };
}
