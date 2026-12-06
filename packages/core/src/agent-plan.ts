import { z } from "zod/v4";
import { nextAddedId, type AddedScene } from "./added-scenes";
import { captionKeyFor, CaptionThemeIdSchema } from "./captions";
import { ColorGradeSchema } from "./color-grade";
import {
  CustomGraphicAlignSchema,
  CustomGraphicLookSchema,
  type CustomGraphic,
} from "./custom-graphics";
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
import {
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_SCREEN_EASE_SEC,
  DEFAULT_SCREEN_ZOOM_SCALE,
  hasZoom,
  HighlightStyleSchema,
  ScreenFocusKindSchema,
  type ScreenFocusCue,
} from "./screen-focus";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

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

export const AgentFocusCueInputSchema = z
  .object({
    id: z.string().min(1).optional(),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    kind: ScreenFocusKindSchema.default("zoom+highlight"),
    zoomScale: z.number().finite().min(1).max(3).default(DEFAULT_SCREEN_ZOOM_SCALE),
    highlightStyle: HighlightStyleSchema.default("spotlight"),
    color: z
      .string()
      .regex(HEX_COLOR_RE, "color must be a 6-digit hex string like #FACC15")
      .default(DEFAULT_HIGHLIGHT_COLOR),
    easeSec: z.number().finite().min(0).max(1.5).default(DEFAULT_SCREEN_EASE_SEC),
    reason: z.string().max(160).optional(),
  })
  .refine((c) => c.srcEnd > c.srcStart, {
    message: "focusCue srcEnd must be greater than srcStart",
  });

export type AgentFocusCueInput = z.infer<typeof AgentFocusCueInputSchema>;

export const AgentRedactionInputSchema = z
  .object({
    id: z.string().min(1).optional(),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    style: RedactionStyleSchema.default("blur"),
    label: z.string().max(80).optional(),
  })
  .refine((r) => r.srcEnd > r.srcStart, {
    message: "redaction srcEnd must be greater than srcStart",
  });

export type AgentRedactionInput = z.infer<typeof AgentRedactionInputSchema>;

export const AgentSceneInputSchema = z
  .object({
    id: z.string().min(1).optional(),
    component: AgentSceneComponentSchema,
    props: z.record(z.string(), z.unknown()),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
  })
  .refine((s) => s.srcEnd > s.srcStart, {
    message: "scene srcEnd must be greater than srcStart",
  });

export type AgentSceneInput = z.infer<typeof AgentSceneInputSchema>;

export const AgentGraphicInputSchema = z
  .object({
    id: z.string().min(1).optional(),
    filePath: z.string().min(1),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    look: CustomGraphicLookSchema.default("overlay"),
    align: CustomGraphicAlignSchema.default("center"),
    label: z.string().max(120).optional(),
  })
  .refine((g) => g.srcEnd > g.srcStart, {
    message: "graphic srcEnd must be greater than srcStart",
  });

export type AgentGraphicInput = z.infer<typeof AgentGraphicInputSchema>;

export const AgentCutInputSchema = z
  .object({
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
  })
  .refine((c) => c.srcEnd > c.srcStart, {
    message: "cut srcEnd must be greater than srcStart",
  });

export type AgentCutInput = z.infer<typeof AgentCutInputSchema>;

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
export type AgentEditPlanMode = z.infer<typeof AgentEditPlanModeSchema>;

/**
 * Structured edit plan authored by a multimodal agent (e.g. Antigravity)
 * after watching the source video, then applied deterministically onto
 * `overrides.json` for ossclip's FFmpeg renderer.
 */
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
  /** Clamp cue timestamps to [0, sourceDurationSec] when known. */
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

