import type { Analysis, CleanupLevel, RemovalReason, Segment, Transcript } from "./schema";

interface LevelPolicy {
  /** Only tighten agreed pauses longer than this (seconds). */
  pauseMin: number;
  /** Resulting gap length after tightening. */
  tightenTo: number;
  removeFillers: boolean;
  /**
   * Run-up kept before the first word and after the last (R27 §127).
   *
   * Level-dependent, because "how hard should I cut" plainly covers the ends
   * too, and a fixed 0.25/0.35 was the one thing `--cleanup aggressive` could
   * not tighten. On a short that LOOPS, a third of a second of the speaker
   * sitting there after the last word is a visible dead beat every time the
   * video repeats — the reason this surfaced on a real render.
   */
  leadKeep: number;
  tailKeep: number;
}

const POLICIES: Record<Exclude<CleanupLevel, "exact">, LevelPolicy> = {
  light: { pauseMin: 1.2, tightenTo: 0.3, removeFillers: false, leadKeep: 0.35, tailKeep: 0.45 },
  standard: { pauseMin: 0.7, tightenTo: 0.22, removeFillers: true, leadKeep: 0.25, tailKeep: 0.35 },
  aggressive: {
    pauseMin: 0.5,
    tightenTo: 0.18,
    removeFillers: true,
    leadKeep: 0.12,
    tailKeep: 0.15,
  },
  tight: { pauseMin: 0.3, tightenTo: 0.18, removeFillers: true, leadKeep: 0.12, tailKeep: 0.15 },
};

/** Dead air kept before the first word / after the last word. Exported for
 * the clip bound (R19 §93), so a clip boundary breathes like a take boundary. */
export const LEAD_KEEP = 0.25;
export const TAIL_KEEP = 0.35;
/** Removals shorter than this aren't worth a visible cut. */
const MIN_REMOVAL = 0.15;
/** Padding kept between a filler cut and its neighbor words. */
const FILLER_NEIGHBOR_PAD = 0.02;
/**
 * Minimum audio kept at each end of a silence-derived cut, so a word's release
 * and the next word's attack survive a slightly over-eager detector. Pause
 * tightening usually reserves more than this; these are floors, not additions.
 */
const SILENCE_PAD_IN = 0.06;
const SILENCE_PAD_OUT = 0.1;

/**
 * The quiet a cut leaves on each side of a join at this level: after the last
 * word before it (`padInSec`) and before the first word after it (`padOutSec`).
 */
export function joinPads(level: CleanupLevel): { padInSec: number; padOutSec: number } {
  const tightenTo = level === "exact" ? 0 : POLICIES[level].tightenTo;
  return {
    padInSec: Math.max(tightenTo * 0.4, SILENCE_PAD_IN),
    padOutSec: Math.max(tightenTo * 0.6, SILENCE_PAD_OUT),
  };
}
/** Kept fragments shorter than this (holding no word) are folded into the cut. */
const MIN_KEEP = 0.25;
/**
 * A WORDED kept gap up to this long is still folded when a flanking removal
 * is a `retake` cut (2026-08-16 incident): whisper stamped a debris "And" at
 * 670.0–670.4 between a marker-terminated blooper cut and the silence cut
 * that followed, and `hasProtectedWordInside` — correctly — refused the
 * wordless fold, so a 0.4s one-word sliver of an abandoned sentence shipped
 * as a choppy blip. A retake cut already means "this whole attempt is
 * unusable", so a sub-0.35s word fragment glued to it is debris of that same
 * attempt, not content. Silence/silence neighbors get NO such license: their
 * worded gaps stay protected exactly as §124's follow-up demands.
 */
const MIN_KEEP_AFTER_RETAKE = 0.35;
/** Wordless audio up to 1 s wedged between a take cut and another cut is folded into the cut. */
const MAX_WORDLESS_AFTER_TAKE_CUT = 1.0;

interface Removal {
  start: number;
  end: number;
  reason: RemovalReason;
  confidence: number;
  source: "acoustic" | "transcript";
  takeCut?: boolean;
}

