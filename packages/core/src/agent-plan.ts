import { z } from "zod/v4";
import { nextAddedId, type AddedScene } from "./added-scenes";
import { captionKeyFor, CaptionThemeIdSchema } from "./captions";
import { ColorGradeSchema } from "./color-grade";
import { CustomGraphicBaseSchema, type CustomGraphic } from "./custom-graphics";
import { FrameStyleSchema } from "./frame-style";
import { OverrideDocSchema, type OverrideDoc } from "./overrides-doc-schema";
import {
  clampRedactionRect,
  RedactionRectSchema,
  RedactionStyleSchema,
  type Redaction,
  type RedactionRect,
} from "./redactions-schema";
import { SCENE_REGISTRY } from "./scene-registry";
import { ThemeSchema, type SceneComponentId } from "./scene-schema";
import { hasZoom, ScreenFocusCueBaseSchema, type ScreenFocusCue } from "./screen-focus";

const AGENT_SCENE_COMPONENTS = [
  "TitleCard",
  "StatCard",
  "RuleCard",
  "StrikethroughReveal",
  "BulletList",
  "FlowDiagram",
  "ChatMock",
  "TerminalMock",
] as const satisfies readonly SceneComponentId[];

export const AgentSceneComponentSchema = z.enum(AGENT_SCENE_COMPONENTS);

const TimedRangeBase = z.object({
  srcStart: z.number().finite().nonnegative(),
  srcEnd: z.number().finite().nonnegative(),
});

function requireOrderedRange<T extends z.ZodType<{ srcStart: number; srcEnd: number }>>(
  schema: T,
  label: string,
) {
  return schema.refine((v) => v.srcEnd > v.srcStart, {
    message: `${label} srcEnd must be greater than srcStart`,
  });
}

export const AgentFocusCueInputSchema = requireOrderedRange(
  ScreenFocusCueBaseSchema.omit({ source: true }).extend({ id: z.string().min(1).optional() }),
  "focusCue",
);

export const AgentRedactionInputSchema = requireOrderedRange(
  TimedRangeBase.extend({
    id: z.string().min(1).optional(),
    rect: RedactionRectSchema,
    style: RedactionStyleSchema.default("blur"),
    label: z.string().max(80).optional(),
  }),
  "redaction",
);

export const AgentSceneInputSchema = requireOrderedRange(
  TimedRangeBase.extend({
    id: z.string().min(1).optional(),
    component: AgentSceneComponentSchema,
    props: z.record(z.string(), z.unknown()),
  }),
  "scene",
);

export const AgentGraphicInputSchema = requireOrderedRange(
  CustomGraphicBaseSchema.extend({ id: z.string().min(1).optional() }),
  "graphic",
);

export const AgentCutInputSchema = requireOrderedRange(TimedRangeBase, "cut");

export const AgentCaptionEditInputSchema = z.object({
  srcStart: z.number().finite().nonnegative(),
  was: z.string().min(1),
  text: z.string().min(1),
});

export const AgentHideCaptionWordInputSchema = z.object({
  srcStart: z.number().finite().nonnegative(),
  was: z.string().min(1),
});

export const AgentEditPlanModeSchema = z.enum(["merge", "replace"]);

export const AgentEditPlanSchema = z.object({
  mode: AgentEditPlanModeSchema.default("merge"),
  focusCues: z.array(AgentFocusCueInputSchema).default([]),
  redactions: z.array(AgentRedactionInputSchema).default([]),
  scenes: z.array(AgentSceneInputSchema).default([]),
  graphics: z.array(AgentGraphicInputSchema).default([]),
  cuts: z.array(AgentCutInputSchema).default([]),
  captionEdits: z.array(AgentCaptionEditInputSchema).default([]),
  hideCaptionWords: z.array(AgentHideCaptionWordInputSchema).default([]),
  removeFocusIds: z.array(z.string().min(1)).default([]),
  removeRedactionIds: z.array(z.string().min(1)).default([]),
  removeSceneIds: z.array(z.string().min(1)).default([]),
  removeGraphicIds: z.array(z.string().min(1)).default([]),
  captionsHidden: z.boolean().optional(),
  captionTheme: CaptionThemeIdSchema.optional(),
  graphicsHidden: z.boolean().optional(),
  colorGrade: z.union([ColorGradeSchema, z.literal(false)]).optional(),
  frameStyle: FrameStyleSchema.optional(),
  theme: ThemeSchema.partial().optional(),
});

