import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATCH_PAD_FRAC,
  DEFAULT_SECRET_PATTERNS,
  MIN_REDACTION_RECT_SIZE,
  OverrideDocSchema,
  RedactionRectSchema,
  RedactionSchema,
  RedactionStyleSchema,
  TimeMap,
  coalesceKeyframeRedactions,
  clampRedactionRect,
  matchSecretTokens,
  mergeAdjacentRects,
  mergeDetectionFrames,
  mergeRedactions,
  resolveRedactions,
  type OcrWord,
} from "../src/browser";
import { remapOverridesThroughRecut } from "../src/recut";
import { ProductionSchema } from "../src/schema";

describe("redaction schemas", () => {
  it("validates RedactionStyleSchema without coercion", () => {
    expect(RedactionStyleSchema.parse("blur")).toBe("blur");
    expect(RedactionStyleSchema.parse("pixelate")).toBe("pixelate");
    expect(RedactionStyleSchema.parse("solid")).toBe("solid");
    expect(() => RedactionStyleSchema.parse("blurr")).toThrow();
    expect(() => RedactionStyleSchema.parse(123)).toThrow();
  });

  it("validates RedactionRectSchema bounds, finiteness, and minimum 0.005 size", () => {
    const valid = RedactionRectSchema.parse({ x: 0.1, y: 0.2, w: 0.3, h: 0.02 });
    expect(valid).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.02 });

    expect(() =>
      RedactionRectSchema.parse({ x: 0.1, y: 0.2, w: 0.0049, h: 0.02 }),
    ).toThrow();
    expect(() =>
      RedactionRectSchema.parse({ x: 0.1, y: 0.2, w: 0.1, h: 0.004 }),
    ).toThrow();
    expect(() =>
      RedactionRectSchema.parse({ x: -0.01, y: 0.2, w: 0.1, h: 0.02 }),
    ).toThrow();
    expect(() =>
      RedactionRectSchema.parse({ x: 0.1, y: 1.01, w: 0.1, h: 0.02 }),
    ).toThrow();
    expect(() =>
      RedactionRectSchema.parse({ x: Number.NaN, y: 0.2, w: 0.1, h: 0.02 }),
    ).toThrow();
    expect(() =>
      RedactionRectSchema.parse({ x: 0.1, y: 0.2, w: Number.POSITIVE_INFINITY, h: 0.02 }),
    ).toThrow();
  });

  it("validates RedactionSchema defaults and srcEnd > srcStart ordering", () => {
    const parsed = RedactionSchema.parse({
      id: "r1",
      srcStart: 1.5,
      srcEnd: 4.0,
      rect: { x: 0.2, y: 0.3, w: 0.15, h: 0.03 },
    });
    expect(parsed.style).toBe("blur");
    expect(parsed.label).toBeUndefined();
    expect(parsed.source).toBeUndefined();

    expect(() =>
      RedactionSchema.parse({
        id: "r2",
        srcStart: 3,
        srcEnd: 3,
        rect: { x: 0.2, y: 0.3, w: 0.15, h: 0.03 },
      }),
    ).toThrow();
    expect(() =>
      RedactionSchema.parse({
        id: "r3",
        srcStart: 4,
        srcEnd: 2,
        rect: { x: 0.2, y: 0.3, w: 0.15, h: 0.03 },
      }),
    ).toThrow();
    expect(() =>
      RedactionSchema.parse({
        id: "r4",
        srcStart: -1,
        srcEnd: 2,
        rect: { x: 0.2, y: 0.3, w: 0.15, h: 0.03 },
      }),
    ).toThrow();
  });

  it("integrates into OverrideDocSchema and survives remapOverridesThroughRecut untouched", () => {
    const empty = OverrideDocSchema.parse({});
    expect(empty.redactions).toEqual([]);

    const redaction = RedactionSchema.parse({
      id: "manual-1",
      srcStart: 2,
      srcEnd: 6,
      rect: { x: 0.1, y: 0.2, w: 0.25, h: 0.04 },
      style: "solid",
      source: "manual",
    });
    const doc = OverrideDocSchema.parse({ redactions: [redaction] });

    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = new TimeMap([
      { srcIn: 0, srcOut: 3, kind: "keep" },
      { srcIn: 3, srcOut: 4, kind: "remove" },
      { srcIn: 4, srcOut: 10, kind: "keep" },
    ]);
    const remapped = remapOverridesThroughRecut(doc, oldMap, newMap);
    expect(remapped.doc.redactions).toEqual([redaction]);
  });

  it("keeps ProductionSchema absent-means-none for pre-existing JSON", () => {
    const base = ProductionSchema.parse({
      version: 1,
      source: {
        path: "clip.mp4",
        probe: { duration: 10, width: 1920, height: 1080, fps: 30, hasAudio: true },
      },
      cleanup: "standard",
      render: {},
    });
    expect("redactions" in base && base.redactions !== undefined).toBe(false);

    const withRedactions = ProductionSchema.parse({
      version: 1,
      source: {
        path: "clip.mp4",
        probe: { duration: 10, width: 1920, height: 1080, fps: 30, hasAudio: true },
      },
      cleanup: "standard",
      redactions: [
        {
          id: "auto-0",
          srcStart: 1,
          srcEnd: 3,
          rect: { x: 0.2, y: 0.4, w: 0.2, h: 0.03 },
          source: "auto",
        },
      ],
      render: {},
    });
    expect(withRedactions.redactions).toHaveLength(1);
    expect(withRedactions.redactions![0]!.style).toBe("blur");
  });
});

