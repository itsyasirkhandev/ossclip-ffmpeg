/**
 * Trim handles on cut seams — pure decision logic; timelineDrag.ts owns the gesture.
 *
 * - START grip moves the cut's source start: left cuts more before the seam,
 *   right brings the head of the cut back.
 * - END grip moves the cut's source end: right cuts more after the seam,
 *   left brings the tail of the cut back.
 */
import type { KeptSpan } from "@clipyk/core/browser";

const SEAM_MIN_PIECE_SEC = 0.3;

export interface SeamTrimInput {
  side: "start" | "end";
  /** The cut's index in `doc.cuts`, and its source range. */
  index: number;
  src: { startSec: number; endSec: number };
  /** The current clock's kept spans (the seam is placed on them). */
  spans: readonly KeptSpan[];
  /** Pointer travel since mousedown, preview seconds. */
  deltaSec: number;
}

export type SeamTrimPlan =
  | { kind: "resize"; index: number; src: { startSec: number; endSec: number } }
  | { kind: "remove"; index: number };

export interface SeamTrimResult {
  /** The delta after clamping: negative = grip moved left. */
  deltaSec: number;
  /** "cut" removes more material, "restore" brings some back. */
  mode: "cut" | "restore" | null;
  plan: SeamTrimPlan | null;
}

const NONE: SeamTrimResult = { deltaSec: 0, mode: null, plan: null };
const round3 = (s: number): number => Math.round(s * 1000) / 1000;

function planStartSeamTrim(a: SeamTrimInput, cutLen: number): SeamTrimResult {
  const { src } = a;
  if (a.deltaSec < 0) {
    const prev = a.spans.findLast((s) => s.srcIn < src.startSec - 1e-6);
    if (prev === undefined) return NONE;
    const anchor = Math.min(src.startSec, prev.srcOut);
    const room = Math.max(0, anchor - prev.srcIn - SEAM_MIN_PIECE_SEC);
    const d = Math.max(a.deltaSec, -room);
    if (d > -0.005) return NONE;
    return {
      deltaSec: d,
      mode: "cut",
      plan: {
        kind: "resize",
        index: a.index,
        src: { startSec: round3(anchor + d), endSec: src.endSec },
      },
    };
  }
  const d = Math.min(a.deltaSec, cutLen);
  if (d < 0.005) return NONE;
  const startSec = round3(src.startSec + d);
  if (src.endSec - startSec < SEAM_MIN_PIECE_SEC) {
    return { deltaSec: d, mode: "restore", plan: { kind: "remove", index: a.index } };
  }
  return {
    deltaSec: d,
    mode: "restore",
    plan: { kind: "resize", index: a.index, src: { startSec, endSec: src.endSec } },
  };
}

function planEndSeamTrim(a: SeamTrimInput, cutLen: number): SeamTrimResult {
  const { src } = a;
  if (a.deltaSec > 0) {
    const next = a.spans.find((s) => s.srcOut > src.endSec + 1e-6);
    if (next === undefined) return NONE;
    const anchor = Math.max(src.endSec, next.srcIn);
    const room = Math.max(0, next.srcOut - anchor - SEAM_MIN_PIECE_SEC);
    const d = Math.min(a.deltaSec, room);
    if (d < 0.005) return NONE;
    return {
      deltaSec: d,
      mode: "cut",
      plan: {
        kind: "resize",
        index: a.index,
        src: { startSec: src.startSec, endSec: round3(anchor + d) },
      },
    };
  }
  const d = Math.max(a.deltaSec, -cutLen);
  if (d > -0.005) return NONE;
  const endSec = round3(src.endSec + d);
  if (endSec - src.startSec < SEAM_MIN_PIECE_SEC) {
    return { deltaSec: d, mode: "restore", plan: { kind: "remove", index: a.index } };
  }
  return {
    deltaSec: d,
    mode: "restore",
    plan: { kind: "resize", index: a.index, src: { startSec: src.startSec, endSec } },
  };
}

export function planSeamTrim(a: SeamTrimInput): SeamTrimResult {
  if (!(a.src.endSec > a.src.startSec)) return NONE;
  const cutLen = a.src.endSec - a.src.startSec;
  return a.side === "start" ? planStartSeamTrim(a, cutLen) : planEndSeamTrim(a, cutLen);
}
