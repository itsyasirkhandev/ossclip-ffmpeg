import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  CONFIG_DIR,
  applyCaptionLayers,
  applyOverrides,
  applySfxOverrides,
  applyTakeLooks,
  atSplitPoints,
  bakeCube,
  dropHiddenCues,
  dropOverlappingAdded,
  fillPlainCues,
  gradeToSvgFilterSpec,
  isAddedKey,
  loadConfig,
  loadSfxLibrary,
  lutHash,
  mapFromKeptSpans,
  parseCubeLut,
  previewAddedScenes,
  resolveGradeToLook,
  resolveRedactions,
  resolveScreenFocus,
  resolveSfxBundledPack,
  resolveSfxCues,
  resolveSplitPoints,
  resolveSrcTimingPins,
  sceneKeyRoot,
  sceneStartSeconds,
  splitCues,
  type CaptionLine,
  type CaptionThemeId,
  type KeptSpan,
  type LoadedSfxSound,
  type OverrideDoc,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type SceneCue,
  type SfxPlannedPlacement,
  type Theme,
  type TimeMap,
  type Transcript,
} from "@ossclip/core";
import type { ProductionCompProps } from "@ossclip/renderer";
import { stageSfxSounds } from "./overlays";
import { priorSfxPlan } from "./produce/cache-keys";
import { stageFrameStyleAssets } from "./produce/frame-style-stage";

export interface ChunkRawProps extends ProductionCompProps {
  baseSceneCues?: SceneCue[];
  baseTheme?: Theme;
  baseCaptionLines?: CaptionLine[];
  baseCaptionTheme?: CaptionThemeId;
  captionsHiddenByFlag?: boolean;
  addedSceneIssues?: Array<{ id: string; reason: string }>;
}

export interface ApplyChunkOverridesOptions {
  workdir?: string;
  transcript?: Transcript | null;
  lutsDir?: string;
  /** Optional preloaded SFX library (avoids reading ~/.ossclip in tests). */
  sfxSounds?: readonly LoadedSfxSound[];
  /** Optional prior planned SFX placements (falls back to workdir/production.json). */
  baseSfxPlacements?: readonly SfxPlannedPlacement[];
}

function bakeChunkCubeLut(
  resolved: Extract<ReturnType<typeof resolveGradeToLook>, { kind: "lut" }>,
  workdir: string,
  lutsDir: string,
): string | undefined {
  try {
    if (basename(resolved.lutRef) !== resolved.lutRef) return undefined;
    const lutPath = join(lutsDir, resolved.lutRef);
    if (!existsSync(lutPath)) return undefined;
    const cubeText = bakeCube({
      base: parseCubeLut(readFileSync(lutPath, "utf8")),
      params: resolved.tweaks,
      intensity: resolved.intensity,
    });
    const hash = lutHash(cubeText);
    const filename = `chunk-grade-${hash}.cube`;
    const outPath = join(workdir, filename);
    if (!existsSync(outPath)) {
      writeFileSync(outPath, cubeText, "utf8");
    }
    return filename;
  } catch {
    return undefined;
  }
}

function resolveChunkColorGrade(
  docGrade: OverrideDoc["colorGrade"],
  baseProps: Pick<ProductionCompProps, "colorGrade" | "colorGradeLutFile">,
  workdir?: string,
  lutsDir: string = join(CONFIG_DIR, "luts"),
): Pick<ProductionCompProps, "colorGrade" | "colorGradeLutFile"> {
  if (docGrade === false) {
    return { colorGrade: undefined, colorGradeLutFile: undefined };
  }
  if (docGrade === undefined) {
    return { colorGrade: baseProps.colorGrade, colorGradeLutFile: baseProps.colorGradeLutFile };
  }
  const resolved = resolveGradeToLook(docGrade);
  if (resolved.kind === "preset") {
    return { colorGrade: gradeToSvgFilterSpec(resolved), colorGradeLutFile: undefined };
  }
  if (workdir !== undefined) {
    const lutFile = bakeChunkCubeLut(resolved, workdir, lutsDir);
    if (lutFile !== undefined) {
      return { colorGrade: undefined, colorGradeLutFile: lutFile };
    }
  }
  return { colorGrade: baseProps.colorGrade, colorGradeLutFile: baseProps.colorGradeLutFile };
}