export interface BuildCutlistArgs {
  transcript: Transcript;
  analysis: Analysis;
  duration: number;
  level: CleanupLevel;
  /**
   * Spans the speaker marked as bloopers out loud (R27 §122), from
   * `findBloopSpans`. Passed in rather than detected here so this stays a pure
   * function of its arguments.
   */
  bloops?: readonly { startWord: number; endWord: number; startSec: number; endSec: number }[];
  /**
   * Spans `findRetakeGroups` (R27 §128) elected to cut — the deterministic
   * "keep only the last complete take" detector for the flub the speaker did
   * NOT mark. Also a `reason: "retake"` cut, and also passed in rather than
   * detected here, for the same purity reason as `bloops`: `buildCutlist`
   * still has no judgement of its own about what a bad take looks like, it
   * just folds whichever spans two independent detectors handed it into the
   * one partition.
   *
   * `confidence` optionally overrides the 0.9 default below — the
   * exact-prefix restart rule (retake.ts, RESTART_PREFIX_CONFIDENCE) earns
   * 0.85, one notch less than a full similarity match, and the caller is the
   * one who knows which rule found the span.
   */
  retakes?: readonly {
    startWord: number;
    endWord: number;
    startSec: number;
    endSec: number;
    confidence?: number;
  }[];
}

function leadPauseRemoval(
  pause: { start: number; end: number },
  first: Transcript["words"][number] | undefined,
  leadKeep: number,
): Removal | null {
  const speechStarts = first !== undefined ? Math.max(pause.end, first.start) : pause.end;
  const end = Math.min(pause.end, speechStarts - leadKeep);
  return end - pause.start >= MIN_REMOVAL
    ? { start: pause.start, end, reason: "silence", confidence: 0.95, source: "acoustic" }
    : null;
}

function tailPauseRemoval(
  pause: { start: number; end: number },
  last: Transcript["words"][number] | undefined,
  tailKeep: number,
): Removal | null {
  const speechEnds = last !== undefined ? Math.min(pause.start, last.end) : pause.start;
  const start = Math.max(pause.start, speechEnds + tailKeep);
  return pause.end - start >= MIN_REMOVAL
    ? { start, end: pause.end, reason: "silence", confidence: 0.95, source: "acoustic" }
    : null;
}

function removalForPause(
  pause: { start: number; end: number },
  duration: number,
  first: Transcript["words"][number] | undefined,
  last: Transcript["words"][number] | undefined,
  policy: LevelPolicy,
  level: CleanupLevel,
): Removal | null {
  if (pause.start <= 1e-6) return leadPauseRemoval(pause, first, policy.leadKeep);
  if (pause.end >= duration - 1e-6) return tailPauseRemoval(pause, last, policy.tailKeep);
  const pauseDur = pause.end - pause.start;
  if (pauseDur <= policy.pauseMin) return null;
  const pads = joinPads(level);
  const start = pause.start + pads.padInSec;
  const end = pause.end - pads.padOutSec;
  if (end - start < MIN_REMOVAL) return null;
  return {
    start,
    end,
    reason: pauseDur > 1.0 ? "silence" : "pause",
    confidence: 0.9,
    source: "acoustic",
  };
}

function collectFillerRemovals(
  fillers: Analysis["fillers"],
  words: Transcript["words"],
): Removal[] {
  const out: Removal[] = [];
  for (const f of fillers) {
    const prev = words[f.wordIndex - 1];
    const next = words[f.wordIndex + 1];
    let start = f.start - 0.04;
    let end = f.end + 0.04;
    if (prev) start = Math.max(start, prev.end + FILLER_NEIGHBOR_PAD);
    if (next) end = Math.min(end, next.start - FILLER_NEIGHBOR_PAD);
    if (end - start >= 0.05) {
      out.push({ start, end, reason: "filler", confidence: 0.8, source: "transcript" });
    }
  }
  return out;
}

function clampRemovalAgainstWords(r: Removal, protectedWords: Transcript["words"]): void {
  for (const w of protectedWords) {
    if (r.start > w.start && r.start < w.end) r.start = w.end + FILLER_NEIGHBOR_PAD;
    if (r.end > w.start && r.end < w.end) r.end = w.start - FILLER_NEIGHBOR_PAD;
  }
}

