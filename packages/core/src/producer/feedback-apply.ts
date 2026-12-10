import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod/v4";
import { nextAddedId, sceneKeyRoot, type AddedScene } from "../added-scenes";
import { CaptionThemeIdSchema, captionKeyFor } from "../captions";
import type { FeedbackComment } from "../feedback";
import { OverrideDocSchema, type OverrideDoc } from "../overrides-doc-schema";
import { clampRedactionRect, RedactionRectSchema, RedactionStyleSchema, type Redaction } from "../redactions";
import { SceneComponentIdSchema, LayoutSchema } from "../scene-schema";
import { ZoomEasingSchema, ZoomSpeedSchema } from "../zoom-regions";
import type { LlmMediaInput, LlmProvider } from "./provider";

export const FeedbackPropEntrySchema = z.object({
  key: z.string().trim().min(1),
  valueJson: z.string(),
});

export const FeedbackScenePatchSchema = z.object({
  sceneId: z.string().trim().min(1),
  hidden: z.boolean().optional(),
  layout: LayoutSchema.optional(),
  propsEntries: z.array(FeedbackPropEntrySchema).default([]),
});

export const FeedbackZoomAddSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  scale: z.number().min(1).max(4),
  speed: ZoomSpeedSchema.optional(),
  easing: ZoomEasingSchema.optional(),
});

export const FeedbackRedactionAddSchema = z.object({
  srcStart: z.number().nonnegative(),
  srcEnd: z.number().positive(),
  rect: RedactionRectSchema,
  style: RedactionStyleSchema.optional(),
  label: z.string().optional(),
});

export const FeedbackAddedSceneAddSchema = z.object({
  component: SceneComponentIdSchema,
  srcStart: z.number().nonnegative(),
  srcEnd: z.number().positive(),
  propsEntries: z.array(FeedbackPropEntrySchema).default([]),
});

export const FeedbackCaptionEditAddSchema = z.object({
  key: z.string().trim().min(1),
  text: z.string().trim().min(1).max(80),
  was: z.string(),
});

export const FeedbackCaptionHideAddSchema = z.object({
  key: z.string().trim().min(1),
  was: z.string(),
});

export const FeedbackRevisionPlanSchema = z.object({
  summary: z.string().trim().min(1),
  captionTheme: CaptionThemeIdSchema.optional(),
  themePatch: z
    .object({
      accent: z.string().optional(),
      accent2: z.string().optional(),
      fg: z.string().optional(),
      bg: z.string().optional(),
      fontDisplay: z.string().optional(),
      fontBody: z.string().optional(),
    })
    .optional(),
  scenePatches: z.array(FeedbackScenePatchSchema).default([]),
  zoomRegionsToAdd: z.array(FeedbackZoomAddSchema).default([]),
  redactionsToAdd: z.array(FeedbackRedactionAddSchema).default([]),
  hiddenRedactionsToAdd: z.array(z.string().trim().min(1)).default([]),
  addedScenesToAdd: z.array(FeedbackAddedSceneAddSchema).default([]),
  captionEditsToAdd: z.array(FeedbackCaptionEditAddSchema).default([]),
  captionWordsToHide: z.array(FeedbackCaptionHideAddSchema).default([]),
  resolvedIds: z.array(z.string().trim().min(1)).default([]),
});

export type FeedbackRevisionPlan = z.infer<typeof FeedbackRevisionPlanSchema>;