describe("resolveRedactions", () => {
  it("projects source spans through TimeMap, splitting across cuts and dropping fully-cut spans", () => {
    const map = new TimeMap([
      { srcIn: 0, srcOut: 2, kind: "remove" },
      { srcIn: 2, srcOut: 5, kind: "keep" }, // out: 0..3
      { srcIn: 5, srcOut: 7, kind: "remove" },
      { srcIn: 7, srcOut: 12, kind: "keep" }, // out: 3..8
    ]);

    const resolved = resolveRedactions(
      [
        // Fully inside first removed region -> dropped
        {
          id: "cut-away",
          srcStart: 0.2,
          srcEnd: 1.8,
          rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
          style: "blur",
        },
        // Starts in removed [0..2], ends inside first kept span [2..5] -> clipped to [0, 1.5]
        {
          id: "clipped-head",
          srcStart: 1,
          srcEnd: 3.5,
          rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.05 },
          style: "pixelate",
        },
        // Spans the [5..7] cut -> splits into [2, 3] and [3, 5]
        {
          id: "split-span",
          srcStart: 4,
          srcEnd: 9,
          rect: { x: 0.3, y: 0.3, w: 0.2, h: 0.05 },
          style: "solid",
        },
        // Unparsed input without style -> picks up defaultStyle
        {
          id: "uses-default",
          srcStart: 10,
          srcEnd: 11,
          rect: { x: 0.4, y: 0.4, w: 0.1, h: 0.03 },
        },
      ],
      map,
      "pixelate",
    );

    expect(resolved).toEqual([
      {
        id: "clipped-head",
        outStart: 0,
        outEnd: 1.5,
        rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.05 },
        style: "pixelate",
      },
      {
        id: "split-span",
        outStart: 2,
        outEnd: 3,
        rect: { x: 0.3, y: 0.3, w: 0.2, h: 0.05 },
        style: "solid",
      },
      {
        id: "split-span",
        outStart: 3,
        outEnd: 5,
        rect: { x: 0.3, y: 0.3, w: 0.2, h: 0.05 },
        style: "solid",
      },
      {
        id: "uses-default",
        outStart: 6,
        outEnd: 7,
        rect: { x: 0.4, y: 0.4, w: 0.1, h: 0.03 },
        style: "pixelate",
      },
    ]);
  });

  it("returns empty array when TimeMap has no kept spans", () => {
    const emptyMap = new TimeMap([{ srcIn: 0, srcOut: 5, kind: "remove" }]);
    expect(
      resolveRedactions(
        [
          {
            id: "r1",
            srcStart: 1,
            srcEnd: 2,
            rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
            style: "blur",
          },
        ],
        emptyMap,
      ),
    ).toEqual([]);
  });
});

