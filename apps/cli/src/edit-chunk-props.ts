import {
  applyCaptionLayers,
  applyOverrides,
  applyTakeLooks,
  atSplitPoints,
  dropHiddenCues,
  dropOverlappingAdded,
  fillPlainCues,
  gradeToSvgFilterSpec,
  isAddedKey,
  mapFromKeptSpans,
  previewAddedScenes,
  resolveGradeToLook,
  resolveRedactions,
  resolveSplitPoints,
  resolveSrcTimingPins,
  sceneKeyRoot,
  splitCues,
  type CaptionLine,
  type CaptionThemeId,
  type KeptSpan,
  type OverrideDoc,
  type ResolvedRedaction,
  type SceneCue,
  type Theme,
  type TimeMap,
  type Transcript,
} from "@ossclip/core";
import type { ProductionCompProps } from "@ossclip/renderer";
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
}

function resolveChunkColorGrade(
  docGrade: OverrideDoc["colorGrade"],
  baseGrade: ProductionCompProps["colorGrade"],
): ProductionCompProps["colorGrade"] {
  if (docGrade === false) return undefined;
  if (docGrade === undefined) return baseGrade;
  const resolved = resolveGradeToLook(docGrade);
  return resolved.kind === "preset" ? gradeToSvgFilterSpec(resolved) : baseGrade;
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

export function applyOverridesToChunkProps(
  rawProps: ChunkRawProps,
  overrideDoc: OverrideDoc,
  opts?: ApplyChunkOverridesOptions,
): ProductionCompProps {
  const clockMap = rawProps.spans.length > 0 ? mapFromKeptSpans(rawProps.spans) : null;
  const fallbackMap =
    clockMap ??
    mapFromKeptSpans([
      {
        srcIn: 0,
        srcOut: Math.max(0.1, rawProps.outputDurationSec),
        outIn: 0,
        outOut: Math.max(0.1, rawProps.outputDurationSec),
      },
    ]);
  const sceneCues = buildSceneCuesWithOverrides(
    rawProps,
    overrideDoc,
    clockMap,
    opts?.transcript,
  );
  const baseLines: CaptionLine[] = rawProps.baseCaptionLines ?? rawProps.captionLines ?? [];
  const captionLines = applyCaptionLayers(baseLines, overrideDoc, fallbackMap).lines;
  const redactions = mergeChunkRedactions(rawProps.redactions, overrideDoc, fallbackMap);
  const { ctaKeyword, ctaWindow } = findCtaFromCues(sceneCues);
  const frameStyle = opts?.workdir
    ? stageFrameStyleAssets(overrideDoc, opts.workdir, opts.workdir, true)
    : overrideDoc.frameStyle;

  return {
    ...rawProps,
    sceneCues,
    captionLines,
    theme: {
      ...(rawProps.baseTheme ?? rawProps.theme),
      ...overrideDoc.theme,
    } as ProductionCompProps["theme"],
    captionTheme: overrideDoc.captionTheme ?? rawProps.baseCaptionTheme ?? rawProps.captionTheme,
    captionsHidden: rawProps.captionsHiddenByFlag === true || overrideDoc.captionsHidden === true,
    graphicsHidden: overrideDoc.graphicsHidden === true,
    zoomRegions: overrideDoc.zoomRegions !== undefined ? overrideDoc.zoomRegions : rawProps.zoomRegions,
    colorGrade: resolveChunkColorGrade(overrideDoc.colorGrade, rawProps.colorGrade),
    frameStyle,
    ctaKeyword,
    ctaWindow,
    ...(redactions !== undefined ? { redactions } : {}),
  };
}
