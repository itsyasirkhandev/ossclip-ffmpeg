import React, { useCallback, useEffect, useRef, useState } from "react";
import { attachWindowDragListeners, handleInlineEditKeyDown } from "./editorApi";
import { blurTypingElement, elementBelow } from "./overlayUtils";
import type { PlayerRef } from "@remotion/player";
import {
  MIN_REDACTION_RECT_SIZE,
  SPLIT_MIN_PIECE_SEC,
  type Redaction,
  type RedactionRect,
  type SceneCue,
} from "@ossclip/core/browser";
import { clampGraphicRect, layoutSlots, safeAreaFor } from "@ossclip/renderer/composition";
import { findEditableFrom, findVideoFrom, rectOf } from "./hitTest";
import { guideSnap, THRESHOLD_FRAC, type Guide } from "./guides";
import { captionSrcFromAttribute } from "./captionAnchors";
import { deletePlanFor, type DeletePlan } from "./deleteScene";
import type { GraphicRect, useEdits } from "./useEdits";

export interface Selection {
  sceneId: string;
  elementId: string | null;
}

/** A live, uncommitted framing tweak (PLAN 2026-07-30 Task B): applied onto
 * the matching cue at the END of App's live memo so the Player previews the
 * drag/slider in real time, cleared when the real patch lands. */
export interface VideoPreview {
  sceneId: string;
  patch: { scale?: number; dx?: number; dy?: number };
}

/** A live, uncommitted graphic-box transform (R11 Task 2) — same lifecycle
 * as VideoPreview: applied at the end of App's live memo, cleared on commit. */
export interface GraphicPreview {
  sceneId: string;
  rect: GraphicRect;
}

export interface RedactionPreview {
  id: string;
  rect: RedactionRect;
}

/** Which part of the box a handle drags. Compass points resize; "move" is
 * the titlebar-style grip along the top edge. Exported for `guides.ts`
 * (`guideSnap` reuses these exact semantics — see `applyBoxHandle` below). */
export type BoxHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move";

function clampRedactionBoxHandle(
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

function findRedactionAt(stage: HTMLElement, clientX: number, clientY: number): string | null {
  if (clientY >= stage.getBoundingClientRect().bottom - PLAYER_CONTROLS_STRIP_PX) return null;
  const nodes = stage.querySelectorAll<HTMLElement>("[data-redaction-id]");
  for (let i = nodes.length - 1; i >= 0; i--) {
    const el = nodes[i]!;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return el.dataset.redactionId || null;
    }
  }
  return null;
}

/** One resize/move step, in frame fractions. */
function applyBoxHandle(start: GraphicRect, handle: BoxHandle, fdx: number, fdy: number): GraphicRect {
  const r = { ...start };
  if (handle === "move") {
    r.x += fdx;
    r.y += fdy;
    return r;
  }
  if (handle.includes("w")) {
    r.x += fdx;
    r.w -= fdx;
  }
  if (handle.includes("e")) r.w += fdx;
  if (handle.includes("n")) {
    r.y += fdy;
    r.h -= fdy;
  }
  if (handle.includes("s")) r.h += fdy;
  return r;
}

/**
 * The Player's transport strip (seek bar + buttons) keeps pointer events even
 * while faded to invisible, and its DOM carries no stable class or role to
 * hit-test against — so the bottom strip of the stage is reserved for it and
 * never starts a video grab. Matches what the Player already does with
 * presses there: its own seek bar owns them.
 */
const PLAYER_CONTROLS_STRIP_PX = 64;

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
}

const HANDLE = 9;

/** Drag commits round to a tenth of a composition px (§48): a rescaled page
 * delta is a long float, and nobody nudges finer than 0.1px — the stored doc
 * and the number fields should read like a person set them. */
const round1 = (v: number): number => Math.round(v * 10) / 10;
/** Rect fractions round to 4 decimals — 0.1px of frame at 1080 wide. */
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** Box transform handle chrome (R11 Task 2). */
const boxHandleBase: React.CSSProperties = {
  position: "absolute",
  width: 10,
  height: 10,
  background: "#5b8cff",
  border: "1px solid #0B0B0E",
  borderRadius: 2,
  pointerEvents: "auto",
  zIndex: 6,
};