describe("DEFAULT_SECRET_PATTERNS & matchSecretTokens", () => {
  it("matches all default provider key formats without false-positing on normal prose", () => {
    const samples = [
      "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456",
      "AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGt6ZI",
      "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
      "github_pat_11ABCDEFG_1234567890abcdefghijkl",
      "AKIAIOSFODNN7EXAMPLE",
      "xoxb-1234567890-1234567890123-abcdefghij",
      ["sk", "live", "51AbCdEfGhIjKlMnOpQrStUvWx"].join("_"),
      ["rk", "live", "51AbCdEfGhIjKlMnOpQrStUvWx"].join("_"),
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig12345",
    ];
    for (const token of samples) {
      const hits = matchSecretTokens([{ text: token, x: 0.1, y: 0.2, w: 0.4, h: 0.02 }]);
      expect(hits, `expected ${token} to match`).toHaveLength(1);
      expect(() => RedactionRectSchema.parse(hits[0])).not.toThrow();
    }

    const benign: OcrWord[] = [
      { text: "NODE_ENV=production", x: 0.1, y: 0.1, w: 0.2, h: 0.02 },
      { text: "PORT=3000", x: 0.1, y: 0.15, w: 0.1, h: 0.02 },
      { text: "TOKEN_TTL=3600", x: 0.1, y: 0.2, w: 0.15, h: 0.02 },
      { text: "Hello", x: 0.1, y: 0.3, w: 0.05, h: 0.02 },
      { text: "world", x: 0.16, y: 0.3, w: 0.05, h: 0.02 },
    ];
    expect(matchSecretTokens(benign)).toEqual([]);
  });

  it("targets only VALUE in KEY=VALUE (both single-token and multi-token lines) and Bearer <token>", () => {
    // Single-token KEY=VALUE -> slice horizontally to target only VALUE
    const singleToken = matchSecretTokens(
      [{ text: "API_KEY=secretvalue123", x: 0.1, y: 0.2, w: 0.22, h: 0.02 }],
      { padFrac: 0 },
    );
    expect(singleToken).toHaveLength(1);
    const valStartFrac = "API_KEY=".length / "API_KEY=secretvalue123".length;
    expect(singleToken[0]!.x).toBeCloseTo(0.1 + 0.22 * valStartFrac, 5);
    expect(singleToken[0]!.w).toBeCloseTo(0.22 * (1 - valStartFrac), 5);

    // Multi-token KEY = VALUE -> target only the VALUE word
    const multiToken = matchSecretTokens(
      [
        { text: "DB_PASSWORD", x: 0.1, y: 0.3, w: 0.1, h: 0.02 },
        { text: "=", x: 0.205, y: 0.3, w: 0.01, h: 0.02 },
        { text: "hunter2secure", x: 0.22, y: 0.3, w: 0.12, h: 0.02 },
      ],
      { padFrac: 0 },
    );
    expect(multiToken).toEqual([{ x: 0.22, y: 0.3, w: 0.12, h: 0.02 }]);

    // Bearer <token> -> target only the token word
    const bearer = matchSecretTokens(
      [
        { text: "Authorization:", x: 0.1, y: 0.4, w: 0.1, h: 0.02 },
        { text: "Bearer", x: 0.21, y: 0.4, w: 0.05, h: 0.02 },
        { text: "my_live_bearer_token_987", x: 0.27, y: 0.4, w: 0.2, h: 0.02 },
      ],
      { padFrac: 0 },
    );
    expect(bearer).toEqual([{ x: 0.27, y: 0.4, w: 0.2, h: 0.02 }]);
  });

  it("supports custom texts and patterns and respects minimum rect size", () => {
    const words: OcrWord[] = [
      { text: "company-secret-42", x: 0.5, y: 0.5, w: 0.002, h: 0.002 },
      { text: "CORP_991122", x: 0.2, y: 0.6, w: 0.1, h: 0.02 },
    ];
    const rects = matchSecretTokens(words, {
      texts: ["company-secret-42"],
      patterns: [/CORP_\d+/],
      padFrac: 0,
    });
    expect(rects).toHaveLength(2);
    for (const r of rects) {
      expect(r.w).toBeGreaterThanOrEqual(MIN_REDACTION_RECT_SIZE);
      expect(r.h).toBeGreaterThanOrEqual(MIN_REDACTION_RECT_SIZE);
      expect(() => RedactionRectSchema.parse(r)).not.toThrow();
    }
  });

  it("deduplicates overlapping matches when KEY=VALUE also matches sk-...", () => {
    const rects = matchSecretTokens([
      {
        text: "OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz1234",
        x: 0.1,
        y: 0.2,
        w: 0.5,
        h: 0.02,
      },
    ]);
    expect(rects).toHaveLength(1);
  });

  it("keeps shared DEFAULT_SECRET_PATTERNS stateless across repeated calls", () => {
    for (const re of DEFAULT_SECRET_PATTERNS) {
      expect(re.global).toBe(false);
    }
    const word: OcrWord = { text: "AKIAIOSFODNN7EXAMPLE", x: 0.1, y: 0.1, w: 0.2, h: 0.02 };
    expect(matchSecretTokens([word])).toHaveLength(1);
    expect(matchSecretTokens([word])).toHaveLength(1);
  });

  it("detects standalone high-entropy random tokens while ignoring URLs, code identifiers, and UUIDs", () => {
    const rects = matchSecretTokens([
      { text: "https://openreplay.com/tools/token-generator/", x: 0.1, y: 0.05, w: 0.4, h: 0.02, lineId: 1 },
      { text: "(crypto.getRandomValues),", x: 0.1, y: 0.1, w: 0.2, h: 0.02, lineId: 2 },
      { text: "550e8400-e29b-41d4-a716-446655440000", x: 0.1, y: 0.15, w: 0.3, h: 0.02, lineId: 3 },
      { text: "MyLongComponentV2Handler", x: 0.1, y: 0.2, w: 0.25, h: 0.02, lineId: 4 },
      { text: "zdG9zHuUbd27EeV20UImrOPkIQRXKNCzQ", x: 0.35, y: 0.47, w: 0.27, h: 0.02, lineId: 5 },
      { text: "Tuz3wg0zdFNJZ@aqtcYngHO6rxyHbmMG", x: 0.35, y: 0.52, w: 0.27, h: 0.02, lineId: 6 },
      { text: "a3f9c2e1b8047d6e91f02a3b4c5d6e7f", x: 0.35, y: 0.57, w: 0.27, h: 0.02, lineId: 7 },
    ]);
    expect(rects).toHaveLength(3);
    expect(rects[0]!.y).toBeCloseTo(0.47 - DEFAULT_MATCH_PAD_FRAC, 5);
    expect(rects[1]!.y).toBeCloseTo(0.52 - DEFAULT_MATCH_PAD_FRAC, 5);
    expect(rects[2]!.y).toBeCloseTo(0.57 - DEFAULT_MATCH_PAD_FRAC, 5);

    // includeDefaults: false disables high-entropy matching too
    expect(
      matchSecretTokens(
        [{ text: "zdG9zHuUbd27EeV20UImrOPkIQRXKNCzQ", x: 0.35, y: 0.47, w: 0.27, h: 0.02 }],
        { includeDefaults: false },
      ),
    ).toHaveLength(0);
  });
});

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
      { text: "https://notion.so/?partnerKey=STARTUP4110P44332", x: 0.1, y: 0.1, w: 0.5, h: 0.02, lineId: 1 },
      { text: "Password:", x: 0.1, y: 0.2, w: 0.08, h: 0.02, lineId: 2 },
      { text: "_4#wG3]wLnHa\"Y)", x: 0.19, y: 0.2, w: 0.14, h: 0.02, lineId: 2 },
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
    expect(rects[4]!.x + rects[4]!.w).toBeGreaterThan(0.30);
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