export interface FeedbackRenderPropsContext {
  captionTheme?: string;
  theme?: Record<string, unknown>;
  spans?: readonly {
    srcIn?: number;
    srcOut?: number;
    outIn?: number;
    outOut?: number;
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
  sceneCues?: readonly {
    id?: string;
    kind?: string;
    component?: string;
    startSec?: number;
    endSec?: number;
    layout?: string;
    props?: Record<string, unknown>;
  }[];
  zoomRegions?: readonly unknown[];
}

function parsePropValueJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function entriesToPropsRecord(
  entries: readonly z.infer<typeof FeedbackPropEntrySchema>[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const entry of entries) {
    out[entry.key] = parsePropValueJson(entry.valueJson);
  }
  return out;
}

function mergeScenePatches(
  scenes: OverrideDoc["scenes"],
  patches: FeedbackRevisionPlan["scenePatches"],
): OverrideDoc["scenes"] {
  const nextScenes: OverrideDoc["scenes"] = { ...scenes };
  for (const patch of patches) {
    const existing: OverrideDoc["scenes"][string] = nextScenes[patch.sceneId] ?? { props: {}, elements: {} };
    const patchProps = entriesToPropsRecord(patch.propsEntries);
    const props = Object.keys(patchProps).length > 0 ? { ...existing.props, ...patchProps } : existing.props;
    nextScenes[patch.sceneId] = {
      ...existing,
      ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
      ...(patch.layout !== undefined ? { layout: patch.layout } : {}),
      props,
    };
  }
  return nextScenes;
}

function appendZoomRegions(
  existing: OverrideDoc["zoomRegions"],
  toAdd: FeedbackRevisionPlan["zoomRegionsToAdd"],
  stamp: string,
): NonNullable<OverrideDoc["zoomRegions"]> {
  const added = toAdd
    .filter((z) => z.endSec > z.startSec)
    .map((z, i) => ({
      id: `zoom_fb_${stamp}_${i}`,
      startSec: z.startSec,
      endSec: z.endSec,
      x: z.x,
      y: z.y,
      scale: z.scale,
      speed: z.speed ?? ("mellow" as const),
      easing: z.easing ?? ("balanced" as const),
    }));
  return [...(existing ?? []), ...added];
}

function appendRedactions(
  existing: OverrideDoc["redactions"],
  toAdd: FeedbackRevisionPlan["redactionsToAdd"],
  stamp: string,
): OverrideDoc["redactions"] {
  const added: Redaction[] = toAdd
    .filter((r) => r.srcEnd > r.srcStart)
    .map((r, i) => ({
      id: `redact_fb_${stamp}_${i}`,
      srcStart: r.srcStart,
      srcEnd: r.srcEnd,
      rect: clampRedactionRect(r.rect),
      style: r.style ?? "blur",
      source: "manual",
      ...(r.label !== undefined ? { label: r.label } : {}),
    }));
  return [...existing, ...added];
}

function appendAddedScenes(
  doc: OverrideDoc,
  toAdd: FeedbackRevisionPlan["addedScenesToAdd"],
): AddedScene[] | undefined {
  const existing = [...(doc.addedScenes ?? [])];
  if (toAdd.length === 0) return doc.addedScenes;
  const taken = new Set<string>([
    ...existing.map((s) => s.id),
    ...Object.keys(doc.scenes).map(sceneKeyRoot),
  ]);
  for (const item of toAdd) {
    if (!(item.srcEnd > item.srcStart)) continue;
    const id = nextAddedId(taken);
    taken.add(id);
    existing.push({
      id,
      component: item.component,
      props: entriesToPropsRecord(item.propsEntries),
      srcStart: item.srcStart,
      srcEnd: item.srcEnd,
    });
  }
  return existing.length > 0 ? existing : undefined;
}

function mergeCaptionEdits(
  existing: OverrideDoc["captions"],
  edits: FeedbackRevisionPlan["captionEditsToAdd"],
): OverrideDoc["captions"] {
  if (edits.length === 0) return existing;
  const next = { ...existing };
  for (const edit of edits) {
    next[edit.key] = { text: edit.text, was: edit.was };
  }
  return next;
}

function mergeCaptionHides(
  existing: OverrideDoc["captionWordsHidden"],
  hides: FeedbackRevisionPlan["captionWordsToHide"],
): OverrideDoc["captionWordsHidden"] {
  if (hides.length === 0) return existing;
  const next = { ...existing };
  for (const hide of hides) {
    next[hide.key] = { was: hide.was };
  }
  return next;
}

export function applyFeedbackRevisionPlan(doc: OverrideDoc, plan: FeedbackRevisionPlan): OverrideDoc {
  const stamp = Date.now().toString(36);
  const nextAddedScenes = appendAddedScenes(doc, plan.addedScenesToAdd);
  const nextHiddenRedactions =
    plan.hiddenRedactionsToAdd.length > 0
      ? [...new Set([...(doc.hiddenRedactions ?? []), ...plan.hiddenRedactionsToAdd])]
      : doc.hiddenRedactions;

  const candidate: Record<string, unknown> = {
    ...doc,
    scenes: mergeScenePatches(doc.scenes, plan.scenePatches),
    captions: mergeCaptionEdits(doc.captions, plan.captionEditsToAdd),
    captionWordsHidden: mergeCaptionHides(doc.captionWordsHidden, plan.captionWordsToHide),
    ...(plan.captionTheme !== undefined ? { captionTheme: plan.captionTheme } : {}),
    ...(plan.themePatch !== undefined ? { theme: { ...doc.theme, ...plan.themePatch } } : {}),
    ...(plan.zoomRegionsToAdd.length > 0
      ? { zoomRegions: appendZoomRegions(doc.zoomRegions, plan.zoomRegionsToAdd, stamp) }
      : {}),
    ...(plan.redactionsToAdd.length > 0
      ? { redactions: appendRedactions(doc.redactions, plan.redactionsToAdd, stamp) }
      : {}),
    ...(nextHiddenRedactions !== undefined ? { hiddenRedactions: nextHiddenRedactions } : {}),
    ...(nextAddedScenes !== undefined ? { addedScenes: nextAddedScenes } : {}),
  };
  return OverrideDocSchema.parse(candidate);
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

function isWordNearComments(
  word: { start: number; end: number },
  comments: readonly FeedbackComment[],
): boolean {
  return comments.some((c) => {
    const end = c.endTimestampSec ?? c.timestampSec + 2;
    return word.end >= c.timestampSec - 8 && word.start <= end + 8;
  });
}

function collectNearbyCaptionWords(
  comments: readonly FeedbackComment[],
  captionLines: FeedbackRenderPropsContext["captionLines"],
): Array<{ key: string; text: string; startSec: number; endSec: number }> {
  const allWords = (captionLines ?? []).flatMap((line) => line.words ?? []);
  const out: Array<{ key: string; text: string; startSec: number; endSec: number }> = [];
  const seen = new Set<string>();
  for (const w of allWords) {
    if (!isWordNearComments(w, comments)) continue;
    const srcStart = typeof w.srcStart === "number" && Number.isFinite(w.srcStart) ? w.srcStart : w.start;
    const key = captionKeyFor(srcStart);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      text: w.text,
      startSec: Math.round(w.start * 100) / 100,
      endSec: Math.round(w.end * 100) / 100,
    });
    if (out.length >= 120) break;
  }
  return out;
}

