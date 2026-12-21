import {
  ADDED_ID_PREFIX,
  dropOverlappingAdded,
  graphicOverlap,
  isAddedKey,
  previewAddedScenes,
  sceneKeyRoot,
  wordSrcEnd,
  type AddedScene,
  type Layout,
  type SceneCue,
  type TimeMap,
  type Word,
} from "@clipyk/core/browser";

/** Matches `MAX_SCENE_SEC` in `@clipyk/core` (`assemble.ts`). */
const MAX_SCENE_SEC = 15;

const LANDSCAPE_LAYOUTS: ReadonlySet<Layout> = new Set([
  "full-bleed",
  "blurred-behind",
  "lower-third",
  "split-left",
  "split-right",
]);

/**
 * Nearest landscape-appropriate layout (matches `landscapeLayout` in
 * `@clipyk/core/src/framing.ts`). Identity for landscape-native layouts;
 * `graphic-only` maps to `blurred-behind`, and `video-top`/`pip-bubble` map to
 * `split-left`.
 */
function landscapeLayoutForAdded(layout: Layout): Layout {
  if (LANDSCAPE_LAYOUTS.has(layout)) return layout;
  return layout === "graphic-only" ? "blurred-behind" : "split-left";
}

/** One entry the Inspector's no-selection view lists as not shown. */
export interface AddedSkippedRow {
  id: string;
  component: string;
  reason: string;
}

/**
 * The live preview's base cues with the doc's added graphics reconciled in:
 * core's `previewAddedScenes`, plus the fallback when there is no clock or
 * word list yet (only dropping baked `added-` cues whose entry was removed).
 *
 * When `landscape` is true, fresh adds are remapped through
 * `landscapeLayoutForAdded` so 16:9 previews match produce's layout remap.
 */
export function previewBaseCues(args: {
  baseCues: readonly SceneCue[];
  added: readonly AddedScene[];
  issueIds: ReadonlySet<string>;
  words: readonly Word[] | null;
  map: TimeMap | null;
  landscape: boolean;
}): { cues: SceneCue[]; skipped: { id: string; reason: string }[] } {
  const { baseCues, added, issueIds, words, map, landscape } = args;
  if (map === null || words === null) {
    const entryIds = new Set(added.map((e) => e.id));
    return {
      cues: baseCues.filter((c) => !isAddedKey(c.id) || entryIds.has(sceneKeyRoot(c.id))),
      skipped: [],
    };
  }
  const preview = previewAddedScenes({
    baseCues,
    added,
    issueIds,
    transcript: { language: "en", words: [...words] },
    map,
  });
  if (!landscape) return preview;
  const baseIds = new Set(baseCues.map((c) => c.id));
  return {
    ...preview,
    cues: preview.cues.map((c) =>
      isAddedKey(c.id) && !baseIds.has(c.id)
        ? { ...c, layout: landscapeLayoutForAdded(c.layout) }
        : c,
    ),
  };
}

/**
 * Drops added graphics covered by another visible graphic, reporting each drop
 * once under its entry's root id.
 */
export function previewDropCovered(cues: readonly SceneCue[]): {
  cues: SceneCue[];
  skipped: { id: string; reason: string }[];
} {
  const { cues: kept, dropped } = dropOverlappingAdded(cues);
  const skipped: { id: string; reason: string }[] = [];
  for (const d of dropped) {
    const id = sceneKeyRoot(d.id);
    if (!skipped.some((r) => r.id === id)) skipped.push({ id, reason: d.reason });
  }
  return { cues: kept, skipped };
}

/**
 * Every id `addScene` must not mint again, from render-props: base cues
 * (falling back to `sceneCues`) plus reported `addedSceneIssues`.
 */
export function addBaseIds(
  renderProps: {
    baseSceneCues?: readonly { id: string }[];
    sceneCues?: readonly { id: string }[];
    addedSceneIssues?: readonly { id: string }[];
  } | null,
): string[] {
  if (renderProps === null) return [];
  return [
    ...(renderProps.baseSceneCues ?? renderProps.sceneCues ?? []).map((c) => c.id),
    ...(renderProps.addedSceneIssues ?? []).map((i) => i.id),
  ];
}

/**
 * The Inspector's "not shown" list: produce's `addedSceneIssues` (excluding
 * entries currently shown in `liveIds`) merged with the preview's own skips,
 * once per id, in doc order. Produce's reason wins ties.
 */
export function addedSkippedRows(
  added: readonly AddedScene[],
  issues: readonly { id: string; reason: string }[],
  skipped: readonly { id: string; reason: string }[],
  liveIds: Iterable<string> = [],
): AddedSkippedRow[] {
  const shown = new Set([...liveIds].map(sceneKeyRoot));
  const reasons = new Map<string, string>();
  for (const r of [...issues.filter((i) => !shown.has(i.id)), ...skipped]) {
    if (!reasons.has(r.id)) reasons.set(r.id, r.reason);
  }
  return added.flatMap((e) => {
    const reason = reasons.get(e.id);
    return reason === undefined ? [] : [{ id: e.id, component: e.component, reason }];
  });
}