const HANDLE_POS: Record<Exclude<BoxHandle, "move">, React.CSSProperties> = {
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
const elHandleBase: React.CSSProperties = {
  ...boxHandleBase,
  background: "#ffe14d",
};

/** The move grips (R21 §107): the box's whole dashed BOUNDARY drags — a
 * strip along each edge, inset clear of the corner handles. Only the edges:
 * the body must stay click-through or element selection inside the box
 * breaks. The midpoint resize handles sit a zIndex above and win where
 * they overlap. */
const MOVE_EDGES: Record<"top" | "bottom" | "left" | "right", React.CSSProperties> = {
  top: { top: 0, left: 14, right: 14, height: 10 },
  bottom: { bottom: 0, left: 14, right: 14, height: 10 },
  left: { left: 0, top: 14, bottom: 14, width: 10 },
  right: { right: 0, top: 14, bottom: 14, width: 10 },
};
const moveEdgeBase: React.CSSProperties = {
  position: "absolute",
  cursor: "move",
  pointerEvents: "auto",
  zIndex: 5,
};


const EMPTY_REDACTIONS: Redaction[] = [];
const IDENTITY_FROM_LIVE = (sec: number): number => sec;
const ALWAYS_TRUE = (): boolean => true;
const NOOP_CLOCK_REFUSED = (_message: string): void => {};

function sameRect(a: DOMRect | null, b: DOMRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

type RedactionDragState = {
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

type VideoDragState = {
  sceneId: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  baseDx: number;
  baseDy: number;
};

type PipDragState = {
  sceneId: string;
  x: number;
  y: number;
  base: { x: number; y: number };
  slot: { w: number; h: number };
};

type RectDragState = {
  sceneId: string;
  handle: BoxHandle;
  x: number;
  y: number;
  dx: number;
  dy: number;
  start: GraphicRect;
};

type ElResizeState = {
  sceneId: string;
  elementId: string;
  cx: number;
  cy: number;
  startDist: number;
  prior: number;
  factor: number;
};

type CaptionEditState = {
  srcStart: number;
  was: string;
  draft: string;
  rect: DOMRect;
};

type CanvasBoxFn = () => { left: number; top: number; w: number; h: number } | null;

interface MouseDownCtx {
  onOverlayPress?: (id: string, clientX: number, clientY: number) => void;
  stageRef: OverlayProps["stageRef"];
  boxRef: React.RefObject<HTMLDivElement>;
  redactionBoxRef: React.RefObject<HTMLDivElement>;
  redactionSelectionRef: React.MutableRefObject<string | null>;
  redactionDragRef: React.MutableRefObject<RedactionDragState | null>;
  videoDragRef: React.MutableRefObject<VideoDragState | null>;
  pipDragRef: React.MutableRefObject<PipDragState | null>;
  rectDragRef: React.MutableRefObject<RectDragState | null>;
  rectMoveAltKeyRef: React.MutableRefObject<boolean | null>;
  elResizeRef: React.MutableRefObject<ElResizeState | null>;
  dragRef: React.MutableRefObject<{ x: number; y: number; dx: number; dy: number } | null>;
  selectionRef: React.MutableRefObject<Selection | null>;
  select: (next: Selection | null) => void;
  setRectDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setElResizeFactor: React.Dispatch<React.SetStateAction<number | null>>;
  setDragOffset: React.Dispatch<React.SetStateAction<{ dx: number; dy: number }>>;
  edits: OverlayProps["edits"];
  canvasBox: CanvasBoxFn;
  cues: OverlayProps["cues"];
  settings: OverlayProps["settings"];
  activeRedactions: readonly Redaction[];
  onSelectRedaction: OverlayProps["onSelectRedaction"];
}

function isActiveTypingTarget(target: EventTarget | null): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return false;
  return active.contains(target as Node);
}

function redactionFrameDims(
  stage: HTMLElement,
  canvasBox: CanvasBoxFn,
  id: string,
): { w: number; h: number } | null {
  const node = stage.querySelector<HTMLElement>(`[data-redaction-id="${id}"]`);
  const pr = node?.parentElement?.getBoundingClientRect();
  if (pr && pr.width > 0 && pr.height > 0) return { w: pr.width, h: pr.height };
  const canvas = canvasBox();
  return canvas ? { w: canvas.w, h: canvas.h } : null;
}

function beginRedactionDrag(
  ctx: MouseDownCtx,
  stage: HTMLElement,
  e: MouseEvent,
  id: string,
  handle: BoxHandle,
): boolean {
  const base = ctx.activeRedactions.find((r) => r.id === id);
  const dims = redactionFrameDims(stage, ctx.canvasBox, id);
  if (!base || !dims) return false;
  ctx.redactionDragRef.current = {
    id,
    base,
    handle,
    startX: e.clientX,
    startY: e.clientY,
    dx: 0,
    dy: 0,
    startRect: base.rect,
    frameW: dims.w,
    frameH: dims.h,
  };
  return true;
}

function initElementResizeState(
  ctx: MouseDownCtx,
  stage: HTMLElement,
  elSel: { sceneId: string; elementId: string },
  e: MouseEvent,
): void {
  const r = rectOf(stage, elSel.sceneId, elSel.elementId);
  if (!r) return;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const startDist = Math.hypot(e.clientX - cx, e.clientY - cy);
  if (startDist <= 2) return;
  const prior = ctx.edits.doc.scenes[elSel.sceneId]?.elements[elSel.elementId]?.scale ?? 1;
  ctx.elResizeRef.current = { sceneId: elSel.sceneId, elementId: elSel.elementId, cx, cy, startDist, prior, factor: 1 };
  ctx.setElResizeFactor(1);
}

function tryStartElementHandleResize(ctx: MouseDownCtx, stage: HTMLElement, e: MouseEvent): boolean {
  const elHandle = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-el-handle]") : null;
  const elSel = ctx.selectionRef.current;
  if (!elHandle || !elSel?.elementId) return false;
  initElementResizeState(ctx, stage, { sceneId: elSel.sceneId, elementId: elSel.elementId }, e);
  return true;
}

function tryStartSceneBoxDrag(ctx: MouseDownCtx, stage: HTMLElement, e: MouseEvent): boolean {
  const handleEl =
    e.target instanceof Element ? e.target.closest<HTMLElement>("[data-box-handle]") : null;
  const handleSel = ctx.selectionRef.current;
  if (!handleEl || !handleSel || handleSel.elementId) return false;
  const node = stage.querySelector<HTMLElement>(`[data-edit-scene="${handleSel.sceneId}"]`);
  const canvas = ctx.canvasBox();
  if (node && canvas) {
    const r = node.getBoundingClientRect();
    ctx.rectMoveAltKeyRef.current = null;
    ctx.rectDragRef.current = {
      sceneId: handleSel.sceneId,
      handle: handleEl.dataset.boxHandle as BoxHandle,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
      start: { x: (r.left - canvas.left) / canvas.w, y: (r.top - canvas.top) / canvas.h, w: r.width / canvas.w, h: r.height / canvas.h },
    };
    ctx.setRectDragging(true);
  }
  return true;
}

function tryStartSelectedRedactionDrag(ctx: MouseDownCtx, stage: HTMLElement, e: MouseEvent): boolean {
  const curRedId = ctx.redactionSelectionRef.current;
  if (!curRedId) return false;
  const redHandleEl =
    e.target instanceof Element ? e.target.closest<HTMLElement>("[data-redaction-handle]") : null;
  if (redHandleEl && beginRedactionDrag(ctx, stage, e, curRedId, redHandleEl.dataset.redactionHandle as BoxHandle)) {
    return true;
  }
  if (ctx.redactionBoxRef.current?.contains(e.target as Node)) {
    return beginRedactionDrag(ctx, stage, e, curRedId, "move");
  }
  return false;
}

function startPipBubbleDrag(
  ctx: MouseDownCtx,
  videoSceneId: string,
  pip: SceneCue["pip"],
  e: MouseEvent,
): void {
  const slot = layoutSlots("pip-bubble", undefined, [], ctx.settings).video.rect;
  ctx.pipDragRef.current = {
    sceneId: videoSceneId,
    x: e.clientX,
    y: e.clientY,
    base: { x: pip?.x ?? slot.x, y: pip?.y ?? slot.y },
    slot: { w: slot.w, h: slot.h },
  };
}

function startVideoPanDrag(ctx: MouseDownCtx, videoSceneId: string, e: MouseEvent): void {
  const prior = ctx.edits.doc.scenes[videoSceneId]?.video;
  ctx.videoDragRef.current = {
    sceneId: videoSceneId,
    x: e.clientX,
    y: e.clientY,
    dx: 0,
    dy: 0,
    baseDx: prior?.dx ?? 0,
    baseDy: prior?.dy ?? 0,
  };
}

function startVideoOrPipDrag(ctx: MouseDownCtx, videoSceneId: string, e: MouseEvent): void {
  ctx.select({ sceneId: videoSceneId, elementId: null });
  const pipCue = ctx.cues.find((c) => c.id === videoSceneId);
  if (pipCue?.layout === "pip-bubble" && !e.altKey) {
    startPipBubbleDrag(ctx, videoSceneId, pipCue.pip, e);
    return;
  }
  startVideoPanDrag(ctx, videoSceneId, e);
}

function handleNonEditableStageClick(
  ctx: MouseDownCtx,
  stage: HTMLElement,
  el: Element | null,
  e: MouseEvent,
): void {
  const hitRedactionId = findRedactionAt(stage, e.clientX, e.clientY);
  if (hitRedactionId && ctx.onSelectRedaction) {
    ctx.onSelectRedaction(hitRedactionId);
    beginRedactionDrag(ctx, stage, e, hitRedactionId, "move");
    return;
  }
  const scene = el?.closest<HTMLElement>("[data-edit-scene]");
  if (scene) {
    ctx.select({ sceneId: scene.dataset.editScene!, elementId: null });
    return;
  }
  const videoSceneId = findVideoFrom(el);
  if (videoSceneId && e.clientY < stage.getBoundingClientRect().bottom - PLAYER_CONTROLS_STRIP_PX) {
    startVideoOrPipDrag(ctx, videoSceneId, e);
    return;
  }
  ctx.select(null);
}

function tryStartExistingSelectionDrag(ctx: MouseDownCtx, stage: HTMLElement, e: MouseEvent): boolean {
  if (tryStartElementHandleResize(ctx, stage, e)) return true;
  if (ctx.selectionRef.current?.elementId && ctx.boxRef.current?.contains(e.target as Node)) {
    ctx.dragRef.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    ctx.setDragOffset({ dx: 0, dy: 0 });
    return true;
  }
  return tryStartSceneBoxDrag(ctx, stage, e) || tryStartSelectedRedactionDrag(ctx, stage, e);
}

function handleOverlayMouseDown(ctx: MouseDownCtx, e: MouseEvent): void {
  const stage = ctx.stageRef.current;
  if (!stage || !stage.contains(e.target as Node) || isActiveTypingTarget(e.target)) return;
  if (e.target instanceof Element && e.target.closest("[data-overlay-box]")) return;
  blurTypingElement();
  if (e.altKey || e.button !== 0 || tryStartExistingSelectionDrag(ctx, stage, e)) return;
  const el = elementBelow(e.clientX, e.clientY);
  const overlayEl = el?.closest<HTMLElement>("[data-edit-overlay]");
  if (overlayEl && ctx.onOverlayPress) {
    ctx.onOverlayPress(overlayEl.dataset.editOverlay!, e.clientX, e.clientY);
    return;
  }
  const hit = findEditableFrom(el);
  if (!hit) {
    handleNonEditableStageClick(ctx, stage, el, e);
    return;
  }
  ctx.select({ sceneId: hit.sceneId, elementId: hit.elementId });
  ctx.dragRef.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
  ctx.setDragOffset({ dx: 0, dy: 0 });
}

function setupOverlayMouseDown(ctx: MouseDownCtx): () => void {
  const onWindowMouseDown = (e: MouseEvent) => handleOverlayMouseDown(ctx, e);
  window.addEventListener("mousedown", onWindowMouseDown);
  return () => window.removeEventListener("mousedown", onWindowMouseDown);
}

interface DragListenersCtx {
  stageRef: OverlayProps["stageRef"];
  playerRef: OverlayProps["playerRef"];
  redactionDragRef: React.MutableRefObject<RedactionDragState | null>;
  redactionRafRef: React.MutableRefObject<number>;
  videoDragRef: React.MutableRefObject<VideoDragState | null>;
  videoRafRef: React.MutableRefObject<number>;
  pipDragRef: React.MutableRefObject<PipDragState | null>;
  pipRafRef: React.MutableRefObject<number>;
  rectDragRef: React.MutableRefObject<RectDragState | null>;
  rectRafRef: React.MutableRefObject<number>;
  rectMoveAltKeyRef: React.MutableRefObject<boolean | null>;
  elResizeRef: React.MutableRefObject<ElResizeState | null>;
  dragRef: React.MutableRefObject<{ x: number; y: number; dx: number; dy: number } | null>;
  selectionRef: React.MutableRefObject<Selection | null>;
  setRectDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setGuides: React.Dispatch<React.SetStateAction<Guide[]>>;
  setElResizeFactor: React.Dispatch<React.SetStateAction<number | null>>;
  setDragOffset: React.Dispatch<React.SetStateAction<{ dx: number; dy: number }>>;
  edits: OverlayProps["edits"];
  settings: OverlayProps["settings"];
  onVideoPreview: OverlayProps["onVideoPreview"];
  onGraphicPreview: OverlayProps["onGraphicPreview"];
  onRedactionPreview: OverlayProps["onRedactionPreview"];
  canvasBox: CanvasBoxFn;
  cues: OverlayProps["cues"];
}

function cancelRafSlot(ref: React.MutableRefObject<number>): void {
  if (!ref.current) return;
  cancelAnimationFrame(ref.current);
  ref.current = 0;
}

function isPointerOverStageVideo(stage: HTMLElement, t: Element | null, clientY: number): boolean {
  if (!t || !stage.contains(t)) return false;
  if (t.closest("button, input, select, textarea, [data-edit-id], [data-edit-scene], [data-caption-word]")) {
    return false;
  }
  return clientY < stage.getBoundingClientRect().bottom - PLAYER_CONTROLS_STRIP_PX;
}

function resolveIdleVideoCursor(ctx: DragListenersCtx, stage: HTMLElement, e: MouseEvent): string {
  const t = e.target instanceof Element ? e.target : null;
  if (!isPointerOverStageVideo(stage, t, e.clientY)) return "";
  const id = findVideoFrom(t);
  const overPip = id !== null && ctx.cues.find((c) => c.id === id)?.layout === "pip-bubble";
  return overPip ? "move" : "grab";
}

function updateOverlayStageCursor(ctx: DragListenersCtx, e: MouseEvent): void {
  const stage = ctx.stageRef.current;
  if (!stage) return;
  if (ctx.rectDragRef.current || ctx.elResizeRef.current || ctx.redactionDragRef.current) return;
  if (ctx.pipDragRef.current) stage.style.cursor = "move";
  else if (ctx.videoDragRef.current) stage.style.cursor = "grabbing";
  else stage.style.cursor = resolveIdleVideoCursor(ctx, stage, e);
}

function moveRedactionDrag(ctx: DragListenersCtx, e: MouseEvent): boolean {
  const redDrag = ctx.redactionDragRef.current;
  if (!redDrag) return false;
  redDrag.dx = e.clientX - redDrag.startX;
  redDrag.dy = e.clientY - redDrag.startY;
  if (!ctx.redactionRafRef.current) {
    ctx.redactionRafRef.current = requestAnimationFrame(() => {
      ctx.redactionRafRef.current = 0;
      const drag = ctx.redactionDragRef.current;
      if (!drag || !ctx.onRedactionPreview) return;
      const next = clampRedactionBoxHandle(drag.startRect, drag.handle, drag.dx / drag.frameW, drag.dy / drag.frameH);
      ctx.onRedactionPreview({ id: drag.id, rect: next });
    });
  }
  return true;
}

function moveElementResize(ctx: DragListenersCtx, e: MouseEvent): boolean {
  const elResize = ctx.elResizeRef.current;
  if (!elResize) return false;
  const d = Math.hypot(e.clientX - elResize.cx, e.clientY - elResize.cy);
  elResize.factor = Math.min(4 / elResize.prior, Math.max(0.05 / elResize.prior, d / elResize.startDist));
  ctx.setElResizeFactor(elResize.factor);
  return true;
}

function moveRectDrag(ctx: DragListenersCtx, e: MouseEvent): boolean {
  const rectDrag = ctx.rectDragRef.current;
  if (!rectDrag) return false;
  rectDrag.dx = e.clientX - rectDrag.x;
  rectDrag.dy = e.clientY - rectDrag.y;
  ctx.rectMoveAltKeyRef.current = e.altKey;
  if (!ctx.rectRafRef.current) {
    ctx.rectRafRef.current = requestAnimationFrame(() => {
      ctx.rectRafRef.current = 0;
      const drag = ctx.rectDragRef.current;
      const canvas = ctx.canvasBox();
      if (!drag || !canvas) return;
      const next = clampGraphicRect(applyBoxHandle(drag.start, drag.handle, drag.dx / canvas.w, drag.dy / canvas.h), ctx.settings);
      if (e.altKey) {
        ctx.setGuides([]);
        ctx.onGraphicPreview({ sceneId: drag.sceneId, rect: next });
      } else {
        const snapped = guideSnap(next, drag.handle, safeAreaFor(ctx.settings), THRESHOLD_FRAC);
        ctx.setGuides(snapped.guides);
        ctx.onGraphicPreview({ sceneId: drag.sceneId, rect: snapped.rect });
      }
    });
  }
  return true;
}

function movePipDrag(ctx: DragListenersCtx, e: MouseEvent): boolean {
  if (!ctx.pipDragRef.current) return false;
  if (!ctx.pipRafRef.current) {
    ctx.pipRafRef.current = requestAnimationFrame(() => {
      ctx.pipRafRef.current = 0;
      const drag = ctx.pipDragRef.current;
      const canvas = ctx.canvasBox();
      if (!drag || !canvas) return;
      const fx = (e.clientX - drag.x) / canvas.w;
      const fy = (e.clientY - drag.y) / canvas.h;
      ctx.edits.patchPip(
        drag.sceneId,
        {
          x: round4(Math.min(Math.max(drag.base.x + fx, 0), 1 - drag.slot.w)),
          y: round4(Math.min(Math.max(drag.base.y + fy, 0), 1 - drag.slot.h)),
        },
        `pip:${drag.sceneId}:drag`,
      );
    });
  }
  return true;
}

function moveVideoDrag(ctx: DragListenersCtx, pageToComposition: () => number, e: MouseEvent): boolean {
  const videoDrag = ctx.videoDragRef.current;
  if (!videoDrag) return false;
  videoDrag.dx = e.clientX - videoDrag.x;
  videoDrag.dy = e.clientY - videoDrag.y;
  if (!ctx.videoRafRef.current) {
    ctx.videoRafRef.current = requestAnimationFrame(() => {
      ctx.videoRafRef.current = 0;
      const drag = ctx.videoDragRef.current;
      if (!drag) return;
      const scale = pageToComposition();
      ctx.onVideoPreview({
        sceneId: drag.sceneId,
        patch: { dx: drag.baseDx + drag.dx * scale, dy: drag.baseDy + drag.dy * scale },
      });
    });
  }
  return true;
}

function finishRedactionDragUp(ctx: DragListenersCtx): boolean {
  const redDrag = ctx.redactionDragRef.current;
  if (!redDrag) return false;
  ctx.redactionDragRef.current = null;
  cancelRafSlot(ctx.redactionRafRef);
  if (redDrag.dx !== 0 || redDrag.dy !== 0) {
    const next = clampRedactionBoxHandle(redDrag.startRect, redDrag.handle, redDrag.dx / redDrag.frameW, redDrag.dy / redDrag.frameH);
    ctx.edits.patchRedaction(redDrag.id, { rect: next }, redDrag.base);
  }
  ctx.onRedactionPreview?.(null);
  return true;
}

function finishElementResizeUp(ctx: DragListenersCtx): boolean {
  const elResize = ctx.elResizeRef.current;
  if (!elResize) return false;
  ctx.elResizeRef.current = null;
  ctx.setElResizeFactor(null);
  if (Math.abs(elResize.factor - 1) > 1e-3) {
    ctx.edits.patchElement(elResize.sceneId, elResize.elementId, {
      scale: Math.round(elResize.prior * elResize.factor * 1000) / 1000,
    });
  }
  return true;
}

function finishRectDragUp(ctx: DragListenersCtx, e: MouseEvent): boolean {
  const rectDrag = ctx.rectDragRef.current;
  if (!rectDrag) return false;
  ctx.rectDragRef.current = null;
  ctx.setRectDragging(false);
  ctx.setGuides([]);
  cancelRafSlot(ctx.rectRafRef);
  const canvas = rectDrag.dx !== 0 || rectDrag.dy !== 0 ? ctx.canvasBox() : null;
  if (canvas) {
    let final = clampGraphicRect(applyBoxHandle(rectDrag.start, rectDrag.handle, rectDrag.dx / canvas.w, rectDrag.dy / canvas.h), ctx.settings);
    if (!(ctx.rectMoveAltKeyRef.current ?? e.altKey)) {
      final = guideSnap(final, rectDrag.handle, safeAreaFor(ctx.settings), THRESHOLD_FRAC).rect;
    }
    ctx.edits.patchGraphicRect(rectDrag.sceneId, { x: round4(final.x), y: round4(final.y), w: round4(final.w), h: round4(final.h) });
  }
  ctx.rectMoveAltKeyRef.current = null;
  ctx.onGraphicPreview(null);
  return true;
}

function finishPipOrVideoUp(ctx: DragListenersCtx, pageToComposition: () => number): boolean {
  if (ctx.pipDragRef.current) {
    ctx.pipDragRef.current = null;
    cancelRafSlot(ctx.pipRafRef);
    return true;
  }
  const videoDrag = ctx.videoDragRef.current;
  if (!videoDrag) return false;
  ctx.videoDragRef.current = null;
  cancelRafSlot(ctx.videoRafRef);
  if (videoDrag.dx !== 0 || videoDrag.dy !== 0) {
    const scale = pageToComposition();
    ctx.edits.patchVideo(videoDrag.sceneId, {
      dx: round1(videoDrag.baseDx + videoDrag.dx * scale),
      dy: round1(videoDrag.baseDy + videoDrag.dy * scale),
    });
  }
  ctx.onVideoPreview(null);
  return true;
}

function commitElementDragPatch(
  ctx: DragListenersCtx,
  sel: { sceneId: string; elementId: string },
  drag: { dx: number; dy: number },
  scale: number,
): void {
  const prior = ctx.edits.doc.scenes[sel.sceneId]?.elements[sel.elementId];
  ctx.edits.patchElement(sel.sceneId, sel.elementId, {
    dx: round1((prior?.dx ?? 0) + drag.dx * scale),
    dy: round1((prior?.dy ?? 0) + drag.dy * scale),
  });
}

function finishElementDragUp(ctx: DragListenersCtx, pageToComposition: () => number): void {
  const drag = ctx.dragRef.current;
  const sel = ctx.selectionRef.current;
  ctx.dragRef.current = null;
  if (!drag || !sel?.elementId) return;
  if (drag.dx !== 0 || drag.dy !== 0) {
    commitElementDragPatch(ctx, { sceneId: sel.sceneId, elementId: sel.elementId }, drag, pageToComposition());
  }
  ctx.setDragOffset({ dx: 0, dy: 0 });
}

function setupOverlayDragListeners(ctx: DragListenersCtx): () => void {
  const pageToComposition = (): number => {
    const playerScale = ctx.playerRef.current?.getScale();
    if (playerScale && playerScale > 0) return 1 / playerScale;
    const stageRect = ctx.stageRef.current?.getBoundingClientRect();
    return stageRect && stageRect.width > 0 ? ctx.settings.width / stageRect.width : 1;
  };
  const onMove = (e: MouseEvent) => {
    updateOverlayStageCursor(ctx, e);
    if (moveRedactionDrag(ctx, e) || moveElementResize(ctx, e) || moveRectDrag(ctx, e)) return;
    if (movePipDrag(ctx, e) || moveVideoDrag(ctx, pageToComposition, e)) return;
    const drag = ctx.dragRef.current;
    if (!drag) return;
    drag.dx = e.clientX - drag.x;
    drag.dy = e.clientY - drag.y;
    ctx.setDragOffset({ dx: drag.dx, dy: drag.dy });
  };
  const onUp = (e: MouseEvent) => {
    if (finishRedactionDragUp(ctx) || finishElementResizeUp(ctx)) return;
    if (finishRectDragUp(ctx, e) || finishPipOrVideoUp(ctx, pageToComposition)) return;
    finishElementDragUp(ctx, pageToComposition);
  };
  return attachWindowDragListeners(onMove, onUp);
}

interface KeyDownCtx {
  select: (next: Selection | null) => void;
  edits: OverlayProps["edits"];
  captionEdit: CaptionEditState | null;
  onSave: OverlayProps["onSave"];
  playerRef: OverlayProps["playerRef"];
  stageRef: OverlayProps["stageRef"];
  onTransport: OverlayProps["onTransport"];
  cue: OverlayProps["cue"];
  cues: OverlayProps["cues"];
  settings: OverlayProps["settings"];
  onToggleHelp: OverlayProps["onToggleHelp"];
  onRequestDelete: OverlayProps["onRequestDelete"];
  fromLive: (sec: number) => number;
  hasOldClockPreimage: (liveSec: number) => boolean;
  toSourceSec: ((liveSec: number) => number) | null;
  onClockRefused: (message: string) => void;
  autoRedactionIds: OverlayProps["autoRedactionIds"];
  onSelectRedaction: OverlayProps["onSelectRedaction"];
  selectionRef: React.MutableRefObject<Selection | null>;
  redactionSelectionRef: React.MutableRefObject<string | null>;
}

function isTypingContext(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

function isTextEntry(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement) return true;
  if (active instanceof HTMLElement && active.isContentEditable) return true;
  return (
    active instanceof HTMLInputElement &&
    !["range", "checkbox", "radio", "button"].includes(active.type)
  );
}

function yieldFocus(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && !isTextEntry()) active.blur();
}

