import {
  isLookPieceKey,
  pieceSourceRanges,
  type SceneCue,
  type SrcRange,
  type TimeMap,
} from "@clipyk/core/browser";
import type { Selection, VideoPreview } from "./overlayTypes";

const toMs = (sec: number): number => Math.round(sec * 1000);

/** The look-mode refusal with no clock to place a take's footage on. */
export const LOOK_NEEDS_CLOCK = "Can't edit this take's look yet. Render once and try again.";

/** The source ranges a cue plays on `clock`, or none without a clock. */
export function pieceRanges(cue: SceneCue, clock: TimeMap | null): SrcRange[] {
  return clock === null ? [] : pieceSourceRanges(cue, clock);
}

/** `[min srcIn, max srcOut]` of `ranges`, or null for none. */
export function hullOf(ranges: readonly SrcRange[]): SrcRange | null {
  if (ranges.length === 0) return null;
  return {
    srcIn: Math.min(...ranges.map((r) => r.srcIn)),
    srcOut: Math.max(...ranges.map((r) => r.srcOut)),
  };
}

/** A plain cue's selection anchor: hull of the source it plays on `clock`. */
export function pieceAnchor(cue: SceneCue, clock: TimeMap | null): SrcRange | null {
  if (cue.kind !== "plain") return null;
  return hullOf(pieceRanges(cue, clock));
}

/** Whole milliseconds of `ranges` inside `extent`; overlaps under 1 ms add nothing. */
function overlapMs(ranges: readonly SrcRange[], extent: SrcRange): number {
  const a = toMs(extent.srcIn);
  const b = toMs(extent.srcOut);
  let total = 0;
  for (const r of ranges) {
    const o = Math.min(b, toMs(r.srcOut)) - Math.max(a, toMs(r.srcIn));
    if (o >= 1) total += o;
  }
  return total;
}

function isBetterOverlap(
  best: { cue: SceneCue; overlap: number } | null,
  cue: SceneCue,
  overlap: number,
): boolean {
  if (best === null) return true;
  return overlap > best.overlap || (overlap === best.overlap && cue.startSec < best.cue.startSec);
}

/** The plain cue a look-mode selection names, resolved by largest source overlap. */
export function selectedPiece(
  cues: readonly SceneCue[],
  sel: Selection,
  clock: TimeMap | null,
): SceneCue | null {
  const extent = sel.pieceExtent;
  if (extent === undefined || clock === null) return null;
  let best: { cue: SceneCue; overlap: number } | null = null;
  for (const cue of cues) {
    if (cue.kind !== "plain") continue;
    const overlap = overlapMs(pieceSourceRanges(cue, clock), extent);
    if (overlap > 0 && isBetterOverlap(best, cue, overlap)) {
      best = { cue, overlap };
    }
  }
  return best?.cue ?? null;
}

/** A scene-level selection of `cue`, carrying its extent when it is a plain piece. */
export function pieceSelection(cue: SceneCue, clock: TimeMap | null): Selection {
  const extent = pieceAnchor(cue, clock);
  return { sceneId: cue.id, elementId: null, ...(extent !== null ? { pieceExtent: extent } : {}) };
}

const sameExtent = (a: SrcRange | undefined, b: SrcRange | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    toMs(a.srcIn) === toMs(b.srcIn) &&
    toMs(a.srcOut) === toMs(b.srcOut));

/** Re-point a look-mode selection after cues or clock changed, or clear it if gone. */
export function revalidateSelection(
  sel: Selection,
  cues: readonly SceneCue[],
  clock: TimeMap | null,
): Selection | null {
  if (sel.pieceExtent === undefined) {
    const byId = cues.find((c) => c.id === sel.sceneId);
    if (byId === undefined || byId.kind !== "plain") return sel;
    const extent = pieceAnchor(byId, clock);
    return extent === null ? sel : { ...sel, pieceExtent: extent };
  }
  const piece = selectedPiece(cues, sel, clock);
  if (piece === null) return null;
  const extent = pieceAnchor(piece, clock)!;
  if (piece.id === sel.sceneId && sameExtent(extent, sel.pieceExtent)) return sel;
  return { ...sel, sceneId: piece.id, pieceExtent: extent };
}

/** The Option-arrow walk in look mode: steps from the selected piece to its neighbour. */
export function walkPiece(
  cues: readonly SceneCue[],
  sel: Selection,
  dir: 1 | -1,
  clock: TimeMap | null,
): Selection | null {
  const idx =
    sel.pieceExtent !== undefined
      ? (() => {
          const piece = selectedPiece(cues, sel, clock);
          return piece === null ? -1 : cues.indexOf(piece);
        })()
      : cues.findIndex((c) => c.id === sel.sceneId);
  if (idx === -1) return null;
  const next = cues[idx + dir];
  return next === undefined ? null : pieceSelection(next, clock);
}

export type StagePressTarget =
  | { kind: "id" }
  | { kind: "piece"; piece: SceneCue }
  | { kind: "unresolved" };

function distanceToCue(atSec: number, c: SceneCue): number {
  if (atSec < c.startSec) return c.startSec - atSec;
  return atSec >= c.endSec ? atSec - c.endSec : 0;
}

function nearestCandidateCue(candidates: readonly SceneCue[], atSec: number): SceneCue | null {
  let best: SceneCue | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const dist = distanceToCue(atSec, c);
    if (best === null || dist < bestDist || (dist === bestDist && c.startSec < best.startSec)) {
      best = c;
      bestDist = dist;
    }
  }
  return best;
}

/** The piece a look-mode press on the stage hit, never falling back to an id-only take. */
export function stagePressTarget(
  cues: readonly SceneCue[],
  id: string,
  atSec: number | null,
  clock: TimeMap | null,
): StagePressTarget {
  const candidates = cues.filter((c) => c.id === id && c.kind === "plain");
  if (candidates.length === 0 && !isLookPieceKey(id)) return { kind: "id" };
  if (atSec === null) return { kind: "unresolved" };
  const best = nearestCandidateCue(candidates, atSec);
  return best !== null && pieceAnchor(best, clock) !== null
    ? { kind: "piece", piece: best }
    : { kind: "unresolved" };
}

export type LookUnit =
  | "framing"
  | "autoZoom"
  | "volume"
  | "pipPos"
  | "cornerRadius"
  | "layout"
  | "captionY"
  | "captionScale";

export const lookCoalesceKey = (ranges: readonly SrcRange[], unit: LookUnit): string =>
  `look:${ranges[0]?.srcIn ?? "none"}:${unit}`;

/** Lay the stage's framing preview over the cue it names (extent in look mode, id otherwise). */
export function withVideoPreview(
  list: readonly SceneCue[],
  preview: VideoPreview | null,
  map: TimeMap | null,
): SceneCue[] {
  if (preview === null) return [...list];
  const target =
    preview.pieceExtent !== undefined
      ? selectedPiece(
          list,
          { sceneId: preview.sceneId, elementId: null, pieceExtent: preview.pieceExtent },
          map,
        )
      : undefined;
  return list.map((c) =>
    (preview.pieceExtent !== undefined ? c === target : c.id === preview.sceneId)
      ? { ...c, video: { ...c.video, ...preview.patch } }
      : c,
  );
}
