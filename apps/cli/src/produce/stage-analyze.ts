import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TimeMap,
  analyze,
  applyRepairs,
  buildCutlist,
  createTieredProvider,
  cropFilter,
  defaultProviderName,
  detectSilences,
  fallbackProviderName,
  findBloopSpans,
  findRetakeGroups,
  formatBloopSpan,
  formatRetakeGroup,
  joinPads,
  letterboxedSeconds,
  loadConfig,
  measureFaceInWindows,
  measureLevels,
  planNormalization,
  repairTranscript,
  snapTakeCuts,
  type Analysis,
  type AppliedRepair,
  type LlmEffort,
  type LlmProvider,
  type NormalizePlan,
  type ProviderName,
  type Segment,
  type Transcript,
  type Word,
  type WordedTakeCut,
} from "@clipyk/core";
import { readWav16Mono, type Wav16Mono } from "../wav";
import { binOnPath, detectionLine, fallbackLine } from "../llm-detect";
import { PhaseTimer } from "../phase-timing";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import { actualProvider } from "./cache-keys";
import {
  inferredRetakesEnabled,
  retakeCutsFor,
  shouldRepairTranscript,
} from "./editorial-resolvers";
import { resolveChoreographCaptions, resolveYoutube } from "./flag-resolvers";
import type { MediaTools, ProduceOptions } from "./types";

async function measureAndDetectSilences(
  opts: ProduceOptions,
  cfg: ReturnType<typeof loadConfig>,
  audioPath: string,
) {
  const levels = await measureLevels({ ffmpegPath: cfg.ffmpegPath }, audioPath);
  console.log(
    `▸ levels: floor ${levels.floorDb.toFixed(1)} dB · speech ${levels.speechDb.toFixed(1)} dB ` +
      `→ silence threshold ${levels.thresholdDb.toFixed(1)} dB`,
  );
  const silencesAnim = isInteractive()
    ? new StageAnimator(
        "AUDIO SPECTRUM",
        "Analyzing speech cadence and silence thresholds...",
        "audio",
      ).start()
    : null;
  if (!silencesAnim) console.log("▸ analyzing silences…");
  const silences = await detectSilences(
    { ffmpegPath: cfg.ffmpegPath, noiseDb: opts.noiseDb ?? levels.thresholdDb },
    audioPath,
  );
  silencesAnim?.stop();
  return { levels, silences };
}

function detectBloopsAndRetakes(
  opts: ProduceOptions,
  transcript: Transcript,
  analysis: Analysis,
  silences: Awaited<ReturnType<typeof detectSilences>>,
) {
  const bloops = opts.blooperMarker ? findBloopSpans(transcript, opts.blooperMarker, silences) : [];
  if (opts.blooperMarker) {
    console.log(
      bloops.length > 0
        ? `▸ blooper marker "${opts.blooperMarker}": ${bloops.length} take(s) cut`
        : `▸ blooper marker "${opts.blooperMarker}": never said — nothing cut`,
    );
    for (const b of bloops) console.log(`  ▸ ${formatBloopSpan(transcript, b)}`);
  }
  const retakesEnabled = inferredRetakesEnabled(opts.blooperMarker);
  if (opts.collapseRetakes && !retakesEnabled) {
    console.log("▸ collapse-retakes: skipped — retake detection runs only with --blooper-marker");
  }
  const retakeGroups = retakesEnabled
    ? findRetakeGroups(transcript, analysis, { transparentMarker: opts.blooperMarker })
    : [];
  const retakes = retakeCutsFor(retakeGroups);
  logRetakeSummary(retakesEnabled, opts.cleanup, retakeGroups, retakes.length, transcript);
  return { bloops, retakesEnabled, retakeGroups, retakes };
}

