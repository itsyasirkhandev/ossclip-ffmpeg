import { describe, expect, it } from "vitest";
import {
  backfillSrcStart,
  buildCaptionLines,
  captionsNeedNastaliq,
  enforceLineDwell,
  lineDirection,
  MAX_CAPTION_WORD_LEAD_SEC,
  MIN_CAPTION_LINE_DWELL_SEC,
  type CaptionLine,
} from "../src/captions";
import { TimeMap, type KeptSpan } from "../src/timemap";
import type { Segment, Transcript } from "../src/schema";

describe("buildCaptionLines", () => {
  const identity = (duration: number): TimeMap =>
    new TimeMap([{ srcIn: 0, srcOut: duration, kind: "keep" } satisfies Segment]);

  it("groups words into lines of at most maxWords", () => {
    const transcript: Transcript = {
      language: "en",
      words: Array.from({ length: 7 }, (_, i) => ({
        text: `w${i}`,
        start: i * 0.3,
        end: i * 0.3 + 0.25,
      })),
    };
    const lines = buildCaptionLines(transcript, identity(3), { maxWordsPerLine: 3 });
    expect(lines.map((l) => l.words.length)).toEqual([3, 3, 1]);
  });

  it("starts a new line after a long speech gap", () => {
    const transcript: Transcript = {
      language: "en",
      words: [
        { text: "a", start: 0, end: 0.2 },
        { text: "b", start: 1.5, end: 1.7 },
      ],
    };
    const lines = buildCaptionLines(transcript, identity(2));
    expect(lines).toHaveLength(2);
  });

  it("drops words that were cut and re-times survivors into output time", () => {
    const cutlist: Segment[] = [
      { srcIn: 0, srcOut: 1, kind: "keep" },
      { srcIn: 1, srcOut: 3, kind: "remove", reason: "filler" },
      { srcIn: 3, srcOut: 4, kind: "keep" },
    ];
    const map = new TimeMap(cutlist);
    const transcript: Transcript = {
      language: "en",
      words: [
        { text: "kept", start: 0.2, end: 0.8 },
        { text: "um", start: 1.5, end: 2.5 },
        { text: "also", start: 3.2, end: 3.8 },
      ],
    };
    const lines = buildCaptionLines(transcript, map);
    const texts = lines.flatMap((l) => l.words.map((w) => w.text));
    expect(texts).toEqual(["kept", "also"]);
    const also = lines.flatMap((l) => l.words).find((w) => w.text === "also")!;
    expect(also.start).toBeCloseTo(1.2, 6);
  });

  it("splits lines at scene boundaries and clamps holds to them (FINDINGS §6b)", () => {
    const transcript: Transcript = {
      language: "en",
      words: [
        { text: "before", start: 0.0, end: 0.4 },
        { text: "after", start: 0.6, end: 1.0 },
      ],
    };
    const lines = buildCaptionLines(transcript, identity(3), { breakpoints: [0.5] });
    expect(lines).toHaveLength(2);
    expect(lines[0]!.end).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(lines[1]!.start).toBeCloseTo(0.6, 6);
  });

  it("6-word landscape packing still flushes at graphic-cue boundaries (2026-08-16 v2 review)", () => {
    const transcript: Transcript = {
      language: "en",
      words: Array.from({ length: 6 }, (_, i) => ({
        text: `w${i}`,
        start: i * 0.3,
        end: i * 0.3 + 0.15,
      })),
    };
    const opts = { maxWordsPerLine: 6, maxLineDuration: 2.4 };
    expect(buildCaptionLines(transcript, identity(3), opts)).toHaveLength(1);
    const lines = buildCaptionLines(transcript, identity(3), { ...opts, breakpoints: [0.8] });
    expect(lines.map((l) => l.words.length)).toEqual([3, 3]);
    expect(lines[0]!.end).toBeLessThanOrEqual(0.8 + 1e-9);
  });

  describe("MAX_CAPTION_WORD_LEAD_SEC — §18 stamp-stretch clamp (field case 2026-08-17)", () => {
    const incident: Transcript = {
      language: "en",
      words: [
        { text: "before,", start: 99.5, end: 100 },
        { text: "Okay,", start: 100, end: 121.5 },
      ],
    };

    it("clamps the display start toward the end stamp, and the packer breaks the line at the clamped gap", () => {
      const lines = buildCaptionLines(incident, identity(122));
      expect(lines).toHaveLength(2);
      const okay = lines[1]!;
      expect(okay.start).toBeCloseTo(120, 6);
      expect(lines[0]!.end).toBeCloseTo(100.35, 6);
      expect(lines[0]!.end).toBeLessThanOrEqual(100.35 + 1e-9);
      expect(okay.start).toBeGreaterThanOrEqual(120 - 1e-9);
    });

    it("karaoke word timing uses the clamped start — the highlight cannot precede its line", () => {
      const lines = buildCaptionLines(incident, identity(122));
      const okay = lines[1]!.words[0]!;
      expect(okay.start).toBeCloseTo(120, 6);
      expect(okay.start).toBeGreaterThanOrEqual(lines[1]!.start - 1e-9);
      expect(okay.srcStart).toBe(100);
    });

    it("clamps a 2.43s revived-retake smear to 1.5s ending on its true end (field case 2026-08-26)", () => {
      const transcript: Transcript = {
        language: "en",
        words: [{ text: "dedicated", start: 51.42, end: 53.85 }],
      };
      const word = buildCaptionLines(transcript, identity(60))[0]!.words[0]!;
      expect(word.end).toBeCloseTo(53.85, 6);
      expect(word.end - word.start).toBeCloseTo(1.5, 6);
      expect(word.srcStart).toBe(51.42);
    });
  });

  it("never extends a line past the next line or the output end", () => {
    const transcript: Transcript = {
      language: "en",
      words: [
        { text: "a", start: 0, end: 0.2 },
        { text: "b", start: 1.5, end: 1.9 },
      ],
    };
    const map = identity(2);
    const lines = buildCaptionLines(transcript, map);
    expect(lines[0]!.end).toBeLessThanOrEqual(lines[1]!.start + 1e-9);
    expect(lines[lines.length - 1]!.end).toBeLessThanOrEqual(map.outputDuration + 1e-9);
  });

  it("repairs the whole revived-retake shape end to end (field case 2026-08-26)", () => {
    const words = [
      { text: "dedicated", start: 10, end: 12.43 },
      ..."context could read 50 files and then gives a clean".split(" ").map((text, i) => ({
        text,
        start: 12.43 + i * 0.025,
        end: 12.43 + (i + 1) * 0.025,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        text: `n${i}`,
        start: 13.5 + i * 0.5,
        end: 13.5 + i * 0.5 + 0.4,
      })),
    ];
    const map = identity(20);
    const lines = buildCaptionLines({ language: "en", words }, map);

    for (const w of lines.flatMap((l) => l.words)) {
      expect(w.end - w.start).toBeLessThanOrEqual(MAX_CAPTION_WORD_LEAD_SEC + 1e-9);
    }
    const starved = lines.map((line, i) => {
      const cap = lines[i + 1]?.start ?? map.outputDuration;
      return line.end >= cap - 1e-9;
    });
    lines.forEach((line, i) => {
      expect(
        line.end - line.start >= MIN_CAPTION_LINE_DWELL_SEC - 1e-9 || starved[i],
      ).toBe(true);
    });
    expect(
      lines.some((l, i) => starved[i] && l.end - l.start < MIN_CAPTION_LINE_DWELL_SEC - 1e-9),
    ).toBe(true);
    expect(lines.some((l) => Math.abs(l.end - l.start - MIN_CAPTION_LINE_DWELL_SEC) < 1e-9)).toBe(
      true,
    );
    for (let i = 0; i + 1 < lines.length; i++) {
      expect(lines[i]!.end).toBeLessThanOrEqual(lines[i + 1]!.start + 1e-9);
    }
  });
});

