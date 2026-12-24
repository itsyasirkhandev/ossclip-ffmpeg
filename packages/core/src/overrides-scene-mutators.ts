import { ThemeSchema, type SceneCue, type Theme } from "./scene-schema";
import { SceneOverrideSchema, type ElementTransform } from "./overrides-scene-schema";
import type { OverrideDoc } from "./overrides-doc-schema";

export function resolveTheme(base: Theme, doc: OverrideDoc, cliOverrides?: Partial<Theme>): Theme {
  return ThemeSchema.parse({ ...base, ...doc.theme, ...cliOverrides });
}

export function setElementTransform(
  doc: OverrideDoc,
  sceneId: string,
  elementId: string,
  patch: ElementTransform,
): OverrideDoc {
  const scene = doc.scenes[sceneId] ?? SceneOverrideSchema.parse({});
  return {
    ...doc,
    scenes: {
      ...doc.scenes,
      [sceneId]: {
        ...scene,
        elements: { ...scene.elements, [elementId]: { ...scene.elements[elementId], ...patch } },
      },
    },
  };
}

/** Reset: DELETE the entry, so "reset" stays distinct from "nudged to 0,0". */
export function clearElementTransform(
  doc: OverrideDoc,
  sceneId: string,
  elementId: string,
): OverrideDoc {
  const scene = doc.scenes[sceneId];
  if (!scene) return doc;
  const { [elementId]: _removed, ...rest } = scene.elements;
  return { ...doc, scenes: { ...doc.scenes, [sceneId]: { ...scene, elements: rest } } };
}

/**
 * Un-hide ONE element: DELETE only the `hidden` key (PLAN Task 2), so a
 * nudge/scale made before the delete survives the restore — the
 * element-level mirror of `restoreScene`'s "delete the key, don't write a
 * false-ish value" rule below. `clearElementTransform` above stays the FULL
 * reset (nudges included); this is the narrower "bring it back as it was"
 * gesture the element panel's Restore button offers.
 */
export function restoreElement(doc: OverrideDoc, sceneId: string, elementId: string): OverrideDoc {
  const scene = doc.scenes[sceneId];
  const entry = scene?.elements[elementId];
  if (!scene || !entry?.hidden) return doc;
  const { hidden: _dropped, ...rest } = entry;
  // `elements` merges per ID, not per FIELD (`effectiveOverride` above:
  // `elements: { ...base.elements, ...own.elements }` replaces a shared id
  // WHOLESALE, unlike `video`/`pip`, which merge field by field). Review
  // fix wave, PLAN Task 2: a half whose own entry was ONLY `{hidden:true}`
  // would otherwise be left with the empty leftover `{}` once `hidden` is
  // stripped — and that empty object still wins the wholesale merge,
  // permanently shadowing whatever nudge the split ROOT had for this id,
  // even though "restore keeps nudges" is exactly this function's promise.
  // Dropping the key entirely once nothing but `hidden` was ever on it lets
  // the root's own entry (if any) show through again — same "delete rather
  // than leave an inert key" instinct as clearVideo/clearTiming.
  const { [elementId]: _own, ...withoutEntry } = scene.elements;
  const elements =
    Object.keys(rest).length > 0 ? { ...scene.elements, [elementId]: rest } : withoutEntry;
  return {
    ...doc,
    scenes: { ...doc.scenes, [sceneId]: { ...scene, elements } },
  };
}

/**
 * Un-pin: DELETE the `timing` override so the scene goes back to tracking its
 * word anchors. Distinct from setting a timing that happens to match the
 * derived one — this removes the override entirely.
 */
export function clearTiming(doc: OverrideDoc, sceneId: string): OverrideDoc {
  const scene = doc.scenes[sceneId];
  if (!scene || !scene.timing) return doc;
  const { timing: _removed, ...rest } = scene;
  return { ...doc, scenes: { ...doc.scenes, [sceneId]: rest } };
}

/**
 * Reset the hand-set graphic box: DELETE the key so the cue falls back to
 * its layout slot (or the routed rect), distinct from a rect that happens
 * to equal the default.
 */