export type AgentEditPlan = z.infer<typeof AgentEditPlanSchema>;
export type AgentEditPlanInput = z.input<typeof AgentEditPlanSchema>;

export interface ApplyAgentPlanOptions {
  sourceDurationSec?: number;
}

export interface ApplyAgentPlanResult {
  doc: OverrideDoc;
  addedFocusIds: string[];
  addedRedactionIds: string[];
  addedSceneIds: string[];
  addedGraphicIds: string[];
  addedCutCount: number;
  appliedCaptionEditCount: number;
  warnings: string[];
}

function rectsEqual(a: RedactionRect, b: RedactionRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.w - b.w) < 1e-6 &&
    Math.abs(a.h - b.h) < 1e-6
  );
}

function clampTimeRange(
  srcStart: number,
  srcEnd: number,
  sourceDurationSec: number | undefined,
): { srcStart: number; srcEnd: number; clamped: boolean } | null {
  if (sourceDurationSec === undefined || !Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0) {
    return { srcStart, srcEnd, clamped: false };
  }
  const s = Math.max(0, Math.min(sourceDurationSec, srcStart));
  const e = Math.max(0, Math.min(sourceDurationSec, srcEnd));
  if (!(e > s)) return null;
  return { srcStart: s, srcEnd: e, clamped: s !== srcStart || e !== srcEnd };
}

function nextUniqueId(prefix: string, used: Set<string>): string {
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n++;
  const id = `${prefix}-${n}`;
  used.add(id);
  return id;
}

function seedUsedIds(
  existing: ReadonlyArray<{ id: string }>,
  incoming: ReadonlyArray<{ id?: string }>,
  replace: boolean,
): Set<string> {
  const used = new Set<string>(replace ? [] : existing.map((e) => e.id));
  for (const item of incoming) {
    if (item.id) used.add(item.id);
  }
  return used;
}

function clampItemBounds(
  kindLabel: string,
  id: string,
  srcStart: number,
  srcEnd: number,
  rect: RedactionRect | undefined,
  durationSec: number | undefined,
  warnings: string[],
): { srcStart: number; srcEnd: number; rect?: RedactionRect } | null {
  const range = clampTimeRange(srcStart, srcEnd, durationSec);
  if (!range) {
    warnings.push(`skipped ${kindLabel} "${id}": time range falls outside source duration`);
    return null;
  }
  if (range.clamped) {
    warnings.push(`clamped ${kindLabel} "${id}" to source duration (${range.srcStart.toFixed(2)}-${range.srcEnd.toFixed(2)}s)`);
  }
  if (!rect) return { srcStart: range.srcStart, srcEnd: range.srcEnd };
  const clampedRect = clampRedactionRect(rect);
  if (!rectsEqual(clampedRect, rect)) {
    warnings.push(`clamped ${kindLabel} "${id}" rect inside [0..1] bounds`);
  }
  return { srcStart: range.srcStart, srcEnd: range.srcEnd, rect: clampedRect };
}

function mergeSortedById<T extends { id: string; srcStart: number; srcEnd: number }>(
  existing: readonly T[],
  incoming: readonly T[],
  removeIds: ReadonlySet<string>,
  replace: boolean,
): T[] {
  const base = replace ? [] : existing.filter((item) => !removeIds.has(item.id));
  const byId = new Map<string, T>();
  for (const item of base) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);
}

function warnZoomOverlaps(cues: readonly ScreenFocusCue[], warnings: string[]): void {
  const zoomCues = cues.filter((c) => hasZoom(c.kind) && c.zoomScale > 1.001);
  for (let i = 1; i < zoomCues.length; i++) {
    const prev = zoomCues[i - 1]!;
    const curr = zoomCues[i]!;
    if (curr.srcStart < prev.srcEnd - 1e-4) {
      warnings.push(
        `zoom cues "${prev.id}" (${prev.srcStart.toFixed(2)}-${prev.srcEnd.toFixed(2)}s) and ` +
          `"${curr.id}" (${curr.srcStart.toFixed(2)}-${curr.srcEnd.toFixed(2)}s) overlap; ` +
          `renderer will trim the earlier zoom`,
      );
    }
  }
}

function collectBoundedItems<
  TIn extends { id?: string; srcStart: number; srcEnd: number; rect?: RedactionRect },
  TOut extends { id: string },