describe("enforceLineDwell — MIN_CAPTION_LINE_DWELL_SEC (field case 2026-08-26)", () => {
  const line = (start: number, end: number, text = "w"): CaptionLine => ({
    words: [{ text, start, end, srcStart: start }],
    start,
    end,
  });

  it("never extends past the next line's start — no overlap, no reorder (§115)", () => {
    const out = enforceLineDwell([line(0, 0.06), line(0.4, 0.9)]);
    expect(out[0]!.end).toBe(0.4);
    expect(out[0]!.end).toBeLessThanOrEqual(out[1]!.start);
  });

  it("leaves a zero-gap flash run alone — the display cannot slow speech down", () => {
    const run = [line(0, 0.06), line(0.06, 0.12), line(0.12, 0.18), line(0.18, 5)];
    const out = enforceLineDwell(run);
    expect(out).toEqual(run);
    expect(out[0]).toBe(run[0]);
  });

  it("stops at the next breakpoint — readability never moves a line into the wrong layout band (§6b)", () => {
    const out = enforceLineDwell([line(0, 0.06), line(5, 5.5)], { breakpoints: [0.2] });
    expect(out[0]!.end).toBe(0.2);
  });

  it("leaves the karaoke word stamps of an extended line byte-unchanged", () => {
    const original = line(0, 0.06, "flash");
    const words = original.words;
    const out = enforceLineDwell([original, line(5, 5.5)]);
    expect(out[0]!.end).not.toBe(original.end);
    expect(out[0]!.words).toBe(words);
    expect(out[0]!.words[0]).toEqual({ text: "flash", start: 0, end: 0.06, srcStart: 0 });
  });
});

