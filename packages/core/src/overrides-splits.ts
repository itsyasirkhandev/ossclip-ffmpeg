import type { SceneCue } from "./scene-schema";
import type { TimeMap } from "./timemap";
import {
  atSplitPoints,
  resolveSplitPoints,
  type ResolvedSplitPoint,
  type Split,
} from "./overrides-scene-schema";
import type { OverrideDoc } from "./overrides-doc-schema";
import { splitRootId } from "./overrides-scene-mutators";

/**
 * A split half shorter than this is a slip, not an edit — the split is
 * ignored rather than minting an unusably thin cue.
 */
export const SPLIT_MIN_PIECE_SEC = 0.3;

export function splitCues(
  cues: readonly SceneCue[],
  splits: readonly ResolvedSplitPoint[],
): SceneCue[] {
  return splitCuesWithLanding(cues, splits).cues;
}

/**
 * `splitCues`, also reporting where each split landed:
 * - `landed`: split id → root id of the cue it cut
 * - `landedHost`: split id → id of the piece it actually cut
 */
export function splitCuesWithLanding(
  cues: readonly SceneCue[],
  splits: readonly ResolvedSplitPoint[],
): { cues: SceneCue[]; landed: Map<string, string>; landedHost: Map<string, string> } {
  const out = [...cues];
  const landed = new Map<string, string>();
  const landedHost = new Map<string, string>();
  for (const s of [...splits].sort((a, b) => a.at - b.at)) {
    const i = out.findIndex(
      (c) => s.at >= c.startSec + SPLIT_MIN_PIECE_SEC && s.at <= c.endSec - SPLIT_MIN_PIECE_SEC,
    );
    if (i === -1) continue;
    const cue = out[i]!;
    const rootId = splitRootId(cue.id);
    landed.set(s.id, rootId);
    landedHost.set(s.id, cue.id);
    out.splice(
      i,
      1,
      { ...cue, endSec: s.at },
      { ...cue, id: `${rootId}@${s.id}`, startSec: s.at },
    );
  }
  return { cues: out, landed, landedHost };
}

export interface DropHiddenResult {
  cues: SceneCue[];
  /** Ids the edit layer hid, in cue order — for the console and the ghosts. */
  hidden: string[];
}

export function dropHiddenCues(cues: readonly SceneCue[], doc: OverrideDoc): DropHiddenResult {
  const hidden: string[] = [];
  const out = cues.filter((cue) => {
    if (doc.scenes[cue.id]?.hidden !== true) return true;
    hidden.push(cue.id);
    return false;
  });
  return { cues: out, hidden };
}

export type SplitDropResult = DropHiddenResult & {
  /** Split id → the ROOT id of the cue it cut (`splitCuesWithLanding`). */
  landed: Map<string, string>;
  /** Split id → the id of the piece it actually cut. */
  landedHost: Map<string, string>;
};

export function splitThenDropHidden(
  cues: readonly SceneCue[],
  doc: OverrideDoc,
  points: readonly ResolvedSplitPoint[] = atSplitPoints(doc.splits),
): SplitDropResult {
  const split = splitCuesWithLanding(cues, points);
  return { ...dropHiddenCues(split.cues, doc), landed: split.landed, landedHost: split.landedHost };
}

/**
 * The graphic-pass landings that still count after the hidden drop and the
 * overlap drop: a split stays "landed" only while its host piece or the half
 * it made is in `shown`.
 */
export function survivingLandings(
  landedHost: ReadonlyMap<string, string>,
  shown: readonly SceneCue[],
): Set<string> {
  const ids = new Set(shown.map((c) => c.id));
  const out = new Set<string>();
  for (const [sid, host] of landedHost) {
    if (ids.has(host) || ids.has(`${splitRootId(host)}@${sid}`)) out.add(sid);
  }
  return out;
}

/**
 * For each split that landed in the graphic pass and survived, dry-run where
 * pass 2 would have cut it and report when that would have been a different cut.
 */
export function doubleCutNotes(
  splits: readonly Split[],
  pass1Surviving: ReadonlySet<string>,
  landedHost: ReadonlyMap<string, string>,
  pass2Input: readonly SceneCue[],
  map: TimeMap,
): string[] {
  const landedInPass1 = splits.filter((s) => pass1Surviving.has(s.id));
  const { points } = resolveSplitPoints(landedInPass1, map);
  const dry = splitCuesWithLanding(pass2Input, points);
  const notes: string[] = [];
  for (const s of landedInPass1) {
    const host = landedHost.get(s.id);
    const wouldHave = dry.landed.get(s.id);
    const point = points.find((p) => p.id === s.id);
    if (host === undefined || wouldHave === undefined || point === undefined || s.at === undefined) continue;
    if (Math.abs(point.at - s.at) <= SPLIT_MIN_PIECE_SEC) continue;
    notes.push(`split ${s.id} cuts only ${splitRootId(host)} now (it used to cut ${wouldHave} too)`);
  }
  return notes;
}