function extractClipStartsFromSpans(spans: readonly KeptSpan[]): number[] {
  if (spans.length === 0) return [];
  const starts = [spans[0]!.outIn];
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1]!;
    const cur = spans[i]!;
    if (Math.abs(cur.srcIn - prev.srcOut) > 0.05) {
      starts.push(cur.outIn);
    }
  }
  return starts;
}

function resolveBaseGraphicCues(
  rawProps: ChunkRawProps,
  overrideDoc: OverrideDoc,
  clockMap: TimeMap | null,
  transcript: Transcript | null | undefined,
): SceneCue[] {
  const baseCues = rawProps.baseSceneCues ?? [];
  const added = overrideDoc.addedScenes ?? [];
  if (added.length === 0 || !clockMap || !transcript) {
    const addedIds = new Set(added.map((e) => e.id));
    return baseCues.filter((c) => !isAddedKey(c.id) || addedIds.has(sceneKeyRoot(c.id)));
  }
  const issueIds = new Set((rawProps.addedSceneIssues ?? []).map((i) => i.id));
  return previewAddedScenes({
    baseCues,
    added,
    issueIds,
    transcript,
    map: clockMap,
  }).cues;
}

function applyTakeLooksIfPresent(
  cues: SceneCue[],
  takeLooks: OverrideDoc["takeLooks"],
  clockMap: TimeMap | null,
): SceneCue[] {
  return takeLooks !== undefined && clockMap !== null
    ? applyTakeLooks(cues, takeLooks, clockMap)
    : cues;
}

function splitCuesIfNeeded(cues: SceneCue[], points: Parameters<typeof splitCues>[1]): SceneCue[] {
  return points.length > 0 ? splitCues(cues, points) : cues;
}

function buildSceneCuesFromBase(
  rawProps: ChunkRawProps,
  pinnedDoc: OverrideDoc,
  clockMap: TimeMap | null,
  transcript: Transcript | null | undefined,
): SceneCue[] {
  const baseGraphics = resolveBaseGraphicCues(rawProps, pinnedDoc, clockMap, transcript);
  const { cues: overriddenGraphics } = applyOverrides(baseGraphics, pinnedDoc);
  const splitPoints = clockMap
    ? resolveSplitPoints(pinnedDoc.splits, clockMap).points
    : atSplitPoints(pinnedDoc.splits);
  const splitGraphics = splitCuesIfNeeded(overriddenGraphics, splitPoints);
  const visibleGraphics = dropOverlappingAdded(dropHiddenCues(splitGraphics, pinnedDoc).cues).cues;
  const filled = fillPlainCues(visibleGraphics, {
    outputDurationSec: rawProps.outputDurationSec,
    clipStarts: extractClipStartsFromSpans(rawProps.spans),
  });
  const splitTakes = splitCuesIfNeeded(filled, splitPoints);
  const { cues: merged } = applyOverrides(splitTakes, pinnedDoc);
  return applyTakeLooksIfPresent(dropHiddenCues(merged, pinnedDoc).cues, pinnedDoc.takeLooks, clockMap);
}

function buildSceneCuesWithOverrides(
  rawProps: ChunkRawProps,
  overrideDoc: OverrideDoc,
  clockMap: TimeMap | null,
  transcript: Transcript | null | undefined,
): SceneCue[] {
  const pinnedDoc = clockMap ? resolveSrcTimingPins(overrideDoc, clockMap).doc : overrideDoc;
  if (rawProps.baseSceneCues === undefined) {
    const { cues } = applyOverrides(rawProps.sceneCues ?? [], pinnedDoc);
    return applyTakeLooksIfPresent(dropHiddenCues(cues, pinnedDoc).cues, pinnedDoc.takeLooks, clockMap);
  }
  return buildSceneCuesFromBase(rawProps, pinnedDoc, clockMap, transcript);
}

