import { describe, expect, it } from "vitest";
import {
  applyCaptionLayers,
  captionKeyFor,
  OverrideDocSchema,
  scaleWordsIntoWindow,
} from "../src/overrides";
import type { CaptionLine } from "../src/captions";
import { TimeMap } from "../src/timemap";
import { LINE_A, LINE_B, LINE_C, packedLines } from "./caption-line-timing-fixtures";

describe("scaleWordsIntoWindow", () => {
  const words = () => [
    { text: "one", start: 2, end: 2.6, srcStart: 12 },
    { text: "two", start: 2.6, end: 3.5, srcStart: 13 },
  ];

  it("maps the SOURCE WINDOW onto the target window, proportionally", () => {
    const out = scaleWordsIntoWindow(words(), 2, 3.5, 1.5, 3.5);
    expect(out[0]!.start).toBeCloseTo(1.5, 10);
    expect(out[0]!.end).toBeCloseTo(2.3, 10);
    expect(out[1]!.start).toBeCloseTo(2.3, 10);
    expect(out[1]!.end).toBeCloseTo(3.5, 10);
  });

  it("preserves the slack a line carries either side of its words", () => {
    // The hide layer can leave a line opening before its first word or holding
    // past its last; mapping the WINDOW keeps that slack proportional instead
    // of stretching the words over it.
    const out = scaleWordsIntoWindow(words(), 1.5, 4, 3, 8);
    expect(out[0]!.start).toBeCloseTo(4, 10);
    expect(out[1]!.end).toBeCloseTo(7, 10);
  });

  it("is the identity on a degenerate source window — never NaN", () => {
    const out = scaleWordsIntoWindow(words(), 2, 2, 0, 4);
    expect(out.map((w) => [w.start, w.end])).toEqual([
      [2, 2.6],
      [2.6, 3.5],
    ]);
  });

  it("copies rather than mutating — the caller's lines are inputs, not scratch", () => {
    const src = words();
    const out = scaleWordsIntoWindow(src, 2, 3.5, 0, 1);
    expect(src[0]!.start).toBe(2);
    expect(out[0]).not.toBe(src[0]);
    expect(out[0]!.text).toBe("one");
  });

  it("carries text and srcStart through untouched", () => {
    expect(scaleWordsIntoWindow(words(), 2, 3.5, 0, 1).map((w) => [w.text, w.srcStart])).toEqual([
      ["one", 12],
      ["two", 13],
    ]);
  });
});

describe("captionLineTiming schema", () => {
  it("defaults to {} so an empty doc parses", () => {
    expect(OverrideDocSchema.parse({}).captionLineTiming).toEqual({});
  });

  it("a pre-existing doc WITHOUT the field still parses", () => {
    const doc = OverrideDocSchema.parse({
      captions: { w500: { text: "escape", was: "scape" } },
    });
    expect(doc.captionLineTiming).toEqual({});
    expect(doc.captions.w500).toEqual({ text: "escape", was: "scape" });
  });

  it("a doc carrying the REMOVED captionWordTiming field still parses, and it is stripped", () => {
    // The per-word field never had an effect (it was provably inert against a
    // packed stream — `captionLineTiming`'s docstring), so zod dropping it is
    // the whole migration: nothing to re-key, nothing to preserve.
    const doc = OverrideDocSchema.parse({
      captionWordTiming: { w10000: { lead: -0.2, tail: 0.3 } },
      captions: { w500: { text: "escape", was: "scape" } },
    });
    expect("captionWordTiming" in doc).toBe(false);
    expect(doc.captionLineTiming).toEqual({});
    expect(doc.captions.w500).toEqual({ text: "escape", was: "scape" });
  });

  it("round-trips entries", () => {
    const doc = OverrideDocSchema.parse({
      captionLineTiming: { w10000: { lead: -0.2, tail: 0.3 } },
    });
    expect(doc.captionLineTiming).toEqual({ w10000: { lead: -0.2, tail: 0.3 } });
    // A JSON.parse(JSON.stringify(...)) round trip is what overrides.json is.
    expect(OverrideDocSchema.parse(JSON.parse(JSON.stringify(doc))).captionLineTiming).toEqual({
      w10000: { lead: -0.2, tail: 0.3 },
    });
  });

  it("rejects a delta outside ±30s — parsed, never coerced", () => {
    expect(() =>
      OverrideDocSchema.parse({ captionLineTiming: { w10000: { lead: 31, tail: 0 } } }),
    ).toThrow();
  });
});

describe("applyCaptionLayers — line timing is the LAST layer", () => {
  /**
   * None of these docs hold a `captionLineWindows` entry, so the window layer
   * the composer runs last is inert — this map exists only because it takes
   * one. A single kept span over the whole source also makes its src→output
   * conversion a plain identity, so nothing here reads differently than it did
   * before the layer existed (`applyCaptionLineWindows` is pinned on its own,
   * over a map with a cut in it, in caption-line-windows.test.ts).
   */
  const noWindows = new TimeMap([{ srcIn: 0, srcOut: 3600, kind: "keep" }]);

  it("re-times the POST-hide window: a hide moved it, and the nudge moves it again", () => {
    const lines: CaptionLine[] = [
      {
        start: 0,
        end: 2,
        words: [
          { text: "one", start: 0, end: 1, srcStart: 10 },
          { text: "two", start: 1, end: 2, srcStart: 11 },
        ],
      },
      {
        start: 2,
        end: 4,
        words: [{ text: "three", start: 2, end: 4, srcStart: 12 }],
      },
    ];
    const doc = OverrideDocSchema.parse({
      // Hiding the LAST word re-bases line 1's end onto "one" (1.0) —
      // `applyCaptionWordHides`' own rule.
      captionWordsHidden: { w11000: { was: "two" } },
      captionLineTiming: { w12000: { lead: -0.5, tail: 0 } },
    });
    const { lines: out, dropped } = applyCaptionLayers(lines, doc, noWindows);
    expect(out[0]!.words.map((w) => w.text)).toEqual(["one"]);
    // The hide left line 1 ending at 1.0 against line 2's start of 2.0 — a
    // GAP — so the nudge moves line 2's start into it and NOTHING else. That
    // the nudge starts from 2.0 (not the pre-hide window) is the proof the
    // layer ran last, on the post-hide lines; that line 1 keeps its re-based
    // end of 1.0 is the proof the two edges are separate numbers (the shared
    // seam array stretched this untouched caption to 1.5).
    expect(out[1]!.start).toBeCloseTo(1.5, 10);
    expect(out[1]!.end).toBe(4);
    expect(out[0]!.start).toBe(0);
    expect(out[0]!.end).toBe(1);
    expect(dropped).toEqual([]);
  });

  it("a nudge on a line the hides EMPTIED reports found: null, tagged layer: timing", () => {
    const lines: CaptionLine[] = [
      { start: 0, end: 1, words: [{ text: "one", start: 0, end: 1, srcStart: 10 }] },
      { start: 1, end: 2, words: [{ text: "two", start: 1, end: 2, srcStart: 11 }] },
    ];
    const doc = OverrideDocSchema.parse({
      captionWordsHidden: { w11000: { was: "two" } },
      captionLineTiming: { w11000: { lead: 0.1, tail: 0 } },
    });
    const { dropped } = applyCaptionLayers(lines, doc, noWindows);
    expect(dropped).toEqual([{ key: "w11000", expected: "", found: null, layer: "timing" }]);
  });
});