/** Heading for the Inspector's not-shown list. */
export function addedSkippedHeading(n: number): string {
  return n === 1 ? "1 added graphic is not shown" : `${n} added graphics are not shown`;
}

/** One selected transcript word as the add gesture needs it. */
export interface AddGraphicWord {
  srcStart: number;
  start: number;
  end: number;
  text: string;
}

/** The span an add stores, in source seconds: first word start to last word end. */
function addSpan(words: readonly AddGraphicWord[]): { srcStart: number; srcEnd: number } {
  const first = words[0];
  const last = words[words.length - 1];
  if (!first || !last) return { srcStart: 0, srcEnd: 0 };
  return { srcStart: first.srcStart, srcEnd: wordSrcEnd(last) };
}

function addWindow(
  words: readonly AddGraphicWord[],
  map: TimeMap,
): { startSec: number; endSec: number } | null {
  const span = addSpan(words);
  const { cues } = previewAddedScenes({
    baseCues: [],
    added: [
      { id: `${ADDED_ID_PREFIX}0`, component: "TitleCard", props: { title: "window" }, ...span },
    ],
    issueIds: new Set(),
    transcript: {
      language: "en",
      words: words.map((w) => ({ text: w.text, start: w.srcStart, end: wordSrcEnd(w) })),
    },
    map,
  });
  const cue = cues[0];
  return cue ? { startSec: cue.startSec, endSec: cue.endSec } : null;
}

/** The refusal message when an add overlaps an existing graphic cue. */
function addOverlapRefusal(cue: SceneCue): string {
  const totalSec = Math.max(0, Math.floor(cue.startSec));
  const at = `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, "0")}`;
  return `These words overlap the graphic \u2018${cue.component ?? cue.id}\u2019 at ${at}. Trim that block or pick other words.`;
}

/** The refusal message for a selection that is entirely cut from the video. */
const ADD_CUT_REFUSAL = "These words are cut from the video. Pick words that are still in it.";

/** Verdict computed when opening the add-graphic modal over a word selection. */
export interface AddGraphicCheck {
  span: { srcStart: number; srcEnd: number };
  refusal: string | null;
  notes: string[];
  at: { startSec: number; endSec: number };
}

/**
 * Checks whether a new graphic can be added over `words` given the currently
 * visible `cues` and `clock`.
 */
export function addGraphicCheck(args: {
  words: readonly AddGraphicWord[];
  cues: readonly SceneCue[];
  clock: TimeMap | null;
  toPlayerSec: (sec: number) => number;
  deferred: boolean;
}): AddGraphicCheck {
  const { words, cues, clock, toPlayerSec, deferred } = args;
  const span = addSpan(words);
  const first = words[0];
  const last = words[words.length - 1];
  const onScreen = {
    startSec: first ? toPlayerSec(first.start) : 0,
    endSec: last ? toPlayerSec(last.end) : 0,
  };
  const allCut =
    clock !== null &&
    words.every(
      (w) => clock.mapWord({ text: w.text, start: w.srcStart, end: wordSrcEnd(w) }) === null,
    );
  if (allCut) {
    return { span, refusal: ADD_CUT_REFUSAL, notes: [], at: onScreen };
  }
  const at = (clock !== null ? addWindow(words, clock) : null) ?? onScreen;
  const hit = graphicOverlap(cues, at.startSec, at.endSec);
  const notes: string[] = [];
  if (deferred) notes.push("This graphic will show after the next Render.");
  if (span.srcEnd - span.srcStart > MAX_SCENE_SEC + 1e-6) {
    notes.push(`Shown for the first ${MAX_SCENE_SEC} s of these words.`);
  }
  return { span, refusal: hit === null ? null : addOverlapRefusal(hit), notes, at };
}

/**
 * Computes the single preview `SceneCue` for a candidate add entry, or null
 * when props do not validate or no clock/words are available.
 */
export function addPreviewCue(args: {
  component: string;
  props: Record<string, unknown>;
  span: { srcStart: number; srcEnd: number };
  words: readonly Word[] | null;
  map: TimeMap | null;
  landscape: boolean;
}): SceneCue | null {
  const { component, props, span, words, map, landscape } = args;
  const { cues } = previewBaseCues({
    baseCues: [],
    added: [{ id: `${ADDED_ID_PREFIX}0`, component, props, ...span }],
    issueIds: new Set(),
    words,
    map,
    landscape,
  });
  return cues[0] ?? null;
}
