import type React from "react";
import type { Layout } from "@clipyk/core/browser";
import type { SuggestionChip } from "./overlayLane";
import type { SfxPlaybackMarker } from "./sfxPlayback";

export function clampPct(value: number, durationSec: number): number {
  if (durationSec <= 0) return 0;
  return Math.max(0, Math.min(100, (value / durationSec) * 100));
}

const EDGE_HIT = 10;

export const V2_BOX = { top: 3, height: 28 } as const satisfies { top: number; height: number };
export const V1_BOX = { top: 38, height: 36 } as const satisfies { top: number; height: number };
const LANE_DIVIDER_TOP = 34;
const TRACK_HEIGHT = 77;

export function pictureHidden(layout: Layout | undefined): boolean {
  return layout === "graphic-only";
}

/** Travel before a block press commits to being a move drag. */
export const MOVE_THRESHOLD_PX = 4;

/** Snap catch radius in SCREEN pixels (precision-editing design, "Timeline
 * snapping") — converted to seconds per pointer-move via the track's live
 * px-per-second, so zoom changes what snaps without a separate constant. */
export const SNAP_PX = 8;

/** Edge paging (R15 §58): a live gesture within this many px of the
 * scroller's bound pages the view by one viewport width in that direction. */
export const PAGE_EDGE_PX = 8;

/** Floor between pages, so hovering at the bound doesn't machine-gun the
 * scroll — one page per deliberate return to the edge. */
export const PAGE_COOLDOWN_MS = 300;

/** Tick labels drop the decimal — a ruler mark is a landmark, not a readout. */
export const tickFmt = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Take filmstrips (R20 §97, the Filmora look): one frame per plain take,
 * seeked out of a detached <video> and drawn to a small canvas. Purely
 * decorative — any failure (missing file, codec, abort) leaves the flat
 * block exactly as it was, and nothing here sits in a gesture's path.
 * Sequential on ONE element: N parallel videos of the same file would cost
 * more than the thumbnails are worth.
 */

export const strip: React.CSSProperties = {
  flexShrink: 0,
  borderTop: "1px solid var(--border-subtle)",
  background: "var(--bg-panel)",
  padding: "6px 20px 8px",
};

export const zoomBar: React.CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  alignItems: "center",
  gap: 6,
  marginBottom: 4,
};

/** The lane controls' group: one auto margin pushes the zoom controls right. */
export const laneControls: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  marginRight: "auto",
};

/** The find-matches report: readable, unlike the zoom hint's whisper grey. */
export const laneStatus: React.CSSProperties = {
  fontSize: 10,
  color: "var(--text-muted)",
  userSelect: "none",
};

export const zoomButton: React.CSSProperties = {
  width: 22,
  height: 18,
  fontSize: 12,
  lineHeight: 1,
  color: "var(--text-primary)",
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-input)",
  borderRadius: 4,
  cursor: "pointer",
  padding: 0,
};

export const zoomLabel: React.CSSProperties = {
  fontSize: 10,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--text-muted)",
  minWidth: 26,
  textAlign: "center",
};

export const zoomHint: React.CSSProperties = {
  fontSize: 10,
  color: "#85858F",
  marginRight: 4,
  userSelect: "none",
};

/** The zoomed track lives inside this; at zoom 1 it is invisible plumbing. */
export const scroller: React.CSSProperties = {
  overflowX: "auto",
  overflowY: "hidden",
};

export const ruler: React.CSSProperties = {
  // Positioned canvas for the graduated ticks (R20 §97).
  position: "relative",
  // Tall enough to press, and visibly a surface rather than two floating
  // labels — it seeks now, and it should look like it does.
  height: 18,
  padding: "0 2px",
  marginBottom: 4,
  borderBottom: "1px solid #1E1E24",
  cursor: "ew-resize",
  userSelect: "none",
};

export const rulerLabel: React.CSSProperties = {
  fontSize: 10,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--text-muted)",
};

export const track: React.CSSProperties = {
  position: "relative",
  height: TRACK_HEIGHT,
  background: "var(--bg-input)",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  overflow: "visible",
  userSelect: "none",
};

