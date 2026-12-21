import { normalizeToken } from "./analyze";
import { isSentenceEnd, isSentenceStart } from "./clip";
import { editDistance, levenshtein } from "./phonetics";
import type { Analysis, Span, Transcript, Word } from "./schema";

/** Sequence similarity floor for two attempts to count as the same line. */
export const RETAKE_SIM_THRESHOLD = 0.8;
/** Minimum compared tokens before similarity counts as evidence of a retake. */
export const RETAKE_MIN_TOKENS = 3;
/** A token must be at least this long before edit-distance fuzz applies. */
export const TOKEN_FUZZ_MIN_LEN = 5;
/** Max Levenshtein distance for two long tokens to still count equal. */
export const TOKEN_FUZZ_MAX_DIST = 1;
/** Fraction of an instance's span covered by `analysis.silences` to treat as hallucinated. */
export const HALLUCINATION_SILENCE_FRAC = 0.65;
/** Minimum silence for a mid-sentence restart split and max silenceFrac for a fragment survivor. */
export const RESTART_SPLIT_MIN_SIL = 0.35;
/** How far into the next sentence's stamped words the exact-prefix pass looks for a restart pause. */
export const PREFIX_RESTART_SIL_WINDOW = 1.0;
/** Confidence assigned to an exact-prefix restart cut in the cutlist. */
export const RESTART_PREFIX_CONFIDENCE = 0.85;

/** A span of transcript, in word indices (inclusive) and source seconds. */
export interface RetakeInstance {
  startWord: number;
  endWord: number;
  startSec: number;
  endSec: number;
}

export interface RetakeCut extends RetakeInstance {
  /** Sequence similarity (0..1) to the kept instance — the audit trail. */
  similarity: number;
}

export interface RetakeHallucination extends RetakeInstance {
  /** Fraction of this span covered by `analysis.silences` — why it was spared. */
  silenceFrac: number;
}

/** A real instance reported without a cut/keep decision — see `RetakeGroup.kept`. */
export interface RetakeUndecided extends RetakeInstance {
  silenceFrac: number;
  similarity?: number;
  reason?: "below-threshold" | "clause-boundary";
}

/** One chain of matching attempts at the same line. */
export interface RetakeGroup {
  kept: RetakeInstance | null;
  cuts: RetakeCut[];
  hallucinated: RetakeHallucination[];
  undecided: RetakeUndecided[];
  rule?: "exact-prefix";
}

export interface Instance {
  startWord: number;
  endWord: number;
  startSec: number;
  endSec: number;
  tokens: string[];
  complete: boolean;
  finalFragment: boolean;
  silenceFrac: number;
  hallucinated: boolean;
}

export interface SentenceInstance extends Instance {
  wasSplit: boolean;
}

// ---- token comparison -------------------------------------------------

export function tokensEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= TOKEN_FUZZ_MIN_LEN && b.length >= TOKEN_FUZZ_MIN_LEN) {
    return levenshtein(a, b) <= TOKEN_FUZZ_MAX_DIST;
  }
  return false;
}

function fullSimilarity(a: readonly string[], b: readonly string[]): number {
  const denom = Math.max(a.length, b.length);
  return denom === 0 ? 1 : 1 - editDistance(a, b, tokensEqual) / denom;
}

export function prefixSimilarity(shorter: readonly string[], longer: readonly string[]): number {
  const n = shorter.length;
  const truncated = longer.slice(0, n);
  const denom = Math.max(n, truncated.length);
  return denom === 0 ? 1 : 1 - editDistance(shorter, truncated, tokensEqual) / denom;
}

export function rawSimilarity(a: Instance, b: Instance): number {
  if (a.complete && b.complete) return fullSimilarity(a.tokens, b.tokens);
  const aIsShorter = a.tokens.length <= b.tokens.length;
  if (!a.complete && !b.complete) {
    return aIsShorter ? prefixSimilarity(a.tokens, b.tokens) : prefixSimilarity(b.tokens, a.tokens);
  }
  const [incomplete, other] = a.complete ? [b, a] : [a, b];
  return incomplete.tokens.length <= other.tokens.length
    ? prefixSimilarity(incomplete.tokens, other.tokens)
    : fullSimilarity(a.tokens, b.tokens);
}

export function matchScore(a: Instance, b: Instance): number | null {
  if (Math.min(a.tokens.length, b.tokens.length) < RETAKE_MIN_TOKENS) return null;
  const sim = rawSimilarity(a, b);
  return sim >= RETAKE_SIM_THRESHOLD ? sim : null;
}

// ---- segmentation -------------------------------------------------------

