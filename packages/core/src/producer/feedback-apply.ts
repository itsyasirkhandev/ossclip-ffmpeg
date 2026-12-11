import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { captionKeyFor } from "../captions";
import { GRADE_PRESETS } from "../color-grade";
import type { FeedbackComment } from "../feedback";
import type { OverrideDoc } from "../overrides-doc-schema";
import { mapFromKeptSpans, type TimeMap } from "../timemap";
import { applyFeedbackRevisionPlan } from "./feedback-plan-apply";
import { FeedbackRevisionPlanSchema, type FeedbackRevisionPlan } from "./feedback-plan-schema";
import type { LlmMediaInput, LlmProvider } from "./provider";

export { applyFeedbackRevisionPlan } from "./feedback-plan-apply";
export { FeedbackRevisionPlanSchema, type FeedbackRevisionPlan } from "./feedback-plan-schema";

export interface FeedbackRenderPropsContext {
  captionTheme?: string;
  captionsHidden?: boolean;
  graphicsHidden?: boolean;
  colorGrade?: unknown;
  frameStyle?: unknown;
  theme?: Record<string, unknown>;
  spans?: readonly {
    srcIn: number;
    srcOut: number;
    outIn: number;
    outOut: number;
  }[];
  captionLines?: readonly {
    start?: number;
    end?: number;
    words?: readonly {
      text: string;
      start: number;
      end: number;
      srcStart?: number;
    }[];
  }[];
  redactions?: readonly {
    id?: string;
    srcStart?: number;
    srcEnd?: number;
    rect?: unknown;
    style?: string;
    label?: string;
  }[];
  screenFocus?: readonly {
    id?: string;
    outStart?: number;
    outEnd?: number;
    rect?: unknown;
    kind?: string;
    zoomScale?: number;
    highlightStyle?: string;
  }[];
  sceneCues?: readonly {
    id?: string;
    kind?: string;
    component?: string;
    startSec?: number;
    endSec?: number;
    layout?: string;
    video?: unknown;
    pip?: unknown;
    captionY?: number;
    captionScale?: number;
    props?: Record<string, unknown>;
  }[];
  zoomRegions?: readonly unknown[];
}

export interface FeedbackTranscriptContext {
  words?: readonly {
    text: string;
    start: number;
    end: number;
  }[];
}

export interface FeedbackProductionContext {
  cutlist?: readonly {
    srcIn: number;
    srcOut: number;
    kind: string;
    reason?: string;
  }[];
  sfx?: {
    placements?: readonly { soundId: string; word: number; gain?: number }[];
  };
  overlays?: {
    entries?: readonly { id: string; name: string; kind: string }[];
    placements?: readonly { id: string; entryId: string; word: number; look?: string }[];
  };
}

function collectFeedbackMedia(workdir: string, comments: readonly FeedbackComment[]): LlmMediaInput[] {
  const media: LlmMediaInput[] = [];
  for (const comment of comments) {
    if (!comment.snapshotPath) continue;
    const candidate = resolve(workdir, comment.snapshotPath);
    if (existsSync(candidate)) {
      media.push({ filePath: candidate, mimeType: "image/png" });
    }
  }
  return media;
}

