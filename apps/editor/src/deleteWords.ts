import { captionAnchorOf, type CaptionWord, type OverrideDoc } from "@ossclip/core/browser";

export type DeleteWordsTarget = "caption" | "caption-video";

export interface DeleteWordsRun {
  words: ReadonlyArray<{ word: CaptionWord; live: string; synthetic: boolean }>;
  prevEnd: number | null;
}

export interface DeleteWordsPlan {
  windows: Array<{ startSec: number; endSec: number }>;
  words: Array<{ srcStart: number; was: string }>;
  targets: DeleteWordsTarget[];
  defaultTarget?: DeleteWordsTarget;
}

type CutWindow = { startSec: number; endSec: number };

function windowOf(run: DeleteWordsRun): CutWindow | null {
  const first = run.words[0]?.word;
  const last = run.words[run.words.length - 1]?.word;
  if (first === undefined || last === undefined) return null;
  const startSec = Math.max(first.start, run.prevEnd ?? 0);
  const endSec = last.end;
  if (endSec <= startSec) return null;
  return { startSec, endSec };
}

function collectRunWindows(runs: ReadonlyArray<DeleteWordsRun>): {
  windows: CutWindow[];
  anyWindowCollapsed: boolean;
} {
  const windows: CutWindow[] = [];
  let anyWindowCollapsed = false;
  for (const run of runs) {
    const win = windowOf(run);
    if (win === null) anyWindowCollapsed = true;
    else windows.push(win);
  }
  return { windows, anyWindowCollapsed };
}

function isEntryHidden(
  entry: DeleteWordsRun["words"][number],
  hidden: OverrideDoc["captionWordsHidden"],
): boolean {
  const anchor = captionAnchorOf(entry.word);
  return anchor !== null && anchor in hidden;
}

function isWindowAlreadyCut(w: CutWindow, cuts: OverrideDoc["cuts"]): boolean {
  return cuts.some(
    (c) => c.src === undefined && c.startSec === w.startSec && c.endSec === w.endSec,
  );
}

function shouldOfferVideoCut(
  windows: readonly CutWindow[],
  anyWindowCollapsed: boolean,
  entries: DeleteWordsRun["words"],
  cuts: OverrideDoc["cuts"],
): boolean {
  if (anyWindowCollapsed || windows.length === 0) return false;
  if (entries.some((s) => s.synthetic)) return false;
  return !windows.every((w) => isWindowAlreadyCut(w, cuts));
}

function buildDeleteTargets(
  entries: DeleteWordsRun["words"],
  windows: readonly CutWindow[],
  anyWindowCollapsed: boolean,
  doc: OverrideDoc,
): DeleteWordsTarget[] {
  const targets: DeleteWordsTarget[] = [];
  if (!entries.every((s) => isEntryHidden(s, doc.captionWordsHidden))) {
    targets.push("caption");
  }
  if (shouldOfferVideoCut(windows, anyWindowCollapsed, entries, doc.cuts)) {
    targets.push("caption-video");
  }
  return targets;
}

function resolveDefaultTarget(
  preferred: DeleteWordsTarget | undefined,
  targets: readonly DeleteWordsTarget[],
): { defaultTarget?: DeleteWordsTarget } {
  return preferred !== undefined && targets.includes(preferred)
    ? { defaultTarget: preferred }
    : {};
}

function planFromRuns(
  runs: ReadonlyArray<DeleteWordsRun>,
  doc: OverrideDoc,
  preferred?: DeleteWordsTarget,
): DeleteWordsPlan | null {
  const entries = runs.flatMap((r) => r.words);
  const anchorable = entries.filter((s) => captionAnchorOf(s.word) !== null);
  if (anchorable.length === 0) return null;

  const { windows, anyWindowCollapsed } = collectRunWindows(runs);
  const targets = buildDeleteTargets(entries, windows, anyWindowCollapsed, doc);
  if (targets.length === 0) return null;

  return {
    windows,
    words: anchorable.map((s) => ({ srcStart: s.word.srcStart, was: s.live })),
    targets,
    ...resolveDefaultTarget(preferred, targets),
  };
}

export function deleteWordsPlanFor(
  selection: DeleteWordsRun["words"],
  prevEnd: number | null,
  doc: OverrideDoc,
  preferred?: DeleteWordsTarget,
): DeleteWordsPlan | null {
  const run: DeleteWordsRun = { words: selection, prevEnd };
  if (windowOf(run) === null) return null;
  return planFromRuns([run], doc, preferred);
}

export function deleteWordsAllPlanFor(
  selection: DeleteWordsRun["words"],
  prevEnd: number | null,
  occurrences: ReadonlyArray<DeleteWordsRun>,
  doc: OverrideDoc,
  preferred?: DeleteWordsTarget,
): DeleteWordsPlan | null {
  return planFromRuns([{ words: selection, prevEnd }, ...occurrences], doc, preferred);
}
