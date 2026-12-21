import { z } from "zod/v4";
import {
  captionKeyFor,
  CaptionPhraseRoleSchema,
  type CaptionChoreography,
  type CaptionChoreographyPhraseSchema,
  type CaptionPhraseRole,
} from "../captions";
import type { LlmProvider } from "./provider";
import { formatDirectorContext, type ProducerDirectorContext } from "./director-context";

export const CAPTION_CHOREOGRAPHY_PROMPT_VERSION = 1;

export interface ChoreographyInputWord {
  text: string;
  /** Output clock start in seconds (starts near 0.0 even on --clip runs). */
  start: number;
  /** Output clock end in seconds. */
  end: number;
  /** Source clock start in seconds (stable across editor cuts). */
  srcStart: number;
}

export const RawChoreographyLlmSchema = z.object({
  phrases: z.array(
    z.object({
      startWord: z.number().int().nonnegative(),
      endWord: z.number().int().nonnegative(),
      role: CaptionPhraseRoleSchema.optional(),
    }),
  ),
  emphasis: z
    .array(
      z.object({
        word: z.number().int().nonnegative(),
        scale: z.number(),
      }),
    )
    .default([]),
});
export type RawChoreographyLlm = z.infer<typeof RawChoreographyLlmSchema>;

const SYSTEM_PROMPT = `You are a short-form and launch-video caption choreographer (inspired by high-retention builder launch videos).
Your job is to group spoken words into natural semantic phrases and select key metrics, numbers, or hook words for size emphasis.

Rules:
1. Cover every word index from 0 to N-1 in contiguous, non-overlapping [startWord, endWord] phrases.
2. Group by natural spoken syntax (clauses, prepositional phrases, metric + unit pairs like "in 48 hours"), never splitting a number from its noun.
3. Keep phrases within 1-5 words for 9:16 portrait or 2-7 words for 16:9 landscape.
4. Tag at most the first 1-2 phrases starting before 4.0s as role: "hook".
5. Tag rare 1-2 word punchlines or CTAs (at least 15s apart) as role: "impact". All other phrases use role: "body".
6. Emphasize at most 1-2 words per phrase (and < 25% of total words) with scale in [1.15, 1.35].`;

export function buildCaptionChoreographyPrompt(
  words: readonly ChoreographyInputWord[],
  aspect: "9:16" | "16:9",
  directorContext?: ProducerDirectorContext,
): string {
  const lines = words.map((w, i) => `[${i}|${w.start.toFixed(2)}s] ${w.text}`);
  const ctxBlock = formatDirectorContext(directorContext, {
    includeIntentAndSpeaker: true,
    includeAspect: false,
    includeLocks: false,
    maxInstructionsChars: 800,
  });
  return [
    `Aspect ratio: ${aspect}`,
    `Total words: ${words.length}`,
    ...(ctxBlock ? [ctxBlock] : []),
    `Transcript words ([index|outputStartSec] word):`,
    lines.join("\n"),
  ].join("\n\n");
}

export interface ValidateChoreographyOptions {
  aspect?: "9:16" | "16:9";
  maxGap?: number;
}

const HOOK_MAX_START_SEC = 4.0;
const HOOK_MAX_PHRASES = 2;
const IMPACT_MIN_SPACING_SEC = 15.0;

interface IndexedSpan {
  startWord: number;
  endWord: number;
  role?: CaptionPhraseRole;
}

interface SpanLimits {
  defaultPackMax: number;
  maxChoreoWords: number;
  maxGap: number;
}

function pushGreedyFallback(
  words: readonly ChoreographyInputWord[],
  from: number,
  to: number,
  limits: SpanLimits,
  target: IndexedSpan[],
): void {
  let chunkStart = from;
  for (let i = from; i <= to; i++) {
    const gap = i > chunkStart ? words[i]!.start - words[i - 1]!.end : 0;
    if (i - chunkStart >= limits.defaultPackMax || gap > limits.maxGap) {
      target.push({ startWord: chunkStart, endWord: i - 1 });
      chunkStart = i;
    }
  }
  if (chunkStart <= to) {
    target.push({ startWord: chunkStart, endWord: to });
  }
}

