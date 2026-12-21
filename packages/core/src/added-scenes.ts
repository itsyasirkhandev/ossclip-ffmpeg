/**
 * Template graphics the author adds in the editor (editor-added-graphics):
 * the entry `overrides.json` stores, and the pure rules that turn it into a
 * `Scene` before assembly, keep the remap off its keys, preview it before the
 * next run, and refuse an add that would cover another block.
 *
 * Browser-safe on purpose: the editor previews an add with the SAME conversion
 * produce renders with, so the runtime imports are zod, ./scene-schema,
 * ./scene-registry and ./assemble — all already on the browser surface.
 * ./overrides is a type import only to avoid circular dependencies.
 */
import { z } from "zod/v4";
import { SCENE_GAP_SEC, assembleScenes } from "./assemble";
import { SCENE_REGISTRY } from "./scene-registry";
import {
  SceneComponentIdSchema,
  type Scene,
  type SceneComponentId,
  type SceneCue,
} from "./scene-schema";
import type { OverrideDoc } from "./overrides";
import type { Transcript } from "./schema";
import type { TimeMap } from "./timemap";

/**
 * One added graphic as `overrides.json` stores it — loose on purpose so one
 * stale entry never fails the parse of the whole doc. Each entry is judged in
 * `addedSceneToScene` instead and skipped with a reason the author can act on.
 */
export const AddedSceneSchema = z.object({
  /** `added-<n>`, minted by the editor's reducer (`nextAddedId`). */
  id: z.string(),
  /** Validated at conversion, not here. */
  component: z.string(),
  props: z.record(z.string(), z.unknown()),
  srcStart: z.number().finite().nonnegative(),
  srcEnd: z.number().finite().nonnegative(),
});
export type AddedScene = z.infer<typeof AddedSceneSchema>;

export const ADDED_ID_PREFIX = "added-";

/**
 * The types the add gesture offers, in menu order. `TerminalMock` is out
 * (nested windows of lines have no short form) and `ScreenshotFrame` needs an
 * image. Conversion accepts any component in `SceneComponentIdSchema` except
 * `ScreenshotFrame`.
 */
export const ADDED_OFFERED = [
  "TitleCard",
  "StatCard",
  "RuleCard",
  "StrikethroughReveal",
  "BulletList",
  "FlowDiagram",
  "ChatMock",
  "TechBadge",
  "ValidationChecklist",
  "UploadProgress",
  "CodeCard",
  "KeyShortcut",
  "SplitCompare",
  "AnnotationSpotlight",
  "MetricChart",
] as const satisfies readonly SceneComponentId[];

/** One offered type — what the add form (`addFormFields`) is keyed by. */
export type AddedOffered = (typeof ADDED_OFFERED)[number];

const PARKED_SUFFIX = "#orphaned";

/**
 * The scene id a `scenes` key belongs to: a parked key (`id#orphaned`) and a
 * split half (`id@<split id>`) both address their root's block.
 */
export function sceneKeyRoot(key: string): string {
  const unparked = key.endsWith(PARKED_SUFFIX) ? key.slice(0, -PARKED_SUFFIX.length) : key;
  const at = unparked.indexOf("@");
  return at === -1 ? unparked : unparked.slice(0, at);
}

/** True for any key of an added graphic, judged by its ROOT. */
export function isAddedKey(key: string): boolean {
  return sceneKeyRoot(key).startsWith(ADDED_ID_PREFIX);
}

/** Write the list back, or REMOVE the key when it is empty. */
export function withAddedScenes(doc: OverrideDoc, list: AddedScene[]): OverrideDoc {
  if (list.length > 0) return { ...doc, addedScenes: list };
  if (doc.addedScenes === undefined) return doc;
  const { addedScenes: _dropped, ...rest } = doc;
  return rest;
}

