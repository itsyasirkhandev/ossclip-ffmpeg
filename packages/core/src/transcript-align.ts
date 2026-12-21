import { z } from "zod";
import { TranscriptSchema, type Transcript, type Word } from "./schema";

/**
 * A timestamp-locked edit anchored to one source ASR word (`startIndex === endIndex`)
 * or a contiguous span of source ASR words (`startIndex..endIndex`, inclusive).
 *
 * Replacement text is split on whitespace and distributed strictly inside
 * `[baseline.words[startIndex].start, baseline.words[endIndex].end]`, so
 * 1-to-many expansions (e.g. Urdu -> Roman Urdu) or deletions never shift the
 * timestamps of following words.
 */
export const TranscriptSpanEditSchema = z
  .object({
    startIndex: z.number().int().min(0),
    endIndex: z.number().int().min(0),
    text: z.string(),
  })
  .refine((v) => v.endIndex >= v.startIndex, {
    message: "endIndex must be >= startIndex",
  });

export type TranscriptSpanEdit = z.infer<typeof TranscriptSpanEditSchema>;

export const TranscriptEditFileSchema = z.object({
  language: z.string().optional(),
  edits: z.array(TranscriptSpanEditSchema),
});

export type TranscriptEditFile = z.infer<typeof TranscriptEditFileSchema>;

export interface TranscriptSyncWarning {
  code:
    | "NON_MONOTONIC"
    | "END_DRIFT"
    | "START_DRIFT"
    | "WORD_COUNT_MISMATCH"
    | "TIMESTAMP_COVERAGE_DRIFT";
  message: string;
}

export interface TranscriptSyncReport {
  ok: boolean;
  baselineWords: number;
  injectedWords: number;
  warnings: TranscriptSyncWarning[];
}

interface TimeRange {
  start: number;
  end: number;
}

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

function subdivideWindow(start: number, end: number, tokens: readonly string[]): Word[] {
  if (tokens.length === 0) return [];
  const safeEnd = Math.max(start, end);
  if (tokens.length === 1) {
    return [{ text: tokens[0]!, start: roundMs(start), end: roundMs(safeEnd) }];
  }
  const duration = Math.max(0, safeEnd - start);
  const weights = tokens.map((tok) => Math.max(1, tok.length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  const out: Word[] = [];
  let cursor = start;
  for (let i = 0; i < tokens.length; i++) {
    const next =
      i === tokens.length - 1 ? safeEnd : cursor + duration * (weights[i]! / totalWeight);
    out.push({
      text: tokens[i]!,
      start: roundMs(cursor),
      end: roundMs(Math.max(cursor, next)),
    });
    cursor = next;
  }
  return out;
}

function validateSpanEdits(sorted: readonly TranscriptSpanEdit[], wordCount: number): void {
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]!;
    if (cur.startIndex < 0 || cur.endIndex >= wordCount) {
      throw new Error(
        `Transcript span edit [${cur.startIndex}..${cur.endIndex}] out of bounds for ${wordCount} baseline words`,
      );
    }
    if (cur.endIndex < cur.startIndex) {
      throw new Error(
        `Transcript span edit endIndex (${cur.endIndex}) < startIndex (${cur.startIndex})`,
      );
    }
    const prev = i > 0 ? sorted[i - 1]! : null;
    if (prev && cur.startIndex <= prev.endIndex) {
      throw new Error(
        `Overlapping transcript span edits: [${prev.startIndex}..${prev.endIndex}] and [${cur.startIndex}..${cur.endIndex}]`,
      );
    }
  }
}

function expandSpanEdit(words: readonly Word[], edit: TranscriptSpanEdit): Word[] {
  const tokens = edit.text
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return [];
  return subdivideWindow(words[edit.startIndex]!.start, words[edit.endIndex]!.end, tokens);
}

/**
 * Apply sparse or complete span-locked text edits (ASR repairs, transliteration,
 * or hallucination removals) to a baseline ASR transcript without ever drifting
 * timestamps across word boundaries.
 */
