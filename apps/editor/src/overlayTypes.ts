import type React from "react";
import type { PlayerRef } from "@remotion/player";
import {
  MIN_REDACTION_RECT_SIZE,
  type Redaction,
  type RedactionRect,
  type SceneCue,
  type SrcRange,
  type TimeMap,
} from "@clipyk/core/browser";
import type { DeletePlan } from "./deleteScene";
import type { GraphicRect, useEdits } from "./useEdits";

export interface Selection {
  sceneId: string;
  elementId: string | null;
  pieceExtent?: SrcRange;
}

/** A live, uncommitted framing tweak (PLAN 2026-07-30 Task B): applied onto
 * the matching cue at the END of App's live memo so the Player previews the
 * drag/slider in real time, cleared when the real patch lands. */
export interface VideoPreview {
  sceneId: string;
  patch: { scale?: number; dx?: number; dy?: number };
  pieceExtent?: SrcRange;
}

/** A live, uncommitted graphic-box transform (R11 Task 2) — same lifecycle
 * as VideoPreview: applied at the end of App's live memo, cleared on commit. */
export interface GraphicPreview {
  sceneId: string;
  rect: GraphicRect;
}

/** A live, uncommitted element drag/scale preview — applied at the end of App's
 * live memo so the Player renders the element's new position/scale in real time,
 * keeping the yellow selection box locked 1:1 to the element during drag. */
export interface ElementPreview {
  sceneId: string;
  elementId: string;
  patch: { dx?: number; dy?: number; scale?: number };
}

export interface RedactionPreview {
  id: string;
  rect: RedactionRect;
}

/** Which part of the box a handle drags. Compass points resize; "move" is
 * the titlebar-style grip along the top edge. Exported for `guides.ts`
 * (`guideSnap` reuses these exact semantics — see `applyBoxHandle` below). */
export type BoxHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move";

export function clampRedactionBoxHandle(
  start: RedactionRect,
  handle: BoxHandle,
  fdx: number,
  fdy: number,
): RedactionRect {
  if (handle === "move") {
    const x = Math.max(0, Math.min(1 - start.w, start.x + fdx));
    const y = Math.max(0, Math.min(1 - start.h, start.y + fdy));
    return { x: round4(x), y: round4(y), w: round4(start.w), h: round4(start.h) };
  }
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes("w")) {
    left = Math.max(0, Math.min(right - MIN_REDACTION_RECT_SIZE, start.x + fdx));
  }
  if (handle.includes("e")) {
    right = Math.min(1, Math.max(left + MIN_REDACTION_RECT_SIZE, start.x + start.w + fdx));
  }
  if (handle.includes("n")) {
    top = Math.max(0, Math.min(bottom - MIN_REDACTION_RECT_SIZE, start.y + fdy));
  }
  if (handle.includes("s")) {
    bottom = Math.min(1, Math.max(top + MIN_REDACTION_RECT_SIZE, start.y + start.h + fdy));
  }
  return {
    x: round4(left),
    y: round4(top),
    w: round4(right - left),
    h: round4(bottom - top),
  };
}

