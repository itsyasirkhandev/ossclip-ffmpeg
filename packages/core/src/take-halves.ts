import {
  effectiveOverride,
  isPlainTakeKey,
  parkedOverrideKey,
  plainTakeOrdinal,
  type OverrideDoc,
  type ResolvedSplitPoint,
  type SceneOverride,
  type Split,
} from "./overrides";
import type { TimeMap } from "./timemap";

/**
 * Take halves keyed by where their split LANDED (take-framing-identity P2).
 *
 * A take half is `${root}@${splitId}`, and a plain take's root is an ordinal
 * of the clip starts (`fillPlainCues`). A cut in front of the root changes
 * that ordinal, so the piece the render makes is named after a different
 * root than the one its edit was keyed to — the FE Loop short (2026-11-22):
 * `take-2@66055`'s split resolves inside take-3, the half renders as
 * `take-3@66055` unframed, and the edit orphans. This pass moves the edit
 * onto the key the render actually has, and migrates a legacy split (no
 * `ownFraming`) to own its framing without changing what it shows.
 *
 * Its step 7 (refresh a landed take split's `at`, R5-B1) is gone
 * (split-positions-by-source D4): `remapOverridesThroughRecut` now moves
 * every `at` through each re-cut, and `reconcileSplitAnchors` below, run
 * right after this, writes a landed take split's `at` onto its cut with
 * step 7's graphic-window guard — and a graphic split's `src` onto its
 * `at`, which step 7 never reached.
 */

export interface TakeRekeyResult {
  doc: OverrideDoc;
  /** Human sentences for produce to print, one per migration, move or park. */
  notes: string[];
  /** Set by WRITES, never by a deep compare (take-framing-identity "`changed`"):
   * a flag-only migration counts, a left-in-place orphan does not. */
  changed: boolean;
}

/** The mover's order (P2 step 3): by `plainTakeOrdinal`, the same parse
 * `isPlainTakeKey` is, so `take-2` beats `take-10` and a bare `take-N`
 * comes before its own `take-N-k` pieces. Only ever called on candidates,
 * which passed `isPlainTakeKey`, so neither side is null. */
function byTakeOrder(a: string, b: string): number {
  const x = plainTakeOrdinal(a)!;
  const y = plainTakeOrdinal(b)!;
  return x.n - y.n || x.k - y.k;
}

/** The `video`/`pip` a key resolves to through its OWN root with no
 * own-framing set — what a legacy half rendered with. The two objects are
 * fresh copies, so writing them onto a half never shares a record with the
 * root it came from; `rekeyTakeHalves`' unchanged and moved entries are still
 * the input doc's own objects. Undefined when there is neither. */
function mergedFraming(
  scenes: Record<string, SceneOverride>,
  key: string,
): Pick<SceneOverride, "video" | "pip"> | undefined {
  const merged = effectiveOverride(scenes, key, new Set());
  if (!merged?.video && !merged?.pip) return undefined;
  return {
    ...(merged.video ? { video: { ...merged.video } } : {}),
    ...(merged.pip ? { pip: { ...merged.pip } } : {}),
  };
}

const inAnyWindow = (t: number, windows: ReadonlyArray<{ startSec: number; endSec: number }>) =>
  windows.some((w) => t >= w.startSec && t <= w.endSec);

/**
 * Re-key every plain take half to the root its split landed in, and migrate
 * legacy take splits to own framing (take-framing-identity P2 steps 1–6;
 * step 7 moved to `reconcileSplitAnchors`, split-positions-by-source D4).
 *
 * `landed` is pass 2's `splitCuesWithLanding` map for THIS run — root ids,
 * never host ids (R9-1). Only landings on a plain take are handled: graphic
 * halves have their overrides applied before their split, and
 * `take-kept-*` pieces are a different ordinal space.
 *
 * Every choice is made from the INPUT doc before anything is written
 * (R4-B3), so the order splits are visited in cannot change who wins.
 * Moving or parking carries the WHOLE entry (R4-S3). Idempotent: a second
 * call on its own output returns `changed: false`, its only notes the
 * repeating "left as an orphan" ones — deliberately not dropped the way
 * `remapSceneOverrides` drops its quiet orphans, because the collision is
 * actionable and the orphan report keeps telling the author.
 */