/** The next free `added-<n>`, one past the highest `n` among taken ids' roots. */
export function nextAddedId(taken: Iterable<string>): string {
  let max = 0;
  for (const id of taken) {
    const m = /^added-(\d+)$/.exec(sceneKeyRoot(id));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${ADDED_ID_PREFIX}${max + 1}`;
}

/** A caption word's end in SOURCE seconds: its source start plus its spoken length. */
export function wordSrcEnd(w: { srcStart: number; start: number; end: number }): number {
  return w.srcStart + (w.end - w.start);
}

export type AddedConversion = { scene: Scene } | { skipped: string };

function findAnchorSpan(
  words: readonly { srcStart: number }[],
  srcStart: number,
  srcEnd: number,
): { startWord: number; endWord: number } | null {
  let startWord = -1;
  let endWord = -1;
  words.forEach((w, i) => {
    if (w.srcStart >= srcStart && w.srcStart < srcEnd) {
      if (startWord === -1) startWord = i;
      endWord = i;
    }
  });
  return startWord === -1 ? null : { startWord, endWord };
}

/**
 * One stored entry as a `Scene`, or the reason it cannot be one.
 */
export function addedSceneToScene(
  entry: AddedScene,
  words: readonly { srcStart: number }[],
): AddedConversion {
  if (!/^added-\d+$/.test(entry.id)) return { skipped: "its id is not an added-graphic id" };
  const component = SceneComponentIdSchema.safeParse(entry.component);
  if (!component.success) return { skipped: `graphic type ${entry.component} no longer exists` };
  if (component.data === "ScreenshotFrame") {
    return { skipped: "graphic type ScreenshotFrame cannot be added in the editor" };
  }
  const c = component.data;
  const parsed = SCENE_REGISTRY[c].propsSchema.safeParse(entry.props);
  if (!parsed.success) {
    return { skipped: parsed.error.issues[0]?.message ?? `invalid props for ${c}` };
  }
  if (!(entry.srcEnd > entry.srcStart)) return { skipped: "its span ends before it starts" };
  const anchor = findAnchorSpan(words, entry.srcStart, entry.srcEnd);
  if (!anchor) return { skipped: "its words are no longer in the transcript" };
  return {
    scene: {
      id: entry.id,
      anchor,
      layout: SCENE_REGISTRY[c].defaultLayout,
      component: c,
      props: { ...entry.props },
      overrides: {},
      rationale: "added in the editor",
    },
  };
}

/**
 * The first graphic cue a new graphic over `[startSec, endSec]` would touch,
 * or null, padded by `SCENE_GAP_SEC` on both sides. Plain takes do not count.
 */
export function graphicOverlap(
  cues: readonly SceneCue[],
  startSec: number,
  endSec: number,
): SceneCue | null {
  for (const cue of cues) {
    if (cue.kind === "plain") continue;
    if (cue.startSec < endSec + SCENE_GAP_SEC && startSec < cue.endSec + SCENE_GAP_SEC) return cue;
  }
  return null;
}

const OVERLAP_EPS_SEC = 1e-6;

function formatOverlapClock(sec: number): string {
  const totalSec = Math.max(0, Math.floor(sec));
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

/**
 * The added graphics that may not be shown because they would cover another
 * block, and the list without them.
 */
export function dropOverlappingAdded(cues: readonly SceneCue[]): {
  cues: SceneCue[];
  dropped: { id: string; reason: string }[];
} {
  const others = cues.filter((c) => !isAddedKey(c.id));
  const reason = (hit: SceneCue): string =>
    `overlaps the graphic \u2018${hit.component ?? hit.id}\u2019 at ${formatOverlapClock(hit.startSec)}: move or remove it`;
  const overlapIn = (list: readonly SceneCue[], c: SceneCue): SceneCue | null =>
    graphicOverlap(list, c.startSec + OVERLAP_EPS_SEC, c.endSec - OVERLAP_EPS_SEC);
  const droppedIds = new Map<string, string>();
  const added = cues.filter((c) => isAddedKey(c.id)).toSorted((a, b) => a.startSec - b.startSec);
  const keptAdded: SceneCue[] = [];
  for (const c of added) {
    const hit =
      overlapIn(others, c) ??
      overlapIn(
        keptAdded.filter((k) => sceneKeyRoot(k.id) !== sceneKeyRoot(c.id)),
        c,
      );
    if (hit === null) keptAdded.push(c);
    else droppedIds.set(c.id, reason(hit));
  }
  return {
    cues: cues.filter((c) => !droppedIds.has(c.id)),
    dropped: [...droppedIds].map(([id, r]) => ({ id, reason: r })),
  };
}

/**
 * The editor's base cues with the doc's added graphics reconciled in, run
 * before the ordinary override merge.
 */
export function previewAddedScenes(args: {
  baseCues: readonly SceneCue[];
  added: readonly AddedScene[];
  issueIds: ReadonlySet<string>;
  transcript: Transcript;
  map: TimeMap;
}): { cues: SceneCue[]; skipped: { id: string; reason: string }[] } {
  const { baseCues, added, issueIds, transcript, map } = args;
  const entryIds = new Set(added.map((e) => e.id));
  const kept = baseCues.filter((c) => !isAddedKey(c.id) || entryIds.has(sceneKeyRoot(c.id)));
  const baseIds = new Set(kept.map((c) => c.id));
  const words = transcript.words.map((w) => ({ srcStart: w.start }));
  const fresh: SceneCue[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const entry of added) {
    if (seen.has(entry.id)) {
      skipped.push({ id: entry.id, reason: "duplicate id" });
      continue;
    }
    seen.add(entry.id);
    if (baseIds.has(entry.id) || issueIds.has(entry.id)) continue;
    const converted = addedSceneToScene(entry, words);
    if ("skipped" in converted) {
      skipped.push({ id: entry.id, reason: converted.skipped });
      continue;
    }
    const { cues, dropped } = assembleScenes([converted.scene], transcript, map);
    const cue = cues[0];
    if (cue) fresh.push(cue);
    else skipped.push({ id: entry.id, reason: dropped[0]?.reason ?? "dropped by assembly" });
  }
  const cues = [...kept, ...fresh].toSorted((a, b) => a.startSec - b.startSec);
  return { cues, skipped };
}
