import { z } from "zod/v4";

export const ZoomSpeedSchema = z.enum(["slow", "mellow", "quick", "rapid"]);
export type ZoomSpeed = z.infer<typeof ZoomSpeedSchema>;

export const ZoomEasingSchema = z.enum([
  "smooth",
  "balanced",
  "dynamic",
  "gentle-spring",
  "bouncy-spring",
]);
export type ZoomEasing = z.infer<typeof ZoomEasingSchema>;

export const ZOOM_SPEED_LABELS: Record<ZoomSpeed, string> = {
  slow: "Slow",
  mellow: "Mellow",
  quick: "Quick",
  rapid: "Rapid",
};

export const ZOOM_EASING_LABELS: Record<ZoomEasing, string> = {
  smooth: "Smooth",
  balanced: "Balanced",
  dynamic: "Dynamic",
  "gentle-spring": "Gentle Spring",
  "bouncy-spring": "Bouncy Spring",
};

export const ZOOM_SPEED_RAMP_SEC: Record<ZoomSpeed, number> = {
  slow: 0.8,
  mellow: 0.45,
  quick: 0.24,
  rapid: 0.12,
};

export const ZOOM_REGION_DEFAULTS = {
  scale: 1.5,
  speed: "mellow" as ZoomSpeed,
  easing: "balanced" as ZoomEasing,
  x: 0.5,
  y: 0.5,
};

export const zoomRegionStyleFields = {
  /** Normalized focal point X (0..1, default 0.5). */
  x: z.number().finite().min(0).max(1).default(0.5),
  /** Normalized focal point Y (0..1, default 0.5). */
  y: z.number().finite().min(0).max(1).default(0.5),
  /** Target zoom factor (1.0..3.0, default 1.5). */
  scale: z.number().finite().min(1).max(3).default(1.5),
  speed: ZoomSpeedSchema.default("mellow"),
  easing: ZoomEasingSchema.default("balanced"),
};

export const ZoomRegionSchema = z.object({
  id: z.string().min(1),
  startSec: z.number().finite().nonnegative(),
  endSec: z.number().finite().positive(),
  ...zoomRegionStyleFields,
  auto: z.boolean().optional(),
});
export type ZoomRegion = z.infer<typeof ZoomRegionSchema>;

export interface ZoomRegionTransform {
  scale: number;
  originX: number;
  originY: number;
  activeId?: string;
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function springCurve(p: number, damping: number, freq: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const decay = Math.exp(-damping * p);
  return 1 - decay * Math.cos(freq * Math.PI * p);
}

export function easeZoomProgress(rawP: number, easing: ZoomEasing): number {
  const p = clamp01(rawP);
  switch (easing) {
    case "smooth":
      // Quintic smoothstep
      return p * p * p * (p * (p * 6 - 15) + 10);
    case "balanced":
      // Cosine ease-in-out
      return 0.5 - 0.5 * Math.cos(Math.PI * p);
    case "dynamic":
      // Fast exponential ease-out
      return p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
    case "gentle-spring":
      return Math.max(0, springCurve(p, 5.2, 1.35));
    case "bouncy-spring":
      return Math.max(0, springCurve(p, 3.6, 2.35));
    default: {
      const exhaustive: never = easing;
      return exhaustive;
    }
  }
}

export function zoomRegionTransformAt(
  regions: readonly ZoomRegion[] | undefined,
  tSec: number,
): ZoomRegionTransform {
  if (!regions || regions.length === 0) {
    return { scale: 1, originX: 0.5, originY: 0.5 };
  }
  for (const r of regions) {
    if (tSec < r.startSec || tSec > r.endSec) continue;
    const dur = r.endSec - r.startSec;
    if (dur <= 1e-6) continue;
    const ramp = Math.min(ZOOM_SPEED_RAMP_SEC[r.speed] ?? 0.45, dur * 0.42);
    let factor = 1;
    if (tSec - r.startSec < ramp) {
      factor = easeZoomProgress((tSec - r.startSec) / ramp, r.easing);
    } else if (r.endSec - tSec < ramp) {
      factor = easeZoomProgress((r.endSec - tSec) / ramp, r.easing);
    }
    const scale = 1 + (r.scale - 1) * factor;
    return {
      scale: Math.max(1, scale),
      originX: clamp01(r.x),
      originY: clamp01(r.y),
      activeId: r.id,
    };
  }
  return { scale: 1, originX: 0.5, originY: 0.5 };
}

export function generateAutoZoomRegions(
  cues: readonly { id: string; startSec: number; endSec: number; component?: string }[],
  durationSec: number,
): ZoomRegion[] {
  if (durationSec <= 0) return [];
  const out: ZoomRegion[] = [];
  const candidates = cues.filter(
    (c) =>
      c.endSec > c.startSec + 0.8 &&
      (c.component === "CodeCard" ||
        c.component === "TerminalMock" ||
        c.component === "AnnotationSpotlight" ||
        c.component === "KeyShortcut" ||
        c.component === "ScreenshotFrame"),
  );
  const sourceList = candidates.length > 0 ? candidates : cues.slice(0, 3);
  let lastEnd = -1;
  for (const cue of sourceList) {
    const startSec = Math.max(0, Math.round(cue.startSec * 100) / 100);
    const endSec = Math.min(
      durationSec,
      Math.round(Math.min(cue.endSec, startSec + 3.0) * 100) / 100,
    );
    if (endSec - startSec < 0.8 || startSec < lastEnd + 0.5) continue;
    out.push({
      id: `auto-zoom-${out.length + 1}`,
      startSec,
      endSec,
      x: 0.5,
      y: 0.48,
      scale: ZOOM_REGION_DEFAULTS.scale,
      speed: ZOOM_REGION_DEFAULTS.speed,
      easing: ZOOM_REGION_DEFAULTS.easing,
      auto: true,
    });
    lastEnd = endSec;
  }
  if (out.length === 0 && durationSec >= 2) {
    const startSec = Math.min(1, durationSec * 0.2);
    const endSec = Math.min(durationSec, startSec + 2.5);
    out.push({
      id: "auto-zoom-1",
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
      x: 0.5,
      y: 0.5,
      scale: ZOOM_REGION_DEFAULTS.scale,
      speed: ZOOM_REGION_DEFAULTS.speed,
      easing: ZOOM_REGION_DEFAULTS.easing,
      auto: true,
    });
  }
  return out;
}
