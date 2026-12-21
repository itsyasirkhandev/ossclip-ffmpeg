/**
 * Internal reconciliation helpers for `caption-retime.ts` — split out to keep
 * both modules under the file-size and complexity limits without changing any
 * exported API.
 */
import { spreadCrammedWords } from "./caption-spread";
import { normalizeAlignToken } from "./restamp";
import type { Segment, Span, Word } from "./schema";
import type { KeptSpan, TimeMap } from "./timemap";
import type { AddedWord, CaptionTime } from "./caption-retime";

/** Grid slack: retimePlan floors/ceils span edges to 10 ms. */
export const COVER_EPS = 0.011;

/**
 * The longest run of decode-only words that is taken into the captions. The
 * transcript losing a word or two after a pause is routine; a longer run
 * with no transcript counterpart is rarer than a decode that has started
 * inventing, and is left for the cut check to list.
 */
export const MAX_ADDED_RUN = 4;

/**
 * How far (source seconds) from kept audio a word caught by a speech removal
 * may be stamped and still be a candidate for restoring.
 */
export const DOUBT_REACH_SEC = 1;

/**
 * How far ON SCREEN a claimed decode word may sit from where the stamp would
 * land.
 */
export const CLAIM_REACH_SEC = 1.5;

const SILENT_REASONS: ReadonlySet<string> = new Set(["silence", "pause"]);

export type Standing = "sure" | "doubtful" | "gone";

export interface PlacedStamp {
  start: number;
  end: number;
  span: KeptSpan;
}

export function placeStamp(map: TimeMap, start: number, end: number): PlacedStamp | null {
  let at = start;
  if (map.toOutput(at) === null) {
    const next = map.spans.find((sp) => sp.srcIn > at);
    if (next === undefined || next.srcIn - at > COVER_EPS) return null;
    at = next.srcIn;
  }
  const span = map.spanOf(at);
  if (span === null) return null;
  return { start: at, end: Math.min(end, span.srcOut), span };
}

export function uncaptionedOf(
  map: TimeMap,
  decoded: readonly Word[],
  taken: ReadonlySet<number>,
): Word[] {
  const out: Word[] = [];
  for (let j = 0; j < decoded.length; j++) {
    if (taken.has(j)) continue;
    const d = decoded[j]!;
    const placed = placeStamp(map, d.start, d.end);
    if (placed === null) continue;
    out.push({ text: d.text, start: placed.start, end: placed.end });
  }
  return out;
}

function minDistanceToSpans(word: Word, spans: readonly KeptSpan[]): number {
  let dist = Infinity;
  for (const sp of spans) {
    const d =
      word.end < sp.srcIn
        ? sp.srcIn - word.end
        : word.start > sp.srcOut
          ? word.start - sp.srcOut
          : 0;
    if (d < dist) dist = d;
  }
  return dist;
}

function keptFraction(word: Word, spans: readonly KeptSpan[]): number {
  const length = word.end - word.start;
  let keptSec = 0;
  for (const sp of spans)
    keptSec += Math.max(0, Math.min(word.end, sp.srcOut) - Math.max(word.start, sp.srcIn));
  return keptSec / length;
}

function hitsSpeechRemoval(word: Word, mid: number, removals: readonly Segment[]): boolean {
  return removals.some(
    (s) =>
      s.kind === "remove" &&
      !SILENT_REASONS.has(s.reason ?? "") &&
      ((mid >= s.srcIn && mid <= s.srcOut) || (s.srcIn < word.end && s.srcOut > word.start)),
  );
}

export function standingOf(word: Word, map: TimeMap, removals: readonly Segment[]): Standing {
  const mid = (word.start + word.end) / 2;
  if (word.end - word.start <= 0) {
    if (map.toOutput(mid) !== null) return "sure";
  } else if (keptFraction(word, map.spans) >= 0.5) {
    return "sure";
  }
  if (!hitsSpeechRemoval(word, mid, removals)) {
    return map.mapWord(word) !== null ? "sure" : "doubtful";
  }
  return minDistanceToSpans(word, map.spans) <= DOUBT_REACH_SEC ? "doubtful" : "gone";
}

function claimBounds(
  wordIdx: number,
  floor: number,
  decodedLen: number,
  matched: readonly number[],
  matchOf: ReadonlyMap<number, number>,
): { lo: number; hi: number } {
  let lo = floor;
  let hi = decodedLen - 1;
  for (const m of matched) {
    if (m < wordIdx) lo = Math.max(lo, matchOf.get(m)! + 1);
    else {
      hi = matchOf.get(m)! - 1;
      break;
    }
  }
  return { lo, hi };
}