function isWindowNearComments(
  startSec: number,
  endSec: number,
  comments: readonly FeedbackComment[],
  padSec: number,
): boolean {
  return comments.some((c) => {
    const end = c.endTimestampSec ?? c.timestampSec + 2;
    return endSec >= c.timestampSec - padSec && startSec <= end + padSec;
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function collectNearbyCaptionWords(
  comments: readonly FeedbackComment[],
  captionLines: FeedbackRenderPropsContext["captionLines"],
): Array<{ key: string; text: string; startSec: number; endSec: number }> {
  const allWords = (captionLines ?? []).flatMap((line) => line.words ?? []);
  const out: Array<{ key: string; text: string; startSec: number; endSec: number }> = [];
  const seen = new Set<string>();
  for (const w of allWords) {
    if (!isWindowNearComments(w.start, w.end, comments, 8)) continue;
    const srcStart = typeof w.srcStart === "number" && Number.isFinite(w.srcStart) ? w.srcStart : w.start;
    const key = captionKeyFor(srcStart);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      text: w.text,
      startSec: round2(w.start),
      endSec: round2(w.end),
    });
    if (out.length >= 120) break;
  }
  return out;
}

function buildCommentSourceWindows(
  comments: readonly FeedbackComment[],
  map: TimeMap | null,
  padSec: number,
): Array<{ srcStart: number; srcEnd: number }> {
  return comments.map((c) => {
    const outStart = Math.max(0, c.timestampSec - padSec);
    const outEnd = (c.endTimestampSec ?? c.timestampSec + 2) + padSec;
    if (map === null) return { srcStart: outStart, srcEnd: outEnd };
    return { srcStart: map.toSource(outStart), srcEnd: map.toSource(outEnd) };
  });
}

function mapTranscriptWord(
  wordIndex: number,
  w: { text: string; start: number; end: number },
  map: TimeMap | null,
) {
  const mappedStart = map ? map.toOutput(w.start) : w.start;
  const mappedEnd = map ? map.toOutput(w.end) : w.end;
  return {
    wordIndex,
    text: w.text,
    srcStart: round2(w.start),
    srcEnd: round2(w.end),
    outStart: mappedStart !== null ? round2(mappedStart) : null,
    outEnd: mappedEnd !== null ? round2(mappedEnd) : null,
  };
}

function collectNearbyTranscriptWords(
  comments: readonly FeedbackComment[],
  transcript: FeedbackTranscriptContext | undefined,
  map: TimeMap | null,
) {
  const words = transcript?.words ?? [];
  if (words.length === 0) return [];
  const srcWindows = buildCommentSourceWindows(comments, map, 12);
  const out: ReturnType<typeof mapTranscriptWord>[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!srcWindows.some((win) => w.end >= win.srcStart && w.start <= win.srcEnd)) continue;
    out.push(mapTranscriptWord(i, w, map));
    if (out.length >= 150) break;
  }
  return out;
}

function collectNearbyRemovedSpans(
  comments: readonly FeedbackComment[],
  cutlist: FeedbackProductionContext["cutlist"],
  map: TimeMap | null,
): Array<{ srcIn: number; srcOut: number; reason?: string }> {
  if (!cutlist || cutlist.length === 0) return [];
  const srcWindows = buildCommentSourceWindows(comments, map, 12);
  const out: Array<{ srcIn: number; srcOut: number; reason?: string }> = [];
  for (const seg of cutlist) {
    if (seg.kind !== "remove") continue;
    if (!srcWindows.some((win) => seg.srcOut >= win.srcStart && seg.srcIn <= win.srcEnd)) continue;
    out.push({
      srcIn: round2(seg.srcIn),
      srcOut: round2(seg.srcOut),
      ...(seg.reason !== undefined ? { reason: seg.reason } : {}),
    });
    if (out.length >= 40) break;
  }
  return out;
}

function compactSceneCues(
  comments: readonly FeedbackComment[],
  sceneCues: FeedbackRenderPropsContext["sceneCues"],
) {
  return (sceneCues ?? []).map((cue) => {
    const near =
      cue.kind !== "plain" ||
      (cue.startSec !== undefined &&
        cue.endSec !== undefined &&
        isWindowNearComments(cue.startSec, cue.endSec, comments, 15));
    return {
      id: cue.id,
      kind: cue.kind,
      component: cue.component,
      startSec: cue.startSec,
      endSec: cue.endSec,
      layout: cue.layout,
      ...(cue.video !== undefined ? { video: cue.video } : {}),
      ...(cue.pip !== undefined ? { pip: cue.pip } : {}),
      ...(cue.captionY !== undefined ? { captionY: cue.captionY } : {}),
      ...(cue.captionScale !== undefined ? { captionScale: cue.captionScale } : {}),
      ...(near && cue.props !== undefined ? { props: cue.props } : {}),
    };
  });
}

