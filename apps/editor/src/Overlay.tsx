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

function setupOverlayMouseDown(ctx: MouseDownCtx): () => void {
  const { activeRedactions, boxRef, canvasBox, cues, dragRef, edits, elResizeRef, onSelectRedaction, pipDragRef, rectDragRef, rectMoveAltKeyRef, redactionBoxRef, redactionDragRef, redactionSelectionRef, select, selectionRef, setDragOffset, setElResizeFactor, setRectDragging, settings, stageRef, videoDragRef } = ctx;
  const onWindowMouseDown = (e: MouseEvent) => {
    const stage = stageRef.current;
    if (!stage) return;
    // Ignore clicks outside the stage entirely (topbar, sidebar, etc.) —
    // this listener is global precisely so pass-through works, but it must
    // not react to unrelated clicks.
    if (!stage.contains(e.target as Node)) return;
    // A mousedown that lands INSIDE the currently-focused field is the
    // field being USED — placing the cursor, drag-selecting text in the
    // caption editor — not a click away from it. The caption editor
    // commits-and-closes on blur, so blurring here killed the edit box the
    // double-click had just opened (field report 2026-08-07). Return
    // outright rather than merely skipping the blur: the hit-test below
    // would otherwise re-resolve whatever sits UNDER the editor and change
    // the selection mid-edit. (`contains` includes the node itself.)
    const active = document.activeElement;
    if (
      (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
      active.contains(e.target as Node)
    ) {
      return;
    }
    // Player-area mousedown (bug 6, PLAN 2026-08-04 Task 2): a click on the
    // stage — selecting a scene, dragging an element — should never leave
    // a stale Inspector field eating the keystrokes that follow. See
    // `blurTypingElement`'s own comment for why this only drops focus,
    // never a value.
    blurTypingElement();
    // View gestures (§55b): Alt-drag and middle-drag pan the magnified
    // preview — App owns them. They must not select, deselect, or arm any
    // edit drag here.
    if (e.altKey || e.button !== 0) return;
    // A mousedown that landed on the selection box itself continues
    // manipulating the CURRENT selection — but only when that selection is
    // an actual ELEMENT. An element's box exactly overlays that one
    // element, so any click inside it really is "drag this again". A
    // SCENE-level selection's box (`elementId: null`) instead covers the
    // entire slot — every element inside the scene visually sits under it
    // — so treating any click there as "continue the scene drag" would
    // silently swallow clicks meant for elements inside the scene (the
    // scene selection isn't draggable at all: `mouseup` bails out on
    // `!sel?.elementId`). Falling through to the `elementBelow` hit-test
    // below re-resolves what's actually under the cursor instead —
    // `elementBelow` already walks through arbitrary pointer-events:auto
    // layers (including this very box) to find the real tagged leaf.
    // A press on an ELEMENT corner handle (R12 §47) resizes rather than
    // moves — checked before the box-body branch below, which would read
    // any press inside the box as the start of a move drag.
    const elHandle =
      e.target instanceof Element ? e.target.closest<HTMLElement>("[data-el-handle]") : null;
    const elSel = selectionRef.current;
    if (elHandle && elSel?.elementId) {
      const r = rectOf(stage, elSel.sceneId, elSel.elementId);
      if (r) {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const startDist = Math.hypot(e.clientX - cx, e.clientY - cy);
        if (startDist > 2) {
          const prior = edits.doc.scenes[elSel.sceneId]?.elements[elSel.elementId]?.scale ?? 1;
          elResizeRef.current = {
            sceneId: elSel.sceneId,
            elementId: elSel.elementId,
            cx,
            cy,
            startDist,
            prior,
            factor: 1,
          };
          setElResizeFactor(1);
        }
      }
      return;
    }
    if (selectionRef.current?.elementId && boxRef.current?.contains(e.target as Node)) {
      dragRef.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
      setDragOffset({ dx: 0, dy: 0 });
      return;
    }
    // A press on a BOX HANDLE (R11 Task 2) transforms the graphic slot.
    // Checked on the raw topmost target, before the hit walk — the walk
    // would disable the handle and drill straight past it. The handles
    // only render for a scene-level selection of a graphic cue, so the
    // guard here is just "is one under the pointer".
    const handleEl =
      e.target instanceof Element ? e.target.closest<HTMLElement>("[data-box-handle]") : null;
    const handleSel = selectionRef.current;
    if (handleEl && handleSel && !handleSel.elementId) {
      const node = stage.querySelector<HTMLElement>(
        `[data-edit-scene="${handleSel.sceneId}"]`,
      );
      const canvas = canvasBox();
      if (node && canvas) {
        const r = node.getBoundingClientRect();
        rectMoveAltKeyRef.current = null;
        rectDragRef.current = {
          sceneId: handleSel.sceneId,
          handle: handleEl.dataset.boxHandle as BoxHandle,
          x: e.clientX,
          y: e.clientY,
          dx: 0,
          dy: 0,
          start: {
            x: (r.left - canvas.left) / canvas.w,
            y: (r.top - canvas.top) / canvas.h,
            w: r.width / canvas.w,
            h: r.height / canvas.h,
          },
        };
        setRectDragging(true);
      }
      return;
    }
    const redactionFrameDims = (id: string): { w: number; h: number } | null => {
      const node = stage.querySelector<HTMLElement>(`[data-redaction-id="${id}"]`);
      const pr = node?.parentElement?.getBoundingClientRect();
      if (pr && pr.width > 0 && pr.height > 0) return { w: pr.width, h: pr.height };
      const canvas = canvasBox();
      return canvas ? { w: canvas.w, h: canvas.h } : null;
    };
    const startRedactionDrag = (id: string, handle: BoxHandle): boolean => {
      const base = activeRedactions.find((r) => r.id === id);
      const dims = redactionFrameDims(id);
      if (!base || !dims) return false;
      redactionDragRef.current = {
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
    };
    const redHandleEl =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-redaction-handle]")
        : null;
    const curRedId = redactionSelectionRef.current;
    if (redHandleEl && curRedId) {
      if (startRedactionDrag(curRedId, redHandleEl.dataset.redactionHandle as BoxHandle)) return;
    }
    if (curRedId && redactionBoxRef.current?.contains(e.target as Node)) {
      if (startRedactionDrag(curRedId, "move")) return;
    }
    const el = elementBelow(e.clientX, e.clientY);
    const hit = findEditableFrom(el);
    if (!hit) {
      const hitRedactionId = findRedactionAt(stage, e.clientX, e.clientY);
      if (hitRedactionId && onSelectRedaction) {
        onSelectRedaction(hitRedactionId);
        startRedactionDrag(hitRedactionId, "move");
        return;
      }
      // Missed every tagged leaf — still select the scene itself if the
      // click landed inside one, so the Inspector can offer scene-level
      // controls instead of going straight back to the theme panel.
      const scene = el?.closest<HTMLElement>("[data-edit-scene]");
      if (scene) {
        select({ sceneId: scene.dataset.editScene!, elementId: null });
        return;
      }
      // No element, no scene box — the picture itself. Grab it (PLAN Task
      // B): select the active cue and arm a drag-to-pan of its framing.
      // The bottom strip stays the Player's (its transport lives there).
      const videoSceneId = findVideoFrom(el);
      const stageBottom = stage.getBoundingClientRect().bottom;
      if (videoSceneId && e.clientY < stageBottom - PLAYER_CONTROLS_STRIP_PX) {
        select({ sceneId: videoSceneId, elementId: null });
        // The pip bubble (R21 §107): in this layout the picture IS the
        // bubble, and dragging the thing under the cursor should move IT.
        // Plain drag repositions the bubble; ⌥-drag keeps the framing pan
        // (⌥ already means "pan" on this stage — the view hint says so).
        const pipCue = cues.find((c) => c.id === videoSceneId);
        if (pipCue?.layout === "pip-bubble" && !e.altKey) {
          const slot = layoutSlots("pip-bubble", undefined, [], settings).video.rect;
          pipDragRef.current = {
            sceneId: videoSceneId,
            x: e.clientX,
            y: e.clientY,
            base: { x: pipCue.pip?.x ?? slot.x, y: pipCue.pip?.y ?? slot.y },
            slot: { w: slot.w, h: slot.h },
          };
          return;
        }
        const prior = edits.doc.scenes[videoSceneId]?.video;
        videoDragRef.current = {
          sceneId: videoSceneId,
          x: e.clientX,
          y: e.clientY,
          dx: 0,
          dy: 0,
          baseDx: prior?.dx ?? 0,
          baseDy: prior?.dy ?? 0,
        };
        return;
      }
      // Blank stage area or a Player control: clear the selection, same as
      // before this listener moved to `window`.
      select(null);
      return;
    }
    select({ sceneId: hit.sceneId, elementId: hit.elementId });
    dragRef.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    setDragOffset({ dx: 0, dy: 0 });
  };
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

function setupOverlayDragListeners(ctx: DragListenersCtx): () => void {
  const { canvasBox, cues, dragRef, edits, elResizeRef, onGraphicPreview, onRedactionPreview, onVideoPreview, pipDragRef, pipRafRef, playerRef, rectDragRef, rectMoveAltKeyRef, rectRafRef, redactionDragRef, redactionRafRef, selectionRef, setDragOffset, setElResizeFactor, setGuides, setRectDragging, settings, stageRef, videoDragRef, videoRafRef } = ctx;
  // Page px → composition px. The factor comes from the Player's own
  // `getScale()` — the stage div's rect is subtly wrong: the Player
  // letterboxes its canvas inside the box the layout hands it, so a
  // height-capped viewport leaves the stage wider than the canvas and
  // every drag lands short by that ratio. One factor for both axes —
  // the Player scales uniformly.
  const pageToComposition = (): number => {
    const playerScale = playerRef.current?.getScale();
    const stageRect = stageRef.current?.getBoundingClientRect();
    return playerScale && playerScale > 0
      ? 1 / playerScale
      : stageRect && stageRect.width > 0
        ? settings.width / stageRect.width
        : 1;
  };
  const onMove = (e: MouseEvent) => {
    // Cursor affordance (PLAN Task B2.5): grab over the bare picture,
    // grabbing mid-pan. Cheap — the topmost target plus a closest() —
    // never the style-juggling hit walk, which is for presses only.
    const stage = stageRef.current;
    if (stage) {
      if (rectDragRef.current || elResizeRef.current || redactionDragRef.current) {
        // A handle drag: the handle's own cursor is right; leave it be.
      } else if (pipDragRef.current) {
        stage.style.cursor = "move";
      } else if (videoDragRef.current) {
        stage.style.cursor = "grabbing";
      } else {
        const t = e.target instanceof Element ? e.target : null;
        const overVideo =
          t !== null &&
          stage.contains(t) &&
          !t.closest(
            "button, input, select, textarea, [data-edit-id], [data-edit-scene], [data-caption-word]",
          ) &&
          e.clientY < stage.getBoundingClientRect().bottom - PLAYER_CONTROLS_STRIP_PX;
        // Over a pip bubble the affordance is MOVE (a plain drag will
        // reposition it — R21 §107); elsewhere the picture pans, so grab.
        const overPip =
          overVideo &&
          (() => {
            const id = findVideoFrom(t);
            return id !== null && cues.find((c) => c.id === id)?.layout === "pip-bubble";
          })();
        stage.style.cursor = overVideo ? (overPip ? "move" : "grab") : "";
      }
    }
    const redDrag = redactionDragRef.current;
    if (redDrag) {
      redDrag.dx = e.clientX - redDrag.startX;
      redDrag.dy = e.clientY - redDrag.startY;
      if (!redactionRafRef.current) {
        redactionRafRef.current = requestAnimationFrame(() => {
          redactionRafRef.current = 0;
          const drag = redactionDragRef.current;
          if (!drag || !onRedactionPreview) return;
          const next = clampRedactionBoxHandle(
            drag.startRect,
            drag.handle,
            drag.dx / drag.frameW,
            drag.dy / drag.frameH,
          );
          onRedactionPreview({ id: drag.id, rect: next });
        });
      }
      return;
    }
    const elResize = elResizeRef.current;
    if (elResize) {
      // Radial: the factor is the ratio of the pointer's distance from the
      // element's centre — dragging a corner outward grows it, inward
      // shrinks. Clamped so the committed scale stays inside the schema.
      const d = Math.hypot(e.clientX - elResize.cx, e.clientY - elResize.cy);
      const raw = d / elResize.startDist;
      elResize.factor = Math.min(4 / elResize.prior, Math.max(0.05 / elResize.prior, raw));
      setElResizeFactor(elResize.factor);
      return;
    }
    const rectDrag = rectDragRef.current;
    if (rectDrag) {
      rectDrag.dx = e.clientX - rectDrag.x;
      rectDrag.dy = e.clientY - rectDrag.y;
      rectMoveAltKeyRef.current = e.altKey;
      if (!rectRafRef.current) {
        rectRafRef.current = requestAnimationFrame(() => {
          rectRafRef.current = 0;
          const drag = rectDragRef.current;
          const canvas = canvasBox();
          if (!drag || !canvas) return;
          // Page px → frame FRACTIONS (the rect's own unit). Like the
          // video pan there is NO compensateEdits division — the slot
          // lives outside the fit-scaled wrapper.
          const next = clampGraphicRect(
            applyBoxHandle(drag.start, drag.handle, drag.dx / canvas.w, drag.dy / canvas.h),
            settings,
          );
          // Overlay guides (spec): snap onto centre lines / safe-area
          // edges, AFTER applyBoxHandle + the clamp, before the preview
          // renders. Alt is the escape hatch (same convention as the
          // timeline's snapping) — checked here, at the call site, off the
          // captured mousemove event, so `guideSnap` itself never reads
          // modifier state and a held Alt reproduces the pre-guide drag
          // byte-for-byte.
          if (e.altKey) {
            setGuides([]);
            onGraphicPreview({ sceneId: drag.sceneId, rect: next });
          } else {
            const snapped = guideSnap(next, drag.handle, safeAreaFor(settings), THRESHOLD_FRAC);
            setGuides(snapped.guides);
            onGraphicPreview({ sceneId: drag.sceneId, rect: snapped.rect });
          }
        });
      }
      return;
    }
    const pipDrag = pipDragRef.current;
    if (pipDrag) {
      // Live commits under ONE coalesce key (the pip sliders' contract):
      // one drag, one undo step. rAF-throttled like every stage drag.
      if (!pipRafRef.current) {
        pipRafRef.current = requestAnimationFrame(() => {
          pipRafRef.current = 0;
          const drag = pipDragRef.current;
          const canvas = canvasBox();
          if (!drag || !canvas) return;
          const fx = (e.clientX - drag.x) / canvas.w;
          const fy = (e.clientY - drag.y) / canvas.h;
          edits.patchPip(
            drag.sceneId,
            {
              x: round4(Math.min(Math.max(drag.base.x + fx, 0), 1 - drag.slot.w)),
              y: round4(Math.min(Math.max(drag.base.y + fy, 0), 1 - drag.slot.h)),
            },
            `pip:${drag.sceneId}:drag`,
          );
        });
      }
      return;
    }
    const videoDrag = videoDragRef.current;
    if (videoDrag) {
      videoDrag.dx = e.clientX - videoDrag.x;
      videoDrag.dy = e.clientY - videoDrag.y;
      // rAF-throttled: the preview re-renders the whole Player frame, and
      // mousemove outruns paint.
      if (!videoRafRef.current) {
        videoRafRef.current = requestAnimationFrame(() => {
          videoRafRef.current = 0;
          const drag = videoDragRef.current;
          if (!drag) return;
          const scale = pageToComposition();
          // NO compensateEdits division, deliberately — the asymmetry with
          // element drags is real: a graphic's stored nudges render inside
          // a wrapper that `fitScale` scales, so they're counter-divided;
          // the video slot has no scaled wrapper (`cue.video.dx/dy` apply
          // via a plain translate), so dividing here would land every pan
          // short by the fit factor. Do not "fix" this into that bug.
          onVideoPreview({
            sceneId: drag.sceneId,
            patch: {
              dx: drag.baseDx + drag.dx * scale,
              dy: drag.baseDy + drag.dy * scale,
            },
          });
        });
      }
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    drag.dx = e.clientX - drag.x;
    drag.dy = e.clientY - drag.y;
    setDragOffset({ dx: drag.dx, dy: drag.dy });
  };
  const onUp = (e: MouseEvent) => {
    const redDrag = redactionDragRef.current;
    if (redDrag) {
      redactionDragRef.current = null;
      if (redactionRafRef.current) {
        cancelAnimationFrame(redactionRafRef.current);
        redactionRafRef.current = 0;
      }
      if (redDrag.dx !== 0 || redDrag.dy !== 0) {
        const next = clampRedactionBoxHandle(
          redDrag.startRect,
          redDrag.handle,
          redDrag.dx / redDrag.frameW,
          redDrag.dy / redDrag.frameH,
        );
        edits.patchRedaction(redDrag.id, { rect: next }, redDrag.base);
      }
      onRedactionPreview?.(null);
      return;
    }
    const elResize = elResizeRef.current;
    if (elResize) {
      elResizeRef.current = null;
      setElResizeFactor(null);
      if (Math.abs(elResize.factor - 1) > 1e-3) {
        // ONE patch per gesture — one undo step, rounded per §48.
        edits.patchElement(elResize.sceneId, elResize.elementId, {
          scale: Math.round(elResize.prior * elResize.factor * 1000) / 1000,
        });
      }
      return;
    }
    const rectDrag = rectDragRef.current;
    if (rectDrag) {
      rectDragRef.current = null;
      setRectDragging(false);
      setGuides([]);
      if (rectRafRef.current) {
        cancelAnimationFrame(rectRafRef.current);
        rectRafRef.current = 0;
      }
      if (rectDrag.dx !== 0 || rectDrag.dy !== 0) {
        const canvas = canvasBox();
        if (canvas) {
          // ONE patch per gesture — one undo step, like every other drag.
          let final = clampGraphicRect(
            applyBoxHandle(
              rectDrag.start,
              rectDrag.handle,
              rectDrag.dx / canvas.w,
              rectDrag.dy / canvas.h,
            ),
            settings,
          );
          // Same guide snap as the live preview, same Alt escape hatch —
          // the committed rect must match whatever the last preview frame
          // showed, or the box would visibly jump on release. Read from
          // the LAST MOUSEMOVE's Alt state, not this mouseup's own: they
          // are independent events, and a press/release of Alt with no
          // move in between would otherwise commit under a different Alt
          // state than what the preview last drew.
          if (!(rectMoveAltKeyRef.current ?? e.altKey)) {
            final = guideSnap(final, rectDrag.handle, safeAreaFor(settings), THRESHOLD_FRAC).rect;
          }
          edits.patchGraphicRect(rectDrag.sceneId, {
            x: round4(final.x),
            y: round4(final.y),
            w: round4(final.w),
            h: round4(final.h),
          });
        }
      }
      rectMoveAltKeyRef.current = null;
      onGraphicPreview(null);
      return;
    }
    const pipDrag = pipDragRef.current;
    if (pipDrag) {
      // The moves already landed, coalesced under one key — nothing to
      // commit here beyond letting go.
      pipDragRef.current = null;
      if (pipRafRef.current) {
        cancelAnimationFrame(pipRafRef.current);
        pipRafRef.current = 0;
      }
      return;
    }
    const videoDrag = videoDragRef.current;
    if (videoDrag) {
      videoDragRef.current = null;
      if (videoRafRef.current) {
        cancelAnimationFrame(videoRafRef.current);
        videoRafRef.current = 0;
      }
      if (videoDrag.dx !== 0 || videoDrag.dy !== 0) {
        const scale = pageToComposition();
        // ONE patch per gesture — one undo step (PLAN Task B2.4).
        edits.patchVideo(videoDrag.sceneId, {
          dx: round1(videoDrag.baseDx + videoDrag.dx * scale),
          dy: round1(videoDrag.baseDy + videoDrag.dy * scale),
        });
      }
      onVideoPreview(null);
      return;
    }
    const drag = dragRef.current;
    const sel = selectionRef.current;
    if (!drag || !sel?.elementId) {
      dragRef.current = null;
      return;
    }
    if (drag.dx !== 0 || drag.dy !== 0) {
      // Same page-px → composition-px rescale as the video pan above; the
      // difference is `compensateEdits` DOWNSTREAM (SceneLayer divides the
      // stored value by the fit scale, because element nudges render
      // inside the scaled wrapper).
      const scale = pageToComposition();
      const scene = edits.doc.scenes[sel.sceneId];
      const prior = scene?.elements[sel.elementId];
      edits.patchElement(sel.sceneId, sel.elementId, {
        dx: round1((prior?.dx ?? 0) + drag.dx * scale),
        dy: round1((prior?.dy ?? 0) + drag.dy * scale),
      });
    }
    dragRef.current = null;
    setDragOffset({ dx: 0, dy: 0 });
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

function setupOverlayKeyDown(ctx: KeyDownCtx): () => void {
  const { autoRedactionIds, captionEdit, cue, cues, edits, fromLive, hasOldClockPreimage, onClockRefused, onRequestDelete, onSave, onSelectRedaction, onToggleHelp, onTransport, playerRef, redactionSelectionRef, select, selectionRef, settings, stageRef, toSourceSec } = ctx;
  /** A keystroke belongs to a field, not the transport. */
  const isTypingContext = (): boolean => {
    const active = document.activeElement;
    return (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    );
  };
  /**
   * Only TEXT ENTRY holds onto playback keys (R16 §70). A slider you just
   * scrubbed, a select, a checkbox — none of them "wants" a space, but
   * they kept focus and swallowed it, so play/pause went dead until you
   * clicked away. Those controls now YIELD: the key blurs them and drives
   * the transport. A text field keeps every key — a space there is a
   * space. (Plain arrows still respect ALL inputs: arrows on a focused
   * slider adjust the slider, which is what sliders are for.)
   */
  const isTextEntry = (): boolean => {
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement) return true;
    if (active instanceof HTMLElement && active.isContentEditable) return true;
    return (
      active instanceof HTMLInputElement &&
      !["range", "checkbox", "radio", "button"].includes(active.type)
    );
  };
  const yieldFocus = (): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !isTextEntry()) active.blur();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (captionEdit !== null) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      // A focused field first (R21 §102): Escape LEAVES the field, keeping
      // the selection — without this, focus stayed trapped in the input and
      // every shortcut below read as "broken" until a click elsewhere.
      if (isTypingContext()) {
        (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      select(null);
    } else if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      // ⌘⇧Z redoes (R17 §80) — the convention everywhere; ⌘Y below is the
      // Windows-habit alias.
      if (e.shiftKey) edits.redo();
      else edits.undo();
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      edits.redo();
    } else if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      // Route through the same handler the Save button uses, so a failed
      // keyboard save surfaces in the error banner instead of vanishing
      // into an unhandled promise rejection.
      onSave();
    } else if (e.key === " " && !mod) {
      // SPACE toggles playback globally (PLAN Task 5) — with two guards.
      // TEXT ENTRY wins: a space in an inline edit (the early return
      // above) or an inspector text field must insert a space. Everything
      // else — a slider, a select — yields (§70): blur, then toggle.
      if (isTextEntry()) return;
      // And the Player's own space handling wins: with focus on a button
      // inside the stage (its play button — the Player focuses it for
      // exactly this), the native button activation already toggles, and
      // firing here too would toggle twice for a net no-op.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.tagName === "BUTTON" &&
        stageRef.current?.contains(active)
      ) {
        return;
      }
      yieldFocus();
      e.preventDefault();
      playerRef.current?.toggle();
    } else if (!mod && ["j", "k", "l"].includes(e.key.toLowerCase())) {
      // J/K/L transport (PLAN Task 2), same yield rule as SPACE (§70). The
      // ladder itself lives in transport.ts; App owns the side effects.
      if (isTextEntry()) return;
      yieldFocus();
      e.preventDefault();
      onTransport(e.key.toUpperCase() as "J" | "K" | "L");
    } else if (!mod && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // Plain arrows step ONE FRAME (R16 §71), selection or no selection —
      // ⌥+arrows select scenes and ⌘+arrows jump scene starts; the bare
      // key is the fine-grained playhead nudge every editor has. Sliders
      // keep their arrows: adjusting a focused range input is what arrows
      // are FOR there, so the full typing guard applies here.
      if (isTypingContext()) return;
      e.preventDefault();
      const player = playerRef.current;
      if (!player) return;
      player.seekTo(Math.max(0, player.getCurrentFrame() + (e.key === "ArrowRight" ? 1 : -1)));
    } else if (mod && e.key.toLowerCase() === "b") {
      // Split the scene under the playhead (R16 §61) — the editor's ⌘B.
      // Stored as an absolute output time in the override doc, applied
      // after the plain fill, so scenes and takes split alike and undo
      // takes it back like any other edit.
      //
      // NOT the isTextEntry guard (field report 2026-08-26): focus parked
      // in an Inspector number field made ⌘B die silently, forever, until
      // a click elsewhere — and ⌘B never means anything to a single-line
      // field. It YIELDS instead, the §70 SPACE-on-a-slider rule applied
      // to a chorded key. Prose surfaces (textarea/contentEditable) keep
      // it inert: ⌘B is "bold" muscle memory there, and a split would be
      // an ambush.
      {
        const active = document.activeElement;
        if (
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable)
        ) {
          return;
        }
        if (active instanceof HTMLElement) active.blur();
      }
      e.preventDefault();
      const player = playerRef.current;
      if (!player) return;
      const t = player.getCurrentFrame() / settings.fps;
      const target = cues.find(
        (c) => t >= c.startSec + SPLIT_MIN_PIECE_SEC && t <= c.endSec - SPLIT_MIN_PIECE_SEC,
      );
      // Too close to an edge (or on no cue at all): refuse rather than
      // mint an unusably thin half.
      if (!target) return;
      // Dual-write (cut-review rework, 2026-08-26): `src` — the SOURCE
      // second, the anchor a re-cut cannot move (SplitSchema) — plus the
      // old-clock `at` when the moment exists on that clock. A playhead
      // inside REVIVED material has no old-clock image (the refusal this
      // used to be): it now writes a src-only split, applied by
      // `resolveSplitPoints` on whatever clock renders next. `toSourceSec`
      // null (no spans, no live map) falls back to at-only — never a
      // guessed source second. Rounds belong to the values being stored,
      // not to the clock the playhead happened to be on.
      const src = toSourceSec === null ? undefined : Math.round(toSourceSec(t) * 1000) / 1000;
      const at = hasOldClockPreimage(t) ? Math.round(fromLive(t) * 1000) / 1000 : undefined;
      if (at === undefined && src === undefined) {
        onClockRefused(
          "Can't split here: this moment isn't anchorable yet — render once and try again.",
        );
        return;
      }
      edits.addSplit({ at, src });
    } else if (!mod && e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // ⌥+arrows move the SELECTION to the neighbouring scene (R16 §62) —
      // the playhead stays put; this is "select", not "navigate". With
      // NOTHING selected it starts the walk (R21 §102): → selects the
      // first scene, ← the last, instead of doing nothing.
      if (isTextEntry()) return;
      const sel = selectionRef.current;
      const next = sel
        ? (() => {
            const idx = cues.findIndex((c) => c.id === sel.sceneId);
            return idx === -1 ? undefined : cues[idx + (e.key === "ArrowRight" ? 1 : -1)];
          })()
        : cues[e.key === "ArrowRight" ? 0 : cues.length - 1];
      if (!next) return;
      e.preventDefault();
      select({ sceneId: next.id, elementId: null });
    } else if (mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // ⌘+arrows move the PLAYHEAD to the neighbouring scene's start (R16
      // §62) — as asked: the beginning of the previous / next scene — AND
      // select it (§72): the cursor is there, the scene is selected, and
      // play starts from exactly that point. preventDefault also keeps
      // the browser's ⌘← history-back away.
      if (isTextEntry()) return;
      e.preventDefault();
      const player = playerRef.current;
      if (!player) return;
      const t = player.getCurrentFrame() / settings.fps;
      const idx = cues.findIndex((c) => t >= c.startSec && t < c.endSec);
      const target = cues[(idx === -1 ? 0 : idx) + (e.key === "ArrowRight" ? 1 : -1)];
      if (!target) return;
      player.seekTo(Math.round(target.startSec * settings.fps));
      select({ sceneId: target.id, elementId: null });
    } else if (!mod && !e.altKey && e.key === "?") {
      // The keybinds reference (R16 §63).
      if (isTypingContext()) return;
      e.preventDefault();
      onToggleHelp();
    } else if (!mod && (e.key === "Delete" || e.key === "Backspace")) {
      // ASK, don't delete (§139). This used to soft-delete the graphic
      // outright (PLAN Task C6) and refuse on a plain take — so one key
      // did one of two things depending on state the user could not see,
      // and never offered the cut at all. `deletePlanFor` decides what is
      // on the table; App owns the modal. Scene-level selection only: with
      // an element selected, Backspace is far more likely aimed at text
      // than at the whole scene. Selection is kept across the whole
      // gesture so the Inspector's Restore is one click away afterwards.
      if (isTypingContext()) return;
      const activeRedId = redactionSelectionRef.current;
      if (activeRedId && onSelectRedaction) {
        e.preventDefault();
        edits.removeRedaction(activeRedId, autoRedactionIds?.has(activeRedId));
        onSelectRedaction(null);
        return;
      }
      const sel = selectionRef.current;
      if (!sel || sel.elementId !== null) return;
      if (!cue || cue.id !== sel.sceneId) return;
      const plan = deletePlanFor(cue, edits.doc);
      if (!plan) return;
      e.preventDefault();
      onRequestDelete(plan);
    }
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
  return (
    findRedactionAt(stage, e.clientX, e.clientY) !== null ||
    findEditableFrom(elementBelow(e.clientX, e.clientY)) !== null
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
      }),
    [stageRef, select, edits, canvasBox, cues, settings, activeRedactions, onSelectRedaction, boxRef, redactionBoxRef, redactionDragRef, videoDragRef, pipDragRef, rectDragRef, rectMoveAltKeyRef, elResizeRef, dragRef, setRectDragging, setElResizeFactor, setDragOffset],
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
