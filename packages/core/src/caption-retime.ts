/**
 * Post-cut caption retiming — the pure half (AMA reel, 2026-11-30).
 *
 * Whisper's word stamps are unreliable on short takes: on a 9.4 s take it put
 * "your AI agent, you wipe-coded the entire" inside 0.04 s, and on another it
 * stretched six words to make room for a collapse later on. Captions froze
 * and then flashed a phrase, up to 2 s off the voice — 52 of 206 words more
 * than 0.5 s out. No whisper flag fixed it (`-sow`, `--dtw`, a silence-removed
 * decode of the take), and no local heuristic over the stamps did either.
 *
 * What did: decoding the CUT audio — every kept span back to back — and
 * matching that decode's words onto the transcript. On the cut, whisper hears
 * speech in its real context with the dead air already gone, and its stamps
 * matched the waveform everywhere it was checked.
 *
 * Three rules shape this module:
 *
 *  1. Times live on the SOURCE clock (decoded on the cut, then mapped back
 *     through the same plan). A later cut that only REMOVES material needs no
 *     new decode — every surviving word already has a source time and maps
 *     through the new cut like any caption does. Only material the pass never
 *     heard (a kept chip, a restored cut) forces a re-run: `coverageSatisfies`.
 *
 *  2. DISPLAY times only. A word keeps its transcript `start` as its identity
 *     (`srcStart`, the `w<ms>` key every caption override is filed under,
 *     §137), and transcript.json is never rewritten: the cleanup cutlist is
 *     computed from those stamps, so retiming them would move the user's cut
 *     out from under them on the next produce.
 *
 *  3. A new time must land in KEPT material — in removed material the word
 *     would drop out of the captions, so it falls back to the transcript's
 *     stamp. It may land in a different kept span than the transcript's
 *     stamp did: that stamp is what is being corrected (whisper put "memory"
 *     past a cut). Order cannot break — alignRestamp's LCS is monotone.
 */
import type { Segment, Span, Word } from "./schema";
import type { TimeMap } from "./timemap";
import { alignPairs, alignRestamp } from "./restamp";
import { compressionPlan, type CompressionSegment } from "./transcribe/speech-windows";
import {
  addedWordsOf,
  CLAIM_REACH_SEC,
  COVER_EPS,
  DOUBT_REACH_SEC,
  doubledAcrossCut,
  MAX_ADDED_RUN,
  placeStamp,
  resolveDoubtfulWords,
  spreadCaptionedWords,
  standingOf,
  uncaptionedOf,
} from "./caption-retime-reconcile";

export { CLAIM_REACH_SEC, DOUBT_REACH_SEC, MAX_ADDED_RUN };

/** 4: decode words across a join are filed where most of the word is (`remapWords`' `straddle`). */
export const CAPTION_TIMES_VERSION = 4;

/** One word's display time, source clock; `i` indexes `transcript.words`. */
export interface CaptionTime {
  i: number;
  start: number;
  end: number;
}

/**
 * `<workdir>/caption-times.json`: the RAW decode of the cut, on the source
 * clock — not the aligned result. Alignment is pure and instant, so it runs
 * fresh every produce against the current transcript and cut: a transcript
 * repair or a changed matching rule never reuses stale times, and only audio
 * the decode never heard costs another whisper run.
 */
export interface CaptionTimesFile {
  version: number;
  /** The whisper model that decoded the cut. */
  model: string;
  /** Source ranges the decode heard. */
  coverage: Array<{ srcIn: number; srcOut: number }>;
  /** The decode's words, remapped to source time (`remapWords`). */
  decoded: Word[];
}

/**
 * Past this ON SCREEN (output clock), a "correction" is a mismatch, not a
 * retime: the worst real drift measured was 2.05 s, and the LCS can still pair a common word ("you", "the")
 * with the wrong occurrence across a long gap.
 */
export const MAX_RETIME_SHIFT_SEC = 4;

/**
 * The cut audio's segments, on compressArgs' 10 ms grid. No padding: the
 * decode must hear exactly what the viewer hears, or it will time words the
 * render no longer plays.
 */
export function retimePlan(map: TimeMap, durationSec: number): CompressionSegment[] {
  return compressionPlan(
    map.spans.map((s) => ({ startSec: s.srcIn, endSec: s.srcOut })),
    durationSec,
    { padSec: 0 },
  );
}

