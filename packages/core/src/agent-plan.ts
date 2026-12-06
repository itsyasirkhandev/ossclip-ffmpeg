import { z } from "zod/v4";
import { CaptionThemeIdSchema } from "./captions";
import { OverrideDocSchema, type OverrideDoc } from "./overrides-doc-schema";
import {
  clampRedactionRect,
  RedactionRectSchema,
  RedactionStyleSchema,
  type Redaction,
  type RedactionRect,
} from "./redactions-schema";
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

export const AgentCutInputSchema = z
  .object({
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
  })
  .refine((c) => c.srcEnd > c.srcStart, {
    message: "cut srcEnd must be greater than srcStart",
  });

export type AgentCutInput = z.infer<typeof AgentCutInputSchema>;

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
  cuts: z.array(AgentCutInputSchema).default([]),
  removeFocusIds: z.array(z.string().min(1)).default([]),
  removeRedactionIds: z.array(z.string().min(1)).default([]),
  captionsHidden: z.boolean().optional(),
  captionTheme: CaptionThemeIdSchema.optional(),
  graphicsHidden: z.boolean().optional(),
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
  addedCutCount: number;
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

  const removeFocusSet = new Set(plan.removeFocusIds);
  const removeRedactionSet = new Set(plan.removeRedactionIds);

  const mergedFocus = mergeById(existingFocus, incomingFocus, removeFocusSet, replace);
  mergedFocus.sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);
  warnZoomOverlaps(mergedFocus, warnings);

  const mergedRedactions = mergeById(existingRedactions, incomingRedactions, removeRedactionSet, replace);
  mergedRedactions.sort((a, b) => a.srcStart - b.srcStart || a.srcEnd - b.srcEnd);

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

  const hiddenScreenFocus = new Set(existingDoc.hiddenScreenFocus ?? []);
  for (const id of removeFocusSet) hiddenScreenFocus.add(id);
  for (const id of addedFocusIds) hiddenScreenFocus.delete(id);

  const hiddenRedactions = new Set(existingDoc.hiddenRedactions ?? []);
  for (const id of removeRedactionSet) hiddenRedactions.add(id);
  for (const id of addedRedactionIds) hiddenRedactions.delete(id);

  const nextDoc: OverrideDoc = OverrideDocSchema.parse({
    ...existingDoc,
    screenFocus: mergedFocus.length > 0 ? mergedFocus : undefined,
    hiddenScreenFocus: hiddenScreenFocus.size > 0 ? [...hiddenScreenFocus] : undefined,
    redactions: mergedRedactions,
    hiddenRedactions: hiddenRedactions.size > 0 ? [...hiddenRedactions] : undefined,
    cuts: mergedCuts,
    ...(plan.captionsHidden !== undefined
      ? { captionsHidden: plan.captionsHidden ? true : undefined }
      : {}),
    ...(plan.captionTheme !== undefined ? { captionTheme: plan.captionTheme } : {}),
    ...(plan.graphicsHidden !== undefined
      ? { graphicsHidden: plan.graphicsHidden ? true : undefined }
      : {}),
  });

  return {
    doc: nextDoc,
    addedFocusIds,
    addedRedactionIds,
    addedCutCount: incomingCuts.length,
    warnings,
  };
}
