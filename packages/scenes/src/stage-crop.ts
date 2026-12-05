import { ZOOM_MAX_SCALE, type FaceCrop } from "@ossclip/core/browser";

/** Fractions of the 1080×1920 frame. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VideoSlotState {
  rect: Rect;
  /** 0..1 — fraction of the slot's shorter edge (1 = circle on a square slot). */
  cornerRadius: number;
  blurPx: number;
  /** 0..1 black overlay on top of the video. */
  dim: number;
  opacity: number;
  /**
   * Vertical crop bias for object-position (0 = show the top of the source,
   * 0.5 = center). Slots shorter than the portrait source slice through it
   * and can decapitate the speaker — derived from the measured face so the
   * whole head, chin included, lands in the band (FINDINGS §11/§13).
   */
  objectPosY: number;
  /**
   * Horizontal crop bias, same convention. Only moves off 0.5 when the source
   * is wider than the slot — a landscape take in a vertical slot loses most of
   * its width, and centring it can crop the speaker out (0.5 = center).
   */
  objectPosX: number;
}

/** Output frame pixels. Every rect on the stage is a FRACTION of this, so the
 * only thing the frame changes is pixel-ratio math: how much of the source a
 * slot displays, and therefore where the crop has to sit. */
export interface FrameSize {
  width: number;
  height: number;
}

/** The vertical frame ossclip was built for, and its landscape sibling (R15). */
export const PORTRAIT_FRAME: FrameSize = { width: 1080, height: 1920 };
export const LANDSCAPE_FRAME: FrameSize = { width: 1920, height: 1080 };

/**
 * Assumed face when none was measured (screen recording, detector miss):
 * an arm's-length selfie puts the face center ~38% down the frame, with the
 * detector's box about a fifth of the frame height. A guess either way lands
 * closer than the old per-layout constants — 0.12 traded the cut forehead for
 * a cut mouth (FINDINGS §13).
 */
export const DEFAULT_FACE: FaceCrop & { sizeFrac: number } = {
  centerYFrac: 0.38,
  sizeFrac: 0.22,
};

/**
 * How far a head extends ABOVE the detector's box, as a multiple of that
 * box's height. pico bounds the face — eyes, nose, mouth — and excludes hair
 * and skull, so centring the box seats the head too low and the crown is cut
 * mid-forehead (FINDINGS §19).
 */
export const HEAD_ABOVE_FACE = 0.35;

/** Preferred position of the head's centre within the slot. */
const HEAD_ANCHOR_IN_SLOT = 0.45;

/**
 * Clearance kept above the crown and below the chin, as fractions of slot
 * height. Floored by what the §15 zoom eats: it scales slot content by up to
 * ZOOM_MAX_SCALE about `50% 40%`, so at peak zoom the band loses
 * `0.4·(1−1/s)` off the top and `0.6·(1−1/s)` off the bottom.
 */
const ZOOM_BITE = 1 - 1 / ZOOM_MAX_SCALE;
export const HEAD_TOP_MARGIN = 0.4 * ZOOM_BITE;
export const CHIN_BOTTOM_MARGIN = 0.6 * ZOOM_BITE;

/**
 * Displayed height of the source inside a slot under `object-fit: cover`.
 */
function displayedHeight(
  rect: Rect,
  face: FaceCrop,
  frame: FrameSize = PORTRAIT_FRAME,
): number {
  const slotW = rect.w * frame.width;
  const slotH = rect.h * frame.height;
  return Math.max(slotH, slotW / (face.sourceAspect ?? frame.width / frame.height));
}

/**
 * Whether a slot can hold this whole head — box, margins and all — and
 * whether the crown was in the source to begin with.
 */
export function headFitsSlot(
  rect: Rect,
  face: FaceCrop,
  frame: FrameSize = PORTRAIT_FRAME,
): boolean {
  const slotH = rect.h * frame.height;
  const displayedH = displayedHeight(rect, face, frame);
  const size = face.sizeFrac ?? DEFAULT_FACE.sizeFrac;
  const crownFrac = face.centerYFrac - size / 2 - HEAD_ABOVE_FACE * size;
  const needed =
    (1 + HEAD_ABOVE_FACE) * size * displayedH + (HEAD_TOP_MARGIN + CHIN_BOTTOM_MARGIN) * slotH;
  return crownFrac >= 0 && needed <= slotH;
}

/**
 * Vertical object-position for a slot: where to window the source so the
 * speaker's whole head lands in the band.
 */
