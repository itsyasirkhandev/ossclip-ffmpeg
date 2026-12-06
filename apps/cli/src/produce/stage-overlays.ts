import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  LOGO_FINDER_PROMPT_VERSION,
  LogoFlagsSchema,
  TimeMap,
  applyOverlayOverrides,
  applySfxOverrides,
  dropSfxNearOverlays,
  formatSfxAccounting,
  generateLogoFlags,
  loadOverlayLibrary,
  loadSfxLibrary,
  logoFlagsCacheKey,
  matchLibrary,
  overlayRematchGuards,
  overlayStagedFile,
  resolveCustomGraphics,
  resolveOverlayCues,
  resolveSfxCues,
  sceneStartSeconds,
  sfxStagedFile,
  validateLogoFlags,
  type CaptionLine,
  type CaptionThemeId,
  type FaceBox,
  type LlmProvider,
  type LoadedLibraryEntry,
  type LoadedSfxSound,
  type LogoFlag,
  type LogoFlags,
  type LogoSuggestion,
  type OverrideDoc,
  type OverlayCue,
  type OverlayIssue,
  type ProductionOverlays,
  type SfxCue,
  type SfxLevel,
  type SfxPlacement,
  type SfxValidationIssue,
  type Transcript,
} from "@ossclip/core";
import { overlayGeometryFor, overlaysWithoutRoom } from "@ossclip/scenes";
import { createGuardedFetch } from "../guarded-fetch";
import { findLogoCandidates } from "../logo-finder";
import {
  formatLogoFinderLine,
  formatOverlayAccounting,
  priorOverlayPlan,
  reusableSuggestion,
  snapshotEntry,
  stageOverlayFiles,
  stageSfxSounds,
} from "../overlays";
import { PhaseTimer } from "../phase-timing";
import { resolveCaptionsHidden } from "./editorial-resolvers";
import { buildFaceRenderProp } from "./stage-render-props";
import { RENDER_FPS, type ProduceOptions } from "./types";

function resolveSfxStageCues(args: {
  sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
  sfxSounds: LoadedSfxSound[];
  sfxIssues: SfxValidationIssue[];
  sfxPlanned: number;
  overrideDoc: OverrideDoc;
  transcript: Transcript;
  map: TimeMap;
  sceneCues: Parameters<typeof sceneStartSeconds>[0];
}) {
  const { sfxPlan, sfxSounds, sfxIssues, overrideDoc, transcript, map, sceneCues } = args;
  let { sfxPlanned } = args;
  if (!sfxPlan) {
    return {
      sfxCues: [] as SfxCue[],
      sfxCuePlacements: [] as number[],
      sfxAllIssues: sfxIssues,
      sfxPlanned,
    };
  }
  const edited = applySfxOverrides(sfxPlan.placements, overrideDoc.sfx);
  for (const d of edited.dropped) {
    console.log(
      d.reason === "stale key"
        ? `  ⚠ sfx edit "${d.key}" no longer matches any planned placement — the re-plan dropped it`
        : `  ⚠ sfx edit "${d.key}" matches more than one placement — applied to the first`,
    );
  }
  sfxPlanned += edited.placements.length - sfxPlan.placements.length;
  const resolved = resolveSfxCues(edited.placements, transcript, map, sfxSounds, {
    exists: existsSync,
    sceneStarts: sceneStartSeconds(sceneCues),
  });
  for (const d of resolved.dropped) console.log(`  ⚠ sfx: ${d.issue}`);
  return {
    sfxCues: resolved.cues,
    sfxCuePlacements: resolved.cuePlacements,
    sfxAllIssues: [...sfxIssues, ...resolved.dropped],
    sfxPlanned,
  };
}

