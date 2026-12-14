import { z } from "zod/v4";
import { clampRedactionRect, RedactionRectSchema, type RedactionRect } from "./redactions-schema";
import type { TimeMap } from "./timemap";
import { ZoomEasingSchema, type ZoomEasing } from "./zoom-regions";

/**
 * Screen-recording focus cues: region-targeted zoom and visual highlights
 * (spotlight dim-outside or accent callout box), anchored in SOURCE seconds
 * and resolved onto OUTPUT seconds through the shared TimeMap.
 *
 * Browser-safe (zod + pure math, no node built-ins) so the producer, editor,
 * and FFmpeg renderer all share one contract.
 */

export const SCREEN_FOCUS_KINDS = ["zoom", "highlight", "zoom+highlight"] as const;
export const ScreenFocusKindSchema = z.enum(SCREEN_FOCUS_KINDS);
export type ScreenFocusKind = z.infer<typeof ScreenFocusKindSchema>;

export const HIGHLIGHT_STYLES = ["spotlight", "box"] as const;
export const HighlightStyleSchema = z.enum(HIGHLIGHT_STYLES);
export type HighlightStyle = z.infer<typeof HighlightStyleSchema>;

export const ScreenFocusSourceSchema = z.enum(["auto", "manual"]);
export type ScreenFocusSource = z.infer<typeof ScreenFocusSourceSchema>;

export const DEFAULT_SCREEN_ZOOM_SCALE = 1.6;
export const DEFAULT_SCREEN_EASE_SEC = 0.35;
export const DEFAULT_HIGHLIGHT_COLOR = "#FACC15";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export const ScreenFocusCueSchema = z
  .object({
    id: z.string().min(1),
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
    easing: ZoomEasingSchema.optional(),
    reason: z.string().max(160).optional(),
    source: ScreenFocusSourceSchema.optional(),
  })
  .refine((c) => c.srcEnd > c.srcStart, {
    message: "srcEnd must be greater than srcStart",
  });

export type ScreenFocusCue = z.infer<typeof ScreenFocusCueSchema>;
export type ScreenFocusCueInput = z.input<typeof ScreenFocusCueSchema>;

export interface ResolvedScreenFocus {
  id: string;
  outStart: number;
  outEnd: number;
  rect: RedactionRect;
  kind: ScreenFocusKind;
  zoomScale: number;
  highlightStyle: HighlightStyle;
  color: string;
  easeSec: number;
  easing?: ZoomEasing;
  reason?: string;
}

const OVERLAP_EPS = 1e-9;

export function hasZoom(kind: ScreenFocusKind): boolean {
  return kind === "zoom" || kind === "zoom+highlight";
}

export function hasHighlight(kind: ScreenFocusKind): boolean {
  return kind === "highlight" || kind === "zoom+highlight";
}

export function mergeScreenFocus(
  autoCues: readonly ScreenFocusCue[],
  manualCues: readonly ScreenFocusCue[],
  hiddenIds: readonly string[] = [],
): ScreenFocusCue[] {
  const hidden = hiddenIds.length > 0 ? new Set(hiddenIds) : null;
  const overriddenIds =
    manualCues.length > 0 ? new Set(manualCues.map((c) => c.id)) : null;
  const visibleAuto = autoCues.filter(
    (c) => !hidden?.has(c.id) && !overriddenIds?.has(c.id),
  );
  const visibleManual = hidden
    ? manualCues.filter((c) => !hidden.has(c.id))
    : [...manualCues];
  return [...visibleAuto, ...visibleManual];
}

/**
 * Prevent overlapping zoom cues on the output timeline: if a later zoom starts
 * before the previous zoom finishes, trim the previous zoom's end or downgrade
 * an engulfed zoom+highlight to highlight-only so FFmpeg's single zoom scale
 * pass never double-multiplies scale factors.
 */
function sanitizeZoomOverlaps(cues: ResolvedScreenFocus[]): ResolvedScreenFocus[] {
  const out: ResolvedScreenFocus[] = [];
  let lastZoomIdx = -1;

  for (const cue of cues) {
    if (!hasZoom(cue.kind)) {
      out.push(cue);
      continue;
    }
    if (lastZoomIdx === -1) {
      lastZoomIdx = out.length;
      out.push(cue);
      continue;
    }
    const prev = out[lastZoomIdx]!;
    if (cue.outStart >= prev.outEnd - OVERLAP_EPS) {
      lastZoomIdx = out.length;
      out.push(cue);
      continue;
    }
    // Trim previous zoom so the new cue takes over cleanly if previous still has >0.25s.
    if (cue.outStart - prev.outStart >= 0.25) {
      out[lastZoomIdx] = { ...prev, outEnd: cue.outStart };
      lastZoomIdx = out.length;
      out.push(cue);
      continue;
    }
    // Otherwise drop zoom from the colliding cue (preserving its highlight if present).
    if (hasHighlight(cue.kind)) {
      out.push({ ...cue, kind: "highlight", zoomScale: 1 });
    }
  }
  return out;
}

function normalizeFocusCue(raw: ScreenFocusCue | ScreenFocusCueInput) {
  const {
    kind = "zoom+highlight",
    zoomScale: rawScale = DEFAULT_SCREEN_ZOOM_SCALE,
    highlightStyle = "spotlight",
    color: rawColor,
    easeSec: rawEase = DEFAULT_SCREEN_EASE_SEC,
    easing = "balanced",
  } = raw;
  return {
    id: raw.id,
    rect: clampRedactionRect(raw.rect),
    kind,
    zoomScale: hasZoom(kind) ? Math.max(1, Math.min(3, rawScale)) : 1,
    highlightStyle,
    color: rawColor && HEX_COLOR_RE.test(rawColor) ? rawColor : DEFAULT_HIGHLIGHT_COLOR,
    easeSec: Math.max(0, Math.min(1.5, rawEase)),
    easing,
    ...(raw.reason ? { reason: raw.reason } : {}),
  };
}

export function resolveScreenFocus(
  cues: readonly (ScreenFocusCue | ScreenFocusCueInput)[],
  timeMap: TimeMap,
): ResolvedScreenFocus[] {
  const out: ResolvedScreenFocus[] = [];
  for (const raw of cues) {
    if (!(raw.srcEnd > raw.srcStart)) continue;
    const base = normalizeFocusCue(raw);
    for (const sp of timeMap.spans) {
      const overlapStart = Math.max(raw.srcStart, sp.srcIn);
      const overlapEnd = Math.min(raw.srcEnd, sp.srcOut);
      if (overlapEnd - overlapStart <= OVERLAP_EPS) continue;
      out.push({
        ...base,
        outStart: sp.outIn + (overlapStart - sp.srcIn),
        outEnd: sp.outIn + (overlapEnd - sp.srcIn),
      });
    }
  }
  out.sort((a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd);
  return sanitizeZoomOverlaps(out);
}
