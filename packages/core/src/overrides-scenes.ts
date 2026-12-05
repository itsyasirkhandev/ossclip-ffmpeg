import type { SceneAnchor, SceneComponentId, SceneCue } from "./scene-schema";
import type { TimeMap } from "./timemap";
import { resolveSceneProps } from "./scene-registry";
import {
  atSplitPoints,
  isSrcTiming,
  type ResolvedSplitPoint,
  type SceneOverride,
  type SceneTiming,
} from "./overrides-scene-schema";
import type { OverrideDoc } from "./overrides-doc-schema";

export interface AppliedOverrides {
  cues: SceneCue[];
  /** Scene ids the document mentions that the current plan no longer has. */
  orphans: string[];
}

/**
 * Merge the user's layer onto assembled cues.
 *
 * Orphans are REPORTED rather than dropped quietly: after a re-plan, edits
 * pointing at scenes that no longer exist are the user's lost work, and
 * silence would make it look like the editor forgot them.
 */
/**
 * Props for a scene whose COMPONENT the user just swapped.
 *
 * The producer's `cue.props` were written for the OLD component and are not
 * merged in here at all — they were shaped for a different schema (a
 * `StatCard`'s `value`/`label` mean nothing to a `FlowDiagram`) and passing
 * them through would either fail validation or silently satisfy it with
 * garbage. Falling back to the NEW component's `defaultProps` — same base
 * `resolveSceneProps` always starts from — renders something coherent
 * instead. `resolveSceneProps` returning null (an override value that fits
 * no schema at all) still can't drop the scene: the registry's own
 * `defaultProps` are the floor every component is built to satisfy on their
 * own, so that's the guaranteed-valid fallback.
 */
function resolveSwappedProps(
  component: SceneComponentId,
  propsOverride: Record<string, unknown>,
): Record<string, unknown> {
  return (
    resolveSceneProps(component, {}, propsOverride) ??
    // The override didn't fit the new schema at all — fall back to the
    // registry's OWN defaults with nothing layered on top, run back through
    // `resolveSceneProps` (rather than the raw `defaultProps` object) so
    // zod-defaulted fields (e.g. `emphasizeLast`) are filled in the same way
    // every other resolved cue's props are. `defaultProps` is guaranteed to
    // validate on its own — every component in the registry is built on that
    // invariant — so this can never itself return null.
    resolveSceneProps(component, {}, {})!
  );
}

/**
 * The override entry a cue resolves against: its own, layered over its split
 * ROOT's (R16 §68). A split half is still the same scene — captions scaled
 * on the original must render scaled on both halves — so `id@<split id>`
 * inherits everything from `id` (the suffix is the split's own minted id since
 * §137, not a time), with two exceptions that describe the WHOLE original
 * rather than a piece of it: `timing` (the root's absolute window would undo
 * the split) and `hidden` (deleting the original is not deleting one half).
 * The half's OWN entry wins key by key, and the record-shaped keys merge
 * field-wise so nudging one field on a half doesn't drop the rest of what it
 * inherited.
 */
function effectiveOverride(
  scenes: Record<string, SceneOverride>,
  id: string,
): SceneOverride | undefined {
  const own = scenes[id];
  const at = id.indexOf("@");
  if (at === -1) return own;
  const root = scenes[id.slice(0, at)];
  if (!root) return own;
  const { timing: _timing, hidden: _hidden, ...base } = root;
  if (!own) return { ...base, props: { ...base.props }, elements: { ...base.elements } };
  return {
    ...base,
    ...own,
    props: { ...base.props, ...own.props },
    elements: { ...base.elements, ...own.elements },
    ...(base.video || own.video ? { video: { ...base.video, ...own.video } } : {}),
    ...(base.pip || own.pip ? { pip: { ...base.pip, ...own.pip } } : {}),
  };
}

