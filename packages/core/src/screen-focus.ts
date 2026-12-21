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
export const MIN_FOCUS_FRAGMENT_SEC = 0.25;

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
const ADJACENT_JOIN_EPS = 0.02;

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
  const overriddenIds = manualCues.length > 0 ? new Set(manualCues.map((c) => c.id)) : null;
  const visibleAuto = autoCues.filter((c) => !hidden?.has(c.id) && !overriddenIds?.has(c.id));
  const visibleManual = hidden ? manualCues.filter((c) => !hidden.has(c.id)) : [...manualCues];
  return [...visibleAuto, ...visibleManual];
}

/**
 * When a single cue straddles a removed pause in TimeMap, its kept halves
 * become adjacent on the output timeline. Merge them back into one continuous
 * cue so FFmpeg doesn't bounce zoom down to 1.0x and back up at the join.
 */
function mergeAdjacentSameIdCues(cues: ResolvedScreenFocus[]): ResolvedScreenFocus[] {
  if (cues.length <= 1) return cues;
  const out: ResolvedScreenFocus[] = [];
  for (const cur of cues) {
    let match: ResolvedScreenFocus | undefined;
    for (let i = out.length - 1; i >= 0; i--) {
      const prev = out[i]!;
      if (prev.id === cur.id && cur.outStart - prev.outEnd <= ADJACENT_JOIN_EPS) {
        match = prev;
        break;
      }
    }
    if (match) {
      match.outEnd = Math.max(match.outEnd, cur.outEnd);
    } else {
      out.push({ ...cur });
    }
  }
  return out;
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
    // Trim previous zoom so the new cue takes over cleanly if previous still has >=0.25s.
    if (cue.outStart - prev.outStart >= MIN_FOCUS_FRAGMENT_SEC) {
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
  const merged = mergeAdjacentSameIdCues(out).filter(
    (c) => c.outEnd - c.outStart >= MIN_FOCUS_FRAGMENT_SEC,
  );
  return sanitizeZoomOverlaps(merged);
}

/**
 * Subtract full-screen blocked intervals (such as graphic-only or pip-bubble
 * AI scene cards) from resolved screen-focus cues so highlights and zooms
 * never run invisibly behind a scene card or flash tiny slivers at card edges.
 */
interface TimeSlice {
  start: number;
  end: number;
}

function subtractOneWindow(slices: readonly TimeSlice[], blk: TimeSlice): TimeSlice[] {
  const next: TimeSlice[] = [];
  for (const s of slices) {
    if (blk.end <= s.start + OVERLAP_EPS || blk.start >= s.end - OVERLAP_EPS) {
      next.push(s);
      continue;
    }
    if (blk.start > s.start + OVERLAP_EPS) next.push({ start: s.start, end: blk.start });
    if (blk.end < s.end - OVERLAP_EPS) next.push({ start: blk.end, end: s.end });
  }
  return next;
}

function subtractAllWindows(
  cue: ResolvedScreenFocus,
  blocked: readonly TimeSlice[],
): ResolvedScreenFocus[] {
  let slices: TimeSlice[] = [{ start: cue.outStart, end: cue.outEnd }];
  for (const blk of blocked) {
    slices = subtractOneWindow(slices, blk);
    if (slices.length === 0) return [];
  }
  return slices
    .filter((s) => s.end - s.start >= MIN_FOCUS_FRAGMENT_SEC)
    .map((s) => ({ ...cue, outStart: s.start, outEnd: s.end }));
}

export function excludeScreenFocusFromWindows(
  cues: readonly ResolvedScreenFocus[],
  blockedWindows: readonly TimeSlice[],
): ResolvedScreenFocus[] {
  if (cues.length === 0 || blockedWindows.length === 0) return [...cues];
  const validBlocked = blockedWindows
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start)
    .toSorted((a, b) => a.start - b.start || a.end - b.end);
  if (validBlocked.length === 0) return [...cues];
  return cues.flatMap((cue) => subtractAllWindows(cue, validBlocked));
}

/**
 * Clamp `zoomScale` so the highlighted rect fits inside the zoomed viewport
 * with margin (shared by FFmpeg render and browser/Remotion preview).
 */
export function clampScreenFocusZoomScale(
  zoomScale: number,
  rect: { w: number; h: number },
): number {
  const maxSpan = Math.min(1, Math.max(rect.w, rect.h) + 0.04);
  if (!(maxSpan > 0)) return zoomScale;
  const maxSafe = Math.max(1, 1 / maxSpan);
  return Math.min(zoomScale, maxSafe);
}
