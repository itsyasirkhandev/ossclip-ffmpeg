import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applyOverrides,
  applyTakeLooks,
  buildCaptionLines,
  captionPackingFor,
  cutCheck,
  doubleCutNotes,
  dropHiddenCues,
  edgeLevelsDb,
  formatCutCheck,
  isBloopMarker,
  loadConfig,
  migrateTakeLooks,
  ownFramingSplitIds,
  pass1SplitPoints,
  reconcileSplitAnchors,
  rekeyTakeHalves,
  resolveSplitPoints,
  resolveSrcTimingPins,
  splitCuesWithLanding,
  survivingLandings,
  whisperPromptFor,
  type AddedWord,
  type Analysis,
  type CaptionChoreography,
  type CaptionLine,
  type OverrideDoc,
  type Segment,
  type TimeMap,
  type Transcript,
  type Word,
} from "@clipyk/core";
import { retimeCaptions } from "../caption-retime-run";
import { PhaseTimer } from "../phase-timing";
import { whisperModelPath } from "../setup/manifest";
import { readWav16Mono } from "../wav";
import type { TranscriptKey } from "./cache-keys";
import type { MediaTools, ProduceOptions } from "./types";

function logLines(lines: readonly string[], prefix = ""): void {
  for (const line of lines) console.log(`${prefix}${line}`);
}

export function applyPass2SplitsAndTakeLooks(args: {
  overrideDoc: OverrideDoc;
  editedCues: Array<{ startSec: number; endSec: number }>;
  visibleCues: Parameters<typeof survivingLandings>[1];
  pass1LandedHost: Parameters<typeof survivingLandings>[0];
  filled: Parameters<typeof splitCuesWithLanding>[0];
  map: TimeMap;
}) {
  let { overrideDoc } = args;
  const { editedCues, visibleCues, pass1LandedHost, filled, map } = args;
  const pass1Surviving = survivingLandings(pass1LandedHost, visibleCues);
  const notLandedInPass1 = overrideDoc.splits.filter((s) => !pass1Surviving.has(s.id));
  const resolvedSplits = resolveSplitPoints(notLandedInPass1, map);
  logLines(resolvedSplits.reports, "  ⚠ ");
  const { cues: split, landed: splitLanded } = splitCuesWithLanding(filled, resolvedSplits.points);
  logLines(
    doubleCutNotes(overrideDoc.splits, pass1Surviving, pass1LandedHost, filled, map),
    "  ▸ ",
  );

  const takeRekey = rekeyTakeHalves(overrideDoc, splitLanded);
  logLines(takeRekey.notes, "  ▸ ");
  overrideDoc = takeRekey.doc;
  const splitHalvesChanged = takeRekey.changed;

  const splitReconcile = reconcileSplitAnchors(
    overrideDoc,
    pass1Surviving,
    splitLanded,
    resolvedSplits.points,
    editedCues.map((c) => ({ startSec: c.startSec, endSec: c.endSec })),
    map,
  );
  logLines(splitReconcile.notes, "  ▸ ");
  overrideDoc = splitReconcile.doc;
  const splitsReconciled = splitReconcile.changed;

  const pinnedDoc = resolveSrcTimingPins(overrideDoc, map);
  const { cues: overriddenCues, orphans: rawOrphans } = applyOverrides(split, pinnedDoc.doc);
  const migration = migrateTakeLooks(
    overrideDoc,
    overriddenCues,
    map,
    ownFramingSplitIds(overrideDoc.splits),
  );
  logLines(migration.notes, "  ▸ ");
  overrideDoc = migration.doc;
  const takeLooksMigrated = migration.changed;

  const lookedCues =
    overrideDoc.takeLooks !== undefined
      ? applyTakeLooks(overriddenCues, overrideDoc.takeLooks, map)
      : overriddenCues;
  const { cues: sceneCues, hidden: hiddenHalves } = dropHiddenCues(lookedCues, overrideDoc);

  return {
    overrideDoc,
    sceneCues,
    hiddenHalves,
    rawOrphans,
    splitHalvesChanged,
    splitsReconciled,
    takeLooksMigrated,
  };
}

export { pass1SplitPoints };

function canRunCaptionRetime(
  opts: ProduceOptions,
  whisperPath: string,
  backendKind: string,
  retimeModelPath: string,
  audioPath: string,
): boolean {
  if (opts.captionRetime === false || opts.transcript || backendKind === "remote") return false;
  return existsSync(whisperPath) && existsSync(retimeModelPath) && existsSync(audioPath);
}

