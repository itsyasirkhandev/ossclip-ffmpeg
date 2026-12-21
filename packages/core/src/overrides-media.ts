import type { OverlayEntrySnapshot, OverlayPlacement, ProductionSfx, Word } from "./schema";
import type { TimeMap } from "./timemap";
import { resolveOverlayCues } from "./overlay-cues";
import { sfxPlacementKey, type SfxPlacementEdit } from "./overrides-scene-schema";
import type { OverrideDoc } from "./overrides-doc-schema";

/** A placement as `production.json` stores it — the editor-safe shape
 * (`ProductionSfxSchema`), never the producer's: this module is in the
 * EDITOR's runtime graph and `producer/sfx.ts` reaches node:child_process
 * (schema.ts's ProductionSfxSchema docstring has the whole argument). */
export type SfxPlannedPlacement = ProductionSfx["placements"][number];

export interface AppliedSfxOverrides {
  /** The plan the resolver should place — edits applied, mutes removed, the
   * user's own placements appended. */
  placements: SfxPlannedPlacement[];
  /**
   * Edit keys that matched no planned placement. `"stale key"` is the re-plan
   * case: the placement the user edited is not in the plan any more, so their
   * work on it is lost and saying so is the whole point (the `was`-guard
   * posture — `applyCaptionEdits` reports rather than guessing at a nearby
   * word, and the field failure §137 pins was a DROP nobody printed).
   * `"duplicate key"` is a second placement answering to a key an earlier one
   * already claimed: the edit applied, to the first, and the later one is left
   * as planned rather than edited twice (`applyCaptionEdits`'
   * `duplicate-anchor` rule).
   *
   * A plain TS union rather than a zod enum, unlike `SfxDropReasonSchema`:
   * these reasons are computed here and printed, never written to a file and
   * read back, so there is no boundary for a parse to guard.
   */
  dropped: Array<{ key: string; reason: "stale key" | "duplicate key" }>;
}

/**
 * The user's SFX layer over a placement plan (`OverrideDocSchema.sfx`).
 *
 * Applied in produce between loading the plan and `resolveSfxCues`, so the
 * resolver's word→output arithmetic, its cut-word drops and its gain product
 * all run over what the USER approved rather than what the model wrote. The
 * plan itself is never rewritten: `production.json` keeps the model's
 * placements, which is what the edit keys are derived from — folding the edits
 * into the stored plan would re-key every one of them on the next run and
 * stale the user's whole layer (the same reason `cuts[].startSec` is left as
 * the user drew it).
 *
 * Deliberately does NOT re-run the spacing or density passes
 * (`normalizeSfxPlan`): those price the MODEL's plan, and a user who drags two
 * effects together or adds a ninth to a `subtle` video has said what they want
 * — an explicit user action outranks a deterministic budget, exactly as a user
 * cut outranks a cleanup veto in produce. The resolver's own drops (unknown
 * sound, missing file, cut word) still apply, because those are about whether
 * the effect can be PLAYED at all.
 *
 * Pure: no filesystem, no library — an edit naming a sound that does not exist
 * is the resolver's "unknown sound", reported there with every other one.
 */
function applyPlannedSfxEdit(
  p: SfxPlannedPlacement,
  edit: SfxPlacementEdit,
): SfxPlannedPlacement | null {
  if (edit.muted === true) return null;
  const retimed = edit.word !== undefined;
  const next: SfxPlannedPlacement = {
    ...p,
    ...(edit.soundId !== undefined ? { soundId: edit.soundId } : {}),
    ...(retimed ? { word: edit.word! } : {}),
    ...(edit.gain !== undefined ? { gain: edit.gain } : {}),
  };
  if (retimed) delete next.sceneId;
  return next;
}

function resolvePlannedSfx(
  p: SfxPlannedPlacement,
  edits: Record<string, SfxPlacementEdit>,
  claimed: Set<string>,
  dropped: AppliedSfxOverrides["dropped"],
): SfxPlannedPlacement | null {
  const key = sfxPlacementKey(p);
  const edit = edits[key];
  if (edit === undefined) return p;
  if (claimed.has(key)) {
    dropped.push({ key, reason: "duplicate key" });
    return p;
  }
  claimed.add(key);
  return applyPlannedSfxEdit(p, edit);
}

export function applySfxOverrides(
  planned: readonly SfxPlannedPlacement[],
  sfx: OverrideDoc["sfx"],
): AppliedSfxOverrides {
  const dropped: AppliedSfxOverrides["dropped"] = [];
  if (sfx === undefined) return { placements: [...planned], dropped };

  const claimed = new Set<string>();
  const placements: SfxPlannedPlacement[] = [];
  for (const p of planned) {
    const resolved = resolvePlannedSfx(p, sfx.edits, claimed, dropped);
    if (resolved) placements.push(resolved);
  }
  for (const key of Object.keys(sfx.edits)) {
    if (!claimed.has(key)) dropped.push({ key, reason: "stale key" });
  }
  for (const add of sfx.added) {
    placements.push({
      soundId: add.soundId,
      word: add.word,
      ...(add.gain !== undefined ? { gain: add.gain } : {}),
    });
  }
  return {
    placements: placements
      .map((p, i) => ({ p, i }))
      .toSorted((a, b) => a.p.word - b.p.word || a.i - b.i)
      .map((e) => e.p),
    dropped,
  };
}

