import type { FaceCrop, Layout, SceneCue } from "@clipyk/core/browser";
import {
  avoidSlicingText,
  clampGraphicRect,
  DEFAULT_FACE,
  objectPosXFor,
  objectPosYFor,
  PORTRAIT_FRAME,
  type FrameSize,
  type Rect,
  type SourceBand,
  type VideoSlotState,
} from "./stage-crop";

export * from "./stage-crop";

export interface StageSlots {
  video: VideoSlotState;
  graphic: Rect | null;
  /**
   * Vertical center (fraction of frame height) for captions. Captions are
   * NEVER hidden ("muted-viewing complete", BRAINSTORM §4.5) — each layout
   * reserves a free band clear of the graphic, the platform chrome, and the
   * un-blurred face (FINDINGS §2, §6).
   */
  captionAnchor: number;
}

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** PIP circle: Ø 0.30 of frame width, sitting in the lower third. */
const PIP_DIAMETER_W = 0.3;
const PIP_RECT: Rect = {
  x: 0.5 - PIP_DIAMETER_W / 2,
  y: 0.66,
  w: PIP_DIAMETER_W,
  h: (PIP_DIAMETER_W * 1080) / 1920,
};

interface LayoutSlotSpec {
  rect: Rect;
  cornerRadius: number;
  blurPx: number;
  dim: number;
  opacity: number;
  graphic: Rect | null;
  captionAnchor: number;
}

const PORTRAIT_SPLIT_SPEC: LayoutSlotSpec = {
  rect: { x: 0, y: 0, w: 1, h: 0.5 },
  cornerRadius: 0,
  blurPx: 0,
  dim: 0,
  opacity: 1,
  graphic: { x: 0.04, y: 0.58, w: 0.8, h: 0.2 },
  captionAnchor: 0.53,
};

const LAYOUT_SPECS: Record<Layout, (landscape: boolean) => LayoutSlotSpec> = {
  "full-bleed": (landscape) => ({
    rect: FULL,
    cornerRadius: 0,
    blurPx: 0,
    dim: 0,
    opacity: 1,
    graphic: null,
    captionAnchor: landscape ? 0.8 : 0.7,
  }),
  "lower-third": (landscape) => ({
    rect: FULL,
    cornerRadius: 0,
    blurPx: 0,
    dim: 0,
    opacity: 1,
    graphic: landscape
      ? { x: 0.05, y: 0.7, w: 0.62, h: 0.18 }
      : { x: 0.04, y: 0.56, w: 0.8, h: 0.22 },
    captionAnchor: landscape ? 0.62 : 0.49,
  }),
  "split-left": (landscape) =>
    landscape
      ? {
          rect: { x: 0, y: 0, w: 0.5, h: 1 },
          cornerRadius: 0,
          blurPx: 0,
          dim: 0,
          opacity: 1,
          graphic: { x: 0.55, y: 0.2, w: 0.4, h: 0.56 },
          captionAnchor: 0.82,
        }
      : PORTRAIT_SPLIT_SPEC,
  "split-right": (landscape) =>
    landscape
      ? {
          rect: { x: 0.5, y: 0, w: 0.5, h: 1 },
          cornerRadius: 0,
          blurPx: 0,
          dim: 0,
          opacity: 1,
          graphic: { x: 0.05, y: 0.2, w: 0.4, h: 0.56 },
          captionAnchor: 0.82,
        }
      : PORTRAIT_SPLIT_SPEC,
  "video-top": () => ({
    rect: { x: 0, y: 0, w: 1, h: 0.42 },
    cornerRadius: 0,
    blurPx: 0,
    dim: 0,
    opacity: 1,
    graphic: { x: 0.04, y: 0.54, w: 0.8, h: 0.24 },
    captionAnchor: 0.48,
  }),
  "pip-bubble": (landscape) => ({
    rect: PIP_RECT,
    cornerRadius: 1,
    blurPx: 0,
    dim: 0,
    opacity: 1,
    graphic: { x: 0.06, y: 0.14, w: 0.78, h: 0.42 },
    captionAnchor: landscape ? 0.78 : 0.61,
  }),
  "graphic-only": (landscape) => ({
    rect: PIP_RECT,
    cornerRadius: 1,
    blurPx: 0,
    dim: 0,
    opacity: 0,
    graphic: { x: 0.04, y: 0.14, w: 0.8, h: 0.54 },
    captionAnchor: landscape ? 0.8 : 0.73,
  }),
  "blurred-behind": (landscape) => ({
    rect: FULL,
    cornerRadius: 0,
    blurPx: 22,
    dim: 0.55,
    opacity: 1,
    graphic: { x: 0.07, y: 0.24, w: 0.77, h: 0.36 },
    captionAnchor: landscape ? 0.8 : 0.69,
  }),
  "graphic-top": (landscape) =>
    landscape
      ? {
          rect: { x: 0.52, y: 0, w: 0.48, h: 1 },
          cornerRadius: 0,
          blurPx: 0,
          dim: 0,
          opacity: 1,
          graphic: { x: 0.05, y: 0.06, w: 0.46, h: 0.7 },
          captionAnchor: 0.82,
        }
      : {
          rect: { x: 0, y: 0.56, w: 1, h: 0.44 },
          cornerRadius: 0,
          blurPx: 0,
          dim: 0,
          opacity: 1,
          graphic: { x: 0.04, y: 0.07, w: 0.92, h: 0.41 },
          captionAnchor: 0.53,
        },
  "speaker-card": (landscape) =>
    landscape
      ? {
          rect: { x: 0.68, y: 0.56, w: 0.28, h: 0.4 },
          cornerRadius: 0.14,
          blurPx: 0,
          dim: 0,
          opacity: 1,
          graphic: { x: 0.05, y: 0.06, w: 0.6, h: 0.7 },
          captionAnchor: 0.82,
        }
      : {
          rect: { x: 0.24, y: 0.67, w: 0.52, h: 0.31 },
          cornerRadius: 0.12,
          blurPx: 0,
          dim: 0,
          opacity: 1,
          graphic: { x: 0.04, y: 0.07, w: 0.92, h: 0.48 },
          captionAnchor: 0.61,
        },
  "behind-speaker": (landscape) => ({
    rect: FULL,
    cornerRadius: 0,
    blurPx: 0,
    dim: 0,
    opacity: 1,
    graphic: landscape
      ? { x: 0.05, y: 0.06, w: 0.9, h: 0.68 }
      : { x: 0.04, y: 0.05, w: 0.92, h: 0.5 },
    captionAnchor: landscape ? 0.81 : 0.72,
  }),
};

