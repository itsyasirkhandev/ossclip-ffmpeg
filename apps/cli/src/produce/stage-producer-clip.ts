import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ClipWindowSchema,
  PRODUCER_PROMPT_VERSION,
  TimeMap,
  analyze,
  boundCutlistToWindow,
  buildCutlist,
  cutWordIndices,
  findBloopSpans,
  findRetakeGroups,
  formatClipTime,
  joinPads,
  loadConfig,
  measureLevels,
  parseClipWindowPin,
  produceScenes,
  sliceRawTranscript,
  sliceRepairs,
  sliceTranscript,
  snapTakeCuts,
  type AppliedRepair,
  type ClipWindow,
  type FramingContext,
  type LlmEffort,
  type LlmProvider,
  type ProducerDirectorContext,
  type ProviderName,
  type Segment,
  type Transcript,
} from "@clipyk/core";
import { PhaseTimer } from "../phase-timing";
import type { Wav16Mono } from "../wav";
import { actualProvider, clipWindowCacheKey } from "./cache-keys";
import { retakeCutsFor } from "./editorial-resolvers";
import type { ProduceOptions } from "./types";

export function sliceStateToClipWindow(args: {
  clipWindow: ClipWindow;
  opts: ProduceOptions;
  rawTranscript: Transcript;
  transcript: Transcript;
  repairs: AppliedRepair[];
  silences: Parameters<typeof analyze>[1];
  levels: Awaited<ReturnType<typeof measureLevels>>;
  sourceDuration: number;
  retakesEnabled: boolean;
  takeWav: Wav16Mono | null;
}) {
  const { clipWindow, opts, silences, levels, sourceDuration, retakesEnabled, takeWav } = args;
  console.log(
    `▸ clip: ${formatClipTime(clipWindow.startSec)}–${formatClipTime(clipWindow.endSec)} ` +
      `of ${formatClipTime(sourceDuration)} — ${clipWindow.reason}`,
  );
  const rawSlice = sliceRawTranscript(args.rawTranscript, clipWindow);
  const repairs = sliceRepairs(args.repairs, rawSlice.offset, rawSlice.transcript.words.length);
  const rawTranscript = rawSlice.transcript;
  const transcript = sliceTranscript(args.transcript, clipWindow);
  const analysis = analyze(rawTranscript, silences, sourceDuration, levels);
  const bloops = opts.blooperMarker
    ? findBloopSpans(rawTranscript, opts.blooperMarker, silences)
    : [];
  const retakeGroups = retakesEnabled
    ? findRetakeGroups(rawTranscript, analysis, { transparentMarker: opts.blooperMarker })
    : [];
  const retakes = retakeCutsFor(retakeGroups);
  const snapOpts = { thresholdDb: opts.noiseDb ?? levels.thresholdDb, ...joinPads(opts.cleanup) };
  const snappedBloops = takeWav
    ? snapTakeCuts(bloops, rawTranscript.words, takeWav.samples, takeWav.sampleRate, snapOpts).cuts
    : bloops;
  const snappedRetakes = takeWav
    ? snapTakeCuts(retakes, rawTranscript.words, takeWav.samples, takeWav.sampleRate, snapOpts).cuts
    : retakes;
  const cutlist = boundCutlistToWindow(
    buildCutlist({
      transcript: rawTranscript,
      analysis,
      duration: sourceDuration,
      level: opts.cleanup,
      bloops: snappedBloops,
      retakes: snappedRetakes,
    }),
    clipWindow,
    sourceDuration,
  );
  return {
    rawTranscript,
    transcript,
    repairs,
    analysis,
    bloops,
    retakeGroups,
    retakes,
    cutlist,
    map: new TimeMap(cutlist),
  };
}

export async function resolveClipWindowStep(args: {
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
  levels: Awaited<ReturnType<typeof measureLevels>>;
  cutlist: Segment[];
  sourceDuration: number;
  retakesEnabled: boolean;
  takeWav: Wav16Mono | null;
  directorContext?: ProducerDirectorContext;
  phases: PhaseTimer;
}) {
  const {
    opts,
    cfg,
    work,
    provider,
    providerName,
    llmEffort,
    clipTargetSec,
    framingCtx,
    landscape,
    phases,
  } = args;
  const selectCut = cutWordIndices(args.transcript.words, args.cutlist);
  const windowKeyParts = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    llmModel: opts.llmModel ?? null,
    llmEffort,
    intent: opts.intent ?? "",
    clipTargetSec,
    framing: framingCtx,
    words: args.transcript.words.map((w) => w.text),
    aspect: opts.aspect ?? (landscape ? "16:9" : "9:16"),
    cutWords: [...selectCut],
  };
  const clipWindowCache = join(
    work,
    `clipwindow-${clipWindowCacheKey({ ...windowKeyParts, providerName })}.json`,
  );
  let clipWindow: ClipWindow;
  let clipFresh: Awaited<ReturnType<typeof produceScenes>> | null = null;

  if (opts.clipWindow) {
    clipWindow = parseClipWindowPin(args.transcript, opts.clipWindow);
    console.log(
      `▸ clip window pinned by the recorded command: words ${clipWindow.startWord}–${clipWindow.endWord}`,
    );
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
        clip: { targetSec: clipTargetSec, cutlist: args.cutlist },
        aspect: landscape ? "16:9" : "9:16",
        cut: selectCut,
        directorContext: args.directorContext,
      }),
    );
    clipWindow = clipFresh.clip!.window;
    for (const note of clipFresh.clip!.notes) console.log(`  ▸ ${note}`);
    const writer = actualProvider(provider.usage, "clip_beat_sheet", providerName);
    await writeFile(
      join(
        work,
        `clipwindow-${clipWindowCacheKey({ ...windowKeyParts, providerName: writer })}.json`,
      ),
      JSON.stringify(clipWindow, null, 2),
    );
  }
  return { clipWindow, clipFresh, ...sliceStateToClipWindow({ ...args, clipWindow }) };
}