function matchOrCarryOverlays(args: {
  opts: ProduceOptions;
  work: string;
  transcript: Transcript;
  map: TimeMap;
  overrideDoc: OverrideDoc;
  loadLibrary: () => LoadedLibraryEntry[];
}) {
  const { opts, work, transcript, map, overrideDoc, loadLibrary } = args;
  if (opts.scenes) {
    const carried = priorOverlayPlan(work);
    if (carried) console.log(`▸ overlays carried forward (${carried.placements.length})`);
    return { overlayPlan: carried, matchDrops: [] as { entryId: string; word: number }[] };
  }
  const library = loadLibrary();
  if (library.length === 0) {
    return { overlayPlan: undefined as ProductionOverlays | undefined, matchDrops: [] as { entryId: string; word: number }[] };
  }
  const at = transcript.words.map((w) => map.mapWord(w));
  const words = transcript.words.map((w, i) => (at[i] ? { ...w, start: at[i]!.start, end: at[i]!.end } : w));
  const guards = overlayRematchGuards(undefined, overrideDoc.overlays, transcript.words, map);
  const matched = matchLibrary(words, library, { kept: (i) => at[i] !== null, ...guards });
  let overlayPlan: ProductionOverlays | undefined;
  if (matched.placements.length > 0) {
    const used = new Set(matched.placements.map((p) => p.entryId));
    overlayPlan = {
      entries: library.filter((e) => used.has(e.id)).map(snapshotEntry),
      placements: matched.placements,
    };
  }
  return { overlayPlan, matchDrops: matched.dropped };
}

async function fetchLogoSuggestionsForRun(args: {
  opts: ProduceOptions;
  work: string;
  provider: LlmProvider;
  transcript: Transcript;
  map: TimeMap;
  appliedOverlays: ReturnType<typeof applyOverlayOverrides>;
  loadLibrary: () => LoadedLibraryEntry[];
  priorSuggestions: LogoSuggestion[] | undefined;
  phases: PhaseTimer;
  markLlm: (active: boolean) => void;
}): Promise<LogoSuggestion[]> {
  const { opts, work, provider, transcript, map, appliedOverlays, loadLibrary, priorSuggestions, phases, markLlm } = args;
  const words = transcript.words;
  const keptWord = words.map((w) => map.mapWord(w) !== null);
  const kept = (i: number): boolean => keptWord[i] === true;
  const usedEntryIds = new Set(appliedOverlays.placements.map((pl) => pl.entryId));
  const covered = {
    words: new Set(appliedOverlays.placements.map((pl) => pl.word)),
    names: appliedOverlays.entries.filter((e) => usedEntryIds.has(e.id)).flatMap((e) => e.names),
  };
  const libraryNames = loadLibrary().flatMap((e) => e.names).sort();
  const flagsKey = logoFlagsCacheKey({
    promptVersion: LOGO_FINDER_PROMPT_VERSION,
    words: words.flatMap((w, i) => (kept(i) ? [`${i}: ${w.text}`] : [])),
    libraryNames,
  });
  const flagsCache = join(work, `logo-flags-${flagsKey}.json`);
  const raw = await readCachedLogoFlags(flagsCache);
  let flags: LogoFlag[];
  if (raw) {
    flags = validateLogoFlags(raw, words, kept, covered).flags;
  } else {
    markLlm(true);
    const fresh = await phases.time("llm", () => generateLogoFlags(provider, words, kept, libraryNames, covered));
    markLlm(false);
    await writeFile(flagsCache, JSON.stringify(fresh.raw, null, 2));
    flags = fresh.flags;
  }
  const exists = (rel: string): boolean => existsSync(join(work, ...rel.split("/")));
  const reused = flags.map((f) => reusableSuggestion(f, priorSuggestions, exists));
  const toFetch = flags.filter((_, i) => reused[i] === undefined);
  const fetched =
    toFetch.length > 0
      ? await findLogoCandidates(toFetch, {
          work,
          fetch: opts.logoFetch ?? createGuardedFetch(),
          ...(opts.logoFinderBudgetMs !== undefined ? { budgetMs: opts.logoFinderBudgetMs } : {}),
        })
      : [];
  let next = 0;
  return reused.map((r) => r ?? fetched[next++]!);
}

