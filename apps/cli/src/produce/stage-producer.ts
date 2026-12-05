import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  AGY_PRINT_TIMEOUT,
  BeatSheetSchema,
  ClipWindowSchema,
  PRODUCER_PROMPT_VERSION,
  SFX_PROMPT_VERSION,
  SceneSchema,
  TimeMap,
  ZOOM_MAX_SCALE,
  analyze,
  appendUsageRun,
  boundCutlistToWindow,
  buildCutlist,
  canonicalizeDictionaryCasing,
  findBloopSpans,
  findRetakeGroups,
  formatClipTime,
  formatGraphicsAccounting,
  formatUsageLine,
  generateSfxPlan,
  landscapeLayout,
  loadConfig,
  loadSfxLibrary,
  parseClipWindowPin,
  produceScenes,
  reconcileCopy,
  resolveSfxBundledPack,
  sfxLibraryHash,
  sliceRawTranscript,
  sliceRepairs,
  sliceTranscript,
  type Analysis,
  type AppliedRepair,
  type BeatSheet,
  type BeatsValidationIssue,
  type ClipWindow,
  type FramingContext,
  type LlmEffort,
  type LlmProvider,
  type LoadedSfxSound,
  type NormalizePlan,
  type Production,
  type ProviderName,
  type Scene,
  type Segment,
  type SfxLevel,
  type SfxPlacement,
  type SfxValidationIssue,
  type Transcript,
} from "@ossclip/core";
import { expandHome } from "../paths";
import { PhaseTimer } from "../phase-timing";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import {
  SfxPlanCacheSchema,
  actualProvider,
  beatCacheKeyCandidates,
  beatSheetCacheKey,
  clipWindowCacheKey,
  existingProducerStamp,
  priorSfxPlan,
  sfxCacheKey,
} from "./cache-keys";
import { retakeCutsFor } from "./editorial-resolvers";
import { resolveAudioEnhance, resolveSfx, resolveSfxLevel } from "./flag-resolvers";
import { layoutSlotAspects } from "./fs-helpers";
import { AGY_SLOW_NOTICE_MS } from "./render-signals";
import { carryForwardPriorSfx, resolveSfxAndAudioConfig, runSfxPlacementStep } from "./stage-producer-sfx";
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

function sliceStateToClipWindow(args: {
  clipWindow: ClipWindow;
  opts: ProduceOptions;
  rawTranscript: Transcript;
  transcript: Transcript;
  repairs: AppliedRepair[];
  silences: Parameters<typeof analyze>[1];
  levels: Parameters<typeof analyze>[3];
  sourceDuration: number;
  retakesEnabled: boolean;
}) {
  const { clipWindow, opts, silences, levels, sourceDuration, retakesEnabled } = args;
  console.log(
    `▸ clip: ${formatClipTime(clipWindow.startSec)}–${formatClipTime(clipWindow.endSec)} ` +
      `of ${formatClipTime(sourceDuration)} — ${clipWindow.reason}`,
  );
  const rawSlice = sliceRawTranscript(args.rawTranscript, clipWindow);
  const repairs = sliceRepairs(args.repairs, rawSlice.offset, rawSlice.transcript.words.length);
  const rawTranscript = rawSlice.transcript;
  const transcript = sliceTranscript(args.transcript, clipWindow);
  const analysis = analyze(rawTranscript, silences, sourceDuration, levels);
  const bloops = opts.blooperMarker ? findBloopSpans(rawTranscript, opts.blooperMarker, silences) : [];
  const retakeGroups = retakesEnabled
    ? findRetakeGroups(rawTranscript, analysis, { transparentMarker: opts.blooperMarker })
    : [];
  const retakes = retakeCutsFor(retakeGroups);
  const cutlist = boundCutlistToWindow(
    buildCutlist({ transcript: rawTranscript, analysis, duration: sourceDuration, level: opts.cleanup, bloops, retakes }),
    clipWindow,
    sourceDuration,
  );
  return { rawTranscript, transcript, repairs, analysis, bloops, retakeGroups, retakes, cutlist, map: new TimeMap(cutlist) };
}