/**
 * A pinned window resolved onto the clock `map` defines — `resolveSplitPoints`'
 * posture, for windows instead of points.
 *
 * A LEGACY entry passes through verbatim and needs no map at all: its numbers
 * are already output seconds, meaningful exactly when `map` IS that clock
 * (produce's situation after `remapOverridesThroughRecut` re-anchored them,
 * and the editor's pass-1). A SRC entry maps both edges; `null` on EITHER
 * means the material this pin names is removed on this clock, so the pin is
 * INERT this run — never half-resolved and never clamped onto a seam, the
 * `cleanup.kept`/`resolveSplitPoints` inert-entry posture: the doc keeps the
 * entry and it wakes up when that material is kept again.
 */
export function resolveTimingPin(
  timing: SceneTiming,
  map: TimeMap,
): { startSec: number; endSec: number } | null {
  if (!isSrcTiming(timing)) return { startSec: timing.startSec, endSec: timing.endSec };
  const startSec = map.toOutput(timing.srcStart);
  const endSec = map.toOutput(timing.srcEnd);
  if (startSec === null || endSec === null) return null;
  return { startSec, endSec };
}

/**
 * Resolve every SRC-anchored pin in `doc` onto the clock `map` defines,
 * leaving a doc whose `timing` entries are all output-clock — what
 * `applyOverrides` (and, downstream of it, `reclampPinnedTiming`) consumes.
 *
 * A PRE-PASS rather than a `map` parameter on `applyOverrides` deliberately:
 * that function is called four times across two callers, on three different
 * clocks, and an optional map would let a src pin silently no-op wherever the
 * argument was forgotten. This shape makes the clock an explicit decision at
 * every call site — the caller states which cue list, and therefore which
 * clock, it is about to merge onto.
 *
 * The returned doc is for THAT merge only and must never be written back:
 * persisting the resolved numbers would spend the source anchor and put the
 * pin back on an old clock, which is the whole bug this schema arm fixes.
 * Docs with no src pin get the SAME object back, so a session that has never
 * written one computes bit-identical values to before this existed.
 */
export function resolveSrcTimingPins(
  doc: OverrideDoc,
  map: TimeMap,
): { doc: OverrideDoc; reports: string[] } {
  const pinned = Object.keys(doc.scenes).filter((id) => {
    const t = doc.scenes[id]?.timing;
    return t !== undefined && isSrcTiming(t);
  });
  if (pinned.length === 0) return { doc, reports: [] };
  const reports: string[] = [];
  const scenes = { ...doc.scenes };
  for (const id of pinned) {
    const scene = scenes[id]!;
    const window = resolveTimingPin(scene.timing!, map);
    if (window === null) {
      // The pin LEAVES this doc rather than being carried unresolved: an
      // unresolved src entry reaching `applyOverrides` is ignored there
      // anyway, and dropping it here is what makes that ignoring provable
      // rather than incidental.
      const { timing: _inert, ...rest } = scene;
      scenes[id] = rest;
      reports.push(`pinned timing for "${id}" is not in this cut — pin inert`);
      continue;
    }
    scenes[id] = { ...scene, timing: window };
  }
  return { doc: { ...doc, scenes }, reports };
}

function optionalCueFields(o: SceneOverride): Partial<SceneCue> {
  const patch: Partial<SceneCue> = {};
  if (Object.keys(o.elements).length > 0) patch.elements = o.elements;
  if (o.video) patch.video = o.video;
  if (o.pip) patch.pip = o.pip;
  if (o.captionY !== undefined) patch.captionY = o.captionY;
  if (o.captionScale !== undefined) patch.captionScale = o.captionScale;
  if (o.graphicRect) patch.graphicRect = o.graphicRect;
  return patch;
}

function timingPatchForCue(cue: SceneCue, o: SceneOverride): Partial<SceneCue> {
  if (!o.timing || isSrcTiming(o.timing) || cue.pinned) return {};
  return { startSec: o.timing.startSec, endSec: o.timing.endSec, pinned: true };
}