export function applyTranscriptSpanEdits(
  baseline: Transcript,
  edits: readonly TranscriptSpanEdit[],
  options?: { language?: string },
): Transcript {
  const sorted = [...edits].toSorted(
    (a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex,
  );
  validateSpanEdits(sorted, baseline.words.length);

  const outWords: Word[] = [];
  let editIdx = 0;
  let i = 0;

  while (i < baseline.words.length) {
    const activeEdit = sorted[editIdx];
    if (activeEdit && activeEdit.startIndex === i) {
      outWords.push(...expandSpanEdit(baseline.words, activeEdit));
      i = activeEdit.endIndex + 1;
      editIdx++;
      continue;
    }
    const w = baseline.words[i]!;
    outWords.push({ text: w.text, start: w.start, end: w.end });
    i++;
  }

  return TranscriptSchema.parse({
    language: options?.language ?? baseline.language,
    words: outWords,
  });
}

function countNonMonotonicWords(words: readonly Word[]): number {
  let count = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.end + 1e-6 < w.start) count++;
    if (i > 0 && w.start + 0.05 < words[i - 1]!.start) count++;
  }
  return count;
}

function checkBoundaryDrift(
  baseWords: readonly Word[],
  injWords: readonly Word[],
): TranscriptSyncWarning[] {
  const warnings: TranscriptSyncWarning[] = [];
  const baseStart = baseWords[0]!.start;
  const injStart = injWords[0]!.start;
  if (Math.abs(injStart - baseStart) > 0.75) {
    warnings.push({
      code: "START_DRIFT",
      message: `first word starts at ${injStart.toFixed(2)}s vs ASR baseline ${baseStart.toFixed(2)}s (${(injStart - baseStart).toFixed(2)}s drift)`,
    });
  }

  const baseEnd = baseWords[baseWords.length - 1]!.end;
  const injEnd = injWords[injWords.length - 1]!.end;
  if (Math.abs(injEnd - baseEnd) > 1.0) {
    warnings.push({
      code: "END_DRIFT",
      message: `last word ends at ${injEnd.toFixed(2)}s vs ASR baseline ${baseEnd.toFixed(2)}s (${(injEnd - baseEnd).toFixed(2)}s drift)`,
    });
  }
  return warnings;
}

function collectSilenceGaps(words: readonly Word[], minGapSec = 1.2): TimeRange[] {
  const gaps: TimeRange[] = [];
  for (let i = 1; i < words.length; i++) {
    const gapStart = words[i - 1]!.end;
    const gapEnd = words[i]!.start;
    if (gapEnd - gapStart >= minGapSec) {
      gaps.push({ start: gapStart + 0.25, end: gapEnd - 0.25 });
    }
  }
  return gaps;
}

function countWordsInGaps(words: readonly Word[], gaps: readonly TimeRange[]): number {
  let count = 0;
  for (const w of words) {
    const mid = (w.start + w.end) / 2;
    if (gaps.some((g) => mid >= g.start && mid <= g.end)) count++;
  }
  return count;
}

/**
 * Audit an injected `--transcript` against the original Whisper ASR baseline to
 * catch non-monotonic timestamps or progressive sync drift caused by flat-array
 * word remapping.
 */
export function checkTranscriptSyncDrift(
  baseline: Transcript,
  injected: Transcript,
): TranscriptSyncReport {
  const warnings: TranscriptSyncWarning[] = [];
  const baseWords = baseline.words;
  const injWords = injected.words;

  const nonMonotonic = countNonMonotonicWords(injWords);
  if (nonMonotonic > 0) {
    warnings.push({
      code: "NON_MONOTONIC",
      message: `${nonMonotonic} injected word(s) have inverted or backwards timestamps`,
    });
  }

  if (baseWords.length > 0 && injWords.length > 0) {
    warnings.push(...checkBoundaryDrift(baseWords, injWords));
    const wordsInSilence = countWordsInGaps(injWords, collectSilenceGaps(baseWords));
    if (wordsInSilence >= 3) {
      warnings.push({
        code: "TIMESTAMP_COVERAGE_DRIFT",
        message: `${wordsInSilence} injected word(s) fall inside long ASR silence gaps (>= 1.2s) — check for word-index timestamp drift`,
      });
    }
  }

  return {
    ok: warnings.length === 0,
    baselineWords: baseWords.length,
    injectedWords: injWords.length,
    warnings,
  };
}