async function tryReadTakeWav(
  cleanup: ProduceOptions["cleanup"],
  hasTakeCuts: boolean,
  audioPath: string,
): Promise<Wav16Mono | null> {
  if (cleanup === "exact" || !hasTakeCuts) return null;
  try {
    return await readWav16Mono(audioPath);
  } catch (err) {
    console.log(
      `  ⚠ take cuts left on their word stamps (${(err as Error).message.split("\n")[0]})`,
    );
    return null;
  }
}

async function runCutAnalysis(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  audioPath: string;
  transcript: Transcript;
  sourceDuration: number;
}) {
  const { opts, cfg, audioPath, transcript, sourceDuration } = args;
  const { levels, silences } = await measureAndDetectSilences(opts, cfg, audioPath);
  const analysis: Analysis = analyze(transcript, silences, sourceDuration, levels);
  const { bloops, retakesEnabled, retakeGroups, retakes } = detectBloopsAndRetakes(
    opts,
    transcript,
    analysis,
    silences,
  );
  const takeWav = await tryReadTakeWav(
    opts.cleanup,
    bloops.length > 0 || retakes.length > 0,
    audioPath,
  );
  const intoGaps = <T extends WordedTakeCut>(cuts: readonly T[], words: readonly Word[]) =>
    takeWav
      ? snapTakeCuts(cuts, words, takeWav.samples, takeWav.sampleRate, {
          thresholdDb: opts.noiseDb ?? levels.thresholdDb,
          ...joinPads(opts.cleanup),
        })
      : { cuts: [...cuts], moved: 0 };
  const bloopCuts = intoGaps(bloops, transcript.words);
  const retakeCuts = intoGaps(retakes, transcript.words);
  if (bloopCuts.moved + retakeCuts.moved > 0) {
    console.log(
      `▸ take cuts: ${bloopCuts.moved + retakeCuts.moved} edge(s) moved off a word stamp into the gap beside it`,
    );
  }
  const cutlist: Segment[] = buildCutlist({
    transcript,
    analysis,
    duration: sourceDuration,
    level: opts.cleanup,
    bloops: bloopCuts.cuts,
    retakes: retakeCuts.cuts,
  });
  const map = new TimeMap(cutlist);
  const valveFired =
    opts.cleanup !== "exact" && cutlist.length === 1 && cutlist[0]!.kind === "keep";
  if (retakes.length > 0 && valveFired) {
    console.log(
      "  ⚠ retake collapse found a retake, but the sanity valve reset the whole cutlist — nothing was cut",
    );
  }
  return {
    levels,
    silences,
    analysis,
    bloops,
    retakesEnabled,
    retakeGroups,
    retakes,
    cutlist,
    map,
    takeWav,
  };
}

function logRetakeSummary(
  retakesEnabled: boolean,
  cleanup: ProduceOptions["cleanup"],
  retakeGroups: ReturnType<typeof findRetakeGroups>,
  retakeCount: number,
  transcript: Transcript,
): void {
  if (!retakesEnabled) return;
  if (cleanup === "exact") {
    console.log("▸ retakes: --cleanup exact wins — nothing cut");
    return;
  }
  console.log(
    retakeGroups.length > 0
      ? `▸ retakes: ${retakeGroups.length} group(s), ${retakeCount} take(s) cut`
      : "▸ retakes: none found",
  );
  for (const g of retakeGroups) {
    for (const line of formatRetakeGroup(transcript, g).split("\n")) console.log(`  ▸ ${line}`);
  }
}

function needsLlmProvider(
  opts: ProduceOptions,
  youtubeEnabled: boolean,
  runRepair: boolean,
  choreographCaptionsOn: boolean,
): boolean {
  if (opts.noLlm === true) return false;
  if (opts.produce === true || youtubeEnabled || opts.provider !== undefined) return true;
  if (choreographCaptionsOn && !opts.scenes && !opts.captionChoreography && opts.captions !== false)
    return true;
  return !process.env.VITEST && process.env.NODE_ENV !== "test" && runRepair;
}

