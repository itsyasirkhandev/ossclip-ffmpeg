import { MIN_CAPTION_SEC } from "./overrides-scene-schema";
import type { CaptionLine, CaptionWord } from "./captions";
import type { TimeMap } from "./timemap";
import type { OverrideDoc } from "./overrides-doc-schema";
import {
  applyCaptionEdits,
  captionAnchorOf,
  type AppliedCaptionEdits,
} from "./overrides-captions-keys";
import { applyCaptionRangeEdits, applyCaptionWordHides } from "./overrides-captions-edits";

/**
 * The floor a caption's window may shrink to. A caption nobody can read is a
 * delete wearing a timing nudge's clothes — deletes are the hide layer's
 * gesture, with its own guard and report. Also the minimum WIDTH of every
 * line's window, which is what keeps §115 (`packages/scenes/src/frames.ts`)
 * true: 50ms is more than one frame at any fps this renders at, so two
 * adjacent windows can never round onto the same frame.
 *
 * (Was `MIN_TIMED_WORD_SEC`, the same 0.05 measured against a WORD, until the
 * per-word layer was found inert — see `captionLineTiming`'s docstring.)
 *
 * Exported for the EDITOR's drag bounds (`captionDragBounds`,
 * apps/editor/src/TranscriptPanel.tsx): the popover has to stop a drag exactly
 * where this sweep would, and a second copy of the floor in the browser is how
 * the two would drift apart.
 */

/**
 * Re-time a line's words from one window onto another, PROPORTIONALLY — the
 * arithmetic that keeps the karaoke highlight in sync when a line's
 * `<Sequence>` window moves under it (`CaptionTrack.tsx:228-229, 387` reads
 * the word stamps INSIDE the window; a window moved without them would light
 * the wrong words up, or none).
 *
 * The source is the WINDOW, not the words' own span: on the packed stream
 * both are the same interval (`line.start === words[0].start` and
 * `line.end === lastWord.end`, measured 117/117 — `captionLineTiming`'s
 * docstring), and on a line that DOES carry lead-in or hold (the hide layer
 * can re-base either edge) mapping the window preserves that slack instead of
 * stretching the words over it.
 *
 * Pure and exported so a caller previewing a drag and the apply pass below
 * share ONE piece of arithmetic (the openCommand/openInBrowser split).
 * Identity when the source window is degenerate — a zero-width or inverted
 * span has no ratio to scale by, and `0/0` would put NaN stamps in the render
 * props. The caller owns `toStart < toEnd`; a target handed backwards would
 * mirror the word order, which `applyCaptionLineTiming`'s edge sweep makes
 * unreachable.
 */
export function scaleWordsIntoWindow(
  words: readonly CaptionWord[],
  fromStart: number,
  fromEnd: number,
  toStart: number,
  toEnd: number,
): CaptionWord[] {
  const span = fromEnd - fromStart;
  if (!(span > 0)) return words.map((w) => ({ ...w }));
  const ratio = (toEnd - toStart) / span;
  const at = (t: number): number => toStart + (t - fromStart) * ratio;
  return words.map((w) => ({ ...w, start: at(w.start), end: at(w.end) }));
}