async function resolveClipWindowStep(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  provider: LlmProvider;
  providerName: ProviderName;
  llmEffort: LlmEffort | undefined;
  clipTargetSec: number;
  framingCtx: FramingContext | undefined;
  landscape: boolean;
  transcript: Transcript;
  rawTranscript: Transcript;
  repairs: AppliedRepair[];
  silences: Parameters<typeof analyze>[1];
  levels: Parameters<typeof analyze>[3];
  sourceDuration: number;
  retakesEnabled: boolean;
  phases: PhaseTimer;
}) {
  const { opts, cfg, work, provider, providerName, llmEffort, clipTargetSec, framingCtx, landscape, phases } = args;
  const windowKeyParts = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    llmModel: opts.llmModel ?? null,
    llmEffort,
    intent: opts.intent ?? "",
    clipTargetSec,
    framing: framingCtx,
    words: args.transcript.words.map((w) => w.text),
    aspect: opts.aspect ?? (landscape ? "16:9" : "9:16"),
  };
  const clipWindowCache = join(work, `clipwindow-${clipWindowCacheKey({ ...windowKeyParts, providerName })}.json`);
  let clipWindow: ClipWindow;
  let clipFresh: Awaited<ReturnType<typeof produceScenes>> | null = null;

  if (opts.clipWindow) {
    clipWindow = parseClipWindowPin(args.transcript, opts.clipWindow);
    console.log(`▸ clip window pinned by the recorded command: words ${clipWindow.startWord}–${clipWindow.endWord}`);
  } else if (existsSync(clipWindowCache)) {
    clipWindow = ClipWindowSchema.parse(JSON.parse(await readFile(clipWindowCache, "utf8")));
    console.log("▸ clip window cached");
  } else {
    console.log(`▸ selecting the strongest ~${clipTargetSec}s window (${providerName})…`);
    clipFresh = await phases.time("llm", () =>
      produceScenes(provider, {
        transcript: args.transcript,
        outputDuration: clipTargetSec,
        intent: opts.intent,
        speaker: opts.speaker ?? cfg.speaker,
        forceComponent: opts.forceComponent,
        framing: framingCtx,
        clip: { targetSec: clipTargetSec },
        aspect: landscape ? "16:9" : "9:16",
      }),
    );
    clipWindow = clipFresh.clip!.window;
    for (const note of clipFresh.clip!.notes) console.log(`  ▸ ${note}`);
    const writer = actualProvider(provider.usage, "clip_beat_sheet", providerName);
    await writeFile(
      join(work, `clipwindow-${clipWindowCacheKey({ ...windowKeyParts, providerName: writer })}.json`),
      JSON.stringify(clipWindow, null, 2),
    );
  }
  return { clipWindow, clipFresh, ...sliceStateToClipWindow({ ...args, clipWindow }) };
}

async function adoptAndCacheScenesResult(args: {
  result: Awaited<ReturnType<typeof produceScenes>>;
  transcript: Transcript;
  work: string;
  cacheKey: string;
}) {
  const { result, transcript, work, cacheKey } = args;
  const scenes = result.scenes;
  const beatSheet = { hook: result.beatSheet.hook, coverText: result.beatSheet.coverText };
  const fullSheet = result.beatSheet;
  console.log(`▸ hook: ${result.beatSheet.hook}`);
  console.log(
    `▸ planned ${result.beatSheet.moments.length} moments, ${scenes.length} scenes` +
      (result.failures.length > 0 ? ` (${result.failures.length} fell back to TitleCard)` : ""),
  );
  for (const issue of result.beatIssues) console.log(`  ⚠ moment ${issue.moment}: ${issue.issue}`);
  const beatIssues = result.beatIssues;
  const graphicsLine = formatGraphicsAccounting(result.graphics.delivered, result.graphics.asked, transcript);
  await writeFile(join(work, `scenes-${cacheKey}.json`), JSON.stringify(scenes, null, 2));
  await writeFile(
    join(work, `beatsheet-${cacheKey}.json`),
    JSON.stringify({ ...beatSheet, moments: fullSheet.moments, graphics: graphicsLine, issues: beatIssues }, null, 2),
  );
  return { scenes, beatSheet, fullSheet, beatIssues, graphicsLine };
}