function findBestClaim(
  word: Word,
  lo: number,
  hi: number,
  map: TimeMap,
  decoded: readonly Word[],
  taken: ReadonlySet<number>,
): number {
  const token = normalizeAlignToken(word.text);
  const at = map.toOutputClamped((word.start + word.end) / 2);
  let best = -1;
  let bestDist = Infinity;
  for (let j = lo; j <= hi; j++) {
    if (taken.has(j)) continue;
    const d = decoded[j]!;
    if (normalizeAlignToken(d.text) !== token) continue;
    const where = placeStamp(map, d.start, d.end);
    if (where === null) continue;
    const dist = Math.abs(map.toOutput(where.start)! - at);
    if (dist <= CLAIM_REACH_SEC && dist < bestDist) {
      best = j;
      bestDist = dist;
    }
  }
  return best;
}

export function resolveDoubtfulWords(
  words: readonly Word[],
  doubtful: readonly number[],
  map: TimeMap,
  decoded: readonly Word[],
  matchOf: Map<number, number>,
  taken: Set<number>,
  times: CaptionTime[],
): { hidden: number[]; restored: number; unsettled: number } {
  const hidden: number[] = [];
  let restored = 0;
  let unsettled = 0;
  if (doubtful.length === 0) return { hidden, restored, unsettled };

  const matched = [...matchOf.keys()].toSorted((a, b) => a - b);
  let floor = 0;
  for (const i of doubtful) {
    const word = words[i]!;
    const { lo, hi } = claimBounds(i, floor, decoded.length, matched, matchOf);
    const best = findBestClaim(word, lo, hi, map, decoded, taken);
    const placed = best < 0 ? null : placeStamp(map, decoded[best]!.start, decoded[best]!.end);
    if (placed === null || placed.end <= placed.start) {
      unsettled++;
      if (map.mapWord(word) !== null) hidden.push(i);
      continue;
    }
    taken.add(best);
    matchOf.set(i, best);
    floor = best + 1;
    times.push({ i, start: placed.start, end: placed.end });
    restored++;
  }
  return { hidden, restored, unsettled };
}

function runRepeatsAt(
  words: readonly Word[],
  keptIdx: readonly number[],
  matchOf: ReadonlyMap<number, number>,
  k: number,
  n: number,
  from: number,
): boolean {
  for (let m = 0; m < n; m++) {
    const t = normalizeAlignToken(words[keptIdx[k + m]!]!.text);
    const other = keptIdx[from + m]!;
    if (t === "" || !matchOf.has(other) || normalizeAlignToken(words[other]!.text) !== t)
      return false;
  }
  return true;
}

function isDoubledRun(
  words: readonly Word[],
  keptIdx: readonly number[],
  matchOf: ReadonlyMap<number, number>,
  k: number,
  e: number,
): boolean {
  const n = e - k + 1;
  const cutBefore = k - n >= 0 && keptIdx[k]! - keptIdx[k - 1]! > 1;
  if (cutBefore && runRepeatsAt(words, keptIdx, matchOf, k, n, k - n)) return true;
  const cutAfter = e + n < keptIdx.length && keptIdx[e + 1]! - keptIdx[e]! > 1;
  return cutAfter && runRepeatsAt(words, keptIdx, matchOf, k, n, e + 1);
}

export function doubledAcrossCut(
  words: readonly Word[],
  keptIdx: readonly number[],
  matchOf: ReadonlyMap<number, number>,
): number[] {
  const out: number[] = [];
  let k = 0;
  while (k < keptIdx.length) {
    if (matchOf.has(keptIdx[k]!)) {
      k++;
      continue;
    }
    let e = k;
    while (
      e + 1 < keptIdx.length &&
      !matchOf.has(keptIdx[e + 1]!) &&
      keptIdx[e + 1] === keptIdx[e]! + 1
    )
      e++;
    if (isDoubledRun(words, keptIdx, matchOf, k, e)) {
      for (let m = k; m <= e; m++) out.push(keptIdx[m]!);
    }
    k = e + 1;
  }
  return out;
}

function runEchoesNeighbour(
  decoded: readonly Word[],
  first: number,
  run: number,
  n: number,
): boolean {
  const tok = (idx: number): string => normalizeAlignToken(decoded[idx]?.text ?? "");
  const echoes = (from: number): boolean => {
    for (let m = 0; m < n; m++)
      if (tok(first + m) === "" || tok(from + m) !== tok(first + m)) return false;
    return true;
  };
  return (first - n >= 0 && echoes(first - n)) || (run + n < decoded.length && echoes(run + 1));
}