/**
 * Apply per-LINE caption TIMING nudges (`captionLineTiming`) — the LAST
 * layer, after hides, because it must operate on the SURVIVING lines: a hide
 * can move a line's window (or remove the line entirely), and a nudge stored
 * on a line the hides emptied has no window to move (it falls out of the
 * sweep as `found: null`, like every other orphaned caption record).
 *
 * EDGES, NOT ONE SHARED SEAM. Each line owns its `[start, end]` pair, and a
 * line's END and the next line's START are two separate numbers here — even
 * though on a real transcript they are always equal, because the packer chains
 * words (`transcribe.ts`: `next.start = w.end`) and clamps each line's end to
 * the next line's start (`buildCaptionLines`), giving inter-line gaps of
 * exactly zero (measured 116/116, see `captionLineTiming`). A nudge CLOSES the
 * two onto one value only when they were already COINCIDENT: that is what
 * makes a lead on the packed stream move both sides of the boundary, one edit
 * and two windows, exactly as before.
 *
 * They are two numbers because GAPS ARE REAL: `applyCaptionWordHides` re-bases
 * a line's window onto its surviving words, `MAX_CAPTION_WORD_LEAD_SEC`
 * (`captions.ts`) clamps a word's display start, and an overrides.json
 * can be hand-edited. (Citations here name the constant or function
 * deliberately — the line numbers they used to carry went stale the first
 * time `captions.ts` grew a constant.) This code
 * used to hold ONE `seams` array whose interior entry was read off the later
 * line's start, conflating the two: with lines `[0,2] [2,4] [5,6]`, a
 * lead-only drag of the middle line (`{lead: -0.05, tail: 0}`, exactly what
 * the editor writes) rebuilt the UNTOUCHED third caption as `[4,6]` — a full
 * second early, its words stretched 2x by `scaleWordsIntoWindow`, with no drop
 * reported (review 2026-08-19).
 *
 * The edge model still protects §115 (`packages/scenes/src/frames.ts:1-21` —
 * no two lines may share a frame) BY CONSTRUCTION, which is what the old "LINE
 * WINDOWS NEVER CHANGE" rule existed for: the sweep below leaves the edges
 * ORDERED (`start_0 <= end_0 <= start_1 <= ... <= end_n-1`) with every window
 * at least `MIN_CAPTION_SEC` wide, and ordered non-overlapping windows at
 * least 50ms wide cannot round onto a shared frame.
 *
 * THE SWEEP, forward: every edge is clamped into the track's ORIGINAL outer
 * bounds, no line may open before the previous line CLOSED, and no window may
 * be narrower than `MIN_CAPTION_SEC`. A backward pass then pulls lines left if
 * a track too short to hold every line at the floor made the forward pass run
 * into the end. Ordering is enforced against the NEIGHBOUR'S OWN edge, never a
 * derived seam: a nudge that runs past it is BLOCKED there rather than pushing
 * it, so a gap gets consumed but no untouched caption ever moves. (A nudge
 * takes time FROM a neighbour only through the coincidence rule above — the
 * packed case, where the two share the boundary being dragged.) The outer
 * bounds never GROW: a caption must not appear before the first caption of the
 * track or linger past the last, where there is no output left to show it
 * over.
 *
 * BOTH SIDES OF ONE BOUNDARY: line i's `tail` and line i+1's `lead` address
 * the same coincident boundary. The LATER line's `lead` wins,
 * deterministically — the UI writes both sides of a drag consistently, so this
 * only decides hand-edited docs, and a stated winner beats an
 * order-of-iteration accident. (A stored `lead: 0` still claims its edge; an
 * entry the user cleared is DELETED from the doc, not written as zeros.)
 *
 * Lines whose window the sweep did not move are returned VERBATIM — including
 * their word stamps — so a nudge on one caption cannot perturb the rest of
 * the track. The ones that did move (the nudged line AND, on a coincident
 * boundary, its neighbour) have their words scaled into the new window by
 * `scaleWordsIntoWindow`.
 *
 * DELIBERATELY NO `was` GUARD, unlike `captionWordsHidden`: timing is
 * text-orthogonal — a retype under a timing nudge changes what the caption
 * says, not when it is said, and staleness on text would drop nudges the user
 * never un-meant. `expected` in the drop reports is therefore always `""`
 * (the record stores no text to expect). Same first-claimant rule as every
 * per-word layer: ms-quantised anchors CAN collide (captions.ts:44-50), and
 * one nudge must move one line.
 */
function rescaleLineWindow(line: CaptionLine, start: number, end: number): CaptionLine {
  if (start === line.start && end === line.end) return line;
  return {
    ...line,
    start,
    end,
    words: scaleWordsIntoWindow(line.words, line.start, line.end, start, end),
  };
}