function isProseFocused(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLTextAreaElement || (active instanceof HTMLElement && active.isContentEditable);
}

function commitSplitAt(ctx: KeyDownCtx, t: number): void {
  const target = ctx.cues.find((c) => t >= c.startSec + SPLIT_MIN_PIECE_SEC && t <= c.endSec - SPLIT_MIN_PIECE_SEC);
  if (!target) return;
  const src = ctx.toSourceSec === null ? undefined : Math.round(ctx.toSourceSec(t) * 1000) / 1000;
  const at = ctx.hasOldClockPreimage(t) ? Math.round(ctx.fromLive(t) * 1000) / 1000 : undefined;
  if (at === undefined && src === undefined) {
    ctx.onClockRefused("Can't split here: this moment isn't anchorable yet. Render once and try again.");
    return;
  }
  ctx.edits.addSplit({ at, src });
}

function handleSplitKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isProseFocused()) return;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  e.preventDefault();
  const player = ctx.playerRef.current;
  if (!player) return;
  commitSplitAt(ctx, player.getCurrentFrame() / ctx.settings.fps);
}

function handleModArrowKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  e.preventDefault();
  const player = ctx.playerRef.current;
  if (!player) return;
  const t = player.getCurrentFrame() / ctx.settings.fps;
  const idx = ctx.cues.findIndex((c) => t >= c.startSec && t < c.endSec);
  const target = ctx.cues[(idx === -1 ? 0 : idx) + (e.key === "ArrowRight" ? 1 : -1)];
  if (!target) return;
  player.seekTo(Math.round(target.startSec * ctx.settings.fps));
  ctx.select({ sceneId: target.id, elementId: null });
}