async function loadCachedBeatSheet(
  beatCache: string,
): Promise<{
  beatSheet?: { hook: string; coverText?: string };
  fullSheet?: BeatSheet;
  graphicsLine?: string;
  beatIssues: BeatsValidationIssue[];
}> {
  if (!existsSync(beatCache)) return { beatIssues: [] };
  const cached = JSON.parse(await readFile(beatCache, "utf8")) as {
    hook: string;
    coverText?: string;
    moments?: unknown;
    graphics?: string;
    issues?: BeatsValidationIssue[];
  };
  const sheet = BeatSheetSchema.safeParse({
    hook: cached.hook,
    coverText: cached.coverText,
    moments: cached.moments,
  });
  return {
    beatSheet: { hook: cached.hook, coverText: cached.coverText },
    fullSheet: sheet.success ? sheet.data : undefined,
    graphicsLine: cached.graphics,
    beatIssues: cached.issues ?? [],
  };
}

async function recordUsageAndStamp(
  work: string,
  provider: LlmProvider,
  providerName: ProviderName,
  cfg: ReturnType<typeof loadConfig>,
): Promise<Production["producer"]> {
  console.log(
    provider.usage.length === 0
      ? "▸ llm: no calls — repairs and scenes came from the workdir cache"
      : formatUsageLine(provider.usage, cfg.pricing),
  );
  const logPath = join(work, "usage.json");
  let existing: unknown = {};
  try {
    existing = JSON.parse(await readFile(logPath, "utf8"));
  } catch {
    existing = {};
  }
  const log = appendUsageRun(
    existing,
    { at: new Date().toISOString(), records: provider.usage, provider: providerName },
    cfg.pricing,
  );
  await writeFile(logPath, JSON.stringify(log, null, 2));
  const last = log.runs[log.runs.length - 1]!;
  const answered = provider.usage.filter((r) => !r.failed);
  const priorStamp = existingProducerStamp(work);
  if (answered.length === 0 && priorStamp) return priorStamp;
  const providersSeen = [...new Set(answered.map((r) => r.provider))];
  return {
    provider:
      providersSeen.length > 1
        ? providersSeen.join(" → ")
        : providersSeen[0] ?? last.provider ?? providerName,
    models: last.models,
    cached: last.cached,
    at: last.at,
  };
}

const STACK_COMPONENTS = new Set<string>(["BulletList", "ChatMock", "TerminalMock"]);
const VARIETY_CYCLE: Array<Scene["layout"]> = ["lower-third", "split-right", "blurred-behind", "split-left"];

function pickVariedLandscapeLayout(
  sc: Scene,
  prevLayout: Scene["layout"] | null,
): Scene["layout"] {
  let want = STACK_COMPONENTS.has(sc.component) && sc.layout === "lower-third" ? "split-right" : sc.layout;
  if (want !== prevLayout) return want;
  const alternatives = VARIETY_CYCLE.filter(
    (l) => l !== prevLayout && !(STACK_COMPONENTS.has(sc.component) && l === "lower-third"),
  );
  return alternatives[Math.max(0, VARIETY_CYCLE.indexOf(want)) % alternatives.length]!;
}

function applyLandscapeLayoutVariety(scenes: Scene[]): void {
  const remapped = scenes.filter((sc) => landscapeLayout(sc.layout) !== sc.layout);
  for (const sc of remapped) {
    console.log(`  ▸ ${sc.id}: ${sc.layout} → ${landscapeLayout(sc.layout)} (landscape)`);
    sc.layout = landscapeLayout(sc.layout);
  }
  if (remapped.length > 0) console.log(`▸ ${remapped.length} scene(s) re-laid out for the 16:9 frame`);

  let prevLayout: Scene["layout"] | null = null;
  let varied = 0;
  for (const sc of scenes) {
    const want = pickVariedLandscapeLayout(sc, prevLayout);
    if (want !== sc.layout) {
      console.log(`  ▸ ${sc.id}: ${sc.layout} → ${want} (landscape variety)`);
      sc.layout = want;
      varied++;
    }
    prevLayout = want;
  }
  if (varied > 0) console.log(`▸ ${varied} scene(s) re-laid out for variety`);
}

