import type React from "react";
import {
  round1,
  type ElResizeState,
  type ElementDragState,
  type OverlayProps,
  type Selection,
} from "./overlayTypes";

export interface ElementDragInitCtx {
  dragRef: React.MutableRefObject<ElementDragState | null>;
  setDragOffset: React.Dispatch<React.SetStateAction<{ dx: number; dy: number }>>;
  edits: OverlayProps["edits"];
}

export interface ElementDragListenersCtx extends ElementDragInitCtx {
  elResizeRef: React.MutableRefObject<ElResizeState | null>;
  elementRafRef: React.MutableRefObject<number>;
  selectionRef: React.MutableRefObject<Selection | null>;
  setElDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setElResizeFactor: React.Dispatch<React.SetStateAction<number | null>>;
  onElementPreview?: OverlayProps["onElementPreview"];
}

export function cancelRafSlot(ref: React.MutableRefObject<number>): void {
  if (!ref.current) return;
  cancelAnimationFrame(ref.current);
  ref.current = 0;
}

export function beginElementDrag(
  ctx: ElementDragInitCtx,
  sceneId: string,
  elementId: string,
  e: MouseEvent,
): void {
  const prior = ctx.edits.doc.scenes[sceneId]?.elements[elementId];
  ctx.dragRef.current = {
    sceneId,
    elementId,
    x: e.clientX,
    y: e.clientY,
    dx: 0,
    dy: 0,
    baseDx: prior?.dx ?? 0,
    baseDy: prior?.dy ?? 0,
  };
  ctx.setDragOffset({ dx: 0, dy: 0 });
}

export function moveElementResize(ctx: ElementDragListenersCtx, e: MouseEvent): boolean {
  const elResize = ctx.elResizeRef.current;
  if (!elResize) return false;
  const d = Math.hypot(e.clientX - elResize.cx, e.clientY - elResize.cy);
  elResize.factor = Math.min(
    4 / elResize.prior,
    Math.max(0.05 / elResize.prior, d / elResize.startDist),
  );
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

export function finishElementResizeUp(ctx: ElementDragListenersCtx): boolean {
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

export function moveElementDrag(
  ctx: ElementDragListenersCtx,
  pageToComposition: () => number,
  e: MouseEvent,
): void {
  const drag = ctx.dragRef.current;
  if (!drag) return;
  drag.dx = e.clientX - drag.x;
  drag.dy = e.clientY - drag.y;
  if (!ctx.onElementPreview) {
    ctx.setDragOffset({ dx: drag.dx, dy: drag.dy });
    return;
  }
  ctx.setElDragging(true);
  if (ctx.elementRafRef.current) return;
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

function commitElementDragPatch(
  ctx: ElementDragListenersCtx,
  sel: { sceneId: string; elementId: string },
  drag: { dx: number; dy: number },
  scale: number,
): void {
  if (drag.dx === 0 && drag.dy === 0) return;
  const prior = ctx.edits.doc.scenes[sel.sceneId]?.elements[sel.elementId];
  ctx.edits.patchElement(sel.sceneId, sel.elementId, {
    dx: round1((prior?.dx ?? 0) + drag.dx * scale),
    dy: round1((prior?.dy ?? 0) + drag.dy * scale),
  });
}

function resetElementDragPreview(ctx: ElementDragListenersCtx): void {
  ctx.setDragOffset({ dx: 0, dy: 0 });
  if (ctx.onElementPreview) ctx.onElementPreview(null);
}

export function finishElementDragUp(
  ctx: ElementDragListenersCtx,
  pageToComposition: () => number,
): void {
  const drag = ctx.dragRef.current;
  const sel = ctx.selectionRef.current;
  ctx.dragRef.current = null;
  cancelRafSlot(ctx.elementRafRef);
  ctx.setElDragging(false);
  const elementId = sel?.elementId;
  if (!drag || !elementId) return;
  commitElementDragPatch(ctx, { sceneId: sel.sceneId, elementId }, drag, pageToComposition());
  resetElementDragPreview(ctx);
}