function exceedsSpanLimit(
  words: readonly ChoreographyInputWord[],
  chunkStart: number,
  index: number,
  maxWords: number,
  maxGap: number,
): boolean {
  if (index - chunkStart >= maxWords) return true;
  return index > chunkStart && words[index]!.start - words[index - 1]!.end > maxGap;
}

function pushSplitChoreoSpan(
  words: readonly ChoreographyInputWord[],
  from: number,
  to: number,
  role: CaptionPhraseRole | undefined,
  limits: SpanLimits,
  target: IndexedSpan[],
): void {
  let chunkStart = from;
  let firstSub = true;
  for (let i = from; i <= to; i++) {
    if (!exceedsSpanLimit(words, chunkStart, i, limits.maxChoreoWords, limits.maxGap)) continue;
    target.push({
      startWord: chunkStart,
      endWord: i - 1,
      role: firstSub && role === "hook" ? "hook" : undefined,
    });
    chunkStart = i;
    firstSub = false;
  }
  if (chunkStart <= to) {
    target.push({ startWord: chunkStart, endWord: to, role: firstSub ? role : undefined });
  }
}

function buildCoveredSpans(
  rawPhrases: RawChoreographyLlm["phrases"],
  words: readonly ChoreographyInputWord[],
  limits: SpanLimits,
): IndexedSpan[] {
  const n = words.length;
  const sortedRaw = [...rawPhrases]
    .filter((p) => Number.isInteger(p.startWord) && Number.isInteger(p.endWord))
    .toSorted((a, b) => a.startWord - b.startWord);

  const spans: IndexedSpan[] = [];
  let cursor = 0;

  for (const p of sortedRaw) {
    if (cursor >= n) break;
    const start = Math.max(cursor, Math.min(n - 1, p.startWord));
    const end = Math.min(n - 1, p.endWord);
    if (end < start) continue;
    if (start > cursor) {
      pushGreedyFallback(words, cursor, start - 1, limits, spans);
    }
    pushSplitChoreoSpan(words, start, end, p.role, limits, spans);
    cursor = end + 1;
  }

  if (cursor < n) {
    pushGreedyFallback(words, cursor, n - 1, limits, spans);
  }
  return spans;
}

function buildSpanLookup(spans: readonly IndexedSpan[], wordCount: number): Int32Array {
  const spanForWord = new Int32Array(wordCount).fill(-1);
  spans.forEach((s, idx) => {
    for (let w = s.startWord; w <= s.endWord; w++) {
      spanForWord[w] = idx;
    }
  });
  return spanForWord;
}

function parseEmphasisScale(word: number, scale: number, wordCount: number): number | null {
  if (word < 0 || word >= wordCount || !Number.isFinite(scale)) return null;
  const clamped = Math.round(Math.max(1.0, Math.min(1.4, scale)) * 100) / 100;
  return clamped > 1.05 ? clamped : null;
}

function rankEmphasisCandidates(
  rawEmphasis: RawChoreographyLlm["emphasis"],
  wordCount: number,
): Array<{ word: number; scale: number }> {
  const deduped = new Map<number, number>();
  for (const item of rawEmphasis ?? []) {
    const clamped = parseEmphasisScale(item.word, item.scale, wordCount);
    if (clamped !== null && clamped > (deduped.get(item.word) ?? 0)) {
      deduped.set(item.word, clamped);
    }
  }
  return [...deduped.entries()]
    .map(([word, scale]) => ({ word, scale }))
    .toSorted((a, b) => (b.scale !== a.scale ? b.scale - a.scale : a.word - b.word));
}

function resolveEmphasisMap(
  rawEmphasis: RawChoreographyLlm["emphasis"],
  spans: readonly IndexedSpan[],
  wordCount: number,
): Map<number, number> {
  const maxTotalEmphasized = Math.max(1, Math.floor(wordCount * 0.25));
  const spanForWord = buildSpanLookup(spans, wordCount);
  const ranked = rankEmphasisCandidates(rawEmphasis, wordCount);
  const perSpanCount = new Map<number, number>();
  const accepted = new Map<number, number>();
  for (const cand of ranked) {
    if (accepted.size >= maxTotalEmphasized) break;
    const sIdx = spanForWord[cand.word] ?? -1;
    const countInSpan = sIdx >= 0 ? (perSpanCount.get(sIdx) ?? 0) : 0;
    if (countInSpan >= 2) continue;
    accepted.set(cand.word, cand.scale);
    if (sIdx >= 0) perSpanCount.set(sIdx, countInSpan + 1);
  }
  return accepted;
}