async function runFreshProduceScenes(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  provider: LlmProvider;
  providerName: ProviderName;
  transcript: Transcript;
  outputDuration: number;
  framingCtx: FramingContext | undefined;
  landscape: boolean;
  phases: PhaseTimer;
}) {
  const { opts, cfg, provider, providerName, transcript, outputDuration, framingCtx, landscape, phases } = args;
  const aiAnim = isInteractive()
    ? new StageAnimator(
        "AI SCENE SYNTHESIZER",
        `Planning editorial beats & graphics with ${providerName === "gemini" ? "Gemini 3.7 Flash" : providerName}...`,
        "ai",
      ).start()
    : null;
  if (!aiAnim) console.log(`▸ producing scenes (${providerName})…`);
  if (opts.forceComponent) console.log(`▸ forcing every graphic to ${opts.forceComponent}`);
  const slowNotice =
    aiAnim && providerName === "antigravity"
      ? setTimeout(() => aiAnim.update(`agy not replying — falling back at ${AGY_PRINT_TIMEOUT}...`), AGY_SLOW_NOTICE_MS)
      : undefined;
  const result = await phases
    .time("llm", () =>
      produceScenes(provider, {
        transcript,
        outputDuration,
        intent: opts.intent,
        speaker: opts.speaker ?? cfg.speaker,
        forceComponent: opts.forceComponent,
        framing: framingCtx,
        aspect: landscape ? "16:9" : "9:16",
      }),
    )
    .finally(() => clearTimeout(slowNotice));
  if (aiAnim) aiAnim.stop();
  return result;
}

async function loadOrPlanBeatSheet(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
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
  phases: PhaseTimer;
}) {
  const { work, provider, providerName, llmFallbackName, clipFresh, transcript, beatKeyParts, cacheKey, hitKey } = args;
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
    return { scenes, ...(await loadCachedBeatSheet(join(work, `beatsheet-${hitKey}.json`))) };
  }
  const fresh = await runFreshProduceScenes({
    opts: args.opts, cfg: args.cfg, provider, providerName, transcript,
    outputDuration: args.outputDuration, framingCtx: args.framingCtx, landscape: args.landscape, phases: args.phases,
  });
  const freshKey = beatSheetCacheKey({
    ...beatKeyParts,
    providerName: actualProvider(provider.usage, "beat_sheet", providerName),
  });
  return adoptAndCacheScenesResult({ result: fresh, transcript, work, cacheKey: freshKey });
}

async function resolveProducedScenesAndSfx(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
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
  outputDuration: number;
  sfxOn: boolean;
  sfxLevel: SfxLevel;
  sfxLoad: { includeBundled: boolean };
  phases: PhaseTimer;
}) {
  const { opts, work, provider, providerName, llmFallbackName, llmEffort, framingPlan, frame, landscape, clipTargetSec, clipWindow, transcript, sfxOn, sfxLevel, sfxLoad, phases } = args;
  const framingCtx = buildFramingCtx(framingPlan, frame);
  const beatKeyParts = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    llmModel: opts.llmModel ?? null,
    llmEffort,
    intent: opts.intent ?? "",
    cleanup: opts.cleanup,
    forceComponent: opts.forceComponent,
    framing: framingCtx,
    clipTargetSec,
    clipWindow,
    words: transcript.words.map((w) => w.text),
    aspect: opts.aspect ?? (landscape ? "16:9" : "9:16"),
  };
  const cacheKeys = beatCacheKeyCandidates(beatKeyParts, providerName, llmFallbackName);
  const cacheKey = cacheKeys[0]!;
  const hitKey = cacheKeys.find((k) => existsSync(join(work, `scenes-${k}.json`))) ?? cacheKey;

  const planned = await loadOrPlanBeatSheet({ ...args, framingCtx, beatKeyParts, cacheKey, hitKey });
  const sfxOut = sfxOn
    ? await runSfxPlacementStep({ work, hitKey, sfxLevel, sfxLoad, words: beatKeyParts.words, provider, transcript, fullSheet: planned.fullSheet, phases })
    : { sfxSounds: [] as LoadedSfxSound[], sfxPlan: undefined, sfxPlanned: 0, sfxIssues: [] as SfxValidationIssue[] };

  return { ...planned, ...sfxOut };
}

