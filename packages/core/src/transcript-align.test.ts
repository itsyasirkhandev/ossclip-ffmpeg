import { describe, expect, it } from "vite-plus/test";
import type { Transcript } from "./schema";
import { applyTranscriptSpanEdits, checkTranscriptSyncDrift } from "./transcript-align";

const sampleUrduBaseline: Transcript = {
  language: "ur",
  words: [
    { text: "اگر", start: 0.13, end: 0.39 },
    { text: "آپ", start: 0.39, end: 0.68 },
    { text: "پروپلن", start: 2.36, end: 3.05 },
    { text: "پسٹ", start: 6.62, end: 6.95 },
    { text: "آفال", start: 6.95, end: 7.3 },
    { text: "جیمل", start: 7.88, end: 8.24 },
  ],
};

describe("applyTranscriptSpanEdits", () => {
  it("subdivides 1-to-many expansions strictly within the source word window with zero downstream drift", () => {
    const edited = applyTranscriptSpanEdits(
      sampleUrduBaseline,
      [
        { startIndex: 0, endIndex: 0, text: "Agar" },
        { startIndex: 1, endIndex: 1, text: "aap" },
        { startIndex: 2, endIndex: 2, text: "Pro Plan" },
        { startIndex: 3, endIndex: 4, text: "First of all" },
        { startIndex: 5, endIndex: 5, text: "Gmail" },
      ],
      { language: "en" },
    );

    expect(edited.language).toBe("en");
    expect(edited.words.map((w) => w.text)).toEqual([
      "Agar",
      "aap",
      "Pro",
      "Plan",
      "First",
      "of",
      "all",
      "Gmail",
    ]);

    // 1-to-many expansion ("Pro Plan") stays strictly inside [2.36, 3.05]
    expect(edited.words[2]!.start).toBe(2.36);
    expect(edited.words[3]!.end).toBe(3.05);
    expect(edited.words[2]!.end).toBe(edited.words[3]!.start);

    // Span merge ("First of all") stays strictly inside [6.62, 7.30]
    expect(edited.words[4]!.start).toBe(6.62);
    expect(edited.words[6]!.end).toBe(7.3);

    // Downstream word ("Gmail") keeps its exact original ASR timestamp with 0ms drift
    expect(edited.words[7]).toEqual({ text: "Gmail", start: 7.88, end: 8.24 });
  });

  it("omits deleted/hallucinated spans without shifting following words", () => {
    const edited = applyTranscriptSpanEdits(sampleUrduBaseline, [
      { startIndex: 3, endIndex: 4, text: "" },
    ]);
    expect(edited.words.map((w) => w.text)).toEqual(["اگر", "آپ", "پروپلن", "جیمل"]);
    expect(edited.words[3]).toEqual({ text: "جیمل", start: 7.88, end: 8.24 });
  });

  it("rejects overlapping or out-of-range span edits", () => {
    expect(() =>
      applyTranscriptSpanEdits(sampleUrduBaseline, [
        { startIndex: 1, endIndex: 3, text: "a" },
        { startIndex: 3, endIndex: 4, text: "b" },
      ]),
    ).toThrow(/Overlapping/);

    expect(() =>
      applyTranscriptSpanEdits(sampleUrduBaseline, [{ startIndex: 0, endIndex: 99, text: "x" }]),
    ).toThrow(/out of bounds/);
  });
});

describe("checkTranscriptSyncDrift", () => {
  it("passes cleanly on timestamp-locked span edits", () => {
    const edited = applyTranscriptSpanEdits(
      sampleUrduBaseline,
      [
        { startIndex: 2, endIndex: 2, text: "Pro Plan" },
        { startIndex: 3, endIndex: 4, text: "First of all" },
      ],
      { language: "en" },
    );
    const report = checkTranscriptSyncDrift(sampleUrduBaseline, edited);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
  });

  it("flags start/end drift, non-monotonic timestamps, and words landing inside ASR silence gaps", () => {
    const drifted: Transcript = {
      language: "en",
      words: [
        { text: "Agar", start: 1.5, end: 1.8 },
        { text: "aap", start: 4.0, end: 4.5 },
        { text: "Pro", start: 4.6, end: 5.0 },
        { text: "Plan", start: 5.1, end: 5.5 },
        { text: "backwards", start: 4.9, end: 5.2 },
      ],
    };
    const report = checkTranscriptSyncDrift(sampleUrduBaseline, drifted);
    expect(report.ok).toBe(false);
    const codes = report.warnings.map((w) => w.code);
    expect(codes).toContain("NON_MONOTONIC");
    expect(codes).toContain("START_DRIFT");
    expect(codes).toContain("END_DRIFT");
    expect(codes).toContain("TIMESTAMP_COVERAGE_DRIFT");
  });
});