export const block: React.CSSProperties = {
  position: "absolute",
  borderRadius: 4,
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  overflow: "hidden",
};

export const blockLabel: React.CSSProperties = {
  fontSize: 10,
  fontFamily: "ui-monospace, 'SF Mono', monospace",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--text-muted)",
  padding: "0 8px",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  pointerEvents: "none",
};

/** Same badge shape as the Overlay's elementId tag — a pinned scene should
 * read as a sibling fact to a selected element, not a new visual idiom. */
export const pinBadge: React.CSSProperties = {
  position: "absolute",
  top: 3,
  right: 3,
  fontSize: 11,
  fontFamily: "ui-monospace, 'SF Mono', monospace",
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  color: "var(--bg-app)",
  background: "var(--accent-brand)",
  padding: "1px 5px",
  borderRadius: 3,
  pointerEvents: "none",
};

/** User-cut dead region — NOT YET APPLIED mode only (PLAN 2026-08-04 Task
 * 4c; two-mode split is the review fix wave's finding 1). A hatched red band
 * above every other block level (3, matching "selected") so the
 * strike-through always reads even over a selected block — it's decorative
 * and inert (`pointerEvents: none` on the caller), so winning the paint
 * order costs nothing real. */
export const cutOverlay: React.CSSProperties = {
  position: "absolute",
  top: 3,
  bottom: 3,
  zIndex: 3,
  pointerEvents: "none",
  borderRadius: 4,
  border: "1px solid rgba(255,92,92,0.6)",
  background:
    "repeating-linear-gradient(135deg, rgba(255,92,92,0.22), rgba(255,92,92,0.22) 6px, transparent 6px, transparent 12px)",
};

/** The literal "struck through" line — a hatch alone reads as "selected" or
 * "dragging" at a glance; a horizontal line through the middle is the same
 * mark the ghost ROW already uses on its own label text. */
const cutStrikeBase: React.CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  height: 2,
  background: "rgba(255,92,92,0.8)",
};
export const cutStrikeV2: React.CSSProperties = {
  ...cutStrikeBase,
  top: V2_BOX.top + V2_BOX.height / 2 - 3 - 1 - 1,
};
export const cutStrikeV1: React.CSSProperties = {
  ...cutStrikeBase,
  top: V1_BOX.top + V1_BOX.height / 2 - 3 - 1 - 1,
};

export const laneDivider: React.CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  top: LANE_DIVIDER_TOP,
  height: 1,
  background: "#22222a",
  zIndex: 0,
  pointerEvents: "none",
};

export const footageStrip: React.CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  ...V1_BOX,
  boxSizing: "border-box",
  background: "var(--bg-elevated)",
  border: "1px solid #2e2e38",
  borderRadius: 4,
  zIndex: 0,
  pointerEvents: "none",
};

export const hatch: React.CSSProperties = {
  position: "absolute",
  display: "flex",
  alignItems: "center",
  overflow: "hidden",
  boxSizing: "border-box",
  borderRadius: 4,
  border: "1px solid #26262e",
  backgroundImage: "repeating-linear-gradient(45deg, #15151b 0 5px, #2a2a33 5px 10px)",
  containerType: "inline-size",
  zIndex: 2,
  pointerEvents: "none",
};

export const hatchLabel: React.CSSProperties = {
  ...blockLabel,
  color: "var(--text-muted)",
  fontWeight: 400,
  textTransform: "none",
  background: "#15151bcc",
  borderRadius: 2,
  marginLeft: 4,
  padding: "0 4px",
};

export const grip: React.CSSProperties = {
  position: "absolute",
  top: 5,
  bottom: 5,
  width: 3,
  borderRadius: 2,
  pointerEvents: "none",
};

export const seamGrip: React.CSSProperties = {
  position: "absolute",
  top: "50%",
  transform: "translateY(-50%)",
  width: 9,
  height: 18,
  zIndex: 5,
  cursor: "ew-resize",
  pointerEvents: "auto",
  background: "var(--accent-danger)",
  color: "var(--bg-app)",
  fontSize: 11,
  lineHeight: 1.4,
  textAlign: "center",
  userSelect: "none",
};