function materializeLegacySplit(
  input: Record<string, SceneOverride>,
  scenes: Record<string, SceneOverride>,
  splits: Split[],
  idx: number,
  sid: string,
  target: string,
  candidates: readonly string[],
  notes: string[],
): boolean {
  if (splits[idx]!.ownFraming === true) return false;
  for (const k of candidates) {
    const f = mergedFraming(input, k);
    if (f) scenes[k] = { ...input[k]!, ...f };
  }
  if (candidates.length === 0) {
    const f = mergedFraming(input, target);
    if (f) scenes[target] = { props: {}, elements: {}, ...f };
  }
  splits[idx] = { ...splits[idx]!, ownFraming: true };
  notes.push(`split ${sid} now owns its framing`);
  return true;
}

function parkTakeContenders(
  input: Record<string, SceneOverride>,
  scenes: Record<string, SceneOverride>,
  others: readonly string[],
  target: string,
  notes: string[],
): boolean {
  let changed = false;
  for (const k of others) {
    const parkKey = parkedOverrideKey(k);
    if (Object.prototype.hasOwnProperty.call(input, parkKey)) {
      notes.push(`edit for ${k} left as an orphan — its park slot is taken`);
      continue;
    }
    scenes[parkKey] = scenes[k]!;
    delete scenes[k];
    notes.push(`edit for ${k} parked — ${target} already has its own edit`);
    changed = true;
  }
  return changed;
}

function findSplitCandidates(input: Record<string, SceneOverride>, sid: string): string[] {
  return Object.keys(input)
    .filter((k) => isPlainTakeKey(k) && k.includes("@") && k.slice(k.indexOf("@") + 1) === sid)
    .toSorted(byTakeOrder);
}

function moveTakeOverride(
  scenes: Record<string, SceneOverride>,
  mover: string | undefined,
  target: string,
  rootId: string,
  notes: string[],
): boolean {
  if (mover === undefined) return false;
  scenes[target] = scenes[mover]!;
  delete scenes[mover];
  notes.push(`edit for ${mover} re-keyed to ${target} — its split now falls in ${rootId}`);
  return true;
}

function processSingleTakeSplit(
  doc: OverrideDoc,
  scenes: Record<string, SceneOverride>,
  splits: Split[],
  sid: string,
  rootId: string,
  notes: string[],
): boolean {
  if (!isPlainTakeKey(rootId)) return false;
  const idx = splits.findIndex((s) => s.id === sid);
  if (idx === -1) return false;
  const input = doc.scenes;
  const candidates = findSplitCandidates(input, sid);
  const target = `${rootId}@${sid}`;
  const incumbent = candidates.includes(target) ? target : undefined;
  const mover = incumbent === undefined ? candidates[0] : undefined;
  const others = candidates.filter((k) => k !== incumbent && k !== mover);

  const legacyChanged =
    doc.takeLooks === undefined &&
    materializeLegacySplit(input, scenes, splits, idx, sid, target, candidates, notes);
  const moved = moveTakeOverride(scenes, mover, target, rootId, notes);
  const parked = parkTakeContenders(input, scenes, others, target, notes);
  return legacyChanged || moved || parked;
}

export function rekeyTakeHalves(
  doc: OverrideDoc,
  landed: ReadonlyMap<string, string>,
): TakeRekeyResult {
  const scenes: Record<string, SceneOverride> = { ...doc.scenes };
  const splits: Split[] = [...doc.splits];
  const notes: string[] = [];
  let changed = false;
  const sids = [...landed.keys()].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const sid of sids) {
    if (processSingleTakeSplit(doc, scenes, splits, sid, landed.get(sid)!, notes)) changed = true;
  }
  return { doc: { ...doc, scenes, splits }, notes, changed };
}

/** What `reconcileSplitAnchors` hands back — `TakeRekeyResult`'s shape and
 * its `changed`-by-writes rule. */