export function objectPosYFor(
  rect: Rect,
  face: FaceCrop,
  frame: FrameSize = PORTRAIT_FRAME,
): number {
  if (face.subject === "screen") return 0.5;
  const slotH = rect.h * frame.height;
  const displayedH = displayedHeight(rect, face, frame);
  const overflow = displayedH - slotH;
  if (overflow <= 1) return 0.5;

  const size = face.sizeFrac ?? DEFAULT_FACE.sizeFrac;
  const crown = (face.centerYFrac - size / 2 - HEAD_ABOVE_FACE * size) * displayedH;
  const chin = (face.centerYFrac + size / 2) * displayedH;

  const preferred = (crown + chin) / 2 - HEAD_ANCHOR_IN_SLOT * slotH;
  const crownVisible = crown - HEAD_TOP_MARGIN * slotH;
  const chinVisible = chin + CHIN_BOTTOM_MARGIN * slotH - slotH;
  const offset =
    chinVisible <= crownVisible
      ? Math.min(Math.max(preferred, chinVisible), crownVisible)
      : chinVisible;

  return Math.min(1, Math.max(0, offset / overflow));
}

/** A band of the SOURCE frame, as fractions of source height. */
export interface SourceBand {
  y: number;
  h: number;
}

function bandSlicesWindow(band: SourceBand, top: number, winH: number): boolean {
  const bTop = band.y;
  const bBot = band.y + band.h;
  const bottom = top + winH;
  return (bTop < top && top < bBot) || (bTop < bottom && bottom < bBot);
}

function candidateTopsForBand(
  sliced: SourceBand,
  top: number,
  winH: number,
  travel: number,
): number[] {
  const candidates: number[] = [];
  const excludeBelow = sliced.y + sliced.h;
  if (excludeBelow <= travel) candidates.push(excludeBelow);
  const excludeAbove = sliced.y - winH;
  if (excludeAbove >= 0) candidates.push(excludeAbove);
  if (sliced.h <= winH) {
    const lo = Math.max(0, sliced.y + sliced.h - winH);
    const hi = Math.min(travel, sliced.y);
    if (lo <= hi) candidates.push(Math.min(Math.max(top, lo), hi));
  }
  return candidates;
}

/**
 * Nudge a crop so its window never cuts through burned-in text (FINDINGS §36).
 */
export function avoidSlicingText(
  posY: number,
  rect: Rect,
  face: FaceCrop,
  bands: readonly SourceBand[],
  frame: FrameSize = PORTRAIT_FRAME,
): number {
  if (bands.length === 0) return posY;
  const slotH = rect.h * frame.height;
  const displayedH = displayedHeight(rect, face, frame);
  if (displayedH - slotH <= 1) return posY;

  const winH = slotH / displayedH;
  const travel = 1 - winH;
  if (travel <= 0) return posY;

  const chin = face.centerYFrac + (face.sizeFrac ?? DEFAULT_FACE.sizeFrac) / 2;
  let top = posY * travel;
  for (let pass = 0; pass < bands.length + 1; pass++) {
    const sliced = bands.find((b) => bandSlicesWindow(b, top, winH));
    if (!sliced) break;
    const viable = candidateTopsForBand(sliced, top, winH, travel).filter((c) => c + winH >= chin);
    if (viable.length === 0) return posY;
    top = viable.reduce((best, c) => (Math.abs(c - top) < Math.abs(best - top) ? c : best));
  }
  return Math.min(1, Math.max(0, top / travel));
}

/**
 * Horizontal object-position: keep the speaker in frame when the source is
 * wider than the slot.
 */
export function objectPosXFor(
  rect: Rect,
  face: FaceCrop,
  frame: FrameSize = PORTRAIT_FRAME,
): number {
  if (face.subject === "screen") return 0.5;
  const slotW = rect.w * frame.width;
  const slotH = rect.h * frame.height;
  const displayedW = Math.max(slotW, slotH * (face.sourceAspect ?? frame.width / frame.height));
  const overflow = displayedW - slotW;
  if (overflow <= 1 || face.centerXFrac === undefined) return 0.5;
  const offset = face.centerXFrac * displayedW - slotW / 2;
  return Math.min(1, Math.max(0, offset / overflow));
}

/** Platform chrome insets — the union of Reels/TikTok/Shorts UI overlays. */
export const SAFE_AREA = { top: 0.12, bottom: 0.22, right: 0.16, left: 0.04 };

/** Landscape has no platform chrome to dodge (R15). */
export const LANDSCAPE_SAFE_AREA = { top: 0.06, bottom: 0.12, right: 0.05, left: 0.05 };

/** Which chrome insets apply to a frame — decided by its shape, not a flag. */
export function safeAreaFor(frame: FrameSize = PORTRAIT_FRAME): typeof SAFE_AREA {
  return frame.width > frame.height ? LANDSCAPE_SAFE_AREA : SAFE_AREA;
}

/** The textual-safe rect for a given frame. */
export function safeRectFor(frame: FrameSize = PORTRAIT_FRAME): Rect {
  const a = safeAreaFor(frame);
  return { x: a.left, y: a.top, w: 1 - a.left - a.right, h: 1 - a.top - a.bottom };
}