const AVAILABLE_SFX_IDS = ["pop", "ding", "click", "whoosh-soft", "whoosh-fast", "scratch", "error-buzz"];

function buildGlobalProductionState(renderProps: FeedbackRenderPropsContext, overrideDoc: OverrideDoc) {
  return {
    captionTheme: overrideDoc.captionTheme ?? renderProps.captionTheme,
    captionsHidden: overrideDoc.captionsHidden ?? renderProps.captionsHidden ?? false,
    graphicsHidden: overrideDoc.graphicsHidden ?? renderProps.graphicsHidden ?? false,
    colorGrade: overrideDoc.colorGrade ?? renderProps.colorGrade,
    frameStyle: overrideDoc.frameStyle ?? renderProps.frameStyle,
    theme: { ...renderProps.theme, ...overrideDoc.theme },
  };
}

function buildTrackAssetsContext(overrideDoc: OverrideDoc, production?: FeedbackProductionContext) {
  const entries = [...(production?.overlays?.entries ?? []), ...(overrideDoc.overlays?.entries ?? [])];
  return {
    sfx: {
      availableSoundIds: AVAILABLE_SFX_IDS,
      placements: production?.sfx?.placements ?? [],
      overrides: overrideDoc.sfx,
    },
    overlays: {
      entries: entries.map((e) => ({ id: e.id, name: e.name, kind: e.kind })),
      placements: production?.overlays?.placements ?? [],
      overrides: overrideDoc.overlays,
    },
  };
}

function buildFeedbackUserPayload(args: {
  comments: readonly FeedbackComment[];
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: OverrideDoc;
  transcript?: FeedbackTranscriptContext;
  production?: FeedbackProductionContext;
}) {
  const { comments, renderProps, overrideDoc, transcript, production } = args;
  const spans = renderProps.spans ?? [];
  const map = spans.length > 0 ? mapFromKeptSpans(spans) : null;
  return {
    openFeedback: comments.map((c) => ({
      id: c.id,
      chunkId: c.chunkId,
      timestampSec: c.timestampSec,
      endTimestampSec: c.endTimestampSec,
      box: c.box,
      note: c.note,
    })),
    currentProduction: {
      ...buildGlobalProductionState(renderProps, overrideDoc),
      spans,
      cuts: overrideDoc.cuts,
      splits: overrideDoc.splits,
      cleanup: overrideDoc.cleanup,
      takeLooks: overrideDoc.takeLooks ?? [],
      zoomRegions: overrideDoc.zoomRegions ?? renderProps.zoomRegions ?? [],
      redactions: [...(renderProps.redactions ?? []), ...overrideDoc.redactions],
      hiddenRedactions: overrideDoc.hiddenRedactions ?? [],
      screenFocus: [...(renderProps.screenFocus ?? []), ...(overrideDoc.screenFocus ?? [])],
      hiddenScreenFocus: overrideDoc.hiddenScreenFocus ?? [],
      addedScenes: overrideDoc.addedScenes ?? [],
      ...buildTrackAssetsContext(overrideDoc, production),
      sceneCues: compactSceneCues(comments, renderProps.sceneCues),
      nearbyRemovedSpans: collectNearbyRemovedSpans(comments, production?.cutlist, map),
      nearbyTranscriptWords: collectNearbyTranscriptWords(comments, transcript, map),
      nearbyCaptionWords: collectNearbyCaptionWords(comments, renderProps.captionLines),
    },
  };
}