export const seamTrimBand: React.CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  zIndex: 3,
  border: "1px solid",
  pointerEvents: "none",
};

export const seamTrimLabel: React.CSSProperties = {
  position: "absolute",
  top: -16,
  left: 0,
  fontSize: 10,
  whiteSpace: "nowrap",
  color: "#fff",
  background: "#000a",
  padding: "0 3px",
  borderRadius: 2,
};

/** Seam marker's clickable hit zone — ALREADY-APPLIED mode only. Wider than
 * the visual line so it's actually catchable (same "wide hit / thin paint"
 * split as `playheadGrab` below `playhead`). `pointerEvents: "auto"`
 * deliberately breaks from the struck band's `"none"` above: there is no
 * live block underneath a seam for a click to fall through to instead (the
 * material's actually gone) — the seam has to be its own click target. */
export const cutSeamHit: React.CSSProperties = {
  position: "absolute",
  top: -4,
  bottom: -4,
  width: 12,
  marginLeft: -6,
  zIndex: 4,
  cursor: "pointer",
  pointerEvents: "auto",
};

/** The seam's actual paint — a thin tick, visually distinct from the struck
 * band's filled hatch on purpose: "already gone, click to restore" is a
 * different fact from "still here, marked dead" and should not look like the
 * same mark at a glance. */
export const cutSeamLine: React.CSSProperties = {
  position: "absolute",
  left: "50%",
  top: 0,
  bottom: 0,
  width: 2,
  background: "var(--accent-danger)",
  pointerEvents: "none",
};

/** A produce-removal seam's hit zone (cut review step 2, clickable for
 * vetoable reasons since step 3). Narrower than the restore seam's 12px —
 * the veto toggle is a smaller decision than restoring a user's own cut —
 * and one level BELOW it (zIndex 3 vs 4): where a user's applied cut and a
 * pipeline removal coincide, the actionable Restore must win the pointer.
 * `cursor: pointer` is added per-seam at the call site, only when the seam
 * actually takes a click (`user`/`clip` seams remain hover disclosures). */
/** The removal marker lane (field report 2026-08-26): one row above the
 * ruler, inside the zoom-width content so chips scroll and zoom with the
 * track. Height fits one chip row; coincident chips fan out horizontally. */
export const markerLane: React.CSSProperties = {
  position: "relative",
  height: 22,
  marginBottom: 2,
};

/** One removal as a labelled chip — reason-coloured border and tint at the
 * call site (filled = will be removed; dashed hollow = kept). The label IS
 * the marker, so it stays small, mono, and truncates rather than wraps. */
export const markerChip: React.CSSProperties = {
  position: "absolute",
  top: 2,
  height: 16,
  display: "flex",
  alignItems: "center",
  padding: "0 6px",
  borderRadius: 4,
  fontSize: 10,
  lineHeight: 1.4,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  whiteSpace: "nowrap",
  maxWidth: 140,
  overflow: "hidden",
  textOverflow: "ellipsis",
  userSelect: "none",
};

/** The sound lane's own colour — a family of its own, deliberately not the
 * playhead's yellow, the cut's red, or the kept band's violet: an effect is
 * neither a time, a removal, nor a revival. */
export const SFX_COLOR = "#4ECDC4";
export const NO_SOUNDS: readonly SfxPlaybackMarker[] = [];
export const OVERLAY_COLOR = "#F5A623";
export const overlayLane: React.CSSProperties = {
  position: "relative",
  height: 22,
  marginBottom: 2,
};
export const overlayChip: React.CSSProperties = {
  position: "absolute",
  top: 1,
  bottom: 1,
  minWidth: 20,
  boxSizing: "border-box",
  borderWidth: 1,
  borderStyle: "solid",
  borderRadius: 4,
  background: "rgba(245, 166, 35, 0.15)",
  overflow: "hidden",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
};
export const NO_SUGGESTIONS: readonly SuggestionChip[] = [];
export const suggestionChip: React.CSSProperties = {
  position: "absolute",
  top: 1,
  bottom: 1,
  maxWidth: 120,
  boxSizing: "border-box",
  borderWidth: 1,
  borderStyle: "dashed",
  borderColor: OVERLAY_COLOR,
  borderRadius: 4,
  background: "transparent",
  color: OVERLAY_COLOR,
  fontSize: 10,
  lineHeight: 1,
  padding: "0 4px",
  gap: 2,
  overflow: "hidden",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  whiteSpace: "nowrap",
  zIndex: 1,
};
export const suggestionLabel: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
};
export const overlayThumb: React.CSSProperties = {
  height: "100%",
  maxWidth: 40,
  width: "auto",
  objectFit: "contain",
  pointerEvents: "none",
};