function applySingleCueOverride(cue: SceneCue, o: SceneOverride): SceneCue {
  const swapped = o.component !== undefined && o.component !== cue.component;
  const props =
    o.component !== undefined && swapped
      ? resolveSwappedProps(o.component, o.props)
      : { ...cue.props, ...o.props };
  const layoutSwapped = o.layout !== undefined && o.layout !== cue.layout;
  const { graphicRect: _staleRouted, ...cueSansRoutedRect } = cue;
  return {
    ...(layoutSwapped ? cueSansRoutedRect : cue),
    component: o.component ?? cue.component,
    layout: o.layout ?? cue.layout,
    props,
    ...optionalCueFields(o),
    ...timingPatchForCue(cue, o),
  };
}

export function applyOverrides(cues: readonly SceneCue[], doc: OverrideDoc): AppliedOverrides {
  const ids = new Set(cues.map((c) => c.id));
  const orphans = Object.keys(doc.scenes).filter((id) => !ids.has(id));
  const out = cues.map((cue) => {
    const o = effectiveOverride(doc.scenes, cue.id);
    return o ? applySingleCueOverride(cue, o) : cue;
  });
  return { cues: out, orphans };
}

/**
 * A split half shorter than this is a slip, not an edit — the split is
 * ignored rather than minting an unusably thin cue. Exported so the editor
 * can refuse the keystroke up front instead of silently no-opping.
 */
export const SPLIT_MIN_PIECE_SEC = 0.3;

/**
 * Cut cues at the stored split points (R16 §61).
 *
 * Both halves keep everything but their window; the half STARTING at the
 * split takes the id `${rootId}@${split.id}` — named by the split's OWN
 * minted id (§137), so edits on it stay attached while the split exists,
 * survive further splits of the same original cue, and are reported as
 * orphans (never misapplied) if the split is removed. The id used to be
 * recomputed from the split's CURRENT start time, which meant a re-cut
 * re-anchoring `at` renamed the half and orphaned every override on it —
 * the field case where a deleted scene came back after a 0.6s cut.
 * Runs AFTER `fillPlainCues` so takes split like scenes do, and
 * BEFORE the final override pass so the halves' own edits (framing, timing,
 * elements) land on them. A split that misses every cue — after a re-plan
 * moved the material — is skipped; the time stays in the doc, harmless.
 * NOTE for graphic halves: the second half re-enters through its component's
 * intro animation (a Sequence restarts at its own frame 0) — acceptable for
 * the feature's real use, cutting takes and re-timing halves.
 */
export function splitCues(
  cues: readonly SceneCue[],
  splits: readonly ResolvedSplitPoint[],
): SceneCue[] {
  const out = [...cues];
  for (const s of [...splits].sort((a, b) => a.at - b.at)) {
    const i = out.findIndex(
      (c) => s.at >= c.startSec + SPLIT_MIN_PIECE_SEC && s.at <= c.endSec - SPLIT_MIN_PIECE_SEC,
    );
    if (i === -1) continue;
    const cue = out[i]!;
    // Derive from the ROOT id, not the (possibly already-split) cue id:
    // `take-0@6000`, never `take-0@3000@6000` — so a half's id depends only
    // on the original cue and the split that made it, and adding an EARLIER
    // split cannot rename later halves out from under their edits.
    out.splice(
      i,
      1,
      { ...cue, endSec: s.at },
      // The suffix comes from the SPLIT's own id, not from `s.at` — that is
      // the §137 fix.
      { ...cue, id: `${cue.id.split("@")[0]}@${s.id}`, startSec: s.at },
    );
  }
  return out;
}

export interface DropHiddenResult {
  cues: SceneCue[];
  /** Ids the edit layer hid, in cue order — for the console and the ghosts. */
  hidden: string[];
}

/**
 * Drop the cues the user deleted. A separate pass rather than a branch in
 * `applyOverrides`, deliberately: that function's 1:1 contract (every cue in
 * → every cue out) is load-bearing for its callers and much of its test
 * suite, and hiding is the one edit that breaks it. Runs immediately after
 * it, in `produce.ts` and the editor's live memo alike — BEFORE the plain
 * fill, so a deleted scene's window becomes an editable take on both sides.
 */