describe("CaptionWord.srcStart (§137)", () => {
  it("carries the SOURCE start, not the output start, so a re-cut cannot move it", () => {
    const map = new TimeMap([{ srcIn: 2, srcOut: 5, kind: "keep" } satisfies Segment]);
    const transcript: Transcript = {
      language: "en",
      words: [
        { text: "alpha", start: 2.5, end: 2.9 },
        { text: "beta", start: 3.5, end: 3.9 },
      ],
    };

    const words = buildCaptionLines(transcript, map).flatMap((l) => l.words);

    expect(words.map((w) => w.text)).toEqual(["alpha", "beta"]);
    expect(words[0]!.start).toBeCloseTo(0.5, 3);
    expect(words[0]!.srcStart).toBeCloseTo(2.5, 3);
    expect(words[1]!.srcStart).toBeCloseTo(3.5, 3);
  });
});

describe("backfillSrcStart (§137 — render-props.json predates the field)", () => {
  const legacyLine = (words: { text: string; start: number; end: number }[]): CaptionLine =>
    ({ start: words[0]!.start, end: words[words.length - 1]!.end, words }) as unknown as CaptionLine;

  it("recovers the source start the file's own spans imply", () => {
    const spans: KeptSpan[] = [{ srcIn: 2, srcOut: 5, outIn: 0, outOut: 3 }];
    const lines = [legacyLine([{ text: "alpha", start: 0.5, end: 0.9 }])];

    const out = backfillSrcStart(lines, spans);

    expect(out[0]!.words[0]!.srcStart).toBeCloseTo(2.5, 6);
    expect(out[0]!.words[0]!.start).toBeCloseTo(0.5, 6);
  });

  it("fills only the missing words in a MIXED line, never re-deriving a real anchor", () => {
    const spans: KeptSpan[] = [{ srcIn: 2, srcOut: 5, outIn: 0, outOut: 3 }];
    const migrated = { text: "alpha", start: 0.5, end: 0.9, srcStart: 9 };
    const lines = [
      { start: 0.5, end: 1.9, words: [migrated, { text: "beta", start: 1.5, end: 1.9 }] },
    ] as unknown as CaptionLine[];

    const out = backfillSrcStart(lines, spans);

    expect(out[0]!.words[0]!.srcStart).toBe(9);
    expect(out[0]!.words[0]).toBe(migrated);
    expect(out[0]!.words[1]!.srcStart).toBeCloseTo(3.5, 6);
  });

  it("projects a word in the SECOND kept span, not just the first", () => {
    const spans: KeptSpan[] = [
      { srcIn: 2, srcOut: 5, outIn: 0, outOut: 3 },
      { srcIn: 10, srcOut: 12, outIn: 3, outOut: 5 },
    ];
    const lines = [legacyLine([{ text: "later", start: 3.5, end: 3.9 }])];

    expect(backfillSrcStart(lines, spans)[0]!.words[0]!.srcStart).toBeCloseTo(10.5, 6);
  });
});

describe("lineDirection — first-strong-character heuristic (UAX #9 P2/P3)", () => {
  it("resolves a leading-Latin code-switched Urdu line LTR", () => {
    expect(lineDirection("Fulfillment کیا ہے")).toBe("ltr");
  });

  it("skips digits and punctuation, which are bidi-weak/neutral", () => {
    expect(lineDirection("2026 میں یہ")).toBe("rtl");
    expect(lineDirection('"یہ"')).toBe("rtl");
    expect(lineDirection("2026: a year")).toBe("ltr");
  });
});

describe("captionsNeedNastaliq — the ONE font-staging predicate (2026-08-17)", () => {
  const line = (...texts: string[]): CaptionLine => ({
    words: texts.map((text, i) => ({ text, start: i, end: i + 0.5, srcStart: i })),
    start: 0,
    end: texts.length,
  });

  it("true when ANY line lays out RTL, even one among Latin lines", () => {
    expect(captionsNeedNastaliq([line("this", "is"), line("یہ", "ایک")])).toBe(true);
  });

  it("agrees with lineDirection on the code-switched edge — a leading-Latin line is LTR", () => {
    expect(captionsNeedNastaliq([line("Fulfillment", "کیا", "ہے")])).toBe(
      lineDirection("Fulfillment کیا ہے") === "rtl",
    );
  });
});