function skippedLogoFinderResult(priorSuggestions: LogoSuggestion[] | undefined) {
  const logoFinderLine =
    priorSuggestions && priorSuggestions.length > 0
      ? formatLogoFinderLine({ suggestions: priorSuggestions })
      : formatLogoFinderLine({ skipped: "no LLM provider" });
  return { logoSuggestions: priorSuggestions, logoFinderLine };
}

async function runLogoFinderStep(args: {
  opts: ProduceOptions;
  work: string;
  provider: LlmProvider | null;
  transcript: Transcript;
  map: TimeMap;
  appliedOverlays: ReturnType<typeof applyOverlayOverrides>;
  loadLibrary: () => LoadedLibraryEntry[];
  phases: PhaseTimer;
}) {
  const priorSuggestions = priorOverlayPlan(args.work)?.suggestions;
  if (!args.provider || args.opts.produce !== true || args.opts.scenes) {
    return skippedLogoFinderResult(priorSuggestions);
  }
  let inLlmCall = false;
  try {
    const logoSuggestions = await fetchLogoSuggestionsForRun({
      ...args,
      provider: args.provider,
      priorSuggestions,
      markLlm: (active) => {
        inLlmCall = active;
      },
    });
    return { logoSuggestions, logoFinderLine: formatLogoFinderLine({ suggestions: logoSuggestions }) };
  } catch (e) {
    const reason = (e instanceof Error ? e.message : String(e)).split("\n", 1)[0]!.trim();
    const skipped = inLlmCall ? `the LLM call failed: ${reason}` : `the finder failed: ${reason}`;
    return { logoSuggestions: priorSuggestions, logoFinderLine: formatLogoFinderLine({ skipped }) };
  }
}

async function readCachedLogoFlags(flagsCache: string): Promise<LogoFlags | undefined> {
  if (!existsSync(flagsCache)) return undefined;
  try {
    const cached = LogoFlagsSchema.safeParse(JSON.parse(await readFile(flagsCache, "utf8")));
    return cached.success ? cached.data : undefined;
  } catch {
    return undefined;
  }
}

function dropSfxNearOverlayPops(
  sfxCues: SfxCue[],
  overlaySoundCues: SfxCue[],
  sfxCuePlacements: number[],
  sfxAllIssues: SfxValidationIssue[],
) {
  const near = dropSfxNearOverlays(sfxCues, overlaySoundCues);
  let nextIssues = sfxAllIssues;
  for (const [k, idx] of near.droppedIndices.entries()) {
    const c = near.dropped[k]!;
    const issue = {
      placement: sfxCuePlacements[idx]!,
      reason: "overlay" as const,
      issue: `${c.soundFile} at ${c.atSec.toFixed(2)}s dropped — an overlay pops within 0.5s`,
    };
    nextIssues = [...nextIssues, issue];
    console.log(`  ⚠ sfx: ${issue.issue}`);
  }
  return { sfxCues: near.kept, sfxAllIssues: nextIssues };
}

function createOverlaySoundResolver(sfxOn: boolean) {
  let overlaySounds: LoadedSfxSound[] | undefined;
  const resolveSound = (soundId: string) => {
    if (overlaySounds === undefined) {
      const lib = loadSfxLibrary({ includeBundled: true });
      if (!sfxOn) for (const issue of lib.issues) console.log(`  ⚠ sfx pack ${issue.pack}: ${issue.issue}`);
      overlaySounds = lib.sounds;
    }
    const found = overlaySounds.find((x) => x.id === soundId);
    if (!found) return undefined;
    return {
      soundFile: sfxStagedFile(found),
      gain: found.gain,
      ...(found.durationSec === undefined ? {} : { durationSec: found.durationSec }),
    };
  };
  return { resolveSound, getSounds: () => overlaySounds };
}

