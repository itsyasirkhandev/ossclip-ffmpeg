import { clampAndPadRect, rectIoU, unionRect } from "./redactions-match";
import type { Redaction, RedactionRect, RedactionStyle } from "./redactions-schema";

export interface DetectedFrameRedaction {
  tSec: number;
  rects: readonly RedactionRect[];
  style?: RedactionStyle;
  label?: string;
}

export interface MergeDetectionFramesOptions {
  gapSec?: number;
  iouThreshold?: number;
  padFrac?: number;
  edgePadSec?: number;
}

const DEFAULT_MERGE_GAP_SEC = 1.5;
const DEFAULT_MERGE_IOU = 0.3;

interface OpenTrack {
  firstT: number;
  lastT: number;
  rect: RedactionRect;
  style?: RedactionStyle;
  label?: string;
}

function stylesCompatible(a: RedactionStyle | undefined, b: RedactionStyle | undefined): boolean {
  return a === undefined || b === undefined || a === b;
}

function collectUniqueFrameTimes(validFrames: readonly DetectedFrameRedaction[]): number[] {
  const uniqueTimes: number[] = [];
  for (const f of validFrames) {
    if (uniqueTimes.length === 0 || f.tSec > uniqueTimes[uniqueTimes.length - 1]! + 1e-6) {
      uniqueTimes.push(f.tSec);
    }
  }
  return uniqueTimes;
}

function minFrameInterval(uniqueTimes: readonly number[]): number {
  let minDiff = Infinity;
  for (let i = 1; i < uniqueTimes.length; i++) {
    const d = uniqueTimes[i]! - uniqueTimes[i - 1]!;
    if (d > 1e-6 && d < minDiff) minDiff = d;
  }
  return minDiff;
}

function inferEdgePadSec(
  validFrames: readonly DetectedFrameRedaction[],
  gapSec: number,
  explicitEdgePadSec: number | undefined,
): number {
  if (
    explicitEdgePadSec !== undefined &&
    Number.isFinite(explicitEdgePadSec) &&
    explicitEdgePadSec >= 0
  ) {
    return explicitEdgePadSec;
  }
  const minDiff = minFrameInterval(collectUniqueFrameTimes(validFrames));
  const base = Number.isFinite(minDiff) ? minDiff : gapSec;
  return Math.max(0.1, Math.min(1.0, base)) / 2;
}

function closeExpiredTracks(
  open: OpenTrack[],
  closed: OpenTrack[],
  tSec: number,
  gapSec: number,
): void {
  for (let i = open.length - 1; i >= 0; i--) {
    if (tSec - open[i]!.lastT > gapSec) {
      closed.push(open[i]!);
      open.splice(i, 1);
    }
  }
}

