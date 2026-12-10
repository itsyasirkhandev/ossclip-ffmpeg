import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod/v4";
import { CaptionThemeIdSchema } from "../captions";
import type { FeedbackComment } from "../feedback";
import { OverrideDocSchema, type OverrideDoc } from "../overrides-doc-schema";
import { LayoutSchema } from "../scene-schema";
import { ZoomEasingSchema, ZoomSpeedSchema } from "../zoom-regions";
import type { LlmMediaInput, LlmProvider } from "./provider";

export const FeedbackScenePatchSchema = z.object({
  sceneId: z.string().trim().min(1),
  hidden: z.boolean().optional(),
  layout: LayoutSchema.optional(),
  propsPatch: z.record(z.string(), z.unknown()).optional(),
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
  resolvedIds: z.array(z.string().trim().min(1)).default([]),
});

export type FeedbackRevisionPlan = z.infer<typeof FeedbackRevisionPlanSchema>;

export interface FeedbackRenderPropsContext {
  captionTheme?: string;
  theme?: Record<string, unknown>;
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

function mergeScenePatches(
  scenes: OverrideDoc["scenes"],
  patches: FeedbackRevisionPlan["scenePatches"],
): OverrideDoc["scenes"] {
  const nextScenes: OverrideDoc["scenes"] = { ...scenes };
  for (const patch of patches) {
    const existing: OverrideDoc["scenes"][string] = nextScenes[patch.sceneId] ?? { props: {}, elements: {} };
    const props = patch.propsPatch ? { ...existing.props, ...patch.propsPatch } : existing.props;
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
): NonNullable<OverrideDoc["zoomRegions"]> {
  const stamp = Date.now().toString(36);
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

export function applyFeedbackRevisionPlan(doc: OverrideDoc, plan: FeedbackRevisionPlan): OverrideDoc {
  const candidate: Record<string, unknown> = {
    ...doc,
    scenes: mergeScenePatches(doc.scenes, plan.scenePatches),
    ...(plan.captionTheme !== undefined ? { captionTheme: plan.captionTheme } : {}),
    ...(plan.themePatch !== undefined ? { theme: { ...doc.theme, ...plan.themePatch } } : {}),
    ...(plan.zoomRegionsToAdd.length > 0
      ? { zoomRegions: appendZoomRegions(doc.zoomRegions, plan.zoomRegionsToAdd) }
      : {}),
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

function buildFeedbackPrompt(
  comments: readonly FeedbackComment[],
  renderProps: FeedbackRenderPropsContext,
  overrideDoc: OverrideDoc,
): { system: string; user: string } {
  const system = [
    "You are an AI video editor revising an ossclip production from spatial review notes.",
    "Each feedback note includes a timestamp (seconds), normalized bounding box {x, y, w, h} (0..1), and user instruction.",
    "Return minimal, targeted patches to scene overrides, theme tokens, captionTheme, or zoomRegionsToAdd.",
    "Only reference sceneIds present in sceneCues. Do not invent sceneIds or unrelated changes.",
  ].join(" ");

  const compactCues = (renderProps.sceneCues ?? []).map((cue) => ({
    id: cue.id,
    kind: cue.kind,
    component: cue.component,
    startSec: cue.startSec,
    endSec: cue.endSec,
    layout: cue.layout,
    props: cue.props,
  }));

  const user = JSON.stringify(
    {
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
        theme: { ...(renderProps.theme ?? {}), ...overrideDoc.theme },
        zoomRegions: overrideDoc.zoomRegions ?? renderProps.zoomRegions ?? [],
        sceneCues: compactCues,
      },
    },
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
      plan: { summary: "No open feedback notes to apply.", scenePatches: [], zoomRegionsToAdd: [], resolvedIds: [] },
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