function reportUnseenTimingKeys(
  keys: readonly string[],
  seen: ReadonlySet<string>,
  dropped: AppliedCaptionEdits["dropped"],
): void {
  for (const key of keys) {
    if (!seen.has(key)) dropped.push({ key, expected: "", found: null });
  }
}

function applyLineDeltaAt(
  lines: readonly CaptionLine[],
  i: number,
  entry: { lead: number; tail: number },
  starts: number[],
  ends: number[],
): void {
  const line = lines[i]!;
  ends[i] = line.end + entry.tail;
  if (i + 1 < lines.length && lines[i + 1]!.start === line.end) starts[i + 1] = ends[i]!;
  starts[i] = line.start + entry.lead;
  if (i > 0 && lines[i - 1]!.end === line.start) ends[i - 1] = starts[i]!;
}

function applyTimingDeltas(
  lines: readonly CaptionLine[],
  timing: Record<string, { lead: number; tail: number }>,
  starts: number[],
  ends: number[],
  seen: Set<string>,
  dropped: AppliedCaptionEdits["dropped"],
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const key = captionAnchorOf(line.words[0]);
    const entry = key === null ? undefined : timing[key];
    if (key === null || !entry) continue;
    if (seen.has(key)) {
      dropped.push({ key, expected: "", found: line.words[0]!.text, reason: "duplicate-anchor" });
      continue;
    }
    seen.add(key);
    applyLineDeltaAt(lines, i, entry, starts, ends);
  }
}

function earlyTimingResult(
  lines: readonly CaptionLine[],
  keys: readonly string[],
): AppliedCaptionEdits | null {
  if (lines.length === 0) {
    const dropped: AppliedCaptionEdits["dropped"] = [];
    reportUnseenTimingKeys(keys, new Set(), dropped);
    return { lines: [], dropped };
  }
  if (keys.length === 0) return { lines: [...lines], dropped: [] };
  return null;
}

function sweepLineBounds(starts: number[], ends: number[], lo: number, hi: number): void {
  const n = starts.length;
  for (let i = 0; i < n; i++) {
    const floor = i === 0 ? lo : Math.max(lo, ends[i - 1]!);
    starts[i] = Math.min(Math.max(starts[i]!, floor), hi);
    ends[i] = Math.min(Math.max(ends[i]!, starts[i]! + MIN_CAPTION_SEC), hi);
  }
  for (let i = n - 1; i >= 0; i--) {
    const ceil = i === n - 1 ? hi : Math.min(hi, starts[i + 1]!);
    ends[i] = Math.max(Math.min(ends[i]!, ceil), lo);
    starts[i] = Math.max(Math.min(starts[i]!, ends[i]! - MIN_CAPTION_SEC), lo);
  }
}

export function applyCaptionLineTiming(
  lines: readonly CaptionLine[],
  timing: Record<string, { lead: number; tail: number }>,
): AppliedCaptionEdits {
  const keys = Object.keys(timing);
  const early = earlyTimingResult(lines, keys);
  if (early) return early;
  const dropped: AppliedCaptionEdits["dropped"] = [];

  const starts = lines.map((l) => l.start);
  const ends = lines.map((l) => l.end);
  const seen = new Set<string>();
  applyTimingDeltas(lines, timing, starts, ends, seen, dropped);
  sweepLineBounds(starts, ends, lines[0]!.start, lines[lines.length - 1]!.end);

  const out = lines.map((line, i) => rescaleLineWindow(line, starts[i]!, ends[i]!));
  reportUnseenTimingKeys(keys, seen, dropped);
  return { lines: out, dropped };
}

