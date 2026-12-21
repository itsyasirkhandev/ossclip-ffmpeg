import {
  effectiveOverride,
  isLookPieceKey,
  splitRootId,
  type OverrideDoc,
  type SceneOverride,
} from "./overrides";
import type { SceneCue } from "./scene-schema";
import {
  inScope,
  isEmptyEntry,
  pieceSourceRanges,
  setTakeLook,
  type TakeLook,
  type TakeLookEntry,
} from "./take-looks";
import type { TimeMap } from "./timemap";

/**
 * The one-time move of a legacy doc's take looks onto source time
 * (take-looks-by-source L3, N1–N4, N7, S1–S3). Its own module, not
 * take-looks.ts: it needs `effectiveOverride` and `isLookPieceKey` at
 * runtime, and take-looks.ts must stay types-only towards overrides.ts,
 * whose schema imports it (R6-8).
 */

export interface TakeLookMigration {
  doc: OverrideDoc;
  /** Human sentences for produce to print. */
  notes: string[];
  /** True whenever the marker was set — even onto `takeLooks: []` (S5) —
   * so produce writes the marker once and never migrates again. */
  changed: boolean;
}

const LOOK_FIELDS = [
  "video",
  "pip",
  "layout",
  "captionY",
  "captionScale",
] as const satisfies readonly (keyof TakeLook)[];

/**
 * Move every current take piece's id-keyed look onto the source range it
 * plays, once (L3). `cues` are the second `applyOverrides`' output on `map`
 * — this run's pieces on this run's clock, so every piece exists (N3, N4) —
 * and `doc` the doc after `rekeyTakeHalves`, whose step 4 already gave a
 * moved legacy half its framing (L5). `ownFramingIds` is
 * `ownFramingSplitIds(doc.splits)`, the set the merge itself read.
 *
 * Present `takeLooks` (even `[]`) is the marker: such a doc comes back as
 * the same object with `changed: false` (S2, R4-S9), so produce can call
 * this on every run and a stale editor's legacy save — the marker dropped,
 * the fields back on the takes — simply migrates again from those fields
 * (S11).
 *
 * Output is unchanged by construction: each piece showed exactly its
 * `values` before, and `applyTakeLooks` resolves the same ranges to the
 * same values on the same map.
 */
function stripResolvedLookFields(
  inputScenes: Record<string, SceneOverride>,
  resolvedThrough: ReadonlySet<string>,
): Record<string, SceneOverride> {
  const scenes: Record<string, SceneOverride> = { ...inputScenes };
  for (const key of resolvedThrough) {
    const entry = scenes[key];
    if (entry === undefined) continue;
    const next: SceneOverride = { ...entry };
    for (const f of LOOK_FIELDS) delete next[f];
    if (isEmptyEntry(next)) delete scenes[key];
    else scenes[key] = next;
  }
  return scenes;
}

function pieceLookValues(
  piece: SceneCue,
  scenes: Record<string, SceneOverride>,
  ownFramingIds: ReadonlySet<string>,
): TakeLook {
  const values = inScope(effectiveOverride(scenes, piece.id, ownFramingIds));
  if (values.layout === undefined && piece.layout !== "full-bleed") values.layout = piece.layout;
  return values;
}

export function migrateTakeLooks(
  doc: OverrideDoc,
  cues: readonly SceneCue[],
  map: TimeMap,
  ownFramingIds: ReadonlySet<string>,
): TakeLookMigration {
  if (doc.takeLooks !== undefined) return { doc, notes: [], changed: false };

  let takeLooks: TakeLookEntry[] = [];
  let moved = 0;
  const resolvedThrough = new Set<string>();
  const markResolved = (id: string) => {
    resolvedThrough.add(id);
    resolvedThrough.add(splitRootId(id));
  };

  for (const piece of cues) {
    if (piece.kind !== "plain" || !isLookPieceKey(piece.id)) continue;
    const values = pieceLookValues(piece, doc.scenes, ownFramingIds);
    if (Object.keys(values).length === 0) {
      markResolved(piece.id);
      continue;
    }
    const ranges = pieceSourceRanges(piece, map);
    if (ranges.length === 0) continue;
    takeLooks = setTakeLook(takeLooks, ranges, values);
    markResolved(piece.id);
    moved++;
  }

  const scenes = stripResolvedLookFields(doc.scenes, resolvedThrough);
  const left = Object.keys(doc.scenes)
    .filter((k) => isLookPieceKey(k) && !resolvedThrough.has(k))
    .filter((k) => Object.keys(inScope(doc.scenes[k])).length > 0)
    .toSorted();

  const notes = [`moved the look of ${moved} take piece(s) onto source time`];
  if (left.length > 0) {
    notes.push(`left ${left.length} look edit(s) on takes not in this cut: ${left.join(", ")}`);
  }
  return { doc: { ...doc, scenes, takeLooks }, notes, changed: true };
}
