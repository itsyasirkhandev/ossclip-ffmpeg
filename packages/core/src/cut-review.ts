import { z } from "zod/v4";
import { RemovalReasonSchema, type Segment, type Transcript } from "./schema";

export const CutCandidateSchema = z.object({
  index: z.number().int().nonnegative(),
  startSec: z.number().finite().nonnegative(),
  endSec: z.number().finite().nonnegative(),
  durationSec: z.number().finite().nonnegative(),
  reason: RemovalReasonSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  beforeText: z.string(),
  cutText: z.string(),
  afterText: z.string(),
});
export type CutCandidate = z.infer<typeof CutCandidateSchema>;

export const CutActionSchema = z.enum(["keep", "cut"]);
export type CutAction = z.infer<typeof CutActionSchema>;

export const CutDecisionSchema = z.object({
  index: z.number().int().nonnegative(),
  action: CutActionSchema,
  note: z.string().optional(),
});
export type CutDecision = z.infer<typeof CutDecisionSchema>;

export const CutReviewFileSchema = z.object({
  decisions: z.array(CutDecisionSchema),
});
export type CutReviewFile = z.infer<typeof CutReviewFileSchema>;

const DEFAULT_CONTEXT_WORDS = 8;
const ADJACENT_KEEP_EPS = 1e-6;

type TranscriptWords = Transcript["words"];

function wordMidpoint(word: TranscriptWords[number]): number {
  return (word.start + word.end) / 2;
}

function wordsInRange(words: TranscriptWords, startSec: number, endSec: number): string[] {
  const inside: string[] = [];
  for (const word of words) {
    const mid = wordMidpoint(word);
    if (mid >= startSec && mid <= endSec) {
      inside.push(word.text);
    }
  }
  return inside;
}

function contextWordsBefore(
  words: TranscriptWords,
  startSec: number,
  windowSize: number,
): string[] {
  if (windowSize === 0) return [];
  const before: string[] = [];
  for (const word of words) {
    if (wordMidpoint(word) < startSec) {
      before.push(word.text);
    }
  }
  return before.slice(-windowSize);
}

function contextWordsAfter(
  words: TranscriptWords,
  endSec: number,
  windowSize: number,
): string[] {
  if (windowSize === 0) return [];
  const after: string[] = [];
  for (const word of words) {
    if (wordMidpoint(word) > endSec) {
      after.push(word.text);
      if (after.length >= windowSize) break;
    }
  }
  return after;
}

function toCutCandidate(
  seg: Segment,
  index: number,
  words: TranscriptWords,
  windowSize: number,
): CutCandidate {
  const durationSec = Math.max(0, Number((seg.srcOut - seg.srcIn).toFixed(6)));
  return {
    index,
    startSec: seg.srcIn,
    endSec: seg.srcOut,
    durationSec,
    ...(seg.reason !== undefined ? { reason: seg.reason } : {}),
    ...(seg.confidence !== undefined ? { confidence: seg.confidence } : {}),
    beforeText: contextWordsBefore(words, seg.srcIn, windowSize).join(" "),
    cutText: wordsInRange(words, seg.srcIn, seg.srcOut).join(" "),
    afterText: contextWordsAfter(words, seg.srcOut, windowSize).join(" "),
  };
}

export function buildCutCandidates(
  segments: readonly Segment[],
  transcript: Transcript,
  contextWords: number = DEFAULT_CONTEXT_WORDS,
): CutCandidate[] {
  const windowSize = Math.max(0, Math.floor(contextWords));
  const candidates: CutCandidate[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg === undefined || seg.kind !== "remove") continue;
    candidates.push(toCutCandidate(seg, i, transcript.words, windowSize));
  }

  return candidates;
}

export function applyCutDecisions(
  segments: readonly Segment[],
  decisions: readonly CutDecision[],
): Segment[] {
  const decisionByIndex = new Map<number, CutAction>();
  for (const decision of decisions) {
    decisionByIndex.set(decision.index, decision.action);
  }

  const updated: Segment[] = segments.map((seg, idx) => {
    if (seg.kind === "remove" && decisionByIndex.get(idx) === "keep") {
      return {
        srcIn: seg.srcIn,
        srcOut: seg.srcOut,
        kind: "keep",
      };
    }
    return { ...seg };
  });

  const merged: Segment[] = [];
  for (const seg of updated) {
    const prev = merged[merged.length - 1];
    if (
      prev !== undefined &&
      prev.kind === "keep" &&
      seg.kind === "keep" &&
      Math.abs(seg.srcIn - prev.srcOut) <= ADJACENT_KEEP_EPS
    ) {
      merged[merged.length - 1] = {
        srcIn: prev.srcIn,
        srcOut: Math.max(prev.srcOut, seg.srcOut),
        kind: "keep",
      };
    } else {
      merged.push(seg);
    }
  }

  return merged;
}