function clampTranscriptRemovals(removals: Removal[], protectedWords: Transcript["words"]): void {
  for (const r of removals) {
    if (r.source === "transcript") clampRemovalAgainstWords(r, protectedWords);
  }
}

function hasProtectedWordInGap(
  protectedWords: Transcript["words"],
  gapStart: number,
  gapEnd: number,
): boolean {
  return protectedWords.some((w) => {
    const mid = (w.start + w.end) / 2;
    return mid > gapStart && mid < gapEnd;
  });
}

function shouldMergeRemoval(
  prev: Removal,
  r: Removal,
  protectedWords: Transcript["words"],
  pauseMin: number,
): boolean {
  const gap = r.start - prev.end;
  if (gap <= 1e-6) return true;
  const eitherRetake = prev.reason === "retake" || r.reason === "retake";
  if (gap <= MIN_KEEP_AFTER_RETAKE && eitherRetake) return true;
  if (hasProtectedWordInGap(protectedWords, prev.end, r.start)) return false;
  const wordlessCap =
    prev.takeCut === true || r.takeCut === true
      ? Math.max(MIN_KEEP, pauseMin, MAX_WORDLESS_AFTER_TAKE_CUT)
      : Math.max(MIN_KEEP, pauseMin);
  return gap <= wordlessCap;
}

function absorbRemovalInto(prev: Removal, r: Removal): void {
  if (r.end - r.start > prev.end - prev.start) prev.reason = r.reason;
  prev.end = Math.max(prev.end, r.end);
  if (r.takeCut) prev.takeCut = true;
  prev.confidence = Math.min(prev.confidence, r.confidence);
}

function mergeRemovals(
  removals: readonly Removal[],
  protectedWords: Transcript["words"],
  pauseMin: number,
): Removal[] {
  const merged: Removal[] = [];
  for (const r of removals) {
    if (r.end - r.start < 0.05) continue;
    const prev = merged[merged.length - 1];
    if (prev && shouldMergeRemoval(prev, r, protectedWords, pauseMin)) absorbRemovalInto(prev, r);
    else merged.push({ ...r });
  }
  return merged.filter((r) => r.end - r.start >= 0.05);
}

function partitionFromRemovals(final: readonly Removal[], duration: number): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const r of final) {
    if (r.start > cursor) segments.push({ srcIn: cursor, srcOut: r.start, kind: "keep" });
    segments.push({
      srcIn: r.start,
      srcOut: r.end,
      kind: "remove",
      reason: r.reason,
      confidence: r.confidence,
    });
    cursor = r.end;
  }
  if (cursor < duration) segments.push({ srcIn: cursor, srcOut: duration, kind: "keep" });
  return segments;
}

export function buildCutlist({
  transcript,
  analysis,
  duration,
  level,
  bloops,
  retakes,
}: BuildCutlistArgs): Segment[] {
  const keepAll: Segment[] = [{ srcIn: 0, srcOut: duration, kind: "keep" }];
  if (level === "exact") return keepAll;
  const policy = POLICIES[level];
  const words = transcript.words;
  const fillerIndices = new Set(analysis.fillers.map((f) => f.wordIndex));

  const removals: Removal[] = [
    ...(bloops ?? []).map((b) => ({
      start: b.startSec,
      end: b.endSec,
      reason: "retake" as const,
      confidence: 1,
      source: "acoustic" as const,
      takeCut: true,
    })),
    ...(retakes ?? []).map((r) => ({
      start: r.startSec,
      end: r.endSec,
      reason: "retake" as const,
      confidence: r.confidence ?? 0.9,
      source: "acoustic" as const,
      takeCut: true,
    })),
  ];

  for (const pause of analysis.cuttable) {
    const rem = removalForPause(pause, duration, words[0], words[words.length - 1], policy, level);
    if (rem) removals.push(rem);
  }
  if (policy.removeFillers) removals.push(...collectFillerRemovals(analysis.fillers, words));

  for (const r of removals) {
    r.start = Math.max(0, r.start);
    r.end = Math.min(duration, r.end);
  }
  removals.sort((a, b) => a.start - b.start);

  const protectedWords = words.filter((_, i) => !policy.removeFillers || !fillerIndices.has(i));
  clampTranscriptRemovals(removals, protectedWords);

  const segments = partitionFromRemovals(
    mergeRemovals(removals, protectedWords, policy.pauseMin),
    duration,
  );
  const kept = segments
    .filter((s) => s.kind === "keep")
    .reduce((acc, s) => acc + (s.srcOut - s.srcIn), 0);
  return kept < Math.min(0.5, duration * 0.05) ? keepAll : segments;
}