function buildFeedbackUserPayload(
  comments: readonly FeedbackComment[],
  renderProps: FeedbackRenderPropsContext,
  overrideDoc: OverrideDoc,
) {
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
      captionTheme: overrideDoc.captionTheme ?? renderProps.captionTheme,
      theme: { ...renderProps.theme, ...overrideDoc.theme },
      spans: renderProps.spans ?? [],
      zoomRegions: overrideDoc.zoomRegions ?? renderProps.zoomRegions ?? [],
      redactions: [...(renderProps.redactions ?? []), ...overrideDoc.redactions],
      hiddenRedactions: overrideDoc.hiddenRedactions ?? [],
      addedScenes: overrideDoc.addedScenes ?? [],
      sceneCues: (renderProps.sceneCues ?? []).map((cue) => ({
        id: cue.id,
        kind: cue.kind,
        component: cue.component,
        startSec: cue.startSec,
        endSec: cue.endSec,
        layout: cue.layout,
        props: cue.props,
      })),
      nearbyCaptionWords: collectNearbyCaptionWords(comments, renderProps.captionLines),
    },
  };
}

function buildFeedbackPrompt(
  comments: readonly FeedbackComment[],
  renderProps: FeedbackRenderPropsContext,
  overrideDoc: OverrideDoc,
): { system: string; user: string } {
  const system = [
    "You are an AI video editor revising an ossclip production from spatial review notes.",
    "Each feedback note includes output timestampSec/endTimestampSec (seconds), normalized bounding box {x, y, w, h} (0..1), and user instruction.",
    "Return minimal, targeted patches:",
    "- scenePatches: edit scene props (via propsEntries: [{key, valueJson}]), layout, or hidden using existing sceneIds from sceneCues.",
    "- zoomRegionsToAdd: add zoom regions in output seconds (startSec, endSec), centering x/y on the flagged box (box.x + box.w/2, box.y + box.h/2).",
    "- redactionsToAdd: blur/pixelate/solid-mask sensitive info inside the flagged box using SOURCE seconds (srcStart, srcEnd) mapped via spans, and rect = comment.box.",
    "- hiddenRedactionsToAdd: dismiss existing redaction IDs from currentProduction.redactions.",
    "- addedScenesToAdd: add a new template graphic (component, srcStart, srcEnd, propsEntries).",
    "- captionEditsToAdd / captionWordsToHide: fix or hide caption words using exact {key, was} from nearbyCaptionWords.",
    "- captionTheme / themePatch: update global caption style or theme colors/fonts.",
    "Only reference sceneIds present in sceneCues. Do not invent sceneIds or unrelated changes.",
  ].join(" ");

  const user = JSON.stringify(
    buildFeedbackUserPayload(comments, renderProps, overrideDoc),
    null,
    2,
  );

  return { system, user };
}

export async function applyFeedbackWithProvider(args: {
  provider: LlmProvider;
  comments: readonly FeedbackComment[];
  workdir: string;
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: OverrideDoc;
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

  const { system, user } = buildFeedbackPrompt(openComments, args.renderProps, args.overrideDoc);
  const media = collectFeedbackMedia(args.workdir, openComments);
  const plan = await args.provider.complete({
    system,
    user,
    schema: FeedbackRevisionPlanSchema,
    schemaName: "FeedbackRevisionPlan",
    tier: "editorial",
    ...(media.length > 0 ? { media } : {}),
  });

  const updatedDoc = applyFeedbackRevisionPlan(args.overrideDoc, plan);
  const openSet = new Set(openComments.map((c) => c.id));
  const resolvedIds =
    plan.resolvedIds.length > 0
      ? plan.resolvedIds.filter((id) => openSet.has(id))
      : openComments.map((c) => c.id);

  return { plan, updatedDoc, resolvedIds };
}