function handleModifierShortcut(ctx: KeyDownCtx, e: KeyboardEvent): boolean {
  const lower = e.key.toLowerCase();
  if (lower === "z") {
    e.preventDefault();
    if (e.shiftKey) ctx.edits.redo();
    else ctx.edits.undo();
    return true;
  }
  if (lower === "y") {
    e.preventDefault();
    ctx.edits.redo();
    return true;
  }
  if (lower === "s") {
    e.preventDefault();
    ctx.onSave();
    return true;
  }
  if (lower === "b") {
    handleSplitKey(ctx, e);
    return true;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    handleModArrowKey(ctx, e);
    return true;
  }
  return false;
}

function handleSpaceKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.tagName === "BUTTON" && ctx.stageRef.current?.contains(active)) {
    return;
  }
  yieldFocus();
  e.preventDefault();
  ctx.playerRef.current?.toggle();
}

function handleAltArrowKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  const sel = ctx.selectionRef.current;
  const step = e.key === "ArrowRight" ? 1 : -1;
  const idx = sel ? ctx.cues.findIndex((c) => c.id === sel.sceneId) : -1;
  const next = sel
    ? (idx === -1 ? undefined : ctx.cues[idx + step])
    : ctx.cues[e.key === "ArrowRight" ? 0 : ctx.cues.length - 1];
  if (!next) return;
  e.preventDefault();
  ctx.select({ sceneId: next.id, elementId: null });
}