/**
 * The user's veto layer over the automatic cutlist (cut review step 3):
 * `buildCutlist` PROPOSES removals, this is how the user DECLINES some of
 * them — per category ("keep all pauses") and per individual span. Persisted
 * as `overrides.json`'s `cleanup` key (`OverrideDocSchema.cleanup`, which
 * owns the on-disk contract); this structural interface is what the pure
 * functions below accept, so this module stays free of zod and of the
 * overrides module — callable from produce AND from the editor bundle with
 * nothing but the schema's own types.
 */
export interface CleanupChoices {
  /**
   * Category master switches. `false` = do not remove this reason's spans;
   * absent (or a tolerated `true` on disk) = the default, remove as proposed.
   */
  reasons?: Partial<Record<RemovalReason, boolean>>;
  /** Individual vetoes, SOURCE seconds — see `vetoedRemovals` for the
   * overlap-based matching rule. */
  kept?: readonly { srcIn: number; srcOut: number }[];
  /**
   * Dismissed proposals ("not a retake") — the classification itself was
   * wrong, so the material is ordinary footage and the marker disappears.
   * SOURCE seconds, overlap-matched like `kept`. Kept in its own list, NOT
   * folded into `kept`: `vetoedRemovals` feeds the "kept · <reason>" visual
   * state and produce's kept-N line, and a dismissed marker must read as
   * neither. `applyCleanupChoices` re-keeps both.
   */
  dismissed?: readonly { srcIn: number; srcOut: number }[];
}

/**
 * Whether a removal reason CAN be declined at all. `user` cuts come from the
 * `cuts[]` array — declining your own cut is Restore on the cut, an existing
 * gesture, and a second way to undo it would leave the entry behind as dead
 * weight (there is no "not cut" state for a `cuts` entry to hold, per its
 * schema comment). `clip` is the `--clip` window, a selection decision, not a
 * cleanup — "keeping" a clip removal would silently un-clip the video. One
 * predicate, exported, so produce, the panel's checkboxes and the timeline's
 * seam handler cannot disagree about what is toggleable.
 */
export function cleanupVetoable(reason: RemovalReason | undefined): boolean {
  return reason !== "user" && reason !== "clip";
}

/**
 * The `remove` spans of `cutlist` that `choices` declines — the shared
 * predicate under `applyCleanupChoices` (which re-keeps exactly these) and
 * the editor's vetoed-seam state / produce's "kept N pause removal(s)" line
 * (which both NAME them). One list, computed once, so what the seam shows as
 * "will be kept" and what the render actually keeps cannot drift.
 *
 * Individual vetoes match by OVERLAP, deliberately NOT by float equality of
 * endpoints: a re-produce can shift a removal's boundary by a frame (a
 * changed silence threshold, a repair that re-stamps a word), and an
 * exact-match veto that silently stops matching is the failure mode — the
 * pause the user declined would quietly start being cut again. A partial
 * overlap re-keeps the WHOLE removal span: a removal is one decision, not
 * divisible.
 */
export function vetoedRemovals(
  cutlist: readonly Segment[],
  choices: CleanupChoices | undefined,
): Segment[] {
  if (!choices) return [];
  const kept = choices.kept ?? [];
  return cutlist.filter(
    (seg) =>
      seg.kind === "remove" &&
      cleanupVetoable(seg.reason) &&
      ((seg.reason !== undefined && choices.reasons?.[seg.reason] === false) ||
        kept.some((k) => k.srcIn < seg.srcOut && k.srcOut > seg.srcIn)),
  );
}