function findBestTrackIndex(
  tracks: readonly { rect: RedactionRect; style?: RedactionStyle }[],
  rect: RedactionRect,
  style: RedactionStyle | undefined,
  iouThreshold: number,
  skip?: ReadonlySet<number>,
): number {
  let bestIdx = -1;
  let bestIou = -1;
  for (let i = 0; i < tracks.length; i++) {
    if (skip?.has(i)) continue;
    const track = tracks[i]!;
    if (!stylesCompatible(style, track.style)) continue;
    const iou = rectIoU(track.rect, rect);
    if (iou >= iouThreshold && iou > bestIou) {
      bestIou = iou;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function attachRectToOpenTracks(
  open: OpenTrack[],
  frame: DetectedFrameRedaction,
  rect: RedactionRect,
  iouThreshold: number,
): void {
  const bestIdx = findBestTrackIndex(open, rect, frame.style, iouThreshold);
  if (bestIdx >= 0) {
    const track = open[bestIdx]!;
    track.lastT = Math.max(track.lastT, frame.tSec);
    track.rect = unionRect(track.rect, rect);
    if (track.style === undefined && frame.style !== undefined) track.style = frame.style;
    if (track.label === undefined && frame.label !== undefined) track.label = frame.label;
    return;
  }
  open.push({
    firstT: frame.tSec,
    lastT: frame.tSec,
    rect,
    style: frame.style,
    label: frame.label,
  });
}

export function mergeDetectionFrames(
  frames: readonly DetectedFrameRedaction[],
  opts: MergeDetectionFramesOptions = {},
): Redaction[] {
  const gapSec = opts.gapSec ?? DEFAULT_MERGE_GAP_SEC;
  const iouThreshold = opts.iouThreshold ?? DEFAULT_MERGE_IOU;
  const padFrac = opts.padFrac ?? 0;

  const validFrames = frames
    .filter((f) => Number.isFinite(f.tSec) && f.tSec >= 0)
    .toSorted((a, b) => a.tSec - b.tSec);
  if (validFrames.length === 0) return [];

  const edgePad = inferEdgePadSec(validFrames, gapSec, opts.edgePadSec);
  const open: OpenTrack[] = [];
  const closed: OpenTrack[] = [];

  for (const frame of validFrames) {
    closeExpiredTracks(open, closed, frame.tSec, gapSec);
    for (const rect of frame.rects) {
      attachRectToOpenTracks(open, frame, rect, iouThreshold);
    }
  }

  const all = [...closed, ...open].toSorted(
    (a, b) => a.firstT - b.firstT || a.rect.y - b.rect.y || a.rect.x - b.rect.x,
  );
  return all.map((t, idx) => ({
    id: `redact-auto-${idx}`,
    srcStart: Math.max(0, t.firstT - edgePad),
    srcEnd: t.lastT + edgePad,
    rect: clampAndPadRect(t.rect, padFrac),
    style: t.style ?? "blur",
    ...(t.label !== undefined ? { label: t.label } : {}),
    source: "auto",
  }));
}

function horizOverlapFrac(a: RedactionRect, b: RedactionRect): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const minW = Math.min(a.w, b.w);
  return minW > 0 ? ox / minW : 0;
}

export interface CoalesceKeyframeOptions {
  iouThreshold?: number;
  padFrac?: number;
  leadPadSec?: number;
  scrollSweepMaxSec?: number;
}

interface ActiveKeyTrack {
  srcStart: number;
  srcEnd: number;
  rect: RedactionRect;
  style?: RedactionStyle;
  label?: string;
}

function findClosestScrollNeighbor(
  rawRect: RedactionRect,
  nextRects: readonly RedactionRect[],
): RedactionRect | null {
  let closest: RedactionRect | null = null;
  let bestDy = Infinity;
  for (const nr of nextRects) {
    if (horizOverlapFrac(rawRect, nr) < 0.5) continue;
    const dy = Math.abs(nr.y - rawRect.y);
    if (dy <= 0.25 && dy < bestDy) {
      bestDy = dy;
      closest = nr;
    }
  }
  return closest;
}

function expandScrollRect(
  rawRect: RedactionRect,
  cur: DetectedFrameRedaction,
  nextFrame: DetectedFrameRedaction | undefined,
  scrollSweepMaxSec: number,
  iouThreshold: number,
): RedactionRect {
  if (!nextFrame || nextFrame.tSec - cur.tSec > scrollSweepMaxSec) return rawRect;
  if (!stylesCompatible(cur.style, nextFrame.style)) return rawRect;
  const stationary = nextFrame.rects.some((nr) => rectIoU(rawRect, nr) >= iouThreshold);
  if (stationary) return rawRect;
  const target = findClosestScrollNeighbor(rawRect, nextFrame.rects);
  return target ? unionRect(rawRect, target) : rawRect;
}

function stepKeyframeTracks(
  active: readonly ActiveKeyTrack[],
  finished: ActiveKeyTrack[],
  cur: DetectedFrameRedaction,
  nextFrame: DetectedFrameRedaction | undefined,
  segStart: number,
  segEnd: number,
  scrollSweepMaxSec: number,
  iouThreshold: number,
): ActiveKeyTrack[] {
  const nextActive: ActiveKeyTrack[] = [];
  const matchedPrev = new Set<number>();

  for (const rawRect of cur.rects) {
    const rect = expandScrollRect(rawRect, cur, nextFrame, scrollSweepMaxSec, iouThreshold);
    const bestIdx = findBestTrackIndex(active, rect, cur.style, iouThreshold, matchedPrev);
    if (bestIdx >= 0) {
      const prev = active[bestIdx]!;
      matchedPrev.add(bestIdx);
      prev.srcEnd = Math.max(prev.srcEnd, segEnd);
      prev.rect = unionRect(prev.rect, rect);
      nextActive.push(prev);
    } else {
      nextActive.push({
        srcStart: segStart,
        srcEnd: segEnd,
        rect,
        style: cur.style,
        label: cur.label,
      });
    }
  }

  for (let i = 0; i < active.length; i++) {
    if (!matchedPrev.has(i)) finished.push(active[i]!);
  }
  return nextActive;
}

function bridgeStationaryFlicker(
  tracks: readonly ActiveKeyTrack[],
  iouThreshold: number,
): ActiveKeyTrack[] {
  const bridged: ActiveKeyTrack[] = [];
  for (const track of tracks) {
    const match = bridged.find(
      (b) =>
        (b.style ?? "blur") === (track.style ?? "blur") &&
        track.srcStart - b.srcEnd <= 1.2 &&
        track.srcStart >= b.srcStart &&
        rectIoU(b.rect, track.rect) >= iouThreshold,
    );
    if (match) {
      match.srcEnd = Math.max(match.srcEnd, track.srcEnd);
      match.rect = unionRect(match.rect, track.rect);
    } else {
      bridged.push({ ...track });
    }
  }
  return bridged;
}

export function coalesceKeyframeRedactions(
  frames: readonly DetectedFrameRedaction[],
  durationSec: number,
  opts: CoalesceKeyframeOptions = {},
): Redaction[] {
  const iouThreshold = opts.iouThreshold ?? 0.45;
  const padFrac = opts.padFrac ?? 0;
  const leadPadSec = opts.leadPadSec ?? 0.07;
  const scrollSweepMaxSec = opts.scrollSweepMaxSec ?? 0.4;

  const sorted = frames
    .filter((f) => Number.isFinite(f.tSec) && f.tSec >= 0)
    .toSorted((a, b) => a.tSec - b.tSec);
  if (sorted.length === 0) return [];

  const totalDur =
    Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : sorted[sorted.length - 1]!.tSec + 0.5;
  const finished: ActiveKeyTrack[] = [];
  let active: ActiveKeyTrack[] = [];

  for (let k = 0; k < sorted.length; k++) {
    const cur = sorted[k]!;
    const nextFrame = sorted[k + 1];
    const segStart = Math.max(0, cur.tSec - leadPadSec);
    const segEnd = nextFrame ? nextFrame.tSec : totalDur;
    if (!(segEnd > segStart)) continue;
    active = stepKeyframeTracks(
      active,
      finished,
      cur,
      nextFrame,
      segStart,
      segEnd,
      scrollSweepMaxSec,
      iouThreshold,
    );
  }

  const all = [...finished, ...active].toSorted(
    (a, b) => a.srcStart - b.srcStart || a.rect.y - b.rect.y || a.rect.x - b.rect.x,
  );
  return bridgeStationaryFlicker(all, iouThreshold).map((t, idx) => ({
    id: `redact-auto-${idx}`,
    srcStart: t.srcStart,
    srcEnd: t.srcEnd,
    rect: clampAndPadRect(t.rect, padFrac),
    style: t.style ?? "blur",
    ...(t.label !== undefined ? { label: t.label } : {}),
    source: "auto",
  }));
}