function mergeById<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
  removeIds: ReadonlySet<string>,
  replace: boolean,
): T[] {
  const base = replace ? [] : existing.filter((item) => !removeIds.has(item.id));
  const byId = new Map<string, T>();
  for (const item of base) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

function warnZoomOverlaps(cues: readonly ScreenFocusCue[], warnings: string[]): void {
  const zoomCues = cues
    .filter((c) => hasZoom(c.kind) && c.zoomScale > 1.001)
    .sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);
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

export function applyAgentEditPlan(
  existingDoc: OverrideDoc,
  rawPlan: AgentEditPlanInput,
  opts: ApplyAgentPlanOptions = {},
): ApplyAgentPlanResult {
  const plan = AgentEditPlanSchema.parse(rawPlan);
  const replace = plan.mode === "replace";
  const warnings: string[] = [];

  const existingFocus = existingDoc.screenFocus ?? [];
  const existingRedactions = existingDoc.redactions ?? [];
  const existingScenes = existingDoc.addedScenes ?? [];
  const existingGraphics = existingDoc.customGraphics ?? [];

  // 1. Focus cues (zoom / spotlight / box)
  const usedFocusIds = new Set<string>(replace ? [] : existingFocus.map((c) => c.id));
  for (const item of plan.focusCues) {
    if (item.id) usedFocusIds.add(item.id);
  }
  const incomingFocus: ScreenFocusCue[] = [];
  const addedFocusIds: string[] = [];
  for (const item of plan.focusCues) {
    const id = item.id ?? nextUniqueId("focus-agent", usedFocusIds);
    const range = clampTimeRange(item.srcStart, item.srcEnd, opts.sourceDurationSec);
    if (!range) {
      warnings.push(`skipped focus cue "${id}": time range falls outside source duration`);
      continue;
    }
    if (range.clamped) {
      warnings.push(`clamped focus cue "${id}" to source duration (${range.srcStart.toFixed(2)}-${range.srcEnd.toFixed(2)}s)`);
    }
    const rect = clampRedactionRect(item.rect);
    if (!rectsEqual(rect, item.rect)) {
      warnings.push(`clamped focus cue "${id}" rect inside [0..1] bounds`);
    }
    incomingFocus.push({
      id,
      srcStart: range.srcStart,
      srcEnd: range.srcEnd,
      rect,
      kind: item.kind,
      zoomScale: hasZoom(item.kind) ? item.zoomScale : 1,
      highlightStyle: item.highlightStyle,
      color: item.color,
      easeSec: item.easeSec,
      ...(item.reason ? { reason: item.reason } : {}),
      source: "manual",
    });
    addedFocusIds.push(id);
  }

  // 2. Redactions (credential / PII blur, pixelate, solid)
  const usedRedactionIds = new Set<string>(replace ? [] : existingRedactions.map((r) => r.id));
  for (const item of plan.redactions) {
    if (item.id) usedRedactionIds.add(item.id);
  }
  const incomingRedactions: Redaction[] = [];
  const addedRedactionIds: string[] = [];
  for (const item of plan.redactions) {
    const id = item.id ?? nextUniqueId("redact-agent", usedRedactionIds);
    const range = clampTimeRange(item.srcStart, item.srcEnd, opts.sourceDurationSec);
    if (!range) {
      warnings.push(`skipped redaction "${id}": time range falls outside source duration`);
      continue;
    }
    if (range.clamped) {
      warnings.push(`clamped redaction "${id}" to source duration (${range.srcStart.toFixed(2)}-${range.srcEnd.toFixed(2)}s)`);
    }
    const rect = clampRedactionRect(item.rect);
    if (!rectsEqual(rect, item.rect)) {
      warnings.push(`clamped redaction "${id}" rect inside [0..1] bounds`);
    }
    incomingRedactions.push({
      id,
      srcStart: range.srcStart,
      srcEnd: range.srcEnd,
      rect,
      style: item.style,
      ...(item.label ? { label: item.label } : {}),
      source: "manual",
    });
    addedRedactionIds.push(id);
  }

  // 3. Built-in animated text graphics / template scenes (addedScenes)
  const usedSceneIds = new Set<string>(replace ? [] : existingScenes.map((s) => s.id));
  for (const item of plan.scenes) {
    if (item.id) usedSceneIds.add(item.id);
  }
  const incomingScenes: AddedScene[] = [];
  const addedSceneIds: string[] = [];
  for (const item of plan.scenes) {
    const id = item.id ?? nextAddedId(usedSceneIds);
    usedSceneIds.add(id);
    const range = clampTimeRange(item.srcStart, item.srcEnd, opts.sourceDurationSec);
    if (!range) {
      warnings.push(`skipped scene "${id}": time range falls outside source duration`);
      continue;
    }
    if (range.clamped) {
      warnings.push(`clamped scene "${id}" to source duration (${range.srcStart.toFixed(2)}-${range.srcEnd.toFixed(2)}s)`);
    }
    // Validate template props strictly against SCENE_REGISTRY so errors surface at plan time.
    const spec = SCENE_REGISTRY[item.component];
    const validatedProps = spec.propsSchema.parse(item.props) as Record<string, unknown>;
    incomingScenes.push({
      id,
      component: item.component,
      props: validatedProps,
      srcStart: range.srcStart,
      srcEnd: range.srcEnd,
    });
    addedSceneIds.push(id);
  }

  // 4. Custom graphics & animations (SVG, PNG, GIF, WebM/MOV/MP4)
  const usedGraphicIds = new Set<string>(replace ? [] : existingGraphics.map((g) => g.id));
  for (const item of plan.graphics) {
    if (item.id) usedGraphicIds.add(item.id);
  }
  const incomingGraphics: CustomGraphic[] = [];
  const addedGraphicIds: string[] = [];
  for (const item of plan.graphics) {
    const id = item.id ?? nextUniqueId("gfx-agent", usedGraphicIds);
    const range = clampTimeRange(item.srcStart, item.srcEnd, opts.sourceDurationSec);
    if (!range) {
      warnings.push(`skipped graphic "${id}": time range falls outside source duration`);
      continue;
    }
    if (range.clamped) {
      warnings.push(`clamped graphic "${id}" to source duration (${range.srcStart.toFixed(2)}-${range.srcEnd.toFixed(2)}s)`);
    }
    const rect = clampRedactionRect(item.rect);
    if (!rectsEqual(rect, item.rect)) {
      warnings.push(`clamped graphic "${id}" rect inside [0..1] bounds`);
    }
    incomingGraphics.push({
      id,
      filePath: item.filePath,
      srcStart: range.srcStart,
      srcEnd: range.srcEnd,
      rect,
      look: item.look,
      align: item.align,
      ...(item.label ? { label: item.label } : {}),
    });
    addedGraphicIds.push(id);
  }

  const removeFocusSet = new Set(plan.removeFocusIds);
  const removeRedactionSet = new Set(plan.removeRedactionIds);
  const removeSceneSet = new Set(plan.removeSceneIds);
  const removeGraphicSet = new Set(plan.removeGraphicIds);

  const mergedFocus = mergeById(existingFocus, incomingFocus, removeFocusSet, replace);
  mergedFocus.sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);
  warnZoomOverlaps(mergedFocus, warnings);

  const mergedRedactions = mergeById(existingRedactions, incomingRedactions, removeRedactionSet, replace);
  mergedRedactions.sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);

  const mergedScenes = mergeById(existingScenes, incomingScenes, removeSceneSet, replace);
  mergedScenes.sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);

  const mergedGraphics = mergeById(existingGraphics, incomingGraphics, removeGraphicSet, replace);
  mergedGraphics.sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);

  // 5. Cuts
  const incomingCuts: OverrideDoc["cuts"] = [];
  for (const c of plan.cuts) {
    const range = clampTimeRange(c.srcStart, c.srcEnd, opts.sourceDurationSec);
    if (!range) {
      warnings.push(`skipped cut (${c.srcStart.toFixed(2)}-${c.srcEnd.toFixed(2)}s): outside source duration`);
      continue;
    }
    incomingCuts.push({
      startSec: range.srcStart,
      endSec: range.srcEnd,
      src: { startSec: range.srcStart, endSec: range.srcEnd },
    });
  }
  const mergedCuts = replace ? incomingCuts : [...existingDoc.cuts, ...incomingCuts];

  // 6. Caption word edits & hides
  const nextCaptions = replace ? {} : { ...existingDoc.captions };
  for (const edit of plan.captionEdits) {
    nextCaptions[captionKeyFor(edit.srcStart)] = { text: edit.text, was: edit.was };
  }
  const nextCaptionWordsHidden = replace ? {} : { ...existingDoc.captionWordsHidden };
  for (const hide of plan.hideCaptionWords) {
    nextCaptionWordsHidden[captionKeyFor(hide.srcStart)] = { was: hide.was };
  }

  const hiddenScreenFocus = new Set(existingDoc.hiddenScreenFocus ?? []);
  for (const id of removeFocusSet) hiddenScreenFocus.add(id);
  for (const id of addedFocusIds) hiddenScreenFocus.delete(id);

  const hiddenRedactions = new Set(existingDoc.hiddenRedactions ?? []);
  for (const id of removeRedactionSet) hiddenRedactions.add(id);
  for (const id of addedRedactionIds) hiddenRedactions.delete(id);

  const nextTheme = plan.theme ? { ...existingDoc.theme, ...plan.theme } : existingDoc.theme;

  const nextDoc: OverrideDoc = OverrideDocSchema.parse({
    ...existingDoc,
    theme: nextTheme,
    screenFocus: mergedFocus.length > 0 ? mergedFocus : undefined,
    hiddenScreenFocus: hiddenScreenFocus.size > 0 ? [...hiddenScreenFocus] : undefined,
    redactions: mergedRedactions,
    hiddenRedactions: hiddenRedactions.size > 0 ? [...hiddenRedactions] : undefined,
    addedScenes: mergedScenes.length > 0 ? mergedScenes : undefined,
    customGraphics: mergedGraphics.length > 0 ? mergedGraphics : undefined,
    cuts: mergedCuts,
    captions: nextCaptions,
    captionWordsHidden: nextCaptionWordsHidden,
    ...(plan.captionsHidden !== undefined
      ? { captionsHidden: plan.captionsHidden ? true : undefined }
      : {}),
    ...(plan.captionTheme !== undefined ? { captionTheme: plan.captionTheme } : {}),
    ...(plan.graphicsHidden !== undefined
      ? { graphicsHidden: plan.graphicsHidden ? true : undefined }
      : {}),
    ...(plan.colorGrade !== undefined ? { colorGrade: plan.colorGrade } : {}),
    ...(plan.frameStyle !== undefined ? { frameStyle: plan.frameStyle } : {}),
  });

  return {
    doc: nextDoc,
    addedFocusIds,
    addedRedactionIds,
    addedSceneIds,
    addedGraphicIds,
    addedCutCount: incomingCuts.length,
    appliedCaptionEditCount: plan.captionEdits.length + plan.hideCaptionWords.length,
    warnings,
  };
}