function createLlmProviderIfNeeded(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  llmEffort: LlmEffort | undefined;
}) {
  const { opts, cfg, llmEffort } = args;
  const providerName = opts.provider ?? defaultProviderName(process.env, binOnPath);
  const llmFallbackName =
    providerName === "antigravity"
      ? fallbackProviderName(providerName, process.env, binOnPath)
      : undefined;
  const youtubeEnabled = resolveYoutube(opts.youtube, cfg.youtube);
  const choreographCaptionsOn = resolveChoreographCaptions(
    opts.choreographCaptions,
    cfg.choreographCaptions,
  );
  const runRepair = shouldRepairTranscript({
    repair: opts.repair,
    noLlm: opts.noLlm,
    captions: opts.captions,
    produce: opts.produce,
    youtube: youtubeEnabled,
  });
  let provider: LlmProvider | null = null;
  if (needsLlmProvider(opts, youtubeEnabled, runRepair, choreographCaptionsOn)) {
    if (!opts.provider) console.log(detectionLine(providerName));
    provider = createTieredProvider(providerName, {
      model: opts.llmModel,
      fastModel: opts.llmFastModel ?? cfg.fastModel,
      fallback: llmFallbackName,
      onFallback: (info) =>
        console.log(fallbackLine(info.from, info.to, info.schemaName, info.reason)),
      effort: llmEffort,
    });
  }
  return {
    providerName,
    llmFallbackName,
    youtubeEnabled,
    choreographCaptionsOn,
    runRepair,
    provider,
  };
}