function overlayGeometryInput(args: {
  captionLines: CaptionLine[];
  sceneCues: Parameters<typeof overlayGeometryFor>[0]["sceneCues"];
  textRegions: Parameters<typeof overlayGeometryFor>[0]["sourceTextRegions"];
  opts: ProduceOptions;
  overrideDoc: OverrideDoc;
  frame: { width: number; height: number };
  captionTheme: CaptionThemeId;
  faceBox: FaceBox | null;
  content: { width: number; height: number };
  watermark: boolean;
}) {
  return {
    captionLines: args.captionLines,
    sceneCues: args.sceneCues,
    sourceTextRegions: args.textRegions,
    captionsHidden: resolveCaptionsHidden(args.opts.captions, args.overrideDoc.captionsHidden),
    frame: args.frame,
    ...(args.captionTheme !== "default" ? { captionTheme: args.captionTheme } : {}),
    face: buildFaceRenderProp(args.faceBox, args.content),
    ...(args.watermark ? { watermark: true } : {}),
  };
}

function resolveAndFilterOverlayCues(args: {
  opts: ProduceOptions;
  work: string;
  renderPublicDirPath: string;
  appliedOverlays: ReturnType<typeof applyOverlayOverrides>;
  loadLibrary: () => LoadedLibraryEntry[];
  sfxOn: boolean;
  transcript: Transcript;
  map: TimeMap;
  captionLines: CaptionLine[];
  sceneCues: Parameters<typeof overlayGeometryFor>[0]["sceneCues"];
  textRegions: Parameters<typeof overlayGeometryFor>[0]["sourceTextRegions"];
  overrideDoc: OverrideDoc;
  frame: { width: number; height: number };
  captionTheme: CaptionThemeId;
  faceBox: FaceBox | null;
  content: { width: number; height: number };
  watermark: boolean;
  sfxCues: SfxCue[];
  sfxCuePlacements: number[];
  sfxAllIssues: SfxValidationIssue[];
  overlayWarn: (w: string) => void;
}) {
  const { opts, work, renderPublicDirPath, appliedOverlays, loadLibrary, sfxOn, transcript, map, captionLines, sceneCues, textRegions, overrideDoc, frame, overlayWarn } = args;
  const usedIds = new Set(appliedOverlays.placements.map((pl) => pl.entryId));
  const toStage = appliedOverlays.entries.filter((e) => usedIds.has(e.id));
  const workCopyMissing = toStage.some((e) => !existsSync(join(work, ...overlayStagedFile(e).split("/"))));
  const stage = stageOverlayFiles(toStage, workCopyMissing ? loadLibrary() : [], work, renderPublicDirPath);
  for (const i of stage.issues) overlayWarn(i);

  const soundResolver = createOverlaySoundResolver(sfxOn);
  const resolved = resolveOverlayCues(appliedOverlays, transcript.words, map, map.outputDuration, {
    exists: (rel) => stage.staged.has(rel),
    soundFile: soundResolver.resolveSound,
  });
  for (const i of resolved.issues) overlayWarn(i.issue);

  const noRoom = overlaysWithoutRoom(
    resolved.cues,
    overlayGeometryFor(overlayGeometryInput(args)),
    frame,
    RENDER_FPS,
  );
  for (const c of resolved.cues.filter((cue) => noRoom.has(cue.id))) {
    const name = appliedOverlays.entries.find((e) => c.file === overlayStagedFile(e))?.name ?? c.id;
    overlayWarn(
      `"${name}" at ${c.atSec.toFixed(2)}s dropped with its pop — no room beside the captions ` +
        "(move it by hand in the editor, or move the caption)",
    );
  }
  const overlayCues = resolved.cues.filter((c) => !noRoom.has(c.id));
  const overlaySoundCues = resolved.soundCues.filter((c) => c.overlayId === undefined || !noRoom.has(c.overlayId));
  const spaced = dropSfxNearOverlayPops(args.sfxCues, overlaySoundCues, args.sfxCuePlacements, args.sfxAllIssues);
  return {
    overlayCues,
    overlaySoundCues,
    overlaySounds: soundResolver.getSounds(),
    overlayIssues: resolved.issues,
    ...spaced,
  };
}