>(args: {
  kindLabel: string;
  existing: readonly TOut[];
  items: readonly TIn[];
  replace: boolean;
  durationSec: number | undefined;
  warnings: string[];
  mintId: (used: Set<string>) => string;
  build: (item: TIn, id: string, bounds: { srcStart: number; srcEnd: number; rect?: RedactionRect }) => TOut;
}): { incoming: TOut[]; addedIds: string[] } {
  const used = seedUsedIds(args.existing, args.items, args.replace);
  const incoming: TOut[] = [];
  const addedIds: string[] = [];
  for (const item of args.items) {
    const id = item.id ?? args.mintId(used);
    used.add(id);
    const bounds = clampItemBounds(
      args.kindLabel,
      id,
      item.srcStart,
      item.srcEnd,
      item.rect,
      args.durationSec,
      args.warnings,
    );
    if (!bounds) continue;
    incoming.push(args.build(item, id, bounds));
    addedIds.push(id);
  }
  return { incoming, addedIds };
}

function collectCuts(
  existing: OverrideDoc["cuts"],
  items: AgentEditPlan["cuts"],
  replace: boolean,
  durationSec: number | undefined,
  warnings: string[],
): { merged: OverrideDoc["cuts"]; addedCount: number } {
  const incoming: OverrideDoc["cuts"] = [];
  for (const c of items) {
    const range = clampTimeRange(c.srcStart, c.srcEnd, durationSec);
    if (!range) {
      warnings.push(`skipped cut (${c.srcStart.toFixed(2)}-${c.srcEnd.toFixed(2)}s): outside source duration`);
      continue;
    }
    incoming.push({
      startSec: range.srcStart,
      endSec: range.srcEnd,
      src: { startSec: range.srcStart, endSec: range.srcEnd },
    });
  }
  return { merged: replace ? incoming : [...existing, ...incoming], addedCount: incoming.length };
}

function updateHiddenSet(
  existing: readonly string[] | undefined,
  removed: ReadonlySet<string>,
  added: readonly string[],
): string[] | undefined {
  const set = new Set(existing ?? []);
  for (const id of removed) set.add(id);
  for (const id of added) set.delete(id);
  return set.size > 0 ? [...set] : undefined;
}

function applyCaptionOverrides(
  existingDoc: OverrideDoc,
  plan: AgentEditPlan,
  replace: boolean,
): { captions: OverrideDoc["captions"]; captionWordsHidden: OverrideDoc["captionWordsHidden"] } {
  const captions = replace ? {} : { ...existingDoc.captions };
  for (const edit of plan.captionEdits) {
    captions[captionKeyFor(edit.srcStart)] = { text: edit.text, was: edit.was };
  }
  const captionWordsHidden = replace ? {} : { ...existingDoc.captionWordsHidden };
  for (const hide of plan.hideCaptionWords) {
    captionWordsHidden[captionKeyFor(hide.srcStart)] = { was: hide.was };
  }
  return { captions, captionWordsHidden };
}

function pickStyleOverrides(existingDoc: OverrideDoc, plan: AgentEditPlan): Partial<OverrideDoc> {
  return {
    theme: plan.theme ? { ...existingDoc.theme, ...plan.theme } : existingDoc.theme,
    ...(plan.captionsHidden !== undefined ? { captionsHidden: plan.captionsHidden ? true : undefined } : {}),
    ...(plan.captionTheme !== undefined ? { captionTheme: plan.captionTheme } : {}),
    ...(plan.graphicsHidden !== undefined ? { graphicsHidden: plan.graphicsHidden ? true : undefined } : {}),
    ...(plan.colorGrade !== undefined ? { colorGrade: plan.colorGrade } : {}),
    ...(plan.frameStyle !== undefined ? { frameStyle: plan.frameStyle } : {}),
  };
}

