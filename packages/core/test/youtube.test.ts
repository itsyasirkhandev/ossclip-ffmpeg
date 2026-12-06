import { describe, expect, it } from "vitest";
import type { Word } from "../src/schema";
import { TimeMap } from "../src/timemap";
import { stampedTranscript } from "../src/producer/youtube";

const word = (text: string, start: number, end: number): Word => ({ text, start, end });

describe("stampedTranscript", () => {
  // Source [0..2] kept (out 0..2), [2..10] removed, [10..20] kept (out 2..12).
  const map = new TimeMap([
    { srcIn: 0, srcOut: 2, kind: "keep" },
    { srcIn: 2, srcOut: 10, kind: "remove", reason: "retake" },
    { srcIn: 10, srcOut: 20, kind: "keep" },
  ]);

  it("drops cut leading words and stamps at the first surviving word", () => {
    const partial = [
      word("Um", 2.5, 3),
      word("kept.", 10.5, 11.5),
    ];
    // First surviving word starts at source 10.5 → output 2.5 → "0:02".
    expect(stampedTranscript(partial, map)).toBe("[0:02] kept.");
  });

  it("drops cut words from the middle of a surviving sentence", () => {
    const retake = [
      word("rotate", 0, 0.5),
      word("the", 0.5, 1),
      word("keys", 2.5, 3), // cut — inside removed 2..10
      word("rotate", 10, 10.5),
      word("keys", 10.5, 11),
      word("weekly.", 11, 12),
    ];
    expect(stampedTranscript(retake, map)).toBe("[0:00] rotate the rotate keys weekly.");
  });

  it("skips a sentence whose words are all cut", () => {
    const cutOnly = [
      word("removed", 3, 4),
      word("line.", 4, 5),
      word("Kept.", 11, 12),
    ];
    expect(stampedTranscript(cutOnly, map)).toBe("[0:03] Kept.");
  });
});