async function maybeRetimeCaptions(
  args: Omit<
    Parameters<typeof runCaptionsRetimeAndCutCheck>[0],
    "thresholdDb" | "landscape" | "graphicCues" | "captionChoreography"
  >,
): Promise<{
  displayTimes: Map<number, { start: number; end: number }> | null;
  hiddenWords: Set<number> | null;
  addedWords: AddedWord[] | null;
  disagreement: { unheard: number[]; uncaptioned: Word[] } | null;
}> {
  const {
    opts,
    cfg,
    tools,
    work,
    audioPath,
    requestedKey,
    backendKind,
    dictionary,
    map,
    cutlist,
    transcript,
    analysis,
    sourceDuration,
    phases,
  } = args;
  const retimeModelPath = whisperModelPath(requestedKey.model, cfg.modelDir);
  if (!canRunCaptionRetime(opts, cfg.whisperPath, backendKind, retimeModelPath, audioPath)) {
    return { displayTimes: null, hiddenWords: null, addedWords: null, disagreement: null };
  }
  const prompt = whisperPromptFor(dictionary);
  const retimed = await phases.time("transcribe", () =>
    retimeCaptions({
      ffmpegPath: tools.ffmpegPath,
      whisperPath: cfg.whisperPath,
      modelPath: retimeModelPath,
      model: requestedKey.model,
      ...(requestedKey.language !== undefined ? { language: requestedKey.language } : {}),
      ...(prompt !== undefined ? { prompt } : {}),
      audioPath,
      work,
      map,
      cutlist,
      transcript,
      durationSec: sourceDuration,
      ...(opts.blooperMarker ? { blooperMarker: opts.blooperMarker } : {}),
      silences: analysis.silences,
    }),
  );
  console.log(retimed.line);
  const disagreement =
    retimed.unheard !== null && retimed.uncaptioned !== null
      ? { unheard: retimed.unheard, uncaptioned: retimed.uncaptioned }
      : null;
  return {
    displayTimes: retimed.displayTimes,
    hiddenWords: retimed.hiddenWords,
    addedWords: retimed.addedWords,
    disagreement,
  };
}

async function maybeRunCutCheck(args: {
  opts: ProduceOptions;
  work: string;
  audioPath: string;
  map: TimeMap;
  transcript: Transcript;
  analysis: Analysis;
  thresholdDb: number;
  disagreement: { unheard: number[]; uncaptioned: Word[] } | null;
}): Promise<string[]> {
  if (args.map.spans.length === 0 || !existsSync(args.audioPath)) return [];
  const lines: string[] = [];
  const marker = args.opts.blooperMarker;
  try {
    const wav = await readWav16Mono(args.audioPath);
    const check = cutCheck({
      map: args.map,
      words: args.transcript.words,
      silences: args.analysis.silences,
      thresholdDb: args.opts.noiseDb ?? args.thresholdDb,
      edgeDb: (t) => edgeLevelsDb(wav.samples, wav.sampleRate, [t])[0]!,
      captions: args.disagreement,
      audio: wav,
      ...(marker ? { isMarker: (text: string) => isBloopMarker(text, marker) } : {}),
    });
    lines.push(...formatCutCheck(check));
    await writeFile(join(args.work, "cut-check.json"), JSON.stringify(check, null, 2));
  } catch (err) {
    lines.length = 0;
    lines.push(`  ⚠ cut check skipped (${(err as Error).message.split("\n")[0]})`);
  }
  logLines(lines);
  return lines;
}

export async function runCaptionsRetimeAndCutCheck(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  work: string;
  audioPath: string;
  requestedKey: TranscriptKey;
  backendKind: "local" | "remote";
  dictionary: string[];
  map: TimeMap;
  cutlist: Segment[];
  transcript: Transcript;
  analysis: Analysis;
  thresholdDb: number;
  sourceDuration: number;
  landscape: boolean;
  graphicCues: Array<{ startSec: number; endSec: number }>;
  captionChoreography?: CaptionChoreography;
  phases: PhaseTimer;
}): Promise<{ baseCaptionLines: CaptionLine[]; cutCheckLines: string[] }> {
  const retimed = await maybeRetimeCaptions(args);
  const cutCheckLines = await maybeRunCutCheck({
    opts: args.opts,
    work: args.work,
    audioPath: args.audioPath,
    map: args.map,
    transcript: args.transcript,
    analysis: args.analysis,
    thresholdDb: args.thresholdDb,
    disagreement: retimed.disagreement,
  });
  const baseCaptionLines = buildCaptionLines(args.transcript, args.map, {
    ...(retimed.displayTimes ? { displayTimes: retimed.displayTimes } : {}),
    ...(retimed.hiddenWords && retimed.hiddenWords.size > 0
      ? { hiddenWords: retimed.hiddenWords }
      : {}),
    ...(retimed.addedWords && retimed.addedWords.length > 0
      ? { addedWords: retimed.addedWords }
      : {}),
    breakpoints: args.graphicCues.flatMap((c) => [c.startSec, c.endSec]),
    ...captionPackingFor(args.landscape),
    ...(args.captionChoreography ? { choreography: args.captionChoreography } : {}),
  });
  return { baseCaptionLines, cutCheckLines };
}