function buildRepairKey(args: {
  providerName: string;
  llmModel: string | undefined;
  fastModel: string | undefined;
  speaker: string | undefined;
  dictionary: string[];
  words: string[];
  llmEffort: LlmEffort | undefined;
}): string {
  return createHash("sha1")
    .update(
      JSON.stringify([
        args.providerName,
        args.llmModel,
        args.fastModel,
        args.speaker,
        args.dictionary,
        args.words,
        ...(args.llmEffort !== undefined ? [args.llmEffort] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 8);
}

const CUT_BOUNDARY_TOLERANCE_SEC = 0.05;

/**
 * True when a repair span meaningfully overlaps or straddles a removed cut,
 * ignoring small (<=50ms) Whisper timestamp bleed into an adjacent pause cut.
 */
function isRepairSpanCut(cutlist: readonly Segment[], startSec: number, endSec: number): boolean {
  const spanLen = Math.max(0, endSec - startSec);
  const edgeTol = Math.min(CUT_BOUNDARY_TOLERANCE_SEC, spanLen * 0.25);
  return cutlist.some((seg) => {
    if (seg.kind !== "remove") return false;
    const overlap = Math.min(endSec, seg.srcOut) - Math.max(startSec, seg.srcIn);
    if (overlap <= edgeTol) return false;
    return seg.srcIn > startSec || seg.srcOut < endSec || overlap >= spanLen * 0.5;
  });
}

async function loadCachedRepairs(
  repairCache: string,
  rawTranscript: Transcript,
  dictionary: string[],
  speaker: string | undefined,
  isCut: (startSec: number, endSec: number) => boolean,
): Promise<{ transcript: Transcript; repairs: AppliedRepair[] }> {
  const cached = JSON.parse(await readFile(repairCache, "utf8")) as AppliedRepair[];
  const decided = applyRepairs(
    rawTranscript,
    cached.map(({ startWord, endWord, heard, correction }) => ({
      startWord,
      endWord,
      heard,
      correction,
    })),
    { dictionary, speaker, isCut },
  );
  const now = decided.applied.filter((r) => r.applied).length;
  const before = cached.filter((r) => r.applied).length;
  if (now !== before) await writeFile(repairCache, JSON.stringify(decided.applied, null, 2));
  console.log(
    `▸ repairs cached (${now} applied of ${cached.length} proposed` +
      `${now === before ? "" : `, re-decided from ${before}`})`,
  );
  return { transcript: decided.transcript, repairs: decided.applied };
}

async function runFreshRepairs(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  provider: LlmProvider;
  providerName: ProviderName;
  rawTranscript: Transcript;
  dictionary: string[];
  cutlist: Segment[];
  repairKeyFor: (p: string) => string;
  phases: PhaseTimer;
}): Promise<{ transcript: Transcript; repairs: AppliedRepair[] }> {
  const {
    opts,
    cfg,
    work,
    provider,
    providerName,
    rawTranscript,
    dictionary,
    cutlist,
    repairKeyFor,
    phases,
  } = args;
  const label =
    providerName === "gemini" ? (opts.llmModel ?? "Gemini 4 Hydrogen (low)") : providerName;
  const repairAnim = isInteractive()
    ? new StageAnimator(
        "PHONETIC REPAIR",
        `Correcting ASR mishearings with ${label}...`,
        "ai",
      ).start()
    : null;
  const result = await phases.time("llm", () =>
    repairTranscript(provider, rawTranscript, {
      speaker: opts.speaker ?? cfg.speaker,
      dictionary,
      isCut: (startSec, endSec) => isRepairSpanCut(cutlist, startSec, endSec),
    }),
  );
  repairAnim?.stop();
  if (result.error) {
    console.log(
      `  ⚠ transcript repair unavailable: ${result.error}\n    (not cached — the next run retries the pass)`,
    );
  } else {
    const writer = actualProvider(provider.usage, "transcript_repair", providerName);
    await writeFile(
      join(work, `repairs-${repairKeyFor(writer)}.json`),
      JSON.stringify(result.applied, null, 2),
    );
  }
  return { transcript: result.transcript, repairs: result.applied };
}

function findRepairCachePath(
  work: string,
  providerName: ProviderName,
  llmFallbackName: ProviderName | undefined,
  repairKeyFor: (p: string) => string,
): string | null {
  const providers = llmFallbackName ? [providerName, llmFallbackName] : [providerName];
  const candidates = providers.map((p) => join(work, `repairs-${repairKeyFor(p)}.json`));
  return candidates.find((p) => existsSync(p)) ?? null;
}

function logAppliedRepairs(repairs: readonly AppliedRepair[]): void {
  for (const r of repairs) {
    console.log(
      r.applied
        ? `  ▸ repaired "${r.heard}" → "${r.correction}"`
        : `  ⚠ repair refused: "${r.heard}" → "${r.correction}" (${r.rejected})`,
    );
  }
}

async function runTranscriptRepairStep(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  provider: LlmProvider | null;
  providerName: ProviderName;
  llmFallbackName: ProviderName | undefined;
  runRepair: boolean;
  rawTranscript: Transcript;
  dictionary: string[];
  llmEffort: LlmEffort | undefined;
  cutlist: Segment[];
  phases: PhaseTimer;
}): Promise<{ transcript: Transcript; repairs: AppliedRepair[] }> {
  const {
    opts,
    cfg,
    work,
    provider,
    providerName,
    llmFallbackName,
    runRepair,
    rawTranscript,
    dictionary,
    llmEffort,
    cutlist,
    phases,
  } = args;
  if (opts.repair === false) return { transcript: rawTranscript, repairs: [] };

  const speaker = opts.speaker ?? cfg.speaker;
  const isCut = (startSec: number, endSec: number): boolean =>
    isRepairSpanCut(cutlist, startSec, endSec);
  const repairKeyFor = (p: string) =>
    buildRepairKey({
      providerName: p,
      llmModel: opts.llmModel,
      fastModel: opts.llmFastModel ?? cfg.fastModel,
      speaker,
      dictionary,
      words: rawTranscript.words.map((w) => w.text),
      llmEffort,
    });
  const repairCache = findRepairCachePath(work, providerName, llmFallbackName, repairKeyFor);
  let out: { transcript: Transcript; repairs: AppliedRepair[] };
  if (repairCache !== null) {
    out = await loadCachedRepairs(repairCache, rawTranscript, dictionary, speaker, isCut);
  } else if (provider && runRepair) {
    out = await runFreshRepairs({
      opts,
      cfg,
      work,
      provider,
      providerName,
      rawTranscript,
      dictionary,
      cutlist,
      repairKeyFor,
      phases,
    });
  } else {
    return { transcript: rawTranscript, repairs: [] };
  }

  logAppliedRepairs(out.repairs);
  return out;
}

async function runFramingMeasurementStep(args: {
  detection: { uniform: unknown; timeline: Parameters<typeof letterboxedSeconds>[0] };
  sourceDuration: number;
  tools: MediaTools;
  input: string;
  work: string;
  frame: { width: number; height: number };
}): Promise<NormalizePlan | null> {
  const { detection, sourceDuration, tools, input, work, frame } = args;
  if (detection.uniform) return null;
  const contentTimeline = detection.timeline;
  const boxed = letterboxedSeconds(contentTimeline);
  console.log(
    `▸ source framing CHANGES mid-take: ${contentTimeline.length} segments, ` +
      `${boxed.toFixed(1)}s of ${sourceDuration.toFixed(1)}s letterboxed`,
  );
  for (const seg of contentTimeline) {
    console.log(
      `  · ${seg.startSec.toFixed(1)}–${seg.endSec.toFixed(1)}s ` +
        (seg.rect.full
          ? "full frame"
          : `content ${seg.rect.w}×${seg.rect.h} at x ${seg.rect.x}, y ${seg.rect.y}`),
    );
  }
  const faceMeasureAnim = isInteractive()
    ? new StageAnimator(
        "FACE TRACKING & FRAMING",
        `Measuring face geometry across ${contentTimeline.length} shot segments...`,
        "render",
      ).start()
    : null;
  const segmentFaces = await measureFaceInWindows(
    tools,
    input,
    contentTimeline.map((seg) => ({
      startSec: seg.startSec,
      endSec: seg.endSec,
      cropVf: cropFilter(seg.rect),
    })),
    { workDir: work },
  );
  if (faceMeasureAnim) faceMeasureAnim.stop();
  return planNormalization(contentTimeline, segmentFaces, frame);
}

export async function runAnalyzeStage(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  input: string;
  work: string;
  audioPath: string;
  transcript: Transcript;
  sourceDuration: number;
  dictionary: string[];
  llmEffort: LlmEffort | undefined;
  detection: { uniform: unknown; timeline: Parameters<typeof letterboxedSeconds>[0] };
  frame: { width: number; height: number };
  phases: PhaseTimer;
}) {
  const cut = await runCutAnalysis({
    opts: args.opts,
    cfg: args.cfg,
    audioPath: args.audioPath,
    transcript: args.transcript,
    sourceDuration: args.sourceDuration,
  });
  const llm = createLlmProviderIfNeeded({
    opts: args.opts,
    cfg: args.cfg,
    llmEffort: args.llmEffort,
  });
  const rawTranscript = args.transcript;
  // Keep repair and framing strictly sequential so their TTY StageAnimator sessions never collide on stdout.
  const repaired = await runTranscriptRepairStep({
    opts: args.opts,
    cfg: args.cfg,
    work: args.work,
    provider: llm.provider,
    providerName: llm.providerName,
    llmFallbackName: llm.llmFallbackName,
    runRepair: llm.runRepair,
    rawTranscript,
    dictionary: args.dictionary,
    llmEffort: args.llmEffort,
    cutlist: cut.cutlist,
    phases: args.phases,
  });
  return {
    ...cut,
    ...llm,
    rawTranscript,
    transcript: repaired.transcript,
    repairs: repaired.repairs,
    framingPlan: await runFramingMeasurementStep({
      detection: args.detection,
      sourceDuration: args.sourceDuration,
      tools: args.tools,
      input: args.input,
      work: args.work,
      frame: args.frame,
    }),
  };
}