export function dropHiddenCues(cues: readonly SceneCue[], doc: OverrideDoc): DropHiddenResult {
  const hidden: string[] = [];
  const out = cues.filter((cue) => {
    if (doc.scenes[cue.id]?.hidden !== true) return true;
    hidden.push(cue.id);
    return false;
  });
  return { cues: out, hidden };
}

/**
 * Split at the stored split points BEFORE dropping hidden cues (PLAN
 * 2026-08-04 Task 1, bug 3).
 *
 * `dropHiddenCues` matches by the EXACT id the user deleted, and a split
 * root's `hidden` is meant to apply only to "the root's own post-split
 * segment (the half that still carries the bare id)" per `effectiveOverride`
 * above — but `produce.ts` and the editor's live memo both called
 * `dropHiddenCues` on the ROOT cues, before `splitCues` had run. That erased
 * the ENTIRE pre-split window (both halves at once); the plain fill then
 * covered it with one take, and the later `splitCues` call cut that PLAIN
 * take into two plain pieces — killing the graphic on the half the user
 * never asked to delete (field case: `scene-6` deleted, `scene-6@36400` died
 * with it). Splitting first means a hidden root id only ever matches the
 * post-split cue that kept the bare id, exactly the exception
 * `effectiveOverride` already promises. Safe to call again after the fill's
 * own `splitCues` pass — re-splitting at a boundary that already exists is a
 * no-op (the split point sits exactly on the joint, so neither piece's
 * window contains it).
 */
export function splitThenDropHidden(
  cues: readonly SceneCue[],
  doc: OverrideDoc,
  // Resolved points, when the caller holds a map (produce, the editor's
  // post-carve pass). Default: the doc's old-clock `at` entries — src-only
  // splits have no image on that clock and are correctly absent.
  points: readonly ResolvedSplitPoint[] = atSplitPoints(doc.splits),
): DropHiddenResult {
  return dropHiddenCues(splitCues(cues, points), doc);
}

/**
 * Stamp every scene override with the anchor of the cue it currently targets
 * — the edit's identity across a re-plan (see SceneOverrideSchema.anchor).
 * Called by the EDITOR at save time, from the cues in its memory, never from
 * render-props.json on disk: after a mid-session re-render the disk can
 * describe a newer plan than the one the user is looking at, and stamping
 * from it would record the wrong identity — the misapply this exists to stop.
 * Cues without an anchor (plain takes, pre-anchor render-props) stamp nothing.
 *
 * RE-stamps on every save, deliberately: the cue on screen is always the
 * freshest truth about what the user is editing, so a stale stamp from an
 * earlier plan is overwritten rather than preserved. A split half's cue
 * carries its root's anchor verbatim (`splitCues` spreads the root cue), so
 * the `id@<split id>` entry stamps through the same by-id lookup as its root.
 *
 * `doc` must have been through `OverrideDocSchema` — the `captionEditsToKeep`
 * rule: a literal `"__proto__"` key surviving `JSON.parse` as an own property
 * would assign through the prototype in the record rebuild below.
 */
export function stampSceneAnchors(doc: OverrideDoc, cues: readonly SceneCue[]): OverrideDoc {
  const anchorById = new Map<string, SceneAnchor>();
  for (const c of cues) {
    if (c.anchor) anchorById.set(c.id, c.anchor);
  }
  const scenes: Record<string, SceneOverride> = {};
  for (const [id, entry] of Object.entries(doc.scenes)) {
    const anchor = anchorById.get(id);
    scenes[id] = anchor ? { ...entry, anchor } : entry;
  }
  return { ...doc, scenes };
}

/** Shared word count of two anchors — inclusive word-index ranges, so
 * touching at a single word counts as 1 and disjoint ranges go ≤ 0. */
const wordOverlap = (a: SceneAnchor, b: SceneAnchor): number =>
  Math.min(a.endWord, b.endWord) - Math.max(a.startWord, b.startWord) + 1;

/**
 * The inert suffix a misapply-blocked edit is parked under. `#` never
 * appears in a cue id (`scene-${i}`, `take-*`, split halves use `@`), so a
 * parked key matches no cue and the edit sits harmless — data and anchor
 * intact — until a later plan brings its words back and rescues it.
 */
