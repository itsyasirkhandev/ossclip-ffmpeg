import { existsSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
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
  wallpaperFile,
  wallpaperIndex,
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
import { resolveEditorPageDir } from "./edit-http";
import { SIDE_IMAGE_SUBDIR } from "./paths";
import { frameWallpaperSource } from "./produce/flag-resolvers";
import { copyIfChanged, isRemoteScreenshotSrc } from "./produce/fs-helpers";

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

function stageChunkWallpaperBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "wallpaper" }>,
  workdir: string,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  const n = wallpaperIndex(bg.file);
  const source = frameWallpaperSource(bg.file, resolveEditorPageDir());
  if (source === undefined || !existsSync(source)) {
    return { type: "none" };
  }
  copyIfChanged(source, join(workdir, bg.file));
  return { ...bg, file: wallpaperFile(n) };
}

function stageChunkImageBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "image" }>,
  workdir: string,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  if (isRemoteScreenshotSrc(bg.file)) return bg;
  const source = isAbsolute(bg.file) ? bg.file : resolve(workdir, bg.file);
  if (!existsSync(source)) {
    return { type: "none" };
  }
  const destRel = `${SIDE_IMAGE_SUBDIR}/${basename(source)}`;
  copyIfChanged(source, join(workdir, destRel));
  return { ...bg, file: destRel };
}

function stageChunkFrameStyle(
  frameStyle: OverrideDoc["frameStyle"],
  workdir: string | undefined,
): ProductionCompProps["frameStyle"] {
  if (!frameStyle) return undefined;
  if (!workdir) return frameStyle;
  const next = { ...frameStyle };
  if (next.background.type === "wallpaper") {
    next.background = stageChunkWallpaperBackground(next.background, workdir);
  } else if (next.background.type === "image") {
    next.background = stageChunkImageBackground(next.background, workdir);
  }
  return next;
}

function resolveChunkColorGrade(
  docGrade: OverrideDoc["colorGrade"],
  baseGrade: ProductionCompProps["colorGrade"],
): ProductionCompProps["colorGrade"] {
  if (docGrade === false) return undefined;
  if (docGrade === undefined) return baseGrade;
  const resolved = resolveGradeToLook(docGrade);
  if (resolved.kind === "preset") {
    return gradeToSvgFilterSpec(resolved);
  }
  return baseGrade;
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

function buildSceneCuesWithOverrides(
  rawProps: ChunkRawProps,
  overrideDoc: OverrideDoc,
  clockMap: TimeMap | null,
  transcript: Transcript | null | undefined,
): SceneCue[] {
  const pinnedDoc = clockMap ? resolveSrcTimingPins(overrideDoc, clockMap).doc : overrideDoc;
  if (rawProps.baseSceneCues === undefined) {
    const { cues } = applyOverrides(rawProps.sceneCues ?? [], pinnedDoc);
    const visible = dropHiddenCues(cues, pinnedDoc).cues;
    return overrideDoc.takeLooks !== undefined && clockMap !== null
      ? applyTakeLooks(visible, overrideDoc.takeLooks, clockMap)
      : visible;
  }

  const baseGraphics = resolveBaseGraphicCues(rawProps, overrideDoc, clockMap, transcript);
  const { cues: overriddenGraphics } = applyOverrides(baseGraphics, pinnedDoc);
  const splitPoints = clockMap
    ? resolveSplitPoints(pinnedDoc.splits, clockMap).points
    : atSplitPoints(pinnedDoc.splits);
  const splitGraphics = splitPoints.length > 0 ? splitCues(overriddenGraphics, splitPoints) : overriddenGraphics;
  const visibleGraphics = dropOverlappingAdded(dropHiddenCues(splitGraphics, pinnedDoc).cues).cues;

  const filled = fillPlainCues(visibleGraphics, {
    outputDurationSec: rawProps.outputDurationSec,
    clipStarts: extractClipStartsFromSpans(rawProps.spans),
  });
  const splitTakes = splitPoints.length > 0 ? splitCues(filled, splitPoints) : filled;
  const { cues: merged } = applyOverrides(splitTakes, pinnedDoc);
  const shown = dropHiddenCues(merged, pinnedDoc).cues;

  return overrideDoc.takeLooks !== undefined && clockMap !== null
    ? applyTakeLooks(shown, overrideDoc.takeLooks, clockMap)
    : shown;
}

function mergeChunkRedactions(
  baseRedactions: readonly ResolvedRedaction[] | undefined,
  docRedactions: OverrideDoc["redactions"],
  clockMap: TimeMap | null,
): ResolvedRedaction[] | undefined {
  if (!docRedactions || docRedactions.length === 0 || !clockMap) {
    return baseRedactions ? [...baseRedactions] : undefined;
  }
  const resolvedOverride = resolveRedactions(docRedactions, clockMap);
  const overrideIds = new Set(resolvedOverride.map((r) => r.id));
  const keptBase = (baseRedactions ?? []).filter((r) => !overrideIds.has(r.id));
  return [...keptBase, ...resolvedOverride].sort(
    (a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd,
  );
}

function findCtaFromCues(cues: readonly SceneCue[]): {
  ctaKeyword?: string;
  ctaWindow?: { startSec: number; endSec: number };
} {
  const ctaCue = [...cues]
    .reverse()
    .find(
      (c) =>
        c.kind !== "plain" &&
        typeof c.props?.keyword === "string" &&
        c.props.keyword.length > 0,
    );
  if (!ctaCue) return {};
  return {
    ctaKeyword: ctaCue.props!.keyword as string,
    ctaWindow: { startSec: ctaCue.startSec, endSec: ctaCue.endSec },
  };
}

export function applyOverridesToChunkProps(
  rawProps: ChunkRawProps,
  overrideDoc: OverrideDoc,
  opts?: ApplyChunkOverridesOptions,
): ProductionCompProps {
  const clockMap = rawProps.spans.length > 0 ? mapFromKeptSpans(rawProps.spans) : null;
  const captionMap =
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
  const captionLines = applyCaptionLayers(baseLines, overrideDoc, captionMap).lines;
  const redactions = mergeChunkRedactions(rawProps.redactions, overrideDoc.redactions, clockMap);
  const { ctaKeyword, ctaWindow } = findCtaFromCues(sceneCues);
  const frameStyle = stageChunkFrameStyle(overrideDoc.frameStyle, opts?.workdir);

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
    ...(redactions !== undefined ? { redactions } : {}),
    ...(ctaKeyword !== undefined ? { ctaKeyword, ctaWindow } : {}),
  };
}