/**
 * Whether a cached decode still answers for this cut: same model, and every
 * kept span inside what the decode heard. A cut that only removes material
 * passes; anything restored fails, and the decode re-runs.
 */
export function coverageSatisfies(file: CaptionTimesFile, map: TimeMap, model: string): boolean {
  if (file.version !== CAPTION_TIMES_VERSION || file.model !== model) return false;
  return map.spans.every((s) =>
    file.coverage.some((c) => c.srcIn <= s.srcIn + COVER_EPS && c.srcOut >= s.srcOut - COVER_EPS),
  );
}

/**
 * Whether the cached decode heard EXACTLY this cut, not a larger earlier one.
 * A reused decode times every surviving word correctly, but it cannot settle
 * a doubtful one (`retimeWords`): it stamped "of them." in a scrap of silence
 * a later trim removed, so the words read as cut away although the speaker
 * says them a moment earlier, in audio that is still there (ATS take). Only a
 * decode of the audio as it now is can answer "is this word still heard".
 */
export function coverageIsExact(file: CaptionTimesFile, map: TimeMap): boolean {
  return (
    file.coverage.length === map.spans.length &&
    map.spans.every((s, k) => {
      const c = file.coverage[k]!;
      return Math.abs(c.srcIn - s.srcIn) <= COVER_EPS && Math.abs(c.srcOut - s.srcOut) <= COVER_EPS;
    })
  );
}

export interface RetimeResult {
  times: CaptionTime[];
  /** Words that kept the transcript's stamp, for the produce report. */
  kept: number;
  /**
   * `transcript.words` indices that map into kept time by their stamp but that
   * the cut does not leave audible — `buildCaptionLines`' `hiddenWords`.
   * Always empty without the cutlist.
   */
  hidden: number[];
  /** Words the stamps alone would have dropped, shown at the decode's time. */
  restored: number;
  /** Words re-laid over their stretch of speech (caption-spread.ts); 0 without `silences`. */
  spread: number;
  /**
   * Doubtful words the decode had no word for. With a decode of exactly this
   * cut that is the answer (they are not heard); with a reused one it is a
   * reason to decode again (`coverageIsExact`).
   */
  unsettled: number;
  /**
   * Where the two listens disagree — "listen here" spots for the cut check
   * (cut-check.ts), not errors: neither listen is known to be right (ATS
   * take near 1:25: the transcript has "slopes", the cut's decode "slops").
   *
   * `unheard`: `transcript.words` indices that ARE captioned (sure words, and
   * restored ones — a restored word is heard by definition) that the decode
   * has no matching word for.
   */
  unheard: number[];
  /**
   * Decode words in kept audio (`placeStamp`) that no transcript word claimed
   * in either pass, source clock — speech the captions never show. One from
   * audio a later trim removed is not listed: the viewer does not hear it.
   * Words taken into the captions (`added`) are not listed either.
   */
  uncaptioned: Word[];
  /**
   * Words only the cut's decode heard that are captioned anyway
   * (`addedWordsOf`), source clock, each after `transcript.words[after]` —
   * `buildCaptionLines`' `addedWords`. Always empty without the cutlist.
   */
  added: AddedWord[];
  reports: string[];
}

/** A caption word that is not in the transcript, shown after word `after`. */
export interface AddedWord {
  after: number;
  text: string;
  start: number;
  end: number;
}

function classifyWords(
  words: readonly Word[],
  map: TimeMap,
  removals?: readonly Segment[],
): { keptIdx: number[]; doubtful: number[] } {
  const keptIdx: number[] = [];
  const doubtful: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (removals === undefined) {
      if (map.mapWord(word) !== null) keptIdx.push(i);
      continue;
    }
    const standing = standingOf(word, map, removals);
    if (standing === "sure") keptIdx.push(i);
    else if (standing === "doubtful") doubtful.push(i);
  }
  return { keptIdx, doubtful };
}