export type SplitReconcileResult = TakeRekeyResult;

/** How far apart the two anchors may sit before one is rewritten: a
 * millisecond, the precision every split writer rounds to. Under it, the
 * float residue of a `toOutput`/`toSource` round trip (FE Loop: 0.12 ms for
 * fc1 and 66055) would otherwise rewrite the file on every run. */
const RECONCILE_EPS_SEC = 0.001;

const roundMs = (t: number): number => Math.round(t * 1000) / 1000;

/**
 * Write each split's idle anchor onto the one that cut
 * (split-positions-by-source R7-4, R8-3), after both passes of THIS run.
 *
 * Every split cuts in exactly one pass (D2), with one of its two anchors:
 * a graphic split at `at`, a take split at `toOutput(src)`. The other anchor
 * is unread that run, and left alone it drifts — which is how a split came
 * to be cut twice in two places (the D5 note). So, for splits carrying BOTH
 * anchors only (R7 S3 — a src-only split gains no `at`, the "none is
 * invented" rule in `SplitSchema`, and a src-less one gains no `src` here):
 *
 *  - a pass-1 survivor (`pass1Surviving`, `survivingLandings`' set) gets
 *    `src = round(map.toSource(at))` — the graphic keeps its rendered
 *    position, and the source anchor now names that footage;
 *  - a pass-2 landing (`pass2Landed`, pass 2's `landed`, taken BEFORE the
 *    final hidden drop — eligibility is the landing, R7 S1) gets
 *    `at = round(point)`, so the next graphic pass and the editor read the
 *    moment the take was cut. NOT when the old `at` or the new point lies
 *    in any of `graphicWindows` — the pass-1 graphic cues' windows before
 *    any hidden drop, closed: an old `at` there is what keeps that split off
 *    the graphic's footage today, and a new one there would cut a hidden
 *    graphic on the next run and bring its deleted half back (step 7's
 *    guard, R6-B1, R7-B1, r7 S2). Such a split keeps a stale `at`,
 *    harmlessly: pass 1 cannot land it (r8 m11).
 *
 * A split that landed nowhere is left as it is. A difference of
 * `RECONCILE_EPS_SEC` or less writes nothing, which is what makes a second
 * run on the same clock a no-op. `map` is this run's final map.
 */
export function reconcileSplitAnchors(
  doc: OverrideDoc,
  pass1Surviving: ReadonlySet<string>,
  pass2Landed: ReadonlyMap<string, string>,
  pass2Points: readonly ResolvedSplitPoint[],
  graphicWindows: ReadonlyArray<{ startSec: number; endSec: number }>,
  map: TimeMap,
): SplitReconcileResult {
  const notes: string[] = [];
  let changed = false;
  const pass2PointById = new Map(pass2Points.map((p) => [p.id, p]));
  const reconcilePass2 = (s: Split, at: number): Split | undefined => {
    if (!pass2Landed.has(s.id)) return undefined;
    const point = pass2PointById.get(s.id);
    if (!point || Math.abs(point.at - at) <= RECONCILE_EPS_SEC) return undefined;
    if (inAnyWindow(at, graphicWindows) || inAnyWindow(point.at, graphicWindows)) return undefined;
    return { ...s, at: roundMs(point.at) };
  };
  const reconcileOne = (s: Split): Split | undefined => {
    if (s.at === undefined || s.src === undefined) return undefined;
    if (pass1Surviving.has(s.id)) {
      const exact = map.toSource(s.at);
      return Math.abs(exact - s.src) > RECONCILE_EPS_SEC
        ? { ...s, src: roundMs(exact) }
        : undefined;
    }
    return reconcilePass2(s, s.at);
  };
  const splits = doc.splits.map((s): Split => {
    const next = reconcileOne(s);
    if (next === undefined) return s;
    notes.push(
      `split ${s.id} anchors reconciled (at ${next.at!.toFixed(3)}s, source ${next.src!.toFixed(3)}s)`,
    );
    changed = true;
    return next;
  });
  return { doc: changed ? { ...doc, splits } : doc, notes, changed };
}
