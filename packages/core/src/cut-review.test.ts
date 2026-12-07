import { describe, expect, it } from "vitest";
import type { Segment, Transcript } from "./schema";
import {
  applyCutDecisions,
  buildCutCandidates,
  CutCandidateSchema,
  CutDecisionSchema,
  CutReviewFileSchema,
  type CutDecision,
} from "./cut-review";

const SAMPLE_TRANSCRIPT: Transcript = {
  language: "en",
  words: [
    { text: "Welcome", start: 0.1, end: 0.5 },
    { text: "to", start: 0.5, end: 0.7 },
    { text: "the", start: 0.7, end: 0.9 },
    { text: "demo", start: 0.9, end: 1.3 },
    { text: "um", start: 1.5, end: 1.8 },
    { text: "today", start: 2.0, end: 2.4 },
    { text: "we", start: 2.4, end: 2.6 },
    { text: "ship", start: 2.6, end: 3.0 },
    { text: "fast", start: 5.1, end: 5.5 },
  ],
};

const SAMPLE_SEGMENTS: Segment[] = [
  { srcIn: 0, srcOut: 1.4, kind: "keep" },
  { srcIn: 1.4, srcOut: 1.9, kind: "remove", reason: "filler", confidence: 0.92 },
  { srcIn: 1.9, srcOut: 3.1, kind: "keep" },
  { srcIn: 3.1, srcOut: 5.0, kind: "remove", reason: "silence", confidence: 0.95 },
  { srcIn: 5.0, srcOut: 6.0, kind: "keep" },
];

describe("cut-review", () => {
  describe("schemas", () => {
    it("validates cut review decisions file and rejects invalid actions", () => {
      const parsed = CutReviewFileSchema.parse({
        decisions: [
          { index: 1, action: "keep", note: "Speaker emphasis" },
          { index: 3, action: "cut" },
        ],
      });
      expect(parsed.decisions).toHaveLength(2);
      expect(
        CutDecisionSchema.safeParse({ index: 1, action: "drop" }).success,
      ).toBe(false);
      expect(
        CutDecisionSchema.safeParse({ index: -1, action: "keep" }).success,
      ).toBe(false);
    });
  });

  describe("buildCutCandidates", () => {
    it("extracts removal segments with surrounding context words", () => {
      const candidates = buildCutCandidates(SAMPLE_SEGMENTS, SAMPLE_TRANSCRIPT, 2);

      expect(candidates).toHaveLength(2);
      expect(CutCandidateSchema.parse(candidates[0])).toEqual({
        index: 1,
        startSec: 1.4,
        endSec: 1.9,
        durationSec: 0.5,
        reason: "filler",
        confidence: 0.92,
        beforeText: "the demo",
        cutText: "um",
        afterText: "today we",
      });

      expect(CutCandidateSchema.parse(candidates[1])).toEqual({
        index: 3,
        startSec: 3.1,
        endSec: 5.0,
        durationSec: 1.9,
        reason: "silence",
        confidence: 0.95,
        beforeText: "we ship",
        cutText: "",
        afterText: "fast",
      });
    });
  });

  describe("applyCutDecisions", () => {
    it("flips vetoed keep cuts back to keep and coalesces adjacent kept spans", () => {
      const decisions: CutDecision[] = [
        { index: 1, action: "keep", note: "Keep natural bridge" },
        { index: 3, action: "cut" },
      ];

      const result = applyCutDecisions(SAMPLE_SEGMENTS, decisions);
      expect(result).toEqual([
        { srcIn: 0, srcOut: 3.1, kind: "keep" },
        { srcIn: 3.1, srcOut: 5.0, kind: "remove", reason: "silence", confidence: 0.95 },
        { srcIn: 5.0, srcOut: 6.0, kind: "keep" },
      ]);
    });

    it("merges the entire timeline into one keep span when all cuts are vetoed", () => {
      const decisions: CutDecision[] = [
        { index: 1, action: "keep" },
        { index: 3, action: "keep" },
      ];

      const result = applyCutDecisions(SAMPLE_SEGMENTS, decisions);
      expect(result).toEqual([{ srcIn: 0, srcOut: 6.0, kind: "keep" }]);
    });

    it("leaves segments unchanged on empty or out-of-range decisions without mutating input", () => {
      const snapshot = structuredClone(SAMPLE_SEGMENTS);
      const result = applyCutDecisions(SAMPLE_SEGMENTS, [
        { index: 99, action: "keep" },
        { index: 0, action: "cut" },
      ]);
      expect(result).toEqual(snapshot);
      expect(SAMPLE_SEGMENTS).toEqual(snapshot);
    });
  });
});