export function applyAgentEditPlan(
  existingDoc: OverrideDoc,
  rawPlan: AgentEditPlanInput,
  opts: ApplyAgentPlanOptions = {},
): ApplyAgentPlanResult {
  const plan = AgentEditPlanSchema.parse(rawPlan);
  const replace = plan.mode === "replace";
  const warnings: string[] = [];
  const durationSec = opts.sourceDurationSec;

  const focus = collectBoundedItems<AgentEditPlan["focusCues"][number], ScreenFocusCue>({
    kindLabel: "focus cue",
    existing: existingDoc.screenFocus ?? [],
    items: plan.focusCues,
    replace,
    durationSec,
    warnings,
    mintId: (u) => nextUniqueId("focus-agent", u),
    build: (item, id, b) => ({
      id,
      srcStart: b.srcStart,
      srcEnd: b.srcEnd,
      rect: b.rect!,
      kind: item.kind,
      zoomScale: hasZoom(item.kind) ? item.zoomScale : 1,
      highlightStyle: item.highlightStyle,
      color: item.color,
      easeSec: item.easeSec,
      ...(item.reason ? { reason: item.reason } : {}),
      source: "manual",
    }),
  });

  const redacts = collectBoundedItems<AgentEditPlan["redactions"][number], Redaction>({
    kindLabel: "redaction",
    existing: existingDoc.redactions ?? [],
    items: plan.redactions,
    replace,
    durationSec,
    warnings,
    mintId: (u) => nextUniqueId("redact-agent", u),
    build: (item, id, b) => ({
      id,
      srcStart: b.srcStart,
      srcEnd: b.srcEnd,
      rect: b.rect!,
      style: item.style,
      ...(item.label ? { label: item.label } : {}),
      source: "manual",
    }),
  });

  const scenes = collectBoundedItems<AgentEditPlan["scenes"][number], AddedScene>({
    kindLabel: "scene",
    existing: existingDoc.addedScenes ?? [],
    items: plan.scenes,
    replace,
    durationSec,
    warnings,
    mintId: nextAddedId,
    build: (item, id, b) => ({
      id,
      component: item.component,
      props: SCENE_REGISTRY[item.component].propsSchema.parse(item.props) as Record<string, unknown>,
      srcStart: b.srcStart,
      srcEnd: b.srcEnd,
    }),
  });

  const graphics = collectBoundedItems<AgentEditPlan["graphics"][number], CustomGraphic>({
    kindLabel: "graphic",
    existing: existingDoc.customGraphics ?? [],
    items: plan.graphics,
    replace,
    durationSec,
    warnings,
    mintId: (u) => nextUniqueId("gfx-agent", u),
    build: (item, id, b) => ({
      id,
      filePath: item.filePath,
      srcStart: b.srcStart,
      srcEnd: b.srcEnd,
      rect: b.rect!,
      look: item.look,
      align: item.align,
      ...(item.label ? { label: item.label } : {}),
    }),
  });

  const cuts = collectCuts(existingDoc.cuts, plan.cuts, replace, durationSec, warnings);
  const removeFocus = new Set(plan.removeFocusIds);
  const removeRedactions = new Set(plan.removeRedactionIds);
  const mergedFocus = mergeSortedById(existingDoc.screenFocus ?? [], focus.incoming, removeFocus, replace);
  warnZoomOverlaps(mergedFocus, warnings);
  const mergedRedactions = mergeSortedById(existingDoc.redactions ?? [], redacts.incoming, removeRedactions, replace);
  const mergedScenes = mergeSortedById(existingDoc.addedScenes ?? [], scenes.incoming, new Set(plan.removeSceneIds), replace);
  const mergedGraphics = mergeSortedById(existingDoc.customGraphics ?? [], graphics.incoming, new Set(plan.removeGraphicIds), replace);

  const doc: OverrideDoc = OverrideDocSchema.parse({
    ...existingDoc,
    ...pickStyleOverrides(existingDoc, plan),
    ...applyCaptionOverrides(existingDoc, plan, replace),
    screenFocus: mergedFocus.length > 0 ? mergedFocus : undefined,
    hiddenScreenFocus: updateHiddenSet(existingDoc.hiddenScreenFocus, removeFocus, focus.addedIds),
    redactions: mergedRedactions,
    hiddenRedactions: updateHiddenSet(existingDoc.hiddenRedactions, removeRedactions, redacts.addedIds),
    addedScenes: mergedScenes.length > 0 ? mergedScenes : undefined,
    customGraphics: mergedGraphics.length > 0 ? mergedGraphics : undefined,
    cuts: cuts.merged,
  });

  return {
    doc,
    addedFocusIds: focus.addedIds,
    addedRedactionIds: redacts.addedIds,
    addedSceneIds: scenes.addedIds,
    addedGraphicIds: graphics.addedIds,
    addedCutCount: cuts.addedCount,
    appliedCaptionEditCount: plan.captionEdits.length + plan.hideCaptionWords.length,
    warnings,
  };
}