function buildFeedbackPrompt(args: {
  comments: readonly FeedbackComment[];
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: OverrideDoc;
  transcript?: FeedbackTranscriptContext;
  production?: FeedbackProductionContext;
}): { system: string; user: string } {
  const gradePresets = Object.keys(GRADE_PRESETS).join(", ");
  const system = [
    "You are an expert AI video editor revising an ossclip production from spatial and timeline review notes.",
    "Each feedback note includes output timestampSec/endTimestampSec (seconds), normalized bounding box {x, y, w, h} (0..1), and user instruction.",
    "Return minimal, accurate patches covering any requested edit:",
    "- scenePatches: edit existing sceneIds (hidden, component, layout, timing {srcStart, srcEnd}, graphicRect, video {scale, dx, dy, autoZoom, volume}, pip {cornerRadius, x, y}, captionY, captionScale, entrance, transition, textAnimation, elementPatches, propsEntries [{key, valueJson}]).",
    "- addedScenesToAdd / takeLooksToAdd: add new graphics or adjust camera/layout/volume over any source range (srcIn..srcOut).",
    "- cutsToAdd / cutsToRemoveIndices / splitsToAdd / cleanupPatch: cut output/source ranges, undo cuts, split scenes at source seconds, or keep/dismiss removed silences/fillers/retakes from nearbyRemovedSpans.",
    "- zoomRegionsToAdd / zoomRegionIdsToRemove: add/remove smooth output-time zooms centered on comment.box.",
    "- screenFocusToAdd / hiddenScreenFocusToAdd: spotlight/box highlights + zoom in source seconds.",
    "- redactionsToAdd / hiddenRedactionsToAdd: blur/pixelate/solid masks in source seconds mapped via spans, or dismiss existing redactions.",
    "- sfxAdded / sfxEdits / overlayAdded / overlayEdits: add/edit/mute sound effects or library overlays anchored to wordIndex from nearbyTranscriptWords.",
    "- captionEditsToAdd / captionWordsToHide / captionRangeEditsToAdd / captionLineTimingPatches / captionTheme / captionsHidden / graphicsHidden: edit/hide/re-time captions or toggle tracks.",
    `- colorGrade / frameStylePatch / themePatch: adjust global look (colorGrade presets: ${gradePresets}; frameStyle padding/radius/border/shadow/background/wallpaperNumber 1..17; theme colors/fonts).`,
    "Use spans to convert between output seconds and source seconds accurately. Only reference existing sceneIds, wordIndex values, and entryIds from currentProduction.",
  ].join(" ");

  const user = JSON.stringify(buildFeedbackUserPayload(args), null, 2);
  return { system, user };
}

export async function applyFeedbackWithProvider(args: {
  provider: LlmProvider;
  comments: readonly FeedbackComment[];
  workdir: string;
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: OverrideDoc;
  transcript?: FeedbackTranscriptContext;
  production?: FeedbackProductionContext;
}): Promise<{
  plan: FeedbackRevisionPlan;
  updatedDoc: OverrideDoc;
  resolvedIds: string[];
}> {
  const openComments = args.comments.filter((c) => c.status === "open");
  if (openComments.length === 0) {
    return {
      plan: FeedbackRevisionPlanSchema.parse({ summary: "No open feedback notes to apply." }),
      updatedDoc: args.overrideDoc,
      resolvedIds: [],
    };
  }

  const { system, user } = buildFeedbackPrompt({
    comments: openComments,
    renderProps: args.renderProps,
    overrideDoc: args.overrideDoc,
    transcript: args.transcript,
    production: args.production,
  });
  const media = collectFeedbackMedia(args.workdir, openComments);
  const plan = await args.provider.complete({
    system,
    user,
    schema: FeedbackRevisionPlanSchema,
    schemaName: "FeedbackRevisionPlan",
    tier: "editorial",
    ...(media.length > 0 ? { media } : {}),
  });

  const updatedDoc = applyFeedbackRevisionPlan(args.overrideDoc, plan, args.renderProps.spans);
  const openSet = new Set(openComments.map((c) => c.id));
  const resolvedIds =
    plan.resolvedIds.length > 0
      ? plan.resolvedIds.filter((id) => openSet.has(id))
      : openComments.map((c) => c.id);

  return { plan, updatedDoc, resolvedIds };
}