export function applyCaptionLineWindows(
  lines: readonly CaptionLine[],
  windows: Record<string, { srcStart: number; srcEnd: number }>,
  map: TimeMap,
): AppliedCaptionEdits {
  const keys = Object.keys(windows);
  const early = earlyTimingResult(lines, keys);
  if (early) return early;
  const dropped: AppliedCaptionEdits["dropped"] = [];

  const seen = new Set<string>();
  const out = lines.map((line) => {
    const key = captionAnchorOf(line.words[0]);
    const entry = key === null ? undefined : windows[key];
    if (key === null || !entry) return line;
    if (seen.has(key)) {
      dropped.push({ key, expected: "", found: line.words[0]!.text, reason: "duplicate-anchor" });
      return line;
    }
    seen.add(key);
    const start = map.toOutputClamped(entry.srcStart);
    const end = Math.max(map.toOutputClamped(entry.srcEnd), start + MIN_CAPTION_SEC);
    return rescaleLineWindow(line, start, end);
  });

  reportUnseenTimingKeys(keys, seen, dropped);
  return { lines: out, dropped };
}

export interface AppliedCaptionLayers {
  lines: CaptionLine[];
  /** Every layer's drop reports, tagged with which layer refused them. */
  dropped: Array<
    AppliedCaptionEdits["dropped"][number] & {
      layer: "edit" | "range" | "hide" | "timing" | "window";
    }
  >;
}

/**
 * The caption edit layers, composed in their ONE authoritative order — the
 * single chokepoint both the editor preview and produce consume, so the two
 * can never disagree about caption content.
 *
 * Per-word edits → RANGE edits → hides → LINE TIMING. Edits BEFORE hides is the
 * `was` contract: a hide's `was` records the LIVE text the user saw when they
 * deleted the word, which is the post-retype text — running hides first
 * would stale every hide sitting on a retyped word. Range edits sit between
 * the two, but the order barely earns the word: the reducer's creation-time
 * scrubbing (`useEdits`' `patchCaptionRange`) removes every per-word edit
 * and hide inside a new range's interval, so a LIVE range edit never
 * coexists with either inside its own words — the order only matters for
 * hand-edited docs, where the layers' own guards report rather than guess.
 * Timing runs LAST because it must see the surviving LINES: the hide layer
 * re-bases a line's window onto its surviving words and drops a line whose
 * words are all hidden, and a nudge on a line that no longer exists has no
 * window to move (`applyCaptionLineTiming`). Drop reports carry which layer
 * refused them, since "the retype missed", "the rewrite missed" and "the
 * delete missed" send the user to different gestures.
 *
 * WINDOWS run after the nudges, last of all — `applyCaptionLineWindows` owns
 * the why (an absolute answer overrides a relative one, never compounds with
 * it). That layer is the reason this composer takes a `map`: a window is
 * stored in SOURCE seconds and the caption track speaks output seconds, so
 * placing one needs the same cutlist the lines were built through. Required,
 * not optional — a caller without a map would silently skip the layer, which
 * is how the editor preview and the render would come to disagree about when
 * a caption is on screen (the one thing this chokepoint exists to prevent).
 */
export function applyCaptionLayers(
  lines: readonly CaptionLine[],
  doc: OverrideDoc,
  map: TimeMap,
): AppliedCaptionLayers {
  const edited = applyCaptionEdits(lines, doc.captions);
  const ranged = applyCaptionRangeEdits(edited.lines, doc.captionRangeEdits);
  const hidden = applyCaptionWordHides(ranged.lines, doc.captionWordsHidden);
  const timed = applyCaptionLineTiming(hidden.lines, doc.captionLineTiming);
  const windowed = applyCaptionLineWindows(timed.lines, doc.captionLineWindows, map);
  return {
    lines: windowed.lines,
    dropped: [
      ...edited.dropped.map((d) => ({ ...d, layer: "edit" as const })),
      ...ranged.dropped.map((d) => ({ ...d, layer: "range" as const })),
      ...hidden.dropped.map((d) => ({ ...d, layer: "hide" as const })),
      ...timed.dropped.map((d) => ({ ...d, layer: "timing" as const })),
      ...windowed.dropped.map((d) => ({ ...d, layer: "window" as const })),
    ],
  };
}

/** Theme tokens the user set, over whatever the production already had. */