function spanHasStrongEmphasis(
  span: IndexedSpan,
  acceptedEmphasis: ReadonlyMap<number, number>,
): boolean {
  for (let w = span.startWord; w <= span.endWord; w++) {
    if ((acceptedEmphasis.get(w) ?? 1) >= 1.15) return true;
  }
  return false;
}

function isEligibleHook(idx: number, hookCount: number, startSec: number): boolean {
  return idx < HOOK_MAX_PHRASES && hookCount < HOOK_MAX_PHRASES && startSec < HOOK_MAX_START_SEC;
}

function isEligibleImpact(
  span: IndexedSpan,
  startSec: number,
  lastImpactEndSec: number,
  acceptedEmphasis: ReadonlyMap<number, number>,
): boolean {
  const wordCount = span.endWord - span.startWord + 1;
  return (
    wordCount <= 2 &&
    startSec - lastImpactEndSec >= IMPACT_MIN_SPACING_SEC &&
    spanHasStrongEmphasis(span, acceptedEmphasis)
  );
}

function applySpatialBudget(
  spans: readonly IndexedSpan[],
  words: readonly ChoreographyInputWord[],
  acceptedEmphasis: ReadonlyMap<number, number>,
): z.infer<typeof CaptionChoreographyPhraseSchema>[] {
  let hookCount = 0;
  let lastImpactEndSec = -Infinity;

  return spans.map((s, idx) => {
    const firstWord = words[s.startWord]!;
    const lastWord = words[s.endWord]!;
    let role: CaptionPhraseRole | undefined;
    if (s.role === "hook" && isEligibleHook(idx, hookCount, firstWord.start)) {
      role = "hook";
      hookCount++;
    } else if (
      s.role === "impact" &&
      isEligibleImpact(s, firstWord.start, lastImpactEndSec, acceptedEmphasis)
    ) {
      role = "impact";
      lastImpactEndSec = lastWord.end;
    }
    return {
      startSrcSec: firstWord.srcStart,
      endSrcSec: lastWord.srcStart,
      ...(role ? { role } : {}),
    };
  });
}

/**
 * Deterministically validates and normalizes raw LLM choreography output into
 * a source-anchored `CaptionChoreography` artifact.
 */
export function validateCaptionChoreography(
  raw: RawChoreographyLlm,
  words: readonly ChoreographyInputWord[],
  opts: ValidateChoreographyOptions = {},
): CaptionChoreography {
  if (words.length === 0) {
    return { phrases: [], words: {} };
  }

  const isLandscape = opts.aspect === "16:9";
  const limits: SpanLimits = {
    defaultPackMax: isLandscape ? 6 : 3,
    maxChoreoWords: isLandscape ? 8 : 5,
    maxGap: opts.maxGap ?? 0.6,
  };

  const spans = buildCoveredSpans(raw.phrases, words, limits);
  const acceptedEmphasis = resolveEmphasisMap(raw.emphasis, spans, words.length);
  const phrases = applySpatialBudget(spans, words, acceptedEmphasis);

  const wordsMap: CaptionChoreography["words"] = {};
  for (const [wIdx, scale] of acceptedEmphasis.entries()) {
    const w = words[wIdx]!;
    wordsMap[captionKeyFor(w.srcStart)] = { emphasisScale: scale };
  }

  return { phrases, words: wordsMap };
}

export async function generateCaptionChoreography(
  provider: LlmProvider,
  args: {
    words: readonly ChoreographyInputWord[];
    aspect: "9:16" | "16:9";
    directorContext?: ProducerDirectorContext;
  },
): Promise<CaptionChoreography> {
  if (args.words.length === 0) {
    return { phrases: [], words: {} };
  }
  const userPrompt = buildCaptionChoreographyPrompt(args.words, args.aspect, args.directorContext);
  const raw = await provider.complete({
    system: SYSTEM_PROMPT,
    user: userPrompt,
    schema: RawChoreographyLlmSchema,
    schemaName: "caption_choreography",
    tier: "mechanical",
  });
  return validateCaptionChoreography(raw, args.words, { aspect: args.aspect });
}