function mergeOverlayPlanWithSuggestions(
  overlayPlan: ProductionOverlays | undefined,
  logoSuggestions: LogoSuggestion[] | undefined,
): ProductionOverlays | undefined {
  const { suggestions: _carried, ...matchedPlan } = overlayPlan ?? { entries: [], placements: [] };
  if (logoSuggestions && logoSuggestions.length > 0) return { ...matchedPlan, suggestions: logoSuggestions };
  return overlayPlan ? matchedPlan : undefined;
}

function finalizeSfxCuesAndStage(args: {
  sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
  sfxCues: SfxCue[];
  sfxPlanned: number;
  sfxAllIssues: SfxValidationIssue[];
  overlaySoundCues: SfxCue[];
  sfxSounds: LoadedSfxSound[];
  overlaySounds: LoadedSfxSound[] | undefined;
  renderPublicDirPath: string;
  work: string;
}) {
  let sfxLine: string | undefined;
  if (args.sfxPlan) {
    sfxLine = formatSfxAccounting(args.sfxCues.length, args.sfxPlanned, args.sfxPlan.level, args.sfxAllIssues);
    console.log(`▸ ${sfxLine}`);
  }
  const sfxCues =
    args.overlaySoundCues.length > 0
      ? [...args.sfxCues, ...args.overlaySoundCues].sort((a, b) => a.atSec - b.atSec)
      : args.sfxCues;
  stageSfxSounds([...args.sfxSounds, ...(args.overlaySounds ?? [])], sfxCues, [args.renderPublicDirPath, args.work]);
  return { sfxCues, sfxLine };
}

function logOverlayDrops(
  appliedOverlays: ReturnType<typeof applyOverlayOverrides>,
  matchDrops: { entryId: string; word: number }[],
  overlayLibrary: LoadedLibraryEntry[] | undefined,
  transcript: Transcript,
  overlayWarn: (w: string) => void,
): void {
  for (const d of appliedOverlays.dropped) {
    overlayWarn(`edit "${d.key}" no longer matches any placement — the re-match dropped it`);
  }
  for (const d of matchDrops) {
    const name = overlayLibrary?.find((e) => e.id === d.entryId)?.names[0] ?? d.entryId;
    overlayWarn(
      `"${name}" on word ${d.word} ("${transcript.words[d.word]?.text ?? "?"}") skipped — too close to another overlay`,
    );
  }
}

function appendCustomGraphicsToOverlays(
  overlayCues: OverlayCue[],
  customGraphics: OverrideDoc["customGraphics"],
  map: TimeMap,
  work: string,
): void {
  if (!customGraphics?.length) return;
  for (const g of resolveCustomGraphics(customGraphics, map)) {
    const absPath = isAbsolute(g.filePath) ? g.filePath : resolve(work, g.filePath);
    overlayCues.push({
      id: g.id,
      file: absPath,
      kind: absPath.toLowerCase().endsWith(".gif") ? "gif" : "image",
      atSec: g.outStart,
      endSec: g.outEnd,
      look: g.look,
      rect: g.rect,
    });
  }
  overlayCues.sort((a, b) => a.atSec - b.atSec || a.endSec - b.endSec);
}

