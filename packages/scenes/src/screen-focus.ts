import type { CSSProperties } from "react";
import { z } from "zod/v4";
import {
  HighlightStyleSchema,
  RedactionRectSchema,
  ScreenFocusKindSchema,
  ZoomEasingSchema,
  easeZoomProgress,
  hasHighlight,
  hasZoom,
  type ResolvedScreenFocus,
} from "@clipyk/core/browser";

/**
 * Pure Remotion/web-preview helpers for screen-recording focus zooms and
 * spotlight/box highlights (`--screen-plan` / `renderProps.screenFocus`).
 *
 * Mirrors `packages/renderer/src/ffmpeg-screen-focus.ts` so browser preview
 * and native FFmpeg output agree on timing, easing, clamped zoom scale,
 * clamped crop translation, spotlight dim, and accent border geometry.
 */

const resolvedScreenFocusSchema = z
  .object({
    id: z.string().min(1),
    outStart: z.number().finite().nonnegative(),
    outEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    kind: ScreenFocusKindSchema,
    zoomScale: z.number().finite().min(1).max(3),
    highlightStyle: HighlightStyleSchema,
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    easeSec: z.number().finite().min(0).max(1.5),
    easing: ZoomEasingSchema.optional(),
    reason: z.string().optional(),
  })
  .refine((c) => c.outEnd > c.outStart);

/**
 * Gate raw `screenFocus` JSON from `render-props.json` per entry (parse, never
 * coerce). Absent/non-array values yield `[]`, and malformed entries are
 * dropped instead of passing NaN coordinates or inverted windows to CSS.
 */
export function screenFocusPropsFor(value: unknown): ResolvedScreenFocus[] {
  if (!Array.isArray(value)) return [];
  const out: ResolvedScreenFocus[] = [];
  for (const entry of value) {
    const parsed = resolvedScreenFocusSchema.safeParse(entry);
    if (parsed.success) {
      out.push(parsed.data);
    }
  }
  return out;
}

/**
 * Clamp `zoomScale` so the highlighted rect fits inside the zoomed viewport
 * with margin (exact parity with `ffmpeg-screen-focus.ts`).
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

/**
 * Active screen-focus cues at output time `tSec` (inclusive `[outStart, outEnd]`,
 * matching FFmpeg's `between(t, outStart, outEnd)`).
 */
export function activeScreenFocusAt(
  cues: readonly ResolvedScreenFocus[],
  tSec: number,
): ResolvedScreenFocus[] {
  if (!Number.isFinite(tSec)) return [];
  return cues.filter((c) => tSec >= c.outStart && tSec <= c.outEnd);
}

function zoomRampAt(cue: ResolvedScreenFocus, tSec: number): number {
  if (tSec < cue.outStart || tSec > cue.outEnd) return 0;
  const duration = cue.outEnd - cue.outStart;
  const ease = Math.min(cue.easeSec, duration * 0.45);
  if (ease <= 0.01) return 1;
  const easing = cue.easing ?? "balanced";
  if (tSec - cue.outStart < ease) {
    return easeZoomProgress((tSec - cue.outStart) / ease, easing);
  }
  if (cue.outEnd - tSec < ease) {
    return easeZoomProgress((cue.outEnd - tSec) / ease, easing);
  }
  return 1;
}

export interface ScreenFocusZoomTransform {
  scale: number;
  translateXPct: number;
  translateYPct: number;
}

/**
 * Compute the eased zoom scale and clamped translation percentages at `tSec`,
 * matching FFmpeg's `scale` + clamped `crop` filter in `ffmpeg-screen-focus.ts`.
 * Apply with `transformOrigin: "0 0"` and `transform: translate(X%, Y%) scale(S)`.
 */