/**
 * The stage's slot arrangement per layout (PHASE1 §1 table, safe-area'd per
 * FINDINGS §6).
 */
export function layoutSlots(
  layout: Layout,
  face: FaceCrop = DEFAULT_FACE,
  /** Burned-in text bands visible right now — the crop must not slice them. */
  textBands: readonly SourceBand[] = [],
  frame: FrameSize = PORTRAIT_FRAME,
): StageSlots {
  const spec = LAYOUT_SPECS[layout](frame.width > frame.height);
  const objectPosY = avoidSlicingText(
    objectPosYFor(spec.rect, face, frame),
    spec.rect,
    face,
    textBands,
    frame,
  );
  const objectPosX = objectPosXFor(spec.rect, face, frame);
  return {
    video: {
      rect: spec.rect,
      cornerRadius: spec.cornerRadius,
      blurPx: spec.blurPx,
      dim: spec.dim,
      opacity: spec.opacity,
      objectPosY,
      objectPosX,
    },
    graphic: spec.graphic,
    captionAnchor: spec.captionAnchor,
  };
}

/** Where a graphic floats when its cue's layout defines no slot (R13). */
export const FULL_BLEED_GRAPHIC_SLOT: Rect = { x: 0.07, y: 0.24, w: 0.77, h: 0.36 };

/** The slot a cue's graphic actually renders in — never null. */
export function graphicSlotFor(
  cue: { layout: Layout; graphicRect?: Rect | null },
  frame: FrameSize = PORTRAIT_FRAME,
): Rect {
  if (cue.graphicRect) return clampGraphicRect(cue.graphicRect, frame);
  return layoutSlots(cue.layout, DEFAULT_FACE, [], frame).graphic ?? FULL_BLEED_GRAPHIC_SLOT;
}

/** Seconds the video slot spends morphing between layouts at a cue boundary. */
export const LAYOUT_TRANSITION_SEC = 0.35;

export function activeCueAt(cues: readonly SceneCue[], tSec: number): SceneCue | null {
  for (const cue of cues) {
    if (tSec >= cue.startSec && tSec < cue.endSec) return cue;
  }
  return null;
}

function lerp(a: number, b: number, p: number): number {
  return a + (b - a) * p;
}

function lerpRect(a: Rect, b: Rect, p: number): Rect {
  return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p) };
}

function lerpVideo(a: VideoSlotState, b: VideoSlotState, p: number): VideoSlotState {
  return {
    rect: lerpRect(a.rect, b.rect, p),
    cornerRadius: lerp(a.cornerRadius, b.cornerRadius, p),
    blurPx: lerp(a.blurPx, b.blurPx, p),
    dim: lerp(a.dim, b.dim, p),
    opacity: lerp(a.opacity, b.opacity, p),
    objectPosY: lerp(a.objectPosY, b.objectPosY, p),
    objectPosX: lerp(a.objectPosX, b.objectPosX, p),
  };
}

function easeInOut(p: number): number {
  return p * p * (3 - 2 * p);
}