function tryDeleteSelectedRedaction(ctx: KeyDownCtx, e: KeyboardEvent): boolean {
  const activeRedId = ctx.redactionSelectionRef.current;
  if (!activeRedId || !ctx.onSelectRedaction) return false;
  e.preventDefault();
  ctx.edits.removeRedaction(activeRedId, ctx.autoRedactionIds?.has(activeRedId));
  ctx.onSelectRedaction(null);
  return true;
}

function handleDeleteKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTypingContext() || tryDeleteSelectedRedaction(ctx, e)) return;
  const sel = ctx.selectionRef.current;
  if (!sel || sel.elementId !== null || ctx.cue?.id !== sel.sceneId) return;
  const plan = deletePlanFor(ctx.cue, ctx.edits.doc);
  if (!plan) return;
  e.preventDefault();
  ctx.onRequestDelete(plan);
}

function handlePlainArrowKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (e.altKey) {
    handleAltArrowKey(ctx, e);
    return;
  }
  if (isTypingContext()) return;
  e.preventDefault();
  const player = ctx.playerRef.current;
  if (player) player.seekTo(Math.max(0, player.getCurrentFrame() + (e.key === "ArrowRight" ? 1 : -1)));
}

function handleTransportKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  yieldFocus();
  e.preventDefault();
  ctx.onTransport(e.key.toUpperCase() as "J" | "K" | "L");
}

function handleUtilityKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (!e.altKey && e.key === "?" && !isTypingContext()) {
    e.preventDefault();
    ctx.onToggleHelp();
    return;
  }
  if (e.key === "Delete" || e.key === "Backspace") handleDeleteKey(ctx, e);
}

function handlePlainKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (e.key === " ") {
    handleSpaceKey(ctx, e);
    return;
  }
  if (["j", "k", "l"].includes(e.key.toLowerCase())) {
    handleTransportKey(ctx, e);
    return;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    handlePlainArrowKey(ctx, e);
    return;
  }
  handleUtilityKey(ctx, e);
}

function setupOverlayKeyDown(ctx: KeyDownCtx): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (ctx.captionEdit !== null) return;
    if (e.key === "Escape") {
      if (isTypingContext()) (document.activeElement as HTMLElement | null)?.blur();
      else ctx.select(null);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      handleModifierShortcut(ctx, e);
      return;
    }
    handlePlainKey(ctx, e);
  };
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}

const ElementSelectionChrome: React.FC<{ elementId: string }> = ({ elementId }) => (
  <>
    <div
      style={{
        position: "absolute",
        bottom: "100%",
        left: 0,
        marginBottom: 4,
        fontSize: 10,
        fontFamily: "ui-monospace, 'SF Mono', monospace",
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        color: "#0B0B0E",
        background: "#ffe14d",
        padding: "2px 6px",
        borderRadius: 3,
        whiteSpace: "nowrap",
      }}
    >
      {elementId}
    </div>
    {(["nw", "ne", "se", "sw"] as const).map((h) => (
      <div
        key={h}
        data-el-handle={h}
        data-testid={`el-handle-${h}`}
        style={{ ...elHandleBase, ...HANDLE_POS[h] }}
      />
    ))}
  </>
);