export function screenFocusZoomAt(
  cues: readonly ResolvedScreenFocus[],
  tSec: number,
): ScreenFocusZoomTransform {
  if (!Number.isFinite(tSec) || cues.length === 0) {
    return { scale: 1, translateXPct: 0, translateYPct: 0 };
  }
  let scale = 1;
  let cx = 0.5;
  let cy = 0.5;
  for (const cue of cues) {
    if (!hasZoom(cue.kind) || cue.zoomScale <= 1.001) continue;
    if (tSec < cue.outStart || tSec > cue.outEnd) continue;
    const safeScale = clampScreenFocusZoomScale(cue.zoomScale, cue.rect);
    const ramp = zoomRampAt(cue, tSec);
    scale += (safeScale - 1) * ramp;
    const targetCx = Math.min(1, Math.max(0, cue.rect.x + cue.rect.w / 2));
    const targetCy = Math.min(1, Math.max(0, cue.rect.y + cue.rect.h / 2));
    cx += targetCx - 0.5;
    cy += targetCy - 0.5;
  }
  if (scale <= 1.0001) {
    return { scale: 1, translateXPct: 0, translateYPct: 0 };
  }
  const cropX = Math.min(scale - 1, Math.max(0, scale * cx - 0.5));
  const cropY = Math.min(scale - 1, Math.max(0, scale * cy - 0.5));
  return {
    scale,
    translateXPct: -cropX * 100,
    translateYPct: -cropY * 100,
  };
}

/**
 * Spotlight dim backdrop rects (4 strips surrounding `cue.rect`) matching
 * `appendHighlightCue` in `ffmpeg-screen-focus.ts` (`black@0.48`).
 */
export function screenFocusSpotlightStyles(cue: ResolvedScreenFocus): CSSProperties[] {
  if (!hasHighlight(cue.kind) || cue.highlightStyle !== "spotlight") return [];
  const x = Math.min(1, Math.max(0, cue.rect.x));
  const y = Math.min(1, Math.max(0, cue.rect.y));
  const w = Math.min(1 - x, Math.max(0.0001, cue.rect.w));
  const h = Math.min(1 - y, Math.max(0.0001, cue.rect.h));
  const right = Math.min(1, x + w);
  const bottom = Math.min(1, y + h);
  const base: CSSProperties = {
    position: "absolute",
    backgroundColor: "rgba(0, 0, 0, 0.48)",
    pointerEvents: "none",
  };
  const boxes: CSSProperties[] = [];
  if (y > 0.001) {
    boxes.push({ ...base, left: "0%", top: "0%", width: "100%", height: `${y * 100}%` });
  }
  if (bottom < 0.999) {
    boxes.push({
      ...base,
      left: "0%",
      top: `${bottom * 100}%`,
      width: "100%",
      height: `${Math.max(0, 1 - bottom) * 100}%`,
    });
  }
  if (x > 0.001) {
    boxes.push({
      ...base,
      left: "0%",
      top: `${y * 100}%`,
      width: `${x * 100}%`,
      height: `${h * 100}%`,
    });
  }
  if (right < 0.999) {
    boxes.push({
      ...base,
      left: `${right * 100}%`,
      top: `${y * 100}%`,
      width: `${Math.max(0, 1 - right) * 100}%`,
      height: `${h * 100}%`,
    });
  }
  return boxes;
}

/**
 * Accent border box CSS for a highlighted `screenFocus` cue (normalized `0..1`
 * source-frame coordinates, `pointerEvents: "none"`).
 */
export function screenFocusBorderStyle(cue: ResolvedScreenFocus): CSSProperties | null {
  if (!hasHighlight(cue.kind)) return null;
  const x = Math.min(1, Math.max(0, cue.rect.x));
  const y = Math.min(1, Math.max(0, cue.rect.y));
  const w = Math.min(1 - x, Math.max(0.0001, cue.rect.w));
  const h = Math.min(1 - y, Math.max(0.0001, cue.rect.h));
  const color = /^#[0-9A-Fa-f]{6}$/.test(cue.color) ? cue.color : "#FACC15";
  return {
    position: "absolute",
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${w * 100}%`,
    height: `${h * 100}%`,
    border: `3px solid ${color}`,
    opacity: 0.95,
    boxSizing: "border-box",
    pointerEvents: "none",
  };
}
