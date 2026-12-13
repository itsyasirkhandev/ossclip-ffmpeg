import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_MATCH_PAD_FRAC,
  RedactionSchema,
  coalesceKeyframeRedactions,
  matchSecretTokens,
  mergeAdjacentRects,
  mergeDetectionFrames,
} from "../src/browser";

describe("mergeDetectionFrames", () => {
  it("coalesces consecutive overlapping frame detections into union spans", () => {
    const merged = mergeDetectionFrames([
      { tSec: 1, rects: [{ x: 0.2, y: 0.3, w: 0.25, h: 0.03 }] },
      { tSec: 2, rects: [{ x: 0.205, y: 0.301, w: 0.25, h: 0.03 }] },
      { tSec: 3, rects: [{ x: 0.2, y: 0.299, w: 0.245, h: 0.03 }] },
    ]);
    expect(merged).toHaveLength(1);
    const r = merged[0]!;
    expect(r.srcStart).toBeCloseTo(0.5, 5);
    expect(r.srcEnd).toBeCloseTo(3.5, 5);
    expect(r.rect.x).toBeCloseTo(0.2, 5);
    expect(r.rect.x + r.rect.w).toBeCloseTo(0.455, 5);
    expect(r.source).toBe("auto");
    expect(() => RedactionSchema.parse(r)).not.toThrow();
  });

  it("splits across time gaps and separates distinct boxes", () => {
    const merged = mergeDetectionFrames(
      [
        {
          tSec: 0,
          rects: [
            { x: 0.1, y: 0.1, w: 0.2, h: 0.03 },
            { x: 0.1, y: 0.8, w: 0.2, h: 0.03 },
          ],
        },
        { tSec: 1, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }] },
        { tSec: 4, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }] },
      ],
      { gapSec: 1.5, iouThreshold: 0.3, padFrac: 0.005 },
    );

    expect(merged).toHaveLength(3);
    expect(merged[0]!.srcStart).toBe(0);
    expect(merged[0]!.srcEnd).toBeCloseTo(1.5, 5);
    expect(merged[1]!.srcStart).toBe(0);
    expect(merged[1]!.srcEnd).toBeCloseTo(0.5, 5);
    expect(merged[2]!.srcStart).toBeCloseTo(3.5, 5);
    expect(merged[2]!.srcEnd).toBeCloseTo(4.5, 5);
    // Optional padFrac expanded the box
    expect(merged[2]!.rect.x).toBeCloseTo(0.095, 5);
  });

  it("returns empty array for empty frames", () => {
    expect(mergeDetectionFrames([])).toEqual([]);
    expect(mergeDetectionFrames([{ tSec: 1, rects: [] }])).toEqual([]);
  });
});