const PARKED_SUFFIX = "#orphaned";

/** The one exported spelling of the parked-key convention: produce's orphan
 * warning must ask this, never re-spell the literal, or the two sides drift. */
export function isParkedOverrideKey(key: string): boolean {
  return key.endsWith(PARKED_SUFFIX);
}

/** The key a parked entry was parked FROM — what the user's warning should
 * name, since the suffix is bookkeeping, not something they ever typed. */
export function parkedOverrideBaseKey(key: string): string {
  return isParkedOverrideKey(key) ? key.slice(0, -PARKED_SUFFIX.length) : key;
}

export interface SceneRemapResult {
  doc: OverrideDoc;
  /** Human sentences for produce to print — one per re-keyed, parked, or blocked entry. */
  notes: string[];
}

/**
 * Re-key scene overrides onto the cues that carry their WORDS — the
 * produce-side counterpart of `stampSceneAnchors` above
 * (handoff-edit-anchoring; §137 is the caption-side precedent).
 *
 * Ids are positional (`scene-${i}`) and a re-plan renumbers them freely: in
 * the two plan pairs measured for this change, 8/11 and 2/10 ids moved while
 * every anchor still found its moment at 100% overlap — and in the field,
 * `scene-4` was a TerminalMock over words 85..116 in one plan and a
 * FlowDiagram over words 47..57 in the next. An edit keyed by id alone lands
 * on that impostor silently. So the stored anchor, not the key, is the
 * edit's identity: an entry whose id still means the same moment (any word
 * overlap) is untouched; one whose words moved follows them to their new id;
 * one whose words are GONE while its id points at a different moment is
 * parked under `${key}#orphaned` rather than left to join the impostor. A
 * parked entry's root id is historical, not a claim on today's cue, so it
 * skips the id-agreement shortcut and matches purely by anchor. A parked
 * entry whose words are STILL gone stays quiet on later runs; one whose
 * words are back while its target key is held re-parks and re-notes on
 * EVERY run — deliberately, because that collision is actionable.
 *
 * Anchor-less (pre-migration) entries pass through byte-identical with no
 * note — the same no-retroactive-protection posture §137 took for captions.
 * Total on any parsed doc: conflicts resolve deterministically (kept entries
 * are immovable; contending re-keys go to the larger overlap; an occupied
 * park slot keeps its incumbent), never a throw.
 *
 * Runs on the post-fill, PRE-`splitCues` cue list, so a split-half key
 * (`id@splitId`) re-keys by its ROOT and keeps its suffix — the half cue it
 * must match only exists after `splitCues` runs. `doc` must have been
 * through `OverrideDocSchema` — the `captionEditsToKeep` rule: a literal
 * `"__proto__"` key surviving `JSON.parse` as an own property would assign
 * through the prototype in the record rebuild below.
 */
interface SceneClaim {
  key: string;
  entry: SceneOverride;
  parkKey: string;
  ov: number;
}

interface ParkedSceneEntry {
  key: string;
  entry: SceneOverride;
  parkKey: string;
  note: string;
}

type AnchoredCue = SceneCue & { anchor: SceneAnchor };

function findBestAnchoredCue(
  anchored: readonly AnchoredCue[],
  stored: SceneAnchor,
  rootId: string,
): { c: AnchoredCue; ov: number } | undefined {
  return anchored
    .map((c) => ({ c, ov: wordOverlap(stored, c.anchor) }))
    .filter((x) => x.ov > 0)
    .sort(
      (a, b) =>
        b.ov - a.ov ||
        Number(b.c.id === rootId) - Number(a.c.id === rootId) ||
        a.c.startSec - b.c.startSec,
    )[0];
}

function parseOverrideKeyParts(key: string) {
  const isParked = key.endsWith(PARKED_SUFFIX);
  const baseKey = isParked ? key.slice(0, -PARKED_SUFFIX.length) : key;
  const at = baseKey.indexOf("@");
  const rootId = at === -1 ? baseKey : baseKey.slice(0, at);
  const suffix = at === -1 ? "" : baseKey.slice(at);
  return { isParked, rootId, suffix, parkKey: `${baseKey}${PARKED_SUFFIX}` };
}