export const BLUR_COLOR = "#A78BFA";

export const blurLane: React.CSSProperties = {
  position: "relative",
  height: 18,
  marginBottom: 2,
};

export const blurBlock: React.CSSProperties = {
  position: "absolute",
  top: 1,
  bottom: 1,
  minWidth: 10,
  borderRadius: 4,
  border: `1px solid ${BLUR_COLOR}`,
  display: "flex",
  alignItems: "center",
  padding: "0 5px",
  overflow: "hidden",
  boxSizing: "border-box",
  cursor: "grab",
  userSelect: "none",
};

export const blurBlockLabel: React.CSSProperties = {
  fontSize: 10,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  color: "var(--text-primary)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  pointerEvents: "none",
};

/** The SFX row (Phase 4), above the ruler and inside the zoom-width content so
 * the diamonds scroll and zoom with the track — the removal lane's shape at
 * half its height, because a diamond carries no label. */
export const sfxLane: React.CSSProperties = {
  position: "relative",
  height: 14,
  marginBottom: 2,
};

/** The clickable/draggable zone around a diamond — wider than the paint, the
 * "wide hit / thin paint" split `playheadGrab` and the cut seam both use. */
export const sfxMarkerHit: React.CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  width: 14,
  marginLeft: -7,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
};

/** The mark itself: a small square rotated 45°, which is the marker shape
 * every NLE uses for an INSTANT (as opposed to the chips' spans). */
export const sfxDiamond: React.CSSProperties = {
  width: 8,
  height: 8,
  transform: "rotate(45deg)",
  borderRadius: 1,
  pointerEvents: "none",
};

/** Under a KEPT chip, the span the revived material now occupies on the live
 * clock — a thin underline at the lane's floor, so "this stretch is back in
 * the video" reads spatially, not just as a chip state. */
export const keptBand: React.CSSProperties = {
  position: "absolute",
  bottom: 0,
  height: 0,
  borderBottom: "2px dotted",
  opacity: 0.6,
  pointerEvents: "none",
};

export const edgeHandle: React.CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  width: EDGE_HIT,
};

/** 1px landmark at the drag's current snap target (accent yellow, matching
 * the playhead — both are "a time worth noticing" marks on the track). */
export const snapTick: React.CSSProperties = {
  position: "absolute",
  top: -4,
  bottom: -4,
  width: 1,
  zIndex: 6,
  background: "var(--accent-brand)",
  pointerEvents: "none",
};

/** The live drag readout, floated above the track so it never fights the
 * block's own label for room. */
export const dragReadout: React.CSSProperties = {
  position: "absolute",
  bottom: "100%",
  marginBottom: 3,
  transform: "translateX(-4px)",
  whiteSpace: "nowrap",
  fontSize: 10,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--bg-app)",
  background: "var(--accent-brand)",
  padding: "1px 5px",
  borderRadius: 3,
  zIndex: 6,
  pointerEvents: "none",
};

export const playhead: React.CSSProperties = {
  position: "absolute",
  // Reaches up across the ruler (18px + its 4px gap): the ruler is a seek
  // surface now, so the playhead must be visible against it.
  top: -26,
  bottom: -4,
  width: 2,
  // Top of the timeline's stacking levels — the needle reads over any block.
  zIndex: 5,
  background: "var(--accent-brand)",
  // The needle paints but doesn't intercept; its grab zone (child) does.
  pointerEvents: "none",
};

export const playheadGrab: React.CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  left: -4,
  width: 10,
  pointerEvents: "auto",
  cursor: "ew-resize",
};
