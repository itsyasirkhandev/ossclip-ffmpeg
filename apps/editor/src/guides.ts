import type { BoxHandle } from "./Overlay";
import type { GraphicRect } from "./useEdits";

export interface Guide {
  axis: "x" | "y";
  at: number;
}

export interface SafeArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const THRESHOLD_FRAC = 0.015;

interface AxisCandidate {
  target: number;
  feature: number;
}

const EPS = 1e-9;

function nearest(candidates: AxisCandidate[], thresholdFrac: number): AxisCandidate | null {
  let best: AxisCandidate | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const dist = Math.abs(c.feature - c.target);
    if (dist <= thresholdFrac + EPS && dist < bestDist) {
      best = c;
      bestDist = dist;
    }
  }
  return best;
}

function collectAxisGuides(xAt: number | null, yAt: number | null): Guide[] {
  const guides: Guide[] = [];
  if (xAt !== null) guides.push({ axis: "x", at: xAt });
  if (yAt !== null) guides.push({ axis: "y", at: yAt });
  return guides;
}

function moveAxisCandidates(
  pos: number,
  size: number,
  minMargin: number,
  maxMargin: number,
): AxisCandidate[] {
  const candidates: AxisCandidate[] = [
    { target: minMargin, feature: pos },
    { target: 1 - maxMargin, feature: pos + size },
  ];
  const centerNext = 0.5 - size / 2;
  if (centerNext >= minMargin && centerNext + size <= 1 - maxMargin) {
    candidates.unshift({ target: 0.5, feature: pos + size / 2 });
  }
  return candidates;
}

function snapMoveAxis(
  pos: number,
  size: number,
  minMargin: number,
  maxMargin: number,
  thresholdFrac: number,
): { pos: number; guideAt: number | null } {
  const hit = nearest(moveAxisCandidates(pos, size, minMargin, maxMargin), thresholdFrac);
  if (!hit) return { pos, guideAt: null };
  return { pos: pos + (hit.target - hit.feature), guideAt: hit.target };
}

function snapMove(
  rect: GraphicRect,
  safe: SafeArea,
  thresholdFrac: number,
): { rect: GraphicRect; guides: Guide[] } {
  const xSnap = snapMoveAxis(rect.x, rect.w, safe.left, safe.right, thresholdFrac);
  const ySnap = snapMoveAxis(rect.y, rect.h, safe.top, safe.bottom, thresholdFrac);
  return {
    rect: { ...rect, x: xSnap.pos, y: ySnap.pos },
    guides: collectAxisGuides(xSnap.guideAt, ySnap.guideAt),
  };
}

function snapResizeMinEdge(
  pos: number,
  size: number,
  margin: number,
  thresholdFrac: number,
): { pos: number; size: number; guideAt: number | null } {
  const hit = nearest([{ target: margin, feature: pos }], thresholdFrac);
  if (!hit) return { pos, size, guideAt: null };
  return { pos: hit.target, size: pos + size - hit.target, guideAt: hit.target };
}

function snapResizeMaxEdge(
  pos: number,
  size: number,
  margin: number,
  thresholdFrac: number,
): { pos: number; size: number; guideAt: number | null } {
  const target = 1 - margin;
  const hit = nearest([{ target, feature: pos + size }], thresholdFrac);
  if (!hit) return { pos, size, guideAt: null };
  return { pos, size: hit.target - pos, guideAt: hit.target };
}

function snapResizeAxis(
  pos: number,
  size: number,
  minMargin: number,
  maxMargin: number,
  dragMin: boolean,
  dragMax: boolean,
  thresholdFrac: number,
): { pos: number; size: number; guideAt: number | null } {
  if (dragMin) return snapResizeMinEdge(pos, size, minMargin, thresholdFrac);
  if (dragMax) return snapResizeMaxEdge(pos, size, maxMargin, thresholdFrac);
  return { pos, size, guideAt: null };
}

export function guideSnap(
  rect: GraphicRect,
  handle: BoxHandle,
  safe: SafeArea,
  thresholdFrac: number,
): { rect: GraphicRect; guides: Guide[] } {
  if (handle === "move") return snapMove(rect, safe, thresholdFrac);
  const xSnap = snapResizeAxis(
    rect.x,
    rect.w,
    safe.left,
    safe.right,
    handle.includes("w"),
    handle.includes("e"),
    thresholdFrac,
  );
  const ySnap = snapResizeAxis(
    rect.y,
    rect.h,
    safe.top,
    safe.bottom,
    handle.includes("n"),
    handle.includes("s"),
    thresholdFrac,
  );
  return {
    rect: { x: xSnap.pos, y: ySnap.pos, w: xSnap.size, h: ySnap.size },
    guides: collectAxisGuides(xSnap.guideAt, ySnap.guideAt),
  };
}