function rectContainsPoint(r: DOMRect, x: number, y: number): boolean {
  return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

export function findRedactionAt(
  stage: HTMLElement,
  clientX: number,
  clientY: number,
): string | null {
  if (clientY >= stage.getBoundingClientRect().bottom - PLAYER_CONTROLS_STRIP_PX) return null;
  const nodes = stage.querySelectorAll<HTMLElement>("[data-redaction-id]");
  for (let i = nodes.length - 1; i >= 0; i--) {
    const el = nodes[i]!;
    if (rectContainsPoint(el.getBoundingClientRect(), clientX, clientY)) {
      return el.dataset.redactionId || null;
    }
  }
  return null;
}

const BOX_HANDLE_DELTAS: Readonly<Record<BoxHandle, readonly [number, number, number, number]>> = {
  move: [1, 1, 0, 0],
  nw: [1, 1, -1, -1],
  n: [0, 1, 0, -1],
  ne: [0, 1, 1, -1],
  e: [0, 0, 1, 0],
  se: [0, 0, 1, 1],
  s: [0, 0, 0, 1],
  sw: [1, 0, -1, 1],
  w: [1, 0, -1, 0],
};

/** One resize/move step, in frame fractions. */
export function applyBoxHandle(
  start: GraphicRect,
  handle: BoxHandle,
  fdx: number,
  fdy: number,
): GraphicRect {
  const [mx, my, mw, mh] = BOX_HANDLE_DELTAS[handle];
  return {
    x: start.x + mx * fdx,
    y: start.y + my * fdy,
    w: start.w + mw * fdx,
    h: start.h + mh * fdy,
  };
}

/**
 * The Player's transport strip (seek bar + buttons) keeps pointer events even
 * while faded to invisible, and its DOM carries no stable class or role to
 * hit-test against — so the bottom strip of the stage is reserved for it and
 * never starts a video grab. Matches what the Player already does with
 * presses there: its own seek bar owns them.
 */
export const PLAYER_CONTROLS_STRIP_PX = 64;

export interface OverlayProps {
  onOverlayPress?: (id: string, clientX: number, clientY: number) => void;
  /** The DOM node the Player mounted into — the coordinate space to hit-test. */
  stageRef: React.RefObject<HTMLDivElement>;
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
  edits: ReturnType<typeof useEdits>;
  /**
   * Same handler the Save button uses (wraps `edits.save()` and routes
   * failures to the error banner) — so a failed keyboard save is just as
   * visible as a failed button click.
   */
  onSave: () => void;
  /**
   * The composition's native pixel size (`render-props.json`'s
   * `settings.width/height`). The `<Player>` is displayed at a fixed CSS
   * width (currently 380px in `App.tsx`) and scaled down from this native
   * size — mouse deltas arrive in PAGE pixels, but a dragged element's
   * `dx`/`dy` renders in COMPOSITION pixels, so drags must be rescaled by
   * `settings.width / stageRect.width` before they're dispatched.
   */
  settings: { width: number; height: number; fps: number };
  /** The LIVE cue list in time order — sibling selection (⌥+arrows), scene
   * jumps (⌘+arrows) and the playhead split (⌘B) all resolve against it. */
  cues: readonly SceneCue[];
  /** Toggle the keybinds reference (R16 §63) — bound to "?". */
  onToggleHelp: () => void;
  /** Open the Delete/Backspace confirmation (§139). The modal is App's,
   * beside the other one, so the backdrop covers the Inspector and timeline
   * rather than just the stage this Overlay is pinned to. */
  onRequestDelete: (plan: DeletePlan) => void;
  /**
   * The Player itself, for `getScale()` — the AUTHORITATIVE page-px-per-
   * composition-px factor. The stage div's rect is not it: the Player
   * letterboxes its canvas inside whatever box the layout hands it (a
   * height-capped viewport shrinks the canvas below the stage's 380px), and
   * a scale derived from the wrong box misplaces every drag by the
   * letterbox ratio (PLAN Task 1 — measured at exactly ×0.9 in the e2e).
   */
  playerRef: React.RefObject<PlayerRef>;
  /** J/K/L transport dispatch — the reducer and its side effects live in App. */
  onTransport: (key: "J" | "K" | "L") => void;
  /** Live framing preview — owned by App, applied at the end of its live memo. */
  onVideoPreview: (preview: VideoPreview | null) => void;
  /** Live graphic-box preview (R11 Task 2) — same ownership as above. */
  onGraphicPreview: (preview: GraphicPreview | null) => void;
  /** Live element drag/scale preview — keeps the element and its yellow box locked 1:1. */
  onElementPreview?: (preview: ElementPreview | null) => void;
  /** The currently-selected scene's LIVE (override-applied) cue, so a
   * double-click retype on an array-backed element (a FlowDiagram node, a
   * ChatMock message, …) can rewrite that element's entry in place instead
   * of writing a bogus top-level prop nothing reads. */
  cue: SceneCue | null;
  /**
   * The ⌘B split's WRITE boundary (cut review step 4 follow-up): the
   * playhead speaks the player's LIVE clock, but `splits[].at` speaks the
   * LAST RENDER's output seconds (SplitSchema, overrides.ts —
   * `remapOverridesThroughRecut` walks it old-output → source → new-output),
   * so under a live cleanup veto the raw playhead value is off by exactly
   * the revived seconds before it. App threads
   * `previewClockMappers(liveRecut).fromLive`; the default is the identity
   * so the no-veto path (and every existing harness) writes bit-identical
   * values to before.
   */
  fromLive?: (sec: number) => number;
  /** `fromLive`'s guard (`previewClockMappers.hasOldClockPreimage`): a
   * playhead inside REVIVED material has no old-clock moment for the split
   * to anchor to — `fromLive` could only clamp it to the seam, silently
   * relocating the user's split (the silent-overwrite class the override doc
   * fights) — so ⌘B refuses through `onClockRefused` instead. Defaults to
   * always-true, the no-veto shape. */
  hasOldClockPreimage?: (sec: number) => boolean;
  /** Live playhead → SOURCE seconds (`previewClockMappers.toSourceSec`) —
   * the `splits[].src` anchor ⌘B dual-writes. Null when no conversion
   * exists (no spans yet); ⌘B then writes at-only, today's exact shape. */
  toSourceSec?: ((sec: number) => number) | null;
  /** Visible refusal channel for a gesture the old clock cannot express —
   * App renders it as a dismissible notice beside its other non-fatal
   * banners, never `setError` (that path is fatal, the `onSave` rule). */
  onClockRefused?: (message: string) => void;
  redactionSelection?: string | null;
  onSelectRedaction?: (id: string | null) => void;
  activeRedactions?: readonly Redaction[];
  autoRedactionIds?: ReadonlySet<string>;
  onRedactionPreview?: (preview: RedactionPreview | null) => void;
  cueClock?: TimeMap | null;
}

export const HANDLE = 9;

/** Drag commits round to a tenth of a composition px (§48): a rescaled page
 * delta is a long float, and nobody nudges finer than 0.1px — the stored doc
 * and the number fields should read like a person set them. */
export const round1 = (v: number): number => Math.round(v * 10) / 10;
/** Rect fractions round to 4 decimals — 0.1px of frame at 1080 wide. */
export const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** Box transform handle chrome (R11 Task 2). */
export const boxHandleBase: React.CSSProperties = {
  position: "absolute",
  width: 10,
  height: 10,
  background: "#5b8cff",
  border: "1px solid #0B0B0E",
  borderRadius: 2,
  pointerEvents: "auto",
  zIndex: 6,
};

export const HANDLE_POS: Record<Exclude<BoxHandle, "move">, React.CSSProperties> = {
  nw: { left: 0, top: 0, transform: "translate(-50%,-50%)", cursor: "nwse-resize" },
  n: { left: "50%", top: 0, transform: "translate(-50%,-50%)", cursor: "ns-resize" },
  ne: { right: 0, top: 0, transform: "translate(50%,-50%)", cursor: "nesw-resize" },
  e: { right: 0, top: "50%", transform: "translate(50%,-50%)", cursor: "ew-resize" },
  se: { right: 0, bottom: 0, transform: "translate(50%,50%)", cursor: "nwse-resize" },
  s: { left: "50%", bottom: 0, transform: "translate(-50%,50%)", cursor: "ns-resize" },
  sw: { left: 0, bottom: 0, transform: "translate(-50%,50%)", cursor: "nesw-resize" },
  w: { left: 0, top: "50%", transform: "translate(-50%,-50%)", cursor: "ew-resize" },
};

/** Element resize handles (R12 §47) — the element's yellow, so they read as
 * belonging to the dashed element box rather than the blue scene box. */
export const elHandleBase: React.CSSProperties = {
  ...boxHandleBase,
  background: "#ffe14d",
};

/** The move grips (R21 §107): the box's whole dashed BOUNDARY drags — a
 * strip along each edge, inset clear of the corner handles. Only the edges:
 * the body must stay click-through or element selection inside the box
 * breaks. The midpoint resize handles sit a zIndex above and win where
 * they overlap. */
export const MOVE_EDGES: Record<"top" | "bottom" | "left" | "right", React.CSSProperties> = {
  top: { top: 0, left: 14, right: 14, height: 10 },
  bottom: { bottom: 0, left: 14, right: 14, height: 10 },
  left: { left: 0, top: 14, bottom: 14, width: 10 },
  right: { right: 0, top: 14, bottom: 14, width: 10 },
};
export const moveEdgeBase: React.CSSProperties = {
  position: "absolute",
  cursor: "move",
  pointerEvents: "auto",
  zIndex: 5,
};

export const EMPTY_REDACTIONS: Redaction[] = [];
export const IDENTITY_FROM_LIVE = (sec: number): number => sec;
export const ALWAYS_TRUE = (): boolean => true;
export const NOOP_CLOCK_REFUSED = (_message: string): void => {};

export function sameRect(a: DOMRect | null, b: DOMRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

export type RedactionDragState = {
  id: string;
  base: Redaction;
  handle: BoxHandle;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  startRect: RedactionRect;
  frameW: number;
  frameH: number;
};

export type VideoDragState = {
  sceneId: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  baseDx: number;
  baseDy: number;
  ranges?: SrcRange[];
};

export type PipDragState = {
  sceneId: string;
  x: number;
  y: number;
  base: { x: number; y: number };
  slot: { w: number; h: number };
  ranges?: SrcRange[];
};

export type RectDragState = {
  sceneId: string;
  handle: BoxHandle;
  x: number;
  y: number;
  dx: number;
  dy: number;
  start: GraphicRect;
};

export type ElResizeState = {
  sceneId: string;
  elementId: string;
  cx: number;
  cy: number;
  startDist: number;
  prior: number;
  factor: number;
};

export type ElementDragState = {
  sceneId: string;
  elementId: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  baseDx: number;
  baseDy: number;
};

export type CaptionEditState = {
  srcStart: number;
  was: string;
  draft: string;
  rect: DOMRect;
};

export type CanvasBoxFn = () => { left: number; top: number; w: number; h: number } | null;
