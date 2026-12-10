import type React from "react";
import { lookAt, type Redaction, type SceneCue, type SrcRange, type TimeMap } from "@ossclip/core/browser";
import {
  LOOK_NEEDS_CLOCK,
  hullOf,
  lookCoalesceKey,
  pieceRanges,
  pieceSelection,
  stagePressTarget,
  type StagePressTarget,
} from "./takeLookTarget";
import { clampGraphicRect, layoutSlots, safeAreaFor } from "@ossclip/renderer/composition";
import { attachWindowDragListeners } from "./editorApi";
import { guideSnap, THRESHOLD_FRAC, type Guide } from "./guides";
import { findEditableFrom, findVideoFrom, rectOf } from "./hitTest";
import { blurTypingElement, elementBelow } from "./overlayUtils";
import type { GraphicRect } from "./useEdits";
import {
  applyBoxHandle,
  clampRedactionBoxHandle,
  findRedactionAt,
  PLAYER_CONTROLS_STRIP_PX,
  round1,
  round4,
  type BoxHandle,
  type CanvasBoxFn,
  type ElementDragState,
  type ElResizeState,
  type GraphicPreview,
  type OverlayProps,
  type PipDragState,
  type RectDragState,
  type RedactionDragState,
  type RedactionPreview,
  type Selection,
  type VideoDragState,
  type VideoPreview,
} from "./overlayTypes";