const SceneBoxHandles: React.FC = () => (
  <>
    {(["top", "bottom", "left", "right"] as const).map((side) => (
      <div
        key={side}
        data-box-handle="move"
        data-testid={side === "top" ? "box-handle-move" : `box-handle-move-${side}`}
        style={{ ...moveEdgeBase, ...MOVE_EDGES[side] }}
      />
    ))}
    {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map((h) => (
      <div
        key={h}
        data-box-handle={h}
        data-testid={`box-handle-${h}`}
        style={{ ...boxHandleBase, ...HANDLE_POS[h] }}
      />
    ))}
  </>
);

const SelectionOverlayBox: React.FC<{
  boxRef: React.RefObject<HTMLDivElement>;
  rect: DOMRect;
  selection: Selection;
  dragOffset: { dx: number; dy: number };
  elResizeFactor: number | null;
  cue: OverlayProps["cue"];
}> = ({ boxRef, rect, selection, dragOffset, elResizeFactor, cue }) => {
  const factor = elResizeFactor ?? 1;
  const isElement = Boolean(selection.elementId);
  const showSceneHandles = !isElement && Boolean(cue && cue.kind !== "plain");
  return (
    <div
      ref={boxRef}
      data-testid="overlay-box"
      style={{
        position: "fixed",
        pointerEvents: "auto",
        left: rect.left + dragOffset.dx - HANDLE / 2 + (rect.width * (1 - factor)) / 2,
        top: rect.top + dragOffset.dy - HANDLE / 2 + (rect.height * (1 - factor)) / 2,
        width: rect.width * factor + HANDLE,
        height: rect.height * factor + HANDLE,
        border: isElement ? "2px dashed #ffe14d" : "2px dashed #5b8cff",
        borderRadius: 4,
        boxShadow: "0 0 0 1px rgba(0,0,0,0.35)",
        cursor: isElement ? "grab" : "default",
      }}
    >
      {selection.elementId ? <ElementSelectionChrome elementId={selection.elementId} /> : null}
      {showSceneHandles ? <SceneBoxHandles /> : null}
    </div>
  );
};

const RedactionOverlayBox: React.FC<{
  redactionBoxRef: React.RefObject<HTMLDivElement>;
  redactionBoxRect: DOMRect;
  redactionSelection: string;
}> = ({ redactionBoxRef, redactionBoxRect, redactionSelection }) => (
  <div
    ref={redactionBoxRef}
    data-testid="redaction-overlay-box"
    style={{
      position: "fixed",
      pointerEvents: "auto",
      boxSizing: "border-box",
      left: redactionBoxRect.left,
      top: redactionBoxRect.top,
      width: redactionBoxRect.width,
      height: redactionBoxRect.height,
      border: "2px dashed #5b8cff",
      borderRadius: 4,
      boxShadow: "0 0 0 1px rgba(0,0,0,0.45)",
      cursor: "move",
      zIndex: 8,
    }}
  >
    <div
      style={{
        position: "absolute",
        bottom: "100%",
        left: 0,
        marginBottom: 4,
        fontSize: 10,
        fontFamily: "ui-monospace, 'SF Mono', monospace",
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        color: "#fff",
        background: "#5b8cff",
        padding: "2px 6px",
        borderRadius: 3,
        whiteSpace: "nowrap",
        pointerEvents: "none",
      }}
    >
      {redactionSelection}
    </div>
    {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map((h) => (
      <div
        key={h}
        data-redaction-handle={h}
        data-testid={`redaction-handle-${h}`}
        style={{ ...boxHandleBase, ...HANDLE_POS[h] }}
      />
    ))}
  </div>
);

const CaptionEditInput: React.FC<{
  captionEdit: CaptionEditState;
  onDraftChange: (draft: string) => void;
  onCommit: (trimmed: string) => void;
  onCancel: () => void;
}> = ({ captionEdit, onDraftChange, onCommit, onCancel }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <input
      ref={inputRef}
      aria-label="Edit caption word"
      data-testid="caption-edit"
      value={captionEdit.draft}
      onChange={(e) => onDraftChange(e.target.value)}
      onBlur={() => {
        const trimmed = captionEdit.draft.trim();
        if (trimmed) onCommit(trimmed);
        onCancel();
      }}
      onKeyDown={(e) => handleInlineEditKeyDown(e, onCancel)}
      style={{
        position: "fixed",
        pointerEvents: "auto",
        left: captionEdit.rect.left - 4,
        top: captionEdit.rect.top - 4,
        width: Math.max(captionEdit.rect.width + 40, 90),
        height: captionEdit.rect.height + 8,
        fontSize: Math.max(13, Math.min(captionEdit.rect.height * 0.7, 28)),
        fontFamily: "var(--font-sans)",
        fontWeight: 800,
        border: "2px solid #FFE14D",
        borderRadius: 4,
        padding: "0 4px",
        background: "#0B0B0E",
        color: "#fff",
        zIndex: 11,
      }}
    />
  );
};


/**
 * A transparent layer above the `<Player>` that turns clicks into a
 * selection, drags into `patchElement` nudges, and a double-click into
 * inline text editing. It never blocks the player's own controls: only the
 * box and its edit input accept pointer events, everything else passes
 * clicks straight through to `elementFromPoint`.
 */

function measureCanvasBox(
  stage: HTMLElement | null,
  scale: number | undefined,
  settings: OverlayProps["settings"],
) {
  const host =
    stage?.querySelector(".__remotion-player")?.getBoundingClientRect() ??
    stage?.getBoundingClientRect();
  if (!host || !scale || scale <= 0) return null;
  const w = settings.width * scale;
  const h = settings.height * scale;
  return { left: host.left + (host.width - w) / 2, top: host.top + (host.height - h) / 2, w, h };
}

