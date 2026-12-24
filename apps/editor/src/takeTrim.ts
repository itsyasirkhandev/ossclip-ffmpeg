/**
 * Trim handles on takes — pure decision logic; timelineDrag.ts owns the gesture.
 *
 * - Inward (shorter take): trims into a touching user cut (growing it), or adds
 *   a new source-anchored cut.
 * - Outward (longer take): only into a touching user cut (shrinking it, or
 *   restoring it whole if less than MIN_PIECE_SEC would remain).
 */
import type { OverrideDoc } from "@clipyk/core/browser";

type UserCut = OverrideDoc["cuts"][number];

const TOUCH_SEC = 0.31;
export const MIN_PIECE_SEC = 0.3;

export interface TakeTrimInput {
  edge: "start" | "end";
  /** The take on the preview clock. */
  take: { startSec: number; endSec: number };
  /** Source second of the take's start (the take is linear in source). */
  takeSrcStart: number;
  /** Where the pointer wants the dragged edge, preview clock. */
  wantSec: number;
  cuts: readonly OverrideDoc["cuts"][number][];
}

export type TakeTrimPlan =
  | { kind: "add"; startSec: number; endSec: number; src: { startSec: number; endSec: number } }
  | { kind: "resize"; index: number; src: { startSec: number; endSec: number } }
  | { kind: "remove"; index: number };

export interface TakeTrimResult {
  /** The take's edges as the drag shows them (clamped). */
  startSec: number;
  endSec: number;
  plan: TakeTrimPlan | null;
}

const round3 = (s: number): number => Math.round(s * 1000) / 1000;

/** The user cut that touches the take's edge, by index into `cuts`. */
export function touchingCut(
  cuts: readonly OverrideDoc["cuts"][number][],
  edge: "start" | "end",
  edgeSrc: number,
): number | null {
  let best: number | null = null;
  let bestGap = Infinity;
  cuts.forEach((c, i) => {
    if (c.src === undefined || !(c.src.endSec > c.src.startSec)) return;
    const gap = edge === "end" ? c.src.startSec - edgeSrc : edgeSrc - c.src.endSec;
    if (gap >= -0.002 && gap <= TOUCH_SEC && gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  });
  return best;
}

function clampTakeEdge(
  edge: "start" | "end",
  take: { startSec: number; endSec: number },
  edgeSrc: number,
  wantSec: number,
  cut: UserCut | undefined,
): number {
  if (edge === "end") {
    const minOut = take.startSec + MIN_PIECE_SEC;
    const maxOut = cut?.src ? take.endSec + (cut.src.endSec - edgeSrc) : take.endSec;
    return Math.min(Math.max(wantSec, minOut), maxOut);
  }
  const maxOut = take.endSec - MIN_PIECE_SEC;
  const minOut = cut?.src ? take.startSec - (edgeSrc - cut.src.startSec) : take.startSec;
  return Math.min(Math.max(wantSec, minOut), maxOut);
}

function buildTouchingCutPlan(
  edge: "start" | "end",
  touch: number,
  cutSrc: { startSec: number; endSec: number },
  newSrc: number,
): TakeTrimPlan {
  const src =
    edge === "end"
      ? { startSec: newSrc, endSec: cutSrc.endSec }
      : { startSec: cutSrc.startSec, endSec: newSrc };
  if (src.endSec - src.startSec < MIN_PIECE_SEC) return { kind: "remove", index: touch };
  return { kind: "resize", index: touch, src };
}

export function planTakeTrim(a: TakeTrimInput): TakeTrimResult {
  const { take, edge } = a;
  const srcAt = (out: number): number => a.takeSrcStart + (out - take.startSec);
  const edgeOut = edge === "end" ? take.endSec : take.startSec;
  const edgeSrc = srcAt(edgeOut);
  const touch = touchingCut(a.cuts, edge, edgeSrc);
  const cut = touch === null ? undefined : a.cuts[touch];

  const want = clampTakeEdge(edge, take, edgeSrc, a.wantSec, cut);
  const shown =
    edge === "end"
      ? { startSec: take.startSec, endSec: want }
      : { startSec: want, endSec: take.endSec };
  if (Math.abs(want - edgeOut) < 0.005) return { ...shown, plan: null };

  const newSrc = round3(srcAt(want));
  if (cut?.src && touch !== null) {
    return { ...shown, plan: buildTouchingCutPlan(edge, touch, cut.src, newSrc) };
  }
  const src =
    edge === "end"
      ? { startSec: newSrc, endSec: round3(edgeSrc) }
      : { startSec: round3(edgeSrc), endSec: newSrc };
  if (!(src.endSec > src.startSec)) return { ...shown, plan: null };
  const out =
    edge === "end"
      ? { startSec: want, endSec: take.endSec }
      : { startSec: take.startSec, endSec: want };
  return { ...shown, plan: { kind: "add", ...out, src } };
}