export async function runProducerStage(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  provider: LlmProvider | null;
  providerName: ProviderName;
  llmFallbackName: ProviderName | undefined;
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
  levels: Parameters<typeof analyze>[3];
  sourceDuration: number;
  dictionary: string[];
  phases: PhaseTimer;
}) {
  const { opts, cfg, work, provider, providerName, llmFallbackName, llmEffort, framingPlan, frame, landscape, phases } = args;
  let { transcript, rawTranscript, repairs, analysis, bloops, retakeGroups, retakes, cutlist, map } = args;
  const { sfxOn, sfxLevel, sfxLoad, audioEnhance } = resolveSfxAndAudioConfig(opts, cfg);

  let scenes: Scene[] = [];
  let beatSheet: { hook: string; coverText?: string } | undefined;
  let fullSheet: BeatSheet | undefined;
  let graphicsLine: string | undefined;
  let beatIssues: BeatsValidationIssue[] = [];
  let sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
  let sfxSounds: LoadedSfxSound[] = [];
  let sfxIssues: SfxValidationIssue[] = [];
  let sfxPlanned = 0;
  let sfxAttempted = false;
  let clipWindow: ClipWindow | null = null;

  if (opts.scenes) {
    scenes = z.array(SceneSchema).parse(JSON.parse(await readFile(resolve(expandHome(opts.scenes)), "utf8")));
    console.log(`▸ scenes injected from ${opts.scenes} (${scenes.length})`);
  } else if (provider && opts.produce === true) {
    let clipFresh: Awaited<ReturnType<typeof produceScenes>> | null = null;
    if (args.clipTargetSec !== undefined) {
      const framingCtx = buildFramingCtx(framingPlan, frame);
      const clipped = await resolveClipWindowStep({
        opts, cfg, work, provider, providerName, llmEffort,
        clipTargetSec: args.clipTargetSec, framingCtx, landscape,
        transcript, rawTranscript, repairs, silences: args.silences,
        levels: args.levels, sourceDuration: args.sourceDuration,
        retakesEnabled: args.retakesEnabled, phases,
      });
      ({ clipWindow, clipFresh, rawTranscript, transcript, repairs, analysis, bloops, retakeGroups, retakes, cutlist, map } = clipped);
    }
    sfxAttempted = sfxOn;
    ({ scenes, beatSheet, fullSheet, graphicsLine, beatIssues, sfxSounds, sfxPlan, sfxPlanned, sfxIssues } =
      await resolveProducedScenesAndSfx({
        opts, cfg, work, provider, providerName, llmFallbackName, llmEffort,
        framingPlan, frame, landscape, clipTargetSec: args.clipTargetSec,
        clipFresh, clipWindow, transcript, outputDuration: map.outputDuration,
        sfxOn, sfxLevel, sfxLoad, phases,
      }));
  }

  if (sfxOn && !sfxAttempted) {
    ({ sfxSounds, sfxPlan, sfxPlanned } = carryForwardPriorSfx(work, sfxLoad));
  }

  const producerStamp = provider ? await recordUsageAndStamp(work, provider, providerName, cfg) : undefined;
  if (scenes.length > 0) {
    const reconciled = reconcileCopy(transcript, scenes);
    transcript = reconciled.transcript;
    repairs = [...repairs, ...reconciled.applied];
    for (const r of reconciled.applied) {
      console.log(`  ▸ caption "${r.heard}" → "${r.correction}" (matches the on-screen copy)`);
    }
  }
  transcript = canonicalizeDictionaryCasing(transcript, args.dictionary);
  if (landscape) applyLandscapeLayoutVariety(scenes);

  return {
    transcript, rawTranscript, repairs, analysis, bloops, retakeGroups, retakes, cutlist, map,
    scenes, beatSheet, fullSheet, graphicsLine, beatIssues,
    sfxOn, sfxLevel, sfxLoad, sfxPlan, sfxSounds, sfxIssues, sfxPlanned,
    audioEnhance, producerStamp, clipWindow,
  };
}