describe("mergeAdjacentRects & coalesceKeyframeRedactions", () => {
  it("merges overlapping or nearby boxes on the same frame into one bar", () => {
    const merged = mergeAdjacentRects([
      { x: 0.2, y: 0.4, w: 0.1, h: 0.02 },
      { x: 0.305, y: 0.4, w: 0.12, h: 0.02 }, // 0.005 gap < 0.008 default
      { x: 0.6, y: 0.4, w: 0.1, h: 0.02 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]!.x).toBeCloseTo(0.2, 5);
    expect(merged[0]!.w).toBeCloseTo(0.225, 5);
    expect(merged[1]!.x).toBeCloseTo(0.6, 5);
  });

  it("holds each keyframe box until the next visual change and stops cleanly on clean frames", () => {
    const coalesced = coalesceKeyframeRedactions(
      [
        { tSec: 0, rects: [] },
        { tSec: 1.2, rects: [{ x: 0.35, y: 0.2, w: 0.28, h: 0.03 }] },
        { tSec: 1.5, rects: [{ x: 0.35, y: 0.47, w: 0.28, h: 0.03 }] },
        { tSec: 4.8, rects: [{ x: 0.35, y: 0.47, w: 0.28, h: 0.03 }] },
        { tSec: 6.57, rects: [] },
      ],
      8.0,
      { leadPadSec: 0 },
    );
    expect(coalesced).toHaveLength(2);
    expect(coalesced[0]!.srcStart).toBeCloseTo(1.2, 5);
    expect(coalesced[0]!.srcEnd).toBeCloseTo(1.5, 5);
    expect(coalesced[1]!.srcStart).toBeCloseTo(1.5, 5);
    expect(coalesced[1]!.srcEnd).toBeCloseTo(6.57, 5);
  });

  it("sweeps vertically scrolling boxes across short consecutive keyframes so intermediate frames stay covered", () => {
    const coalesced = coalesceKeyframeRedactions(
      [
        { tSec: 1.8, rects: [{ x: 0.35, y: 0.18, w: 0.28, h: 0.03 }] },
        { tSec: 1.9, rects: [{ x: 0.35, y: 0.34, w: 0.28, h: 0.03 }] },
        { tSec: 2.0, rects: [{ x: 0.35, y: 0.46, w: 0.28, h: 0.03 }] },
        { tSec: 5.0, rects: [] },
      ],
      6.0,
      { leadPadSec: 0 },
    );
    expect(coalesced).toHaveLength(3);
    // Step 1.8..1.9 sweeps y=0.18..0.37
    expect(coalesced[0]!.rect.y).toBeCloseTo(0.18, 5);
    expect(coalesced[0]!.rect.y + coalesced[0]!.rect.h).toBeCloseTo(0.37, 5);
    // Step 1.9..2.0 sweeps y=0.34..0.49
    expect(coalesced[1]!.rect.y).toBeCloseTo(0.34, 5);
    expect(coalesced[1]!.rect.y + coalesced[1]!.rect.h).toBeCloseTo(0.49, 5);
    // Static hold 2.0..5.0 stays tight at y=0.46..0.49
    expect(coalesced[2]!.rect.y).toBeCloseTo(0.46, 5);
    expect(coalesced[2]!.rect.h).toBeCloseTo(0.03, 5);
  });

  it("does not cross-pair stacked static rows in the same column during coalesceKeyframeRedactions", () => {
    const rows = [0.42, 0.52, 0.62, 0.72, 0.82].map((y) => ({ x: 0.36, y, w: 0.12, h: 0.03 }));
    const coalesced = coalesceKeyframeRedactions(
      [
        { tSec: 3.8, rects: rows },
        { tSec: 4.0, rects: rows },
        { tSec: 6.0, rects: rows },
        { tSec: 6.2, rects: [] },
      ],
      8.0,
      { leadPadSec: 0 },
    );
    expect(coalesced).toHaveLength(5);
    for (const r of coalesced) {
      expect(r.rect.h).toBeCloseTo(0.03, 5);
      expect(r.srcStart).toBeCloseTo(3.8, 5);
      expect(r.srcEnd).toBeCloseTo(6.2, 5);
    }
  });

  it("matches partnerKey= query values, passwords with quotes, and wrapped PAT continuations", () => {
    const rects = matchSecretTokens([
      {
        text: "https://notion.so/?partnerKey=STARTUP4110P44332",
        x: 0.1,
        y: 0.1,
        w: 0.5,
        h: 0.02,
        lineId: 1,
      },
      { text: "Password:", x: 0.1, y: 0.2, w: 0.08, h: 0.02, lineId: 2 },
      { text: '_4#wG3]wLnHa"Y)', x: 0.19, y: 0.2, w: 0.14, h: 0.02, lineId: 2 },
      { text: "BjiUJ7ZAKPOZhuyjGM1Q", x: 0.1, y: 0.3, w: 0.2, h: 0.02, lineId: 3 },
      // Split lineId by Tesseract on the same visual row + dropped colon
      { text: "Password", x: 0.1, y: 0.4, w: 0.07, h: 0.02, lineId: 78 },
      { text: "#wG3]wlnHa~Y)", x: 0.18, y: 0.4, w: 0.12, h: 0.02, lineId: 79 },
      // OCR space before @ inside password
      { text: "Password:", x: 0.1, y: 0.5, w: 0.08, h: 0.02, lineId: 80 },
      { text: "personal", x: 0.19, y: 0.5, w: 0.06, h: 0.02, lineId: 80 },
      { text: "@92747", x: 0.255, y: 0.5, w: 0.05, h: 0.02, lineId: 80 },
    ]);
    expect(rects).toHaveLength(5);
    // Password personal @92747 should cover both `personal` and `@92747`
    expect(rects[4]!.x + rects[4]!.w).toBeGreaterThan(0.3);
  });

  it("bridges short stationary OCR-flicker gaps across keyframes", () => {
    const box = { x: 0.5, y: 0.85, w: 0.2, h: 0.03 };
    const coalesced = coalesceKeyframeRedactions(
      [
        { tSec: 16.0, rects: [box] },
        { tSec: 17.8, rects: [] }, // tooltip briefly broke OCR for 0.7s
        { tSec: 18.5, rects: [box] },
        { tSec: 19.6, rects: [] },
      ],
      20.0,
      { leadPadSec: 0 },
    );
    expect(coalesced).toHaveLength(1);
    expect(coalesced[0]!.srcStart).toBeCloseTo(16.0, 5);
    expect(coalesced[0]!.srcEnd).toBeCloseTo(19.6, 5);
  });
});