function placeAddedRun(
  map: TimeMap,
  decoded: readonly Word[],
  first: number,
  run: number,
  before: number,
  neverAdd?: (text: string) => boolean,
): Array<AddedWord & { decodeIndex: number }> {
  const placed: Array<AddedWord & { decodeIndex: number }> = [];
  for (let m = first; m <= run; m++) {
    const d = decoded[m]!;
    if (neverAdd?.(d.text)) return [];
    const at = placeStamp(map, d.start, d.end);
    if (at === null || at.end <= at.start) return [];
    placed.push({ after: before, text: d.text, start: at.start, end: at.end, decodeIndex: m });
  }
  return placed;
}

function canAddRun(
  decoded: readonly Word[],
  owner: ReadonlyMap<number, number>,
  shownSorted: readonly number[],
  first: number,
  end: number,
): number | null {
  const n = end - first + 1;
  const before = owner.get(first - 1);
  const after = owner.get(end + 1);
  if (before === undefined || after === undefined || after <= before || n > MAX_ADDED_RUN)
    return null;
  if (shownSorted.some((i) => i > before && i < after)) return null;
  return runEchoesNeighbour(decoded, first, end, n) ? null : before;
}

function buildDecodeOwners(
  matchOf: ReadonlyMap<number, number>,
  shown: ReadonlySet<number>,
): Map<number, number> {
  const owner = new Map<number, number>();
  for (const [i, j] of matchOf) if (shown.has(i)) owner.set(j, i);
  return owner;
}

function unownedRunEnd(
  decodedLen: number,
  owner: ReadonlyMap<number, number>,
  start: number,
): number {
  let e = start;
  while (e + 1 < decodedLen && !owner.has(e + 1)) e++;
  return e;
}

export function addedWordsOf(
  map: TimeMap,
  decoded: readonly Word[],
  matchOf: ReadonlyMap<number, number>,
  shown: ReadonlySet<number>,
  neverAdd?: (text: string) => boolean,
): Array<AddedWord & { decodeIndex: number }> {
  const owner = buildDecodeOwners(matchOf, shown);
  const shownSorted = [...shown].toSorted((a, b) => a - b);
  const out: Array<AddedWord & { decodeIndex: number }> = [];
  let j = 0;
  while (j < decoded.length) {
    if (owner.has(j)) {
      j++;
      continue;
    }
    const e = unownedRunEnd(decoded.length, owner, j);
    const before = canAddRun(decoded, owner, shownSorted, j, e);
    if (before !== null) {
      const placed = placeAddedRun(map, decoded, j, e, before, neverAdd);
      if (placed.length === e - j + 1) out.push(...placed);
    }
    j = e + 1;
  }
  return out;
}

interface SpreadItem {
  text: string;
  start: number;
  end: number;
  alt?: { start: number; end: number };
  word?: number;
  add?: number;
}

export function spreadCaptionedWords(
  words: readonly Word[],
  keptIdx: readonly number[],
  doubtful: readonly number[],
  matchOf: ReadonlyMap<number, number>,
  hiddenSet: ReadonlySet<number>,
  times: CaptionTime[],
  added: Array<AddedWord & { decodeIndex: number }>,
  map: TimeMap,
  silences: readonly Span[],
): number {
  const timeAt = new Map(times.map((t, k) => [t.i, k]));
  const captioned = [
    ...keptIdx.filter((i) => !hiddenSet.has(i)),
    ...doubtful.filter((i) => matchOf.has(i)),
  ].toSorted((a, b) => a - b);
  const addedAfter = new Map<number, number[]>();
  added.forEach((a, k) => addedAfter.set(a.after, [...(addedAfter.get(a.after) ?? []), k]));

  const items: SpreadItem[] = [];
  for (const i of captioned) {
    const k = timeAt.get(i);
    const own = placeStamp(map, words[i]!.start, words[i]!.end);
    const at = k !== undefined ? times[k]! : own;
    if (at !== null) {
      items.push({
        text: words[i]!.text,
        start: at.start,
        end: at.end,
        ...(k !== undefined && own !== null && own.end > own.start
          ? { alt: { start: own.start, end: own.end } }
          : {}),
        word: i,
      });
    }
    for (const a of addedAfter.get(i) ?? []) {
      items.push({ text: added[a]!.text, start: added[a]!.start, end: added[a]!.end, add: a });
    }
  }

  const laid = spreadCrammedWords(items, map, silences);
  laid.words.forEach((w, k) => {
    const item = items[k]!;
    if (w.start === item.start && w.end === item.end) return;
    if (item.add !== undefined) {
      added[item.add] = { ...added[item.add]!, start: w.start, end: w.end };
    } else if (item.word !== undefined) {
      const at = timeAt.get(item.word);
      if (at !== undefined) times[at] = { i: item.word, start: w.start, end: w.end };
      else times.push({ i: item.word, start: w.start, end: w.end });
    }
  });
  return laid.moved;
}