export async function runOverlaysAndSfxStage(args: {
  opts: ProduceOptions;
  work: string;
  renderPublicDirPath: string;
  provider: LlmProvider | null;
  sfxOn: boolean;
  sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
  sfxSounds: LoadedSfxSound[];
  sfxIssues: SfxValidationIssue[];
  sfxPlanned: number;
  overrideDoc: OverrideDoc;
  transcript: Transcript;
  map: TimeMap;
  captionLines: CaptionLine[];
  sceneCues: Parameters<typeof overlayGeometryFor>[0]["sceneCues"];
  textRegions: Parameters<typeof overlayGeometryFor>[0]["sourceTextRegions"];
  frame: { width: number; height: number };
  captionTheme: CaptionThemeId;
  faceBox: FaceBox | null;
  content: { width: number; height: number };
  watermark: boolean;
  phases: PhaseTimer;
}) {
  const { opts, work, renderPublicDirPath, provider, sfxOn, sfxPlan, sfxSounds, overrideDoc, transcript, map, captionLines, sceneCues, textRegions, frame, phases } = args;
  let { sfxCues, sfxCuePlacements, sfxAllIssues, sfxPlanned } = resolveSfxStageCues({
    sfxPlan, sfxSounds, sfxIssues: args.sfxIssues, sfxPlanned: args.sfxPlanned, overrideDoc, transcript, map, sceneCues,
  });

  const overlayWarnings: string[] = [];
  const overlayWarn = (w: string): void => {
    overlayWarnings.push(w);
    console.log(`  ⚠ overlay: ${w}`);
  };
  let overlayLibrary: LoadedLibraryEntry[] | undefined;
  const loadLibrary = (): LoadedLibraryEntry[] => {
    if (overlayLibrary === undefined) {
      const lib = loadOverlayLibrary(opts.libraryDir);
      for (const i of lib.issues) overlayWarn(`library ${i.file}: ${i.message}`);
      overlayLibrary = lib.entries;
    }
    return overlayLibrary;
  };

  let { overlayPlan, matchDrops } = matchOrCarryOverlays({ opts, work, transcript, map, overrideDoc, loadLibrary });
  const appliedOverlays = applyOverlayOverrides(overlayPlan, overrideDoc.overlays);
  logOverlayDrops(appliedOverlays, matchDrops, overlayLibrary, transcript, overlayWarn);

  let overlayCues: OverlayCue[] = [];
  let overlaySoundCues: SfxCue[] = [];
  let overlaySounds: LoadedSfxSound[] | undefined;
  let overlayIssues: OverlayIssue[] = [];
  if (appliedOverlays.placements.length > 0) {
    ({ overlayCues, overlaySoundCues, overlaySounds, overlayIssues, sfxCues, sfxAllIssues } =
      resolveAndFilterOverlayCues({
        opts, work, renderPublicDirPath, appliedOverlays, loadLibrary, sfxOn,
        transcript, map, captionLines, sceneCues, textRegions, overrideDoc, frame,
        captionTheme: args.captionTheme, faceBox: args.faceBox, content: args.content, watermark: args.watermark,
        sfxCues, sfxCuePlacements, sfxAllIssues, overlayWarn,
      }));
  }

  let overlayLine: string | undefined;
  if (appliedOverlays.placements.length > 0 || overlayWarnings.length > 0) {
    overlayLine = formatOverlayAccounting(appliedOverlays, overlayCues, overlayIssues, matchDrops.length);
    console.log(`▸ ${overlayLine}`);
  }

  const { logoSuggestions, logoFinderLine } = await runLogoFinderStep({
    opts, work, provider, transcript, map, appliedOverlays, loadLibrary, phases,
  });
  console.log(`▸ ${logoFinderLine}`);
  overlayPlan = mergeOverlayPlanWithSuggestions(overlayPlan, logoSuggestions);

  const finalSfx = finalizeSfxCuesAndStage({
    sfxPlan, sfxCues, sfxPlanned, sfxAllIssues, overlaySoundCues, sfxSounds, overlaySounds, renderPublicDirPath, work,
  });

  appendCustomGraphicsToOverlays(overlayCues, overrideDoc.customGraphics, map, work);

  return {
    sfxCues: finalSfx.sfxCues,
    sfxAllIssues,
    sfxLine: finalSfx.sfxLine,
    overlayPlan,
    overlayCues,
    overlayLine,
    overlayWarnings,
    logoFinderLine,
  };
}