describe("browser safety of redactions contract", () => {
  it("redactions.ts imports no node built-ins or tesseract.js", () => {
    const srcPath = join(
      fileURLToPath(new URL("..", import.meta.url)),
      "src",
      "redactions.ts",
    );
    const src = readFileSync(srcPath, "utf8");
    expect(src).not.toMatch(/from\s+["']node:/);
    expect(src).not.toMatch(/from\s+["']tesseract\.js["']/);
    expect(src).not.toMatch(/import\(\s*["']tesseract\.js["']\s*\)/);
  });
});

describe("clampRedactionRect & mergeRedactions", () => {
  it("clamps coordinates and enforces MIN_REDACTION_RECT_SIZE", () => {
    expect(clampRedactionRect({ x: -0.2, y: 0.99, w: 0.001, h: 0.5 })).toEqual({
      x: 0,
      y: 0.5,
      w: MIN_REDACTION_RECT_SIZE,
      h: 0.5,
    });
    expect(clampRedactionRect({ x: 0.9, y: 0.2, w: 0.3, h: 0.2 })).toEqual({
      x: 0.7,
      y: 0.2,
      w: 0.3,
      h: 0.2,
    });
  });

  it("merges auto and manual redactions while honoring hiddenRedactions", () => {
    const auto = [
      RedactionSchema.parse({
        id: "auto-0",
        srcStart: 1,
        srcEnd: 3,
        rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
        source: "auto",
      }),
      RedactionSchema.parse({
        id: "auto-1",
        srcStart: 4,
        srcEnd: 6,
        rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.05 },
        source: "auto",
      }),
    ];
    const manual = [
      RedactionSchema.parse({
        id: "auto-0",
        srcStart: 1,
        srcEnd: 3,
        rect: { x: 0.15, y: 0.15, w: 0.25, h: 0.05 },
        style: "solid",
        source: "manual",
      }),
      RedactionSchema.parse({
        id: "blur-1",
        srcStart: 7,
        srcEnd: 9,
        rect: { x: 0.3, y: 0.4, w: 0.3, h: 0.1 },
        style: "pixelate",
        source: "manual",
      }),
    ];
    const merged = mergeRedactions(auto, manual, ["auto-1"]);
    expect(merged.map((r) => r.id)).toEqual(["auto-0", "blur-1"]);
    expect(merged[0]!.style).toBe("solid");
  });

  it("preserves hiddenRedactions through OverrideDocSchema and remapOverridesThroughRecut", () => {
    const base = OverrideDocSchema.parse({});
    expect("hiddenRedactions" in base && base.hiddenRedactions !== undefined).toBe(false);

    const withHidden = OverrideDocSchema.parse({ hiddenRedactions: ["auto-0"] });
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = new TimeMap([
      { srcIn: 0, srcOut: 3, kind: "keep" },
      { srcIn: 3, srcOut: 4, kind: "remove" },
      { srcIn: 4, srcOut: 10, kind: "keep" },
    ]);
    const remapped = remapOverridesThroughRecut(withHidden, oldMap, newMap);
    expect(remapped.doc.hiddenRedactions).toEqual(["auto-0"]);
  });
});