function mergeChunkRedactions(
  baseRedactions: readonly ResolvedRedaction[] | undefined,
  overrideDoc: OverrideDoc,
  redactionMap: TimeMap,
): ResolvedRedaction[] | undefined {
  const hiddenIds = new Set(overrideDoc.hiddenRedactions);
  const docRedactions = overrideDoc.redactions;
  if (docRedactions.length === 0 && hiddenIds.size === 0) {
    return baseRedactions ? [...baseRedactions] : undefined;
  }
  const resolvedOverride = docRedactions.length > 0 ? resolveRedactions(docRedactions, redactionMap) : [];
  const overrideIds = new Set(resolvedOverride.map((r) => r.id));
  const keptBase = (baseRedactions ?? []).filter(
    (r) => !hiddenIds.has(r.id) && !overrideIds.has(r.id),
  );
  const visibleOverride = resolvedOverride.filter((r) => !hiddenIds.has(r.id));
  return [...keptBase, ...visibleOverride].sort(
    (a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd,
  );
}

function mergeChunkScreenFocus(
  baseFocus: readonly ResolvedScreenFocus[] | undefined,
  overrideDoc: OverrideDoc,
  focusMap: TimeMap,
): ResolvedScreenFocus[] | undefined {
  const hiddenIds = new Set(overrideDoc.hiddenScreenFocus ?? []);
  const docFocus = overrideDoc.screenFocus ?? [];
  if (docFocus.length === 0 && hiddenIds.size === 0) {
    return baseFocus ? [...baseFocus] : undefined;
  }
  const resolvedOverride = docFocus.length > 0 ? resolveScreenFocus(docFocus, focusMap) : [];
  const overrideIds = new Set(resolvedOverride.map((f) => f.id));
  const keptBase = (baseFocus ?? []).filter(
    (f) => !hiddenIds.has(f.id) && !overrideIds.has(f.id),
  );
  const visibleOverride = resolvedOverride.filter((f) => !hiddenIds.has(f.id));
  return [...keptBase, ...visibleOverride].sort(
    (a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd,
  );
}

function hasSfxOverrides(sfx: OverrideDoc["sfx"]): boolean {
  if (!sfx) return false;
  return Object.keys(sfx.edits).length > 0 || sfx.added.length > 0;
}

function resolveChunkSfxSounds(opts?: ApplyChunkOverridesOptions): readonly LoadedSfxSound[] {
  if (opts?.sfxSounds) return opts.sfxSounds;
  const bundled = resolveSfxBundledPack(loadConfig().sfxBundledPack);
  return loadSfxLibrary({ includeBundled: bundled.include }).sounds;
}

function resolveChunkBaseSfx(opts?: ApplyChunkOverridesOptions): readonly SfxPlannedPlacement[] {
  if (opts?.baseSfxPlacements) return opts.baseSfxPlacements;
  if (!opts?.workdir) return [];
  return priorSfxPlan(opts.workdir)?.placements ?? [];
}

function resolveChunkSfxCues(
  baseSfxCues: ProductionCompProps["sfxCues"],
  overrideDoc: OverrideDoc,
  sceneCues: readonly SceneCue[],
  fallbackMap: TimeMap,
  opts?: ApplyChunkOverridesOptions,
): ProductionCompProps["sfxCues"] {
  if (!hasSfxOverrides(overrideDoc.sfx)) {
    return baseSfxCues;
  }
  const transcript = opts?.transcript;
  if (!transcript) {
    return baseSfxCues;
  }
  const sounds = resolveChunkSfxSounds(opts);
  if (sounds.length === 0) {
    return baseSfxCues;
  }
  const edited = applySfxOverrides(resolveChunkBaseSfx(opts), overrideDoc.sfx);
  const resolved = resolveSfxCues(edited.placements, transcript, fallbackMap, sounds, {
    exists: existsSync,
    sceneStarts: sceneStartSeconds(sceneCues),
  });
  if (opts?.workdir && resolved.cues.length > 0) {
    stageSfxSounds(sounds, resolved.cues, [opts.workdir]);
  }
  return resolved.cues.length > 0 ? resolved.cues : undefined;
}

function findCtaFromCues(cues: readonly SceneCue[]): {
  ctaKeyword: string | undefined;
  ctaWindow: { startSec: number; endSec: number } | undefined;
} {
  for (let i = cues.length - 1; i >= 0; i--) {
    const cue = cues[i]!;
    if (cue.kind === "plain") continue;
    const kw = cue.props?.keyword;
    if (typeof kw === "string" && kw.length > 0) {
      return {
        ctaKeyword: kw,
        ctaWindow: { startSec: cue.startSec, endSec: cue.endSec },
      };
    }
  }
  return { ctaKeyword: undefined, ctaWindow: undefined };
}

function resolveFallbackMap(clockMap: TimeMap | null, outputDurationSec: number): TimeMap {
  if (clockMap !== null) return clockMap;
  const dur = Math.max(0.1, outputDurationSec);
  return mapFromKeptSpans([{ srcIn: 0, srcOut: dur, outIn: 0, outOut: dur }]);
}

function resolveBaseCaptionLines(rawProps: ChunkRawProps): CaptionLine[] {
  return rawProps.baseCaptionLines ?? rawProps.captionLines ?? [];
}

function resolveChunkFrameStyle(
  overrideDoc: OverrideDoc,
  workdir: string | undefined,
): ProductionCompProps["frameStyle"] {
  return workdir !== undefined
    ? stageFrameStyleAssets(overrideDoc, workdir, workdir, true)
    : overrideDoc.frameStyle;
}

function resolveChunkTheme(rawProps: ChunkRawProps, overrideDoc: OverrideDoc): ProductionCompProps["theme"] {
  return {
    ...(rawProps.baseTheme ?? rawProps.theme),
    ...overrideDoc.theme,
  } as ProductionCompProps["theme"];
}

export function applyOverridesToChunkProps(
  rawProps: ChunkRawProps,
  overrideDoc: OverrideDoc,
  opts?: ApplyChunkOverridesOptions,
): ProductionCompProps {
  const clockMap = rawProps.spans.length > 0 ? mapFromKeptSpans(rawProps.spans) : null;
  const fallbackMap = resolveFallbackMap(clockMap, rawProps.outputDurationSec);
  const sceneCues = buildSceneCuesWithOverrides(rawProps, overrideDoc, clockMap, opts?.transcript);
  const captionLines = applyCaptionLayers(resolveBaseCaptionLines(rawProps), overrideDoc, fallbackMap).lines;
  const redactions = mergeChunkRedactions(rawProps.redactions, overrideDoc, fallbackMap);
  const screenFocus = mergeChunkScreenFocus(rawProps.screenFocus, overrideDoc, fallbackMap);
  const sfxCues = resolveChunkSfxCues(rawProps.sfxCues, overrideDoc, sceneCues, fallbackMap, opts);
  const { ctaKeyword, ctaWindow } = findCtaFromCues(sceneCues);

  return {
    ...rawProps,
    sceneCues,
    captionLines,
    theme: resolveChunkTheme(rawProps, overrideDoc),
    captionTheme: overrideDoc.captionTheme ?? rawProps.baseCaptionTheme ?? rawProps.captionTheme,
    captionsHidden: rawProps.captionsHiddenByFlag === true || overrideDoc.captionsHidden === true,
    graphicsHidden: overrideDoc.graphicsHidden === true,
    zoomRegions: overrideDoc.zoomRegions ?? rawProps.zoomRegions,
    ...resolveChunkColorGrade(
      overrideDoc.colorGrade,
      { colorGrade: rawProps.colorGrade, colorGradeLutFile: rawProps.colorGradeLutFile },
      opts?.workdir,
      opts?.lutsDir,
    ),
    frameStyle: resolveChunkFrameStyle(overrideDoc, opts?.workdir),
    ctaKeyword,
    ctaWindow,
    sfxCues,
    ...(redactions !== undefined ? { redactions } : {}),
    ...(screenFocus !== undefined ? { screenFocus } : {}),
  };
}