/**
 * Apply the user's cleanup choices to the automatic cutlist: every vetoed
 * removal (see `vetoedRemovals`) becomes a keep again, and adjacent keeps
 * merge so the result stays the same canonical shape `buildCutlist` emits —
 * a full partition of the input's range with no gaps, no overlaps, monotonic
 * (the invariants `TimeMap`'s constructor checks). The partition holds BY
 * CONSTRUCTION: spans are only relabelled and merged, never moved, so the
 * covered range cannot change.
 *
 * `undefined`/empty choices return the input content unchanged — the
 * regression anchor: an overrides.json with no `cleanup` key must produce a
 * byte-identical render.
 *
 * ONE implementation, two callers (the `buildCoverRender` pattern): produce
 * calls this between `buildCutlist` and the `TimeMap`; the editor calls it
 * (via `@clipyk/core/browser`) to mark vetoed seams. A preview that
 * disagrees with the render is worse than no preview.
 */
/**
 * The `remove` spans of `cutlist` that `choices.dismissed` reclassifies away
 * — `vetoedRemovals`' exact matching rule (overlap, never float equality; a
 * partial overlap dismisses the WHOLE removal — one decision, not divisible)
 * over the other list. Separate function on purpose: the two lists mean
 * different things to every DISPLAY surface (a veto is "kept", a dismissal
 * is "there was never anything here"), while `applyCleanupChoices` re-keeps
 * the union because the RENDER outcome is identical.
 */
export function dismissedRemovals(
  cutlist: readonly Segment[],
  choices: CleanupChoices | undefined,
): Segment[] {
  const dismissed = choices?.dismissed ?? [];
  if (dismissed.length === 0) return [];
  return cutlist.filter(
    (seg) =>
      seg.kind === "remove" &&
      cleanupVetoable(seg.reason) &&
      dismissed.some((d) => d.srcIn < seg.srcOut && d.srcOut > seg.srcIn),
  );
}

export function applyCleanupChoices(
  cutlist: readonly Segment[],
  choices: CleanupChoices | undefined,
): Segment[] {
  const vetoed = new Set([
    ...vetoedRemovals(cutlist, choices),
    // Dismissed proposals re-keep identically — the difference is display
    // state and permanence, not render outcome (dismissedRemovals' doc).
    ...dismissedRemovals(cutlist, choices),
  ]);
  if (vetoed.size === 0) return [...cutlist];
  const out: Segment[] = [];
  for (const seg of cutlist) {
    // A re-kept span drops `reason`/`confidence` — they described a removal
    // that is no longer happening, and a keep carrying "pause" would read as
    // a seventh segment kind everywhere the partition is consumed.
    const next: Segment = vetoed.has(seg)
      ? { srcIn: seg.srcIn, srcOut: seg.srcOut, kind: "keep" }
      : seg;
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.kind === "keep" && next.kind === "keep") {
      // Merge in place — `prev` is always this function's own object (pushed
      // below as a fresh literal when it is a keep), never the caller's.
      prev.srcOut = next.srcOut;
      continue;
    }
    out.push(
      next.kind === "keep" ? { srcIn: next.srcIn, srcOut: next.srcOut, kind: "keep" } : next,
    );
  }
  return out;
}

/**
 * Indices of the words the viewer never hears: those whose midpoint falls
 * inside a `remove` segment (1c8ec37).
 */
export function cutWordIndices(
  words: readonly { start: number; end: number }[],
  cutlist: readonly Segment[],
): Set<number> {
  const removes = cutlist.filter((s) => s.kind === "remove");
  const out = new Set<number>();
  if (removes.length === 0) return out;
  for (let i = 0; i < words.length; i++) {
    const mid = (words[i]!.start + words[i]!.end) / 2;
    if (removes.some((s) => mid >= s.srcIn && mid < s.srcOut)) out.add(i);
  }
  return out;
}
