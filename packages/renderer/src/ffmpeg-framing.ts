import type { FramingSegment } from "@clipyk/core/browser";

export interface SpanLike {
  srcIn: number;
  srcOut: number;
  outIn?: number;
  outOut?: number;
}

interface FramingInterval {
  outStart: number;
  outEnd: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

function toFramingInterval(
  outStart: number,
  outEnd: number,
  win: FramingSegment["window"],
): FramingInterval | null {
  if (!(outEnd > outStart + 1e-6) || win.w < 2 || win.h < 2) return null;
  return {
    outStart,
    outEnd,
    x: Math.max(0, Math.round(win.x)),
    y: Math.max(0, Math.round(win.y)),
    w: Math.max(2, Math.round(win.w / 2) * 2),
    h: Math.max(2, Math.round(win.h / 2) * 2),
  };
}

function collectSpanFramingIntervals(
  framingTimeline: readonly FramingSegment[],
  spans: readonly SpanLike[],
): FramingInterval[] {
  if (spans.length === 0) {
    return framingTimeline
      .map((seg) => toFramingInterval(seg.startSec, seg.endSec, seg.window))
      .filter((iv): iv is FramingInterval => iv !== null);
  }
  const intervals: FramingInterval[] = [];
  let cursor = 0;
  for (const sp of spans) {
    const outIn = sp.outIn ?? cursor;
    cursor = sp.outOut ?? outIn + Math.max(0, sp.srcOut - sp.srcIn);
    for (const seg of framingTimeline) {
      const oStart = Math.max(seg.startSec, sp.srcIn);
      const oEnd = Math.min(seg.endSec, sp.srcOut);
      const iv = toFramingInterval(
        outIn + (oStart - sp.srcIn),
        outIn + (oEnd - sp.srcIn),
        seg.window,
      );
      if (iv) intervals.push(iv);
    }
  }
  return intervals;
}

export function buildFramingTimelineCropVf(
  framingTimeline: readonly FramingSegment[] | undefined,
  spans: readonly SpanLike[],
): string | undefined {
  if (!framingTimeline || framingTimeline.length === 0) return undefined;
  const intervals = collectSpanFramingIntervals(framingTimeline, spans);
  if (intervals.length === 0) return undefined;

  const first = intervals[0]!;
  const allSame = intervals.every(
    (iv) => iv.x === first.x && iv.y === first.y && iv.w === first.w && iv.h === first.h,
  );
  if (allSame) return `crop=${first.w}:${first.h}:${first.x}:${first.y}`;

  let xExpr = `${first.x}`;
  let yExpr = `${first.y}`;
  for (let i = intervals.length - 1; i >= 0; i--) {
    const iv = intervals[i]!;
    const cond = `between(t,${Number(iv.outStart.toFixed(4))},${Number(iv.outEnd.toFixed(4))})`;
    xExpr = `if(${cond},${iv.x},${xExpr})`;
    yExpr = `if(${cond},${iv.y},${yExpr})`;
  }
  return `crop=w=${first.w}:h=${first.h}:x='${xExpr}':y='${yExpr}'`;
}