function trackElementRect(
  measure: () => DOMRect | null,
  setRect: (next: DOMRect | null) => void,
): () => void {
  let raf: number;
  let prev: DOMRect | null | undefined;
  const tick = () => {
    const next = measure();
    if (prev === undefined || !sameRect(prev, next)) {
      prev = next;
      setRect(next);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

function trackSelectionRect(
  stageRef: React.RefObject<HTMLElement>,
  selection: Selection | null,
  setRect: (next: DOMRect | null) => void,
): (() => void) | void {
  if (!selection) {
    setRect(null);
    return;
  }
  return trackElementRect(() => {
    const stage = stageRef.current;
    if (!stage) return null;
    return selection.elementId
      ? rectOf(stage, selection.sceneId, selection.elementId)
      : stage.querySelector<HTMLElement>(`[data-edit-scene="${selection.sceneId}"]`)
          ?.getBoundingClientRect() ?? null;
  }, setRect);
}

function trackRedactionRect(
  stageRef: React.RefObject<HTMLElement>,
  redactionSelection: string | null,
  setRect: (next: DOMRect | null) => void,
): (() => void) | void {
  if (!redactionSelection) {
    setRect(null);
    return;
  }
  return trackElementRect(() => {
    const stage = stageRef.current;
    if (!stage) return null;
    const r =
      stage
        .querySelector<HTMLElement>(`[data-redaction-id="${redactionSelection}"]`)
        ?.getBoundingClientRect() ?? null;
    return r && r.width > 0 && r.height > 0 ? r : null;
  }, setRect);
}

function editorOwnsPointerDown(
  stage: HTMLElement,
  e: PointerEvent,
  selectionRef: React.RefObject<Selection | null>,
  boxRef: React.RefObject<HTMLDivElement>,
  redactionSelectionRef: React.RefObject<string | null>,
  redactionBoxRef: React.RefObject<HTMLDivElement>,
): boolean {
  const target = e.target as Node;
  if (selectionRef.current?.elementId && boxRef.current?.contains(target)) return true;
  if (redactionSelectionRef.current && redactionBoxRef.current?.contains(target)) return true;
  const below = elementBelow(e.clientX, e.clientY);
  return (
    findRedactionAt(stage, e.clientX, e.clientY) !== null ||
    findEditableFrom(below) !== null ||
    below?.closest("[data-edit-overlay]") != null
  );
}

function setupPointerDownCapture(
  stageRef: React.RefObject<HTMLElement>,
  selectionRef: React.RefObject<Selection | null>,
  boxRef: React.RefObject<HTMLDivElement>,
  redactionSelectionRef: React.RefObject<string | null>,
  redactionBoxRef: React.RefObject<HTMLDivElement>,
): () => void {
  const onPointerDownCapture = (e: PointerEvent) => {
    const stage = stageRef.current;
    if (!stage || !stage.contains(e.target as Node) || e.altKey || e.button !== 0) return;
    if (editorOwnsPointerDown(stage, e, selectionRef, boxRef, redactionSelectionRef, redactionBoxRef)) {
      e.stopPropagation();
    }
  };
  window.addEventListener("pointerdown", onPointerDownCapture, true);
  return () => window.removeEventListener("pointerdown", onPointerDownCapture, true);
}

function setupCaptionDoubleClick(
  stageRef: React.RefObject<HTMLElement>,
  setCaptionEdit: (next: CaptionEditState | null) => void,
): () => void {
  const onDoubleClick = (e: MouseEvent) => {
    const stage = stageRef.current;
    if (!stage || !stage.contains(e.target as Node)) return;
    const word = elementBelow(e.clientX, e.clientY)?.closest<HTMLElement>("[data-caption-word]");
    if (!word) return;
    e.preventDefault();
    const srcStart = captionSrcFromAttribute(word.dataset.captionSrc);
    const was = word.dataset.captionText ?? "";
    if (srcStart === null || !was) return;
    setCaptionEdit({ srcStart, was, draft: was, rect: word.getBoundingClientRect() });
  };
  window.addEventListener("dblclick", onDoubleClick);
  return () => window.removeEventListener("dblclick", onDoubleClick);
}

function useOverlayMediaDragRefs() {
  const redactionBoxRef = useRef<HTMLDivElement>(null);
  const redactionDragRef = useRef<RedactionDragState | null>(null);
  const redactionRafRef = useRef(0);
  const videoDragRef = useRef<VideoDragState | null>(null);
  const videoRafRef = useRef(0);
  const pipDragRef = useRef<PipDragState | null>(null);
  const pipRafRef = useRef(0);
  return { redactionBoxRef, redactionDragRef, redactionRafRef, videoDragRef, videoRafRef, pipDragRef, pipRafRef };
}

function useOverlayDragRefs() {
  const media = useOverlayMediaDragRefs();
  const rectDragRef = useRef<RectDragState | null>(null);
  const rectRafRef = useRef(0);
  const rectMoveAltKeyRef = useRef<boolean | null>(null);
  const elResizeRef = useRef<ElResizeState | null>(null);
  const dragRef = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  return { ...media, rectDragRef, rectRafRef, rectMoveAltKeyRef, elResizeRef, dragRef, boxRef };
}

function useOverlayVisualState() {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [redactionBoxRect, setRedactionBoxRect] = useState<DOMRect | null>(null);
  const [rectDragging, setRectDragging] = useState(false);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [elResizeFactor, setElResizeFactor] = useState<number | null>(null);
  const [captionEdit, setCaptionEdit] = useState<CaptionEditState | null>(null);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  return {
    rect, setRect, redactionBoxRect, setRedactionBoxRect, rectDragging, setRectDragging,
    guides, setGuides, elResizeFactor, setElResizeFactor, captionEdit, setCaptionEdit,
    dragOffset, setDragOffset,
  };
}

function useOverlayTrackEffects(
  stageRef: React.RefObject<HTMLElement>,
  selection: Selection | null,
  setRect: (next: DOMRect | null) => void,
  redactionSelection: string | null,
  setRedactionBoxRect: (next: DOMRect | null) => void,
  selectionRef: React.RefObject<Selection | null>,
  boxRef: React.RefObject<HTMLDivElement>,
  redactionSelectionRef: React.RefObject<string | null>,
  redactionBoxRef: React.RefObject<HTMLDivElement>,
  setCaptionEdit: (next: CaptionEditState | null) => void,
) {
  useEffect(() => trackSelectionRect(stageRef, selection, setRect), [stageRef, selection, setRect]);
  useEffect(
    () => trackRedactionRect(stageRef, redactionSelection, setRedactionBoxRect),
    [stageRef, redactionSelection, setRedactionBoxRect],
  );
  useEffect(
    () =>
      setupPointerDownCapture(stageRef, selectionRef, boxRef, redactionSelectionRef, redactionBoxRef),
    [stageRef, selectionRef, boxRef, redactionSelectionRef, redactionBoxRef],
  );
  useEffect(() => setupCaptionDoubleClick(stageRef, setCaptionEdit), [stageRef, setCaptionEdit]);
}

function useOverlayState({
  stageRef,
  selection,
  onSelect,
  edits,
  onSave,
  settings,
  playerRef,
  onTransport,
  onVideoPreview,
  onGraphicPreview,
  cue,
  cues,
  onToggleHelp,
  onRequestDelete,
  fromLive = IDENTITY_FROM_LIVE,
  hasOldClockPreimage = ALWAYS_TRUE,
  toSourceSec = null,
  onClockRefused = NOOP_CLOCK_REFUSED,
  onOverlayPress,
  redactionSelection = null,
  onSelectRedaction,
  activeRedactions = EMPTY_REDACTIONS,
  autoRedactionIds,
  onRedactionPreview,
}: OverlayProps) {
  const {
    redactionBoxRef, redactionDragRef, redactionRafRef, videoDragRef, videoRafRef,
    pipDragRef, pipRafRef, rectDragRef, rectRafRef, rectMoveAltKeyRef, elResizeRef,
    dragRef, boxRef,
  } = useOverlayDragRefs();
  const {
    rect, setRect, redactionBoxRect, setRedactionBoxRect, rectDragging, setRectDragging,
    guides, setGuides, elResizeFactor, setElResizeFactor, captionEdit, setCaptionEdit,
    dragOffset, setDragOffset,
  } = useOverlayVisualState();
  const redactionSelectionRef = useRef(redactionSelection);
  useEffect(() => {
    redactionSelectionRef.current = redactionSelection;
  }, [redactionSelection]);
  const selectionRef = useRef(selection);
  const select = useCallback(
    (next: Selection | null) => {
      selectionRef.current = next;
      onSelect(next);
    },
    [onSelect],
  );
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  /**
   * The canvas's page-px box. The Player letterboxes its canvas centred
   * inside its container, so the origin is the container centre minus half
   * the scaled composition; `getScale()` is the authoritative size factor
   * (the same reasoning as `pageToComposition` below).
   */
  const canvasBox = useCallback(
    () => measureCanvasBox(stageRef.current, playerRef.current?.getScale(), settings),
    [stageRef, playerRef, settings],
  );

  useOverlayTrackEffects(stageRef, selection, setRect, redactionSelection, setRedactionBoxRect, selectionRef, boxRef, redactionSelectionRef, redactionBoxRef, setCaptionEdit);

  // The hit layer itself is `pointer-events: none` (see the returned JSX)
  // so it never blocks the Player's own controls: a click on play/pause or
  // the scrub bar lands on the Player's real DOM, not on this overlay, and
  // therefore never bubbles through a handler attached to the overlay's own
  // node. So selection is driven by a `window`-level `mousedown` listener
  // instead, which inspects `e.target`/coordinates but never calls
  // `preventDefault`/`stopPropagation` on the mouse events — the native
  // click underneath still fires normally for everything the capture
  // listener above chose not to swallow.

  useEffect(
    () =>
      setupOverlayMouseDown({
        stageRef,
        boxRef,
        redactionBoxRef,
        redactionSelectionRef,
        redactionDragRef,
        videoDragRef,
        pipDragRef,
        rectDragRef,
        rectMoveAltKeyRef,
        elResizeRef,
        dragRef,
        selectionRef,
        select,
        setRectDragging,
        setElResizeFactor,
        setDragOffset,
        edits,
        canvasBox,
        cues,
        settings,
        activeRedactions,
        onSelectRedaction,
        onOverlayPress,
      }),
    [stageRef, select, edits, canvasBox, cues, settings, activeRedactions, onSelectRedaction, onOverlayPress, boxRef, redactionBoxRef, redactionDragRef, videoDragRef, pipDragRef, rectDragRef, rectMoveAltKeyRef, elResizeRef, dragRef, setRectDragging, setElResizeFactor, setDragOffset],
  );

  useEffect(
    () =>
      setupOverlayDragListeners({
        stageRef,
        playerRef,
        redactionDragRef,
        redactionRafRef,
        videoDragRef,
        videoRafRef,
        pipDragRef,
        pipRafRef,
        rectDragRef,
        rectRafRef,
        rectMoveAltKeyRef,
        elResizeRef,
        dragRef,
        selectionRef,
        setRectDragging,
        setGuides,
        setElResizeFactor,
        setDragOffset,
        edits,
        settings,
        onVideoPreview,
        onGraphicPreview,
        onRedactionPreview,
        canvasBox,
        cues,
      }),
    [edits, stageRef, settings, playerRef, onVideoPreview, onGraphicPreview, onRedactionPreview, canvasBox, cues, redactionDragRef, redactionRafRef, videoDragRef, videoRafRef, pipDragRef, pipRafRef, rectDragRef, rectRafRef, rectMoveAltKeyRef, elResizeRef, dragRef, setRectDragging, setGuides, setElResizeFactor, setDragOffset],
  );

  // Element INLINE editing is gone (R12 §49, the author's call): the
  // floating input painted over the element while the un-edited render was
  // still visible behind it, so you judged a mixture of old pixels and new
  // value. Text edits live in the Inspector's panel now — which also covers
  // the array-backed line-N/node-N/message-N ids via buildArrayPatch, so
  // nothing the double-click could reach was lost. Caption words keep THEIR
  // double-click below: that flow edits a different document (the caption
  // stream), positions beside the word rather than over a graphic, and §49
  // explicitly left it as its own decision.

  // Double-click on a caption word opens an in-place retype (PLAN Task 7,
  // scope (a): 1:1 text swap, timing untouched). Window-level because the
  // caption spans live inside the Player's DOM, not the overlay's. Resolved
  // through the `elementBelow` WALK, not a bare elementFromPoint (R15 §57):
  // the Player's transport strip keeps pointer events even while faded out,
  // and in a short preview (landscape at the old fixed width) it covered the
  // exact band captions sit in — the bare hit returned the transport's div
  // and the retype never opened. The walk drills through pointer-eating
  // layers but STOPS at real controls (buttons, inputs), so a double-click
  // on the transport's own buttons stays the Player's (§57b).

  useEffect(
    () =>
      setupOverlayKeyDown({
        select,
        edits,
        captionEdit,
        onSave,
        playerRef,
        stageRef,
        onTransport,
        cue,
        cues,
        settings,
        onToggleHelp,
        onRequestDelete,
        fromLive,
        hasOldClockPreimage,
        toSourceSec,
        onClockRefused,
        autoRedactionIds,
        onSelectRedaction,
        selectionRef,
        redactionSelectionRef,
      }),
    [
      select,
      edits,
      captionEdit,
      onSave,
      playerRef,
      stageRef,
      onTransport,
      cue,
      cues,
      settings,
      onToggleHelp,
      onRequestDelete,
      fromLive,
      hasOldClockPreimage,
      toSourceSec,
      onClockRefused,
      autoRedactionIds,
      onSelectRedaction,
      onOverlayPress,
    ],
  );


  return {
    rect,
    redactionBoxRect,
    redactionBoxRef,
    rectDragging,
    guides,
    elResizeFactor,
    captionEdit,
    setCaptionEdit,
    dragOffset,
    boxRef,
  };
}

export const Overlay: React.FC<OverlayProps> = (props) => {
  const {
    rect,
    redactionBoxRect,
    redactionBoxRef,
    rectDragging,
    guides,
    elResizeFactor,
    captionEdit,
    setCaptionEdit,
    dragOffset,
    boxRef,
  } = useOverlayState(props);
  const { selection, edits, settings, cue, redactionSelection = null } = props;
  const showSafeArea = dragOffset.dx !== 0 || dragOffset.dy !== 0 || rectDragging;
  const safeArea = showSafeArea ? safeAreaFor(settings) : null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {safeArea ? (
        <div
          data-testid="safe-area-guide"
          style={{
            position: "absolute",
            left: `${safeArea.left * 100}%`,
            top: `${safeArea.top * 100}%`,
            right: `${safeArea.right * 100}%`,
            bottom: `${safeArea.bottom * 100}%`,
            border: "1px dashed rgba(255, 225, 77, 0.45)",
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.18)",
            pointerEvents: "none",
          }}
        />
      ) : null}
      {guides.map((g) => (
        <div
          key={g.axis}
          data-testid={`guide-${g.axis}`}
          style={{
            position: "absolute",
            pointerEvents: "none",
            background: "#FFE14D",
            ...(g.axis === "x"
              ? { left: `${g.at * 100}%`, top: 0, bottom: 0, width: 1 }
              : { top: `${g.at * 100}%`, left: 0, right: 0, height: 1 }),
          }}
        />
      ))}
      {rect && selection ? (
        <SelectionOverlayBox
          boxRef={boxRef}
          rect={rect}
          selection={selection}
          dragOffset={dragOffset}
          elResizeFactor={elResizeFactor}
          cue={cue}
        />
      ) : null}
      {redactionBoxRect && redactionSelection ? (
        <RedactionOverlayBox
          redactionBoxRef={redactionBoxRef}
          redactionBoxRect={redactionBoxRect}
          redactionSelection={redactionSelection}
        />
      ) : null}
      {captionEdit ? (
        <CaptionEditInput
          captionEdit={captionEdit}
          onDraftChange={(draft) => setCaptionEdit((prev) => (prev ? { ...prev, draft } : null))}
          onCommit={(trimmed) => edits.patchCaption(captionEdit.srcStart, trimmed, captionEdit.was)}
          onCancel={() => setCaptionEdit(null)}
        />
      ) : null}
    </div>
  );
};