export function silenceOverlap(silences: readonly Span[], start: number, end: number): number {
  let covered = 0;
  for (const s of silences) {
    const lo = Math.max(s.start, start);
    const hi = Math.min(s.end, end);
    if (hi > lo) covered += hi - lo;
  }
  return covered;
}

function silenceFraction(silences: readonly Span[], start: number, end: number): number {
  const dur = end - start;
  return dur <= 0 ? 0 : Math.min(1, silenceOverlap(silences, start, end) / dur);
}

function collectCoarseSentences(transcript: Transcript): Array<{ start: number; end: number }> {
  const coarse: Array<{ start: number; end: number }> = [];
  let start = 0;
  for (let i = 1; i < transcript.words.length; i++) {
    if (isSentenceStart(transcript, i)) {
      coarse.push({ start, end: i - 1 });
      start = i;
    }
  }
  coarse.push({ start, end: transcript.words.length - 1 });
  return coarse;
}

function createInstance(
  words: readonly Word[],
  silences: readonly Span[],
  fillerIndices: ReadonlySet<number>,
  marker: string | undefined,
  s: number,
  e: number,
  complete: boolean,
  finalFragment: boolean,
): Instance {
  const tokens: string[] = [];
  for (let i = s; i <= e; i++) {
    if (fillerIndices.has(i)) continue;
    const norm = normalizeToken(words[i]!.text);
    if (norm && norm !== marker) tokens.push(norm);
  }
  const startSec = words[s]!.start;
  const endSec = words[e]!.end;
  const silenceFrac = silenceFraction(silences, startSec, endSec);
  return {
    startWord: s,
    endWord: e,
    startSec,
    endSec,
    tokens,
    complete,
    finalFragment,
    silenceFrac,
    hallucinated: silenceFrac >= HALLUCINATION_SILENCE_FRAC,
  };
}

function lastWordBefore(
  words: readonly Word[],
  start: number,
  end: number,
  timeSec: number,
): number {
  let after = -1;
  for (let i = start; i <= end; i++) {
    if (words[i]!.start < timeSec) after = i;
    else break;
  }
  return after;
}

function collectSplitIndices(
  words: readonly Word[],
  silences: readonly Span[],
  sent: { start: number; end: number },
): number[] {
  const sentStartSec = words[sent.start]!.start;
  const sentEndSec = words[sent.end]!.end;
  if (silenceFraction(silences, sentStartSec, sentEndSec) >= HALLUCINATION_SILENCE_FRAC) {
    return [];
  }
  const splitAfterSet = new Set<number>();
  for (let i = sent.start; i < sent.end; i++) {
    if (silenceOverlap(silences, words[i]!.end, words[i + 1]!.start) >= RESTART_SPLIT_MIN_SIL) {
      splitAfterSet.add(i);
    }
  }
  for (const s of silences) {
    const overlap = Math.min(s.end, sentEndSec) - Math.max(s.start, sentStartSec);
    if (overlap < RESTART_SPLIT_MIN_SIL) continue;
    const after = lastWordBefore(words, sent.start, sent.end, s.start);
    if (after >= sent.start && after < sent.end) splitAfterSet.add(after);
  }
  return [...splitAfterSet].toSorted((a, b) => a - b);
}

export function buildInstances(
  transcript: Transcript,
  analysis: Pick<Analysis, "silences" | "fillers">,
  transparentMarker?: string,
): { fragments: Instance[]; sentences: SentenceInstance[] } {
  const words = transcript.words;
  if (words.length === 0) return { fragments: [], sentences: [] };
  const fillerIndices = new Set(analysis.fillers.map((f) => f.wordIndex));
  const marker = transparentMarker ? normalizeToken(transparentMarker) : undefined;
  const fragments: Instance[] = [];
  const sentences: SentenceInstance[] = [];

  for (const sent of collectCoarseSentences(transcript)) {
    const splitAfter = collectSplitIndices(words, analysis.silences, sent);
    let fragStart = sent.start;
    for (const at of splitAfter) {
      fragments.push(
        createInstance(
          words,
          analysis.silences,
          fillerIndices,
          marker,
          fragStart,
          at,
          false,
          false,
        ),
      );
      fragStart = at + 1;
    }
    const complete = isSentenceEnd(transcript, sent.end);
    fragments.push(
      createInstance(
        words,
        analysis.silences,
        fillerIndices,
        marker,
        fragStart,
        sent.end,
        complete,
        true,
      ),
    );
    sentences.push({
      ...createInstance(
        words,
        analysis.silences,
        fillerIndices,
        marker,
        sent.start,
        sent.end,
        complete,
        true,
      ),
      wasSplit: splitAfter.length > 0,
    });
  }
  return { fragments, sentences };
}