export function clearGraphicRect(doc: OverrideDoc, sceneId: string): OverrideDoc {
  const scene = doc.scenes[sceneId];
  if (!scene || !scene.graphicRect) return doc;
  const { graphicRect: _removed, ...rest } = scene;
  return { ...doc, scenes: { ...doc.scenes, [sceneId]: rest } };
}

/** Same floor `assembleScenes` enforces — a pinned scene re-clamped past this
 * would be as unrenderable as one the assembler produced. */
const MIN_PINNED_SCENE_SEC = 1.2;
const PINNED_GAP_SEC = 0.05;

export interface ReclampResult {
  cues: SceneCue[];
  /** Ids whose pinned timing had to move to stop overlapping a neighbour. */
  adjusted: string[];
}

/**
 * The scene a cue id belongs to, stripping a split half's `@<split id>`
 * suffix. That suffix is opaque since §137 — a minted id, not a time — so the
 * `@` is the only thing this can key on; it is the
 * same idiom `splitCues` itself uses to derive a later half's id from its
 * root, and the same one `effectiveOverride` above inlines to find a half's
 * root entry. Two cues sharing a root are the SAME scene, cut in two.
 *
 * Exported (PLAN Task 2 review fix) for the editor's own use: a hidden
 * ELEMENT on a split half can be inherited from the root (`elements`
 * merges per id in `effectiveOverride`, and `elements` is NOT in that
 * function's inheritance-exclusion list the way `timing`/`hidden` are) —
 * Inspector.tsx's per-row Restore has to know whether the `hidden` it's
 * offering to undo lives on the half's own doc entry or the root's, and
 * this is the same root-id derivation either side of that decision needs.
 */
export function splitRootId(id: string): string {
  const at = id.indexOf("@");
  return at === -1 ? id : id.slice(0, at);
}

/**
 * Re-clamp every PINNED cue's absolute timing against its current neighbours
 * in the array, in order.
 *
 * A pin freezes a scene's timing at whatever the neighbours' timing was the
 * moment it was set — but a re-plan (a `--cleanup` level change, a re-run
 * after new source material) can move those neighbours, leaving the pinned
 * cue's frozen window overlapping one of them or the whole array out of
 * time order. That reaches `SceneLayer` and `buildCaptionLines`'
 * `breakpoints`, both of which assume non-overlapping, increasing windows.
 * The editor already clamps a pinned nudge against its neighbours at DRAG
 * time (`apps/editor/src/timing.ts`'s `clampTiming`) — this is the same
 * clamp, re-run here because a re-plan can invalidate a clamp that was
 * correct when it was made without the user touching anything.
 */
function pinnedGapFor(neighbor: SceneCue, cue: SceneCue): number {
  return neighbor.pinned === true && splitRootId(neighbor.id) === splitRootId(cue.id)
    ? 0
    : PINNED_GAP_SEC;
}

function clampSinglePinnedCue(
  cue: SceneCue,
  prev: SceneCue | undefined,
  next: SceneCue | undefined,
): { startSec: number; endSec: number } {
  const lo = prev ? prev.endSec + pinnedGapFor(prev, cue) : 0;
  const hi = next ? next.startSec - pinnedGapFor(next, cue) : Number.POSITIVE_INFINITY;
  let s = Math.min(Math.max(cue.startSec, lo), Math.max(lo, hi - MIN_PINNED_SCENE_SEC));
  let e = Math.max(Math.min(cue.endSec, hi), s + MIN_PINNED_SCENE_SEC);
  if (e > hi) {
    e = hi;
    s = Math.max(lo, e - MIN_PINNED_SCENE_SEC);
  }
  return { startSec: s, endSec: e };
}

export function reclampPinnedTiming(cues: readonly SceneCue[]): ReclampResult {
  const out = cues.map((c) => ({ ...c }));
  const adjusted: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const cue = out[i]!;
    if (!cue.pinned) continue;
    const clamped = clampSinglePinnedCue(cue, out[i - 1], out[i + 1]);
    if (clamped.startSec !== cue.startSec || clamped.endSec !== cue.endSec) {
      out[i] = { ...cue, ...clamped };
      adjusted.push(cue.id);
    }
  }
  return { cues: out, adjusted };
}