export interface AppliedOverlayOverrides {
  /** Plan snapshots with the layer's merged over them by id. */
  entries: OverlayEntrySnapshot[];
  /** Plan placements, edited and minus removals, then the user's own. */
  placements: OverlayPlacement[];
  /** Edit keys that addressed no placement. */
  dropped: { key: string; reason: "stale key" }[];
}

function mergeOverlayPlacementEdit(
  p: OverlayPlacement,
  edit: NonNullable<NonNullable<OverrideDoc["overlays"]>["edits"]>[string],
): OverlayPlacement {
  const out: OverlayPlacement = { ...p };
  if (edit.entryId !== undefined) out.entryId = edit.entryId;
  if (edit.word !== undefined) out.word = edit.word;
  if (edit.look !== undefined) out.look = edit.look;
  if (edit.durationSec !== undefined) out.durationSec = edit.durationSec;
  if (edit.sound !== undefined) out.sound = edit.sound;
  if (edit.rect !== undefined) out.rect = edit.rect;
  return out;
}

function mergeOverlayEntries(
  base: readonly OverlayEntrySnapshot[],
  incoming: readonly OverlayEntrySnapshot[],
): OverlayEntrySnapshot[] {
  const entries = [...base];
  for (const e of incoming) {
    const at = entries.findIndex((x) => x.id === e.id);
    if (at === -1) entries.push(e);
    else entries[at] = e;
  }
  return entries;
}

export function applyOverlayOverrides(
  plan: { entries: OverlayEntrySnapshot[]; placements: OverlayPlacement[] } | undefined,
  layer: OverrideDoc["overlays"],
): AppliedOverlayOverrides {
  const entries = mergeOverlayEntries(plan?.entries ?? [], layer?.entries ?? []);
  const edits = layer?.edits ?? {};
  const used = new Set<string>();
  const placements: OverlayPlacement[] = [];
  for (const p of [...(plan?.placements ?? []), ...(layer?.added ?? [])]) {
    const edit = edits[p.id];
    if (edit === undefined) {
      placements.push(p);
      continue;
    }
    used.add(p.id);
    if (edit.removed !== true) placements.push(mergeOverlayPlacementEdit(p, edit));
  }
  const dropped: AppliedOverlayOverrides["dropped"] = Object.entries(edits)
    .filter(([key, edit]) => !used.has(key) && edit.removed !== true)
    .map(([key]) => ({ key, reason: "stale key" as const }));
  return { entries, placements, dropped };
}

function collectOccupiedStarts(
  applied: AppliedOverlayOverrides,
  words: readonly Word[],
  map?: TimeMap,
): number[] {
  if (map)
    return resolveOverlayCues(applied, words, map, map.outputDuration).cues.map((c) => c.atSec);
  const starts: number[] = [];
  for (const p of applied.placements) {
    const w = words[p.word];
    if (w) starts.push(w.start);
  }
  return starts;
}

export interface OverlayRematchSplit {
  skipEntryIds: Set<string>;
  placedEntryIds: Set<string>;
  removedEntryIds: Set<string>;
  restorablePlanIds: string[];
  occupiedStarts: number[];
}

function collectRemovedFromEdits(
  edits: NonNullable<OverrideDoc["overlays"]>["edits"],
  placedEntryIds: Set<string>,
  removedEntryIds: Set<string>,
): void {
  for (const [key, edit] of Object.entries(edits)) {
    if (edit.removed !== true || !key.includes("@")) continue;
    const entryId = key.slice(0, key.lastIndexOf("@"));
    if (!placedEntryIds.has(entryId)) removedEntryIds.add(entryId);
  }
}

export function overlayRematchSplit(
  plan: { entries: OverlayEntrySnapshot[]; placements: OverlayPlacement[] } | undefined,
  layer: OverrideDoc["overlays"],
  words: readonly Word[],
  map?: TimeMap,
  opts?: { includeRemoved?: boolean },
): OverlayRematchSplit {
  const applied = applyOverlayOverrides(plan, layer);
  const placedEntryIds = new Set<string>(applied.placements.map((p) => p.entryId));
  const edits = layer?.edits ?? {};
  const removedEntryIds = new Set<string>();
  const restorablePlanIds: string[] = [];

  for (const p of plan?.placements ?? []) {
    if (edits[p.id]?.removed === true) {
      if (!placedEntryIds.has(p.entryId)) removedEntryIds.add(p.entryId);
      restorablePlanIds.push(p.id);
    } else {
      placedEntryIds.add(p.entryId);
    }
  }
  collectRemovedFromEdits(edits, placedEntryIds, removedEntryIds);

  const skipEntryIds = new Set<string>(placedEntryIds);
  const blockIds = opts?.includeRemoved
    ? (plan?.placements ?? []).filter((p) => edits[p.id]?.removed === true).map((p) => p.entryId)
    : [...removedEntryIds];
  for (const id of blockIds) skipEntryIds.add(id);

  return {
    skipEntryIds,
    placedEntryIds,
    removedEntryIds,
    restorablePlanIds,
    occupiedStarts: collectOccupiedStarts(applied, words, map),
  };
}

export function overlayRematchGuards(
  plan: { entries: OverlayEntrySnapshot[]; placements: OverlayPlacement[] } | undefined,
  layer: OverrideDoc["overlays"],
  words: readonly Word[],
  map?: TimeMap,
): { skipEntryIds: Set<string>; occupiedStarts: number[] } {
  const { skipEntryIds, occupiedStarts } = overlayRematchSplit(plan, layer, words, map);
  return { skipEntryIds, occupiedStarts };
}