function handleUnmatchedAnchor(
  key: string,
  entry: SceneOverride,
  isParked: boolean,
  current: AnchoredCue | undefined,
  rootId: string,
  parkKey: string,
  scenes: Record<string, SceneOverride>,
  parks: ParkedSceneEntry[],
): void {
  if (!isParked && current) {
    parks.push({
      key,
      entry,
      parkKey,
      note: `edit for ${key} parked — its words left the plan, and ${rootId} now shows a different moment`,
    });
    return;
  }
  scenes[key] = entry;
}

function classifySceneOverrideEntry(
  key: string,
  entry: SceneOverride,
  anchored: readonly AnchoredCue[],
  scenes: Record<string, SceneOverride>,
  parks: ParkedSceneEntry[],
  rekeys: Map<string, SceneClaim[]>,
): void {
  const stored = entry.anchor;
  if (!stored) { scenes[key] = entry; return; }
  const { isParked, rootId, suffix, parkKey } = parseOverrideKeyParts(key);
  const current = anchored.find((c) => c.id === rootId);
  if (!isParked && current && wordOverlap(stored, current.anchor) > 0) {
    scenes[key] = entry;
    return;
  }
  const best = findBestAnchoredCue(anchored, stored, rootId);
  if (!best) {
    handleUnmatchedAnchor(key, entry, isParked, current, rootId, parkKey, scenes, parks);
    return;
  }
  const newKey = `${best.c.id}${suffix}`;
  const list = rekeys.get(newKey) ?? [];
  list.push({ key, entry, parkKey, ov: best.ov });
  rekeys.set(newKey, list);
}

function resolveRekeyContenders(
  newKey: string,
  contenders: readonly SceneClaim[],
  scenes: Record<string, SceneOverride>,
  parks: ParkedSceneEntry[],
  notes: string[],
): void {
  if (scenes[newKey] !== undefined) {
    for (const c of contenders) {
      parks.push({
        key: c.key,
        entry: c.entry,
        parkKey: c.parkKey,
        note: `edit for ${c.key} parked — ${newKey} already carries its own edit`,
      });
    }
    return;
  }
  const [winner, ...losers] = [...contenders].sort((a, b) => b.ov - a.ov);
  scenes[newKey] = winner!.entry;
  notes.push(
    winner!.key.endsWith(PARKED_SUFFIX)
      ? `edit for ${winner!.key} rescued to ${newKey} — its words are back in the plan`
      : `edit for ${winner!.key} re-keyed to ${newKey} — the plan renumbered, its words moved there`,
  );
  for (const l of losers) {
    parks.push({
      key: l.key,
      entry: l.entry,
      parkKey: l.parkKey,
      note: `edit for ${l.key} parked — the edit from ${winner!.key} overlaps ${newKey}'s words more (${winner!.ov} vs ${l.ov})`,
    });
  }
}

export function remapSceneOverrides(
  doc: OverrideDoc,
  cues: readonly SceneCue[],
): SceneRemapResult {
  const anchored = cues.filter(
    (c): c is AnchoredCue => c.anchor !== undefined && !c.id.includes("@"),
  );
  const notes: string[] = [];
  const scenes: Record<string, SceneOverride> = {};
  const parks: ParkedSceneEntry[] = [];
  const rekeys = new Map<string, SceneClaim[]>();

  for (const [key, entry] of Object.entries(doc.scenes)) {
    classifySceneOverrideEntry(key, entry, anchored, scenes, parks, rekeys);
  }
  for (const [newKey, contenders] of rekeys) {
    resolveRekeyContenders(newKey, contenders, scenes, parks, notes);
  }
  for (const p of parks) {
    if (scenes[p.parkKey] !== undefined) {
      notes.push(`edit for ${p.key} dropped — ${p.parkKey} already holds an earlier parked edit`);
      continue;
    }
    scenes[p.parkKey] = p.entry;
    notes.push(p.note);
  }
  return { doc: { ...doc, scenes }, notes };
}

