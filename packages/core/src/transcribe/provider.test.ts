import { describe, expect, it } from "vite-plus/test";
import { CAPPED_SINGLE_WORD_SEC, MAX_SINGLE_WORD_SEC, normalizeWords } from "./provider";

describe("normalizeWords", () => {
  it("caps anomalously stretched single-word timestamps (>2.5s) so pauses and captions stay synced", () => {
    const out = normalizeWords([
      { text: "hello", start: 1.0, end: 1.4 },
      { text: "stretched", start: 14.54, end: 29.98 },
      { text: "next", start: 31.82, end: 32.1 },
    ]);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ text: "hello", start: 1.0, end: 1.4 });
    expect(out[1]!.start).toBe(14.54);
    expect(out[1]!.end).toBeCloseTo(14.54 + CAPPED_SINGLE_WORD_SEC, 4);
    expect(out[2]).toEqual({ text: "next", start: 31.82, end: 32.1 });
  });

  it("repairs zero-length words without touching normal or boundary durations", () => {
    const out = normalizeWords([
      { text: "a", start: 0.5, end: 0.5 },
      { text: "b", start: 0.52, end: 1.1 },
      { text: "boundary", start: 2.0, end: 2.0 + MAX_SINGLE_WORD_SEC },
    ]);
    expect(out[0]!.end).toBeCloseTo(0.55, 4);
    expect(out[1]!.start).toBeCloseTo(0.55, 4);
    expect(out[2]!.end).toBeCloseTo(2.0 + MAX_SINGLE_WORD_SEC, 4);
  });
});