export interface MouseDownCtx {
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
  dragRef: React.MutableRefObject<ElementDragState | null>;
  selectionRef: React.MutableRefObject<Selection | null>;
  select: (next: Selection | null) => void;
  setRectDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setElResizeFactor: React.Dispatch<React.SetStateAction<number | null>>;
  setDragOffset: React.Dispatch<React.SetStateAction<{ dx: number; dy: number }>>;
  onElementPreview?: OverlayProps["onElementPreview"];
  edits: OverlayProps["edits"];
  canvasBox: CanvasBoxFn;
  cues: OverlayProps["cues"];
  settings: OverlayProps["settings"];
  activeRedactions: readonly Redaction[];
  onSelectRedaction: OverlayProps["onSelectRedaction"];
  lookMode: boolean;
  cueClock: TimeMap | null;
  playerRef: OverlayProps["playerRef"];
  onClockRefused: (message: string) => void;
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
  if (!ctx.onElementPreview) ctx.setElResizeFactor(1);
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

function resolveStagePress(ctx: MouseDownCtx, id: string): StagePressTarget {
  if (!ctx.lookMode) return { kind: "id" };
  const frame = ctx.playerRef.current?.getCurrentFrame();
  return stagePressTarget(ctx.cues, id, frame === undefined ? null : frame / ctx.settings.fps, ctx.cueClock);
}

function startPipBubbleDrag(
  ctx: MouseDownCtx,
  videoSceneId: string,
  pip: SceneCue["pip"],
  e: MouseEvent,
  ranges?: SrcRange[],
): void {
  const slot = layoutSlots("pip-bubble", undefined, [], ctx.settings).video.rect;
  ctx.pipDragRef.current = {
    sceneId: videoSceneId,
    x: e.clientX,
    y: e.clientY,
    base: { x: pip?.x ?? slot.x, y: pip?.y ?? slot.y },
    slot: { w: slot.w, h: slot.h },
    ...(ranges !== undefined ? { ranges } : {}),
  };
}

function startVideoPanDrag(
  ctx: MouseDownCtx,
  videoSceneId: string,
  e: MouseEvent,
  prior: { dx?: number; dy?: number } | undefined,
  ranges?: SrcRange[],
): void {
  ctx.videoDragRef.current = {
    sceneId: videoSceneId,
    x: e.clientX,
    y: e.clientY,
    dx: 0,
    dy: 0,
    baseDx: prior?.dx ?? 0,
    baseDy: prior?.dy ?? 0,
    ...(ranges !== undefined ? { ranges } : {}),
  };
}

function startLookPieceDrag(ctx: MouseDownCtx, piece: SceneCue, e: MouseEvent): void {
  ctx.select(pieceSelection(piece, ctx.cueClock));
  const ranges = pieceRanges(piece, ctx.cueClock);
  if (piece.layout === "pip-bubble" && !e.shiftKey && !e.altKey) {
    startPipBubbleDrag(ctx, piece.id, piece.pip, e, ranges);
    return;
  }
  const prior = lookAt(ctx.edits.doc.takeLooks ?? [], ranges).video;
  startVideoPanDrag(ctx, piece.id, e, prior, ranges);
}

function startVideoOrPipDrag(ctx: MouseDownCtx, videoSceneId: string, e: MouseEvent): void {
  const target = resolveStagePress(ctx, videoSceneId);
  if (target.kind === "unresolved") {
    ctx.onClockRefused(LOOK_NEEDS_CLOCK);
    return;
  }
  if (target.kind === "piece") {
    startLookPieceDrag(ctx, target.piece, e);
    return;
  }
  ctx.select({ sceneId: videoSceneId, elementId: null });
  const pipCue = ctx.cues.find((c) => c.id === videoSceneId);
  if (pipCue?.layout === "pip-bubble" && !e.altKey) {
    startPipBubbleDrag(ctx, videoSceneId, pipCue.pip, e);
    return;
  }
  startVideoPanDrag(ctx, videoSceneId, e, ctx.edits.doc.scenes[videoSceneId]?.video);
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
    const id = scene.dataset.editScene!;
    const target = resolveStagePress(ctx, id);
    if (target.kind === "unresolved") {
      ctx.onClockRefused(LOOK_NEEDS_CLOCK);
      return;
    }
    ctx.select(target.kind === "piece" ? pieceSelection(target.piece, ctx.cueClock) : { sceneId: id, elementId: null });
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
  const sel = ctx.selectionRef.current;
  if (sel?.elementId && ctx.boxRef.current?.contains(e.target as Node)) {
    const prior = ctx.edits.doc.scenes[sel.sceneId]?.elements[sel.elementId];
    ctx.dragRef.current = {
      sceneId: sel.sceneId,
      elementId: sel.elementId,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
      baseDx: prior?.dx ?? 0,
      baseDy: prior?.dy ?? 0,
    };
    ctx.setDragOffset({ dx: 0, dy: 0 });
    return true;
  }
  return tryStartSceneBoxDrag(ctx, stage, e) || tryStartSelectedRedactionDrag(ctx, stage, e);
}

function shouldIgnoreStageMouseDown(stage: HTMLElement | null, target: EventTarget | null): boolean {
  if (!stage || !stage.contains(target as Node) || isActiveTypingTarget(target)) return true;
  return target instanceof Element && target.closest("[data-overlay-box]") !== null;
}

function tryHandleOverlayPress(ctx: MouseDownCtx, el: Element | null, e: MouseEvent): boolean {
  const overlayEl = el?.closest<HTMLElement>("[data-edit-overlay]");
  if (!overlayEl || !ctx.onOverlayPress) return false;
  ctx.onOverlayPress(overlayEl.dataset.editOverlay!, e.clientX, e.clientY);
  return true;
}

function handleOverlayMouseDown(ctx: MouseDownCtx, e: MouseEvent): void {
  const stage = ctx.stageRef.current;
  if (shouldIgnoreStageMouseDown(stage, e.target)) return;
  blurTypingElement();
  if (e.altKey || e.button !== 0 || tryStartExistingSelectionDrag(ctx, stage!, e)) return;
  const el = elementBelow(e.clientX, e.clientY);
  if (tryHandleOverlayPress(ctx, el, e)) return;
  const hit = findEditableFrom(el);
  if (!hit) {
    handleNonEditableStageClick(ctx, stage!, el, e);
    return;
  }
  ctx.select({ sceneId: hit.sceneId, elementId: hit.elementId });
  const prior = ctx.edits.doc.scenes[hit.sceneId]?.elements[hit.elementId];
  ctx.dragRef.current = {
    sceneId: hit.sceneId,
    elementId: hit.elementId,
    x: e.clientX,
    y: e.clientY,
    dx: 0,
    dy: 0,
    baseDx: prior?.dx ?? 0,
    baseDy: prior?.dy ?? 0,
  };
  ctx.setDragOffset({ dx: 0, dy: 0 });
}

export function setupOverlayMouseDown(ctx: MouseDownCtx): () => void {
  const onWindowMouseDown = (e: MouseEvent) => handleOverlayMouseDown(ctx, e);
  window.addEventListener("mousedown", onWindowMouseDown);
  return () => window.removeEventListener("mousedown", onWindowMouseDown);
}

export interface DragListenersCtx {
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
  dragRef: React.MutableRefObject<ElementDragState | null>;
  elementRafRef: React.MutableRefObject<number>;
  selectionRef: React.MutableRefObject<Selection | null>;
  setRectDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setElDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setGuides: React.Dispatch<React.SetStateAction<Guide[]>>;
  setElResizeFactor: React.Dispatch<React.SetStateAction<number | null>>;
  setDragOffset: React.Dispatch<React.SetStateAction<{ dx: number; dy: number }>>;
  edits: OverlayProps["edits"];
  settings: OverlayProps["settings"];
  onVideoPreview: OverlayProps["onVideoPreview"];
  onGraphicPreview: OverlayProps["onGraphicPreview"];
  onElementPreview?: OverlayProps["onElementPreview"];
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
  if (ctx.onElementPreview) {
    if (!ctx.elementRafRef.current) {
      ctx.elementRafRef.current = requestAnimationFrame(() => {
        ctx.elementRafRef.current = 0;
        const cur = ctx.elResizeRef.current;
        if (!cur || !ctx.onElementPreview) return;
        ctx.onElementPreview({
          sceneId: cur.sceneId,
          elementId: cur.elementId,
          patch: { scale: Math.round(cur.prior * cur.factor * 1000) / 1000 },
        });
      });
    }
  } else {
    ctx.setElResizeFactor(elResize.factor);
  }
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
      const pos = {
        x: round4(Math.min(Math.max(drag.base.x + fx, 0), 1 - drag.slot.w)),
        y: round4(Math.min(Math.max(drag.base.y + fy, 0), 1 - drag.slot.h)),
      };
      if (drag.ranges !== undefined) {
        ctx.edits.patchTakeLook(drag.ranges, { pip: pos }, lookCoalesceKey(drag.ranges, "pipPos"));
      } else {
        ctx.edits.patchPip(drag.sceneId, pos, `pip:${drag.sceneId}:drag`);
      }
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
      const extent = drag.ranges !== undefined ? hullOf(drag.ranges) : null;
      ctx.onVideoPreview({
        sceneId: drag.sceneId,
        patch: { dx: drag.baseDx + drag.dx * scale, dy: drag.baseDy + drag.dy * scale },
        ...(extent !== null ? { pieceExtent: extent } : {}),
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
  cancelRafSlot(ctx.elementRafRef);
  ctx.setElResizeFactor(null);
  if (Math.abs(elResize.factor - 1) > 1e-3) {
    ctx.edits.patchElement(elResize.sceneId, elResize.elementId, {
      scale: Math.round(elResize.prior * elResize.factor * 1000) / 1000,
    });
  }
  ctx.onElementPreview?.(null);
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
    const pan = {
      dx: round1(videoDrag.baseDx + videoDrag.dx * scale),
      dy: round1(videoDrag.baseDy + videoDrag.dy * scale),
    };
    if (videoDrag.ranges !== undefined) ctx.edits.patchTakeLook(videoDrag.ranges, { video: pan });
    else ctx.edits.patchVideo(videoDrag.sceneId, pan);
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
  cancelRafSlot(ctx.elementRafRef);
  ctx.setElDragging(false);
  if (!drag || !sel?.elementId) return;
  if (drag.dx !== 0 || drag.dy !== 0) {
    commitElementDragPatch(ctx, { sceneId: sel.sceneId, elementId: sel.elementId }, drag, pageToComposition());
  }
  ctx.setDragOffset({ dx: 0, dy: 0 });
  ctx.onElementPreview?.(null);
}

export function setupOverlayDragListeners(ctx: DragListenersCtx): () => void {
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
    if (ctx.onElementPreview) {
      ctx.setElDragging(true);
      if (!ctx.elementRafRef.current) {
        ctx.elementRafRef.current = requestAnimationFrame(() => {
          ctx.elementRafRef.current = 0;
          const cur = ctx.dragRef.current;
          if (!cur || !ctx.onElementPreview) return;
          const scale = pageToComposition();
          ctx.onElementPreview({
            sceneId: cur.sceneId,
            elementId: cur.elementId,
            patch: {
              dx: round1(cur.baseDx + cur.dx * scale),
              dy: round1(cur.baseDy + cur.dy * scale),
            },
          });
        });
      }
    } else {
      ctx.setDragOffset({ dx: drag.dx, dy: drag.dy });
    }
  };
  const onUp = (e: MouseEvent) => {
    if (finishRedactionDragUp(ctx) || finishElementResizeUp(ctx)) return;
    if (finishRectDragUp(ctx, e) || finishPipOrVideoUp(ctx, pageToComposition)) return;
    finishElementDragUp(ctx, pageToComposition);
  };
  return attachWindowDragListeners(onMove, onUp);
}