function reconcileAdditions(
  words: readonly Word[],
  keptIdx: readonly number[],
  doubtful: readonly number[],
  matchOf: ReadonlyMap<number, number>,
  hidden: number[],
  taken: Set<number>,
  map: TimeMap,
  decoded: readonly Word[],
  neverAdd?: (text: string) => boolean,
): Array<AddedWord & { decodeIndex: number }> {
  for (const i of doubledAcrossCut(words, keptIdx, matchOf)) hidden.push(i);
  const gone = new Set(hidden);
  const shown = new Set<number>(keptIdx.filter((i) => !gone.has(i)));
  for (const i of doubtful) if (matchOf.has(i)) shown.add(i);
  const added = addedWordsOf(map, decoded, matchOf, shown, neverAdd);
  for (const a of added) taken.add(a.decodeIndex);
  return added;
}

function collectRetimedStamps(
  words: readonly Word[],
  keptIdx: readonly number[],
  alignedWords: readonly Word[],
  map: TimeMap,
): { times: CaptionTime[]; kept: number } {
  const times: CaptionTime[] = [];
  let kept = 0;
  for (let k = 0; k < keptIdx.length; k++) {
    const i = keptIdx[k]!;
    const orig = words[i]!;
    const next = alignedWords[k]!;
    const placed = placeStamp(map, next.start, next.end);
    const ok =
      placed !== null &&
      placed.start < placed.span.srcOut &&
      placed.end > placed.start &&
      Math.abs(map.toOutput(placed.start)! - map.mapWord(orig)!.start) <= MAX_RETIME_SHIFT_SEC;
    if (!ok) {
      kept++;
      continue;
    }
    times.push({ i, start: placed.start, end: placed.end });
  }
  return { times, kept };
}

/**
 * Match `decoded` (the cut's decode, already remapped to SOURCE time by
 * `remapWords`) onto the transcript words the cut keeps, and return display
 * times for the ones that can take them (rule 3 above). Text and order come
 * from the transcript; only times come from the decode — `alignRestamp`'s
 * count- and text-preserving contract.
 */
export function retimeWords(
  words: readonly Word[],
  map: TimeMap,
  decoded: readonly Word[],
  removals?: readonly Segment[],
  opts: {
    neverAdd?: (text: string) => boolean;
    silences?: readonly Span[];
  } = {},
): RetimeResult {
  const { keptIdx, doubtful } = classifyWords(words, map, removals);
  if (keptIdx.length === 0) {
    return {
      times: [],
      kept: 0,
      hidden: [],
      restored: 0,
      spread: 0,
      unsettled: 0,
      unheard: [],
      uncaptioned: uncaptionedOf(map, decoded, new Set()),
      added: [],
      reports: [],
    };
  }
  const keptWords = keptIdx.map((i) => words[i]!);
  const aligned = alignRestamp(keptWords, decoded, 0);
  const pairs = alignPairs(keptWords, decoded);
  const matchOf = new Map<number, number>(pairs.map(([k, j]) => [keptIdx[k]!, j]));
  const taken = new Set<number>(pairs.map(([, j]) => j));
  const unheard = keptIdx.filter((i) => !matchOf.has(i));
  const { times, kept } = collectRetimedStamps(words, keptIdx, aligned.words, map);

  const { hidden, restored, unsettled } = resolveDoubtfulWords(
    words,
    doubtful,
    map,
    decoded,
    matchOf,
    taken,
    times,
  );
  const added =
    removals === undefined
      ? []
      : reconcileAdditions(
          words,
          keptIdx,
          doubtful,
          matchOf,
          hidden,
          taken,
          map,
          decoded,
          opts.neverAdd,
        );
  const hiddenSet = new Set(hidden);
  const spread =
    removals !== undefined && opts.silences !== undefined
      ? spreadCaptionedWords(
          words,
          keptIdx,
          doubtful,
          matchOf,
          hiddenSet,
          times,
          added,
          map,
          opts.silences,
        )
      : 0;

  return {
    times,
    kept,
    hidden,
    restored,
    spread,
    unsettled,
    unheard: unheard.filter((i) => !hiddenSet.has(i)),
    uncaptioned: uncaptionedOf(map, decoded, taken),
    added: added.map(({ after, text, start, end }) => ({ after, text, start, end })),
    reports: aligned.reports,
  };
}

/** The display-time lookup `buildCaptionLines` takes, from a file's times. */
export function displayTimesOf(
  times: readonly CaptionTime[],
): Map<number, { start: number; end: number }> {
  return new Map(times.map((t) => [t.i, { start: t.start, end: t.end }]));
}