function morphCues(cues: readonly SceneCue[]): readonly SceneCue[] {
  return cues.filter((c) => !(c.kind === "plain" && c.layout === "full-bleed"));
}

function cueVideoSlot(
  cue: SceneCue,
  face: FaceCrop,
  bands: readonly SourceBand[],
  frame: FrameSize,
): VideoSlotState {
  const v = layoutSlots(cue.layout, face, bands, frame).video;
  const pip = cue.layout === "pip-bubble" ? cue.pip : undefined;
  if (!pip) return v;
  const rect = {
    ...v.rect,
    x: Math.min(Math.max(pip.x ?? v.rect.x, 0), 1 - v.rect.w),
    y: Math.min(Math.max(pip.y ?? v.rect.y, 0), 1 - v.rect.h),
  };
  return { ...v, rect, cornerRadius: pip.cornerRadius ?? v.cornerRadius };
}

/**
 * The video slot's state at output time t, easing between layouts around cue
 * boundaries.
 */
export function videoSlotAt(
  allCues: readonly SceneCue[],
  tSec: number,
  face: FaceCrop = DEFAULT_FACE,
  textRegions: readonly (SourceBand & { startSec: number; endSec: number })[] = [],
  frame: FrameSize = PORTRAIT_FRAME,
): VideoSlotState {
  const cues = morphCues(allCues);
  const bands = textRegions.filter((r) => tSec >= r.startSec && tSec < r.endSec);
  const base = layoutSlots("full-bleed", face, bands, frame).video;
  const cue = activeCueAt(cues, tSec);
  if (!cue) return base;
  const target = cueVideoSlot(cue, face, bands, frame);
  const T = Math.min(LAYOUT_TRANSITION_SEC, (cue.endSec - cue.startSec) / 2);
  const sinceStart = tSec - cue.startSec;
  const untilEnd = cue.endSec - tSec;

  const prev = activeCueAt(cues, cue.startSec - 1e-3);
  const next = activeCueAt(cues, cue.endSec + 1e-3);
  const prevAdjacent = prev !== null && prev.endSec >= cue.startSec - 1e-3;
  const from = prev ? cueVideoSlot(prev, face, bands, frame) : base;
  const to = next ? cueVideoSlot(next, face, bands, frame) : base;

  if (!prevAdjacent && sinceStart < T) return lerpVideo(from, target, easeInOut(sinceStart / T));
  if (untilEnd < T) return lerpVideo(target, to, easeInOut(1 - untilEnd / T));
  return target;
}

/**
 * The CSS transform for the user's per-scene crop correction, composed with
 * the idle zoom.
 */
export function contentTransformFor(
  zoom: number,
  userScale: number,
  userDx: number,
  userDy: number,
): string | undefined {
  return (
    [
      userDx !== 0 || userDy !== 0 ? `translate(${userDx}px, ${userDy}px)` : "",
      zoom * userScale !== 1 ? `scale(${zoom * userScale})` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

/** Caption anchor at time t. */
export function captionAnchorAt(
  cues: readonly SceneCue[],
  tSec: number,
  frame: FrameSize = PORTRAIT_FRAME,
): number {
  const cue = activeCueAt(cues, tSec);
  return cue
    ? layoutSlots(cue.layout, DEFAULT_FACE, [], frame).captionAnchor
    : layoutSlots("full-bleed", DEFAULT_FACE, [], frame).captionAnchor;
}

const BACKDROP_LAYOUTS: ReadonlySet<Layout> = new Set<Layout>([
  "split-left",
  "split-right",
  "video-top",
  "pip-bubble",
  "graphic-only",
  "graphic-top",
  "speaker-card",
]);

function backdropTarget(layout: Layout): number {
  return BACKDROP_LAYOUTS.has(layout) ? 1 : 0;
}

/** Opacity of the solid stage backdrop (theme.bg) behind the demoted video slot. */
export function backdropOpacityAt(allCues: readonly SceneCue[], tSec: number): number {
  const cues = morphCues(allCues);
  const cue = activeCueAt(cues, tSec);
  if (!cue) return 0;
  const target = backdropTarget(cue.layout);
  const T = Math.min(LAYOUT_TRANSITION_SEC, (cue.endSec - cue.startSec) / 2);
  const prev = activeCueAt(cues, cue.startSec - 1e-3);
  const next = activeCueAt(cues, cue.endSec + 1e-3);
  const prevAdjacent = prev !== null && prev.endSec >= cue.startSec - 1e-3;
  const from = prev ? backdropTarget(prev.layout) : 0;
  const to = next ? backdropTarget(next.layout) : 0;
  const sinceStart = tSec - cue.startSec;
  const untilEnd = cue.endSec - tSec;
  if (!prevAdjacent && sinceStart < T) return lerp(from, target, easeInOut(sinceStart / T));
  if (untilEnd < T) return lerp(target, to, easeInOut(1 - untilEnd / T));
  return target;
}