export const COVER_GRID_SAFE = { top: 0.24, bottom: 0.24, left: 0.06, right: 0.06 };

/** The rect the grid crop leaves visible. */
export const COVER_GRID_RECT: Rect = {
  x: COVER_GRID_SAFE.left,
  y: COVER_GRID_SAFE.top,
  w: 1 - COVER_GRID_SAFE.left - COVER_GRID_SAFE.right,
  h: 1 - COVER_GRID_SAFE.top - COVER_GRID_SAFE.bottom,
};

/** The rect everything textual must live in. */
export const SAFE_RECT: Rect = {
  x: SAFE_AREA.left,
  y: SAFE_AREA.top,
  w: 1 - SAFE_AREA.left - SAFE_AREA.right,
  h: 1 - SAFE_AREA.top - SAFE_AREA.bottom,
};

const GRAPHIC_RECT_MIN_W = 0.08;
const GRAPHIC_RECT_MIN_H = 0.05;

/**
 * Clamp a hand-set graphic rect into `SAFE_RECT` with the minimum size enforced.
 */
export function clampGraphicRect(rect: Rect, frame: FrameSize = PORTRAIT_FRAME): Rect {
  const SAFE = safeRectFor(frame);
  const EPS = 1e-9;
  const clamp = (v: number, lo: number, hi: number): number =>
    v < lo - EPS ? lo : v > hi + EPS ? hi : v;
  const w = clamp(rect.w, GRAPHIC_RECT_MIN_W, SAFE.w);
  const h = clamp(rect.h, GRAPHIC_RECT_MIN_H, SAFE.h);
  const x = clamp(rect.x, SAFE.x, SAFE.x + SAFE.w - w);
  const y = clamp(rect.y, SAFE.y, SAFE.y + SAFE.h - h);
  return { x, y, w, h };
}

/** Where cover TEXT may actually go: the intersection of grid-safe and chrome-safe. */
export const COVER_TEXT_RECT: Rect = (() => {
  const x = Math.max(COVER_GRID_RECT.x, SAFE_RECT.x);
  const y = Math.max(COVER_GRID_RECT.y, SAFE_RECT.y);
  const right = Math.min(COVER_GRID_RECT.x + COVER_GRID_RECT.w, SAFE_RECT.x + SAFE_RECT.w);
  const bottom = Math.min(COVER_GRID_RECT.y + COVER_GRID_RECT.h, SAFE_RECT.y + SAFE_RECT.h);
  return { x, y, w: right - x, h: bottom - y };
})();

/** Approximate half-height of a caption line block, for free-band math/tests. */
export const CAPTION_HALF_BAND = 0.045;

/** Default caption font size for a frame. */
export function captionFontSizeFor(frame: FrameSize): number {
  return frame.width > frame.height ? 44 : 64;
}

/** A vertical interval in frame fractions. */
export interface Band {
  start: number;
  end: number;
}

/** The vertical gaps `blocked` leaves inside `[start, end]`, tallest first. */
export function freeBands(
  range: Band,
  blocked: ReadonlyArray<{ y: number; h: number }>,
): Band[] {
  const clipped = blocked
    .map((r) => ({ start: Math.max(range.start, r.y), end: Math.min(range.end, r.y + r.h) }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);

  const free: Band[] = [];
  let cursor = range.start;
  for (const b of clipped) {
    if (b.start > cursor) free.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < range.end) free.push({ start: cursor, end: range.end });
  return free.sort((a, b) => b.end - b.start - (a.end - a.start));
}

const HEAD_BELOW_FACE = 0.2;

/** The head's extent from a face box, in frame fractions. */
export function headBand(face: { centerYFrac: number; sizeFrac: number }): Band {
  return {
    start: face.centerYFrac - face.sizeFrac * (0.5 + HEAD_ABOVE_FACE),
    end: face.centerYFrac + face.sizeFrac * (0.5 + HEAD_BELOW_FACE),
  };
}

const MIN_COVER_BAND_H = 0.13;

/** Where the cover banner goes: inside `COVER_TEXT_RECT`, clear of the face. */
export function coverTextRect(
  face?: { centerYFrac: number; sizeFrac: number } | null,
  frame: FrameSize = PORTRAIT_FRAME,
): Rect {
  const base = frame.width >= frame.height ? safeRectFor(frame) : COVER_TEXT_RECT;
  if (!face) return base;
  const range = { start: base.y, end: base.y + base.h };
  const head = headBand(face);
  const [tallest] = freeBands(range, [{ y: head.start, h: head.end - head.start }]);
  if (!tallest || tallest.end - tallest.start < MIN_COVER_BAND_H) return base;
  return { ...base, y: tallest.start, h: tallest.end - tallest.start };
}
