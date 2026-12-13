import { describe, expect, it } from "vite-plus/test";
import {
  OverrideDocSchema,
  applyCaptionEdits,
  captionAnchorOf,
  captionEditsToKeep,
  migrateCaptionKeys,
  MIGRATION_SEARCH_RADIUS,
} from "../src/overrides";
import type { CaptionLine, CaptionWord } from "../src/captions";

describe("captionsHidden (doc-global captions OFF switch)", () => {
  it("an old overrides.json parses unchanged, with no sfx slot defaulted in either", () => {
    const before = {
      theme: { accent: "#FFE14D" },
      scenes: { "scene-0": { props: { value: "1%" } } },
      captions: { w500: { text: "escape", was: "scape" } },
      splits: [{ at: 1.2, id: "1200" }],
      cuts: [{ startSec: 3, endSec: 4 }],
    };
    const doc = OverrideDocSchema.parse(before);
    expect(doc.sfx).toBeUndefined();
    expect("sfx" in doc).toBe(false);
    expect(doc.theme.accent).toBe("#FFE14D");
    expect(doc.captions).toEqual(before.captions);
    expect(doc.splits).toEqual([{ at: 1.2, src: undefined, id: "1200" }]);
    expect(doc.cuts).toEqual(before.cuts);
    expect(JSON.parse(JSON.stringify(doc))).not.toHaveProperty("sfx");
  });
});

describe("source-anchored caption keys (§137)", () => {
  const line = (...ws: Array<[string, number]>): CaptionLine => ({
    words: ws.map(([text, srcStart], i) => ({ text, start: i, end: i + 1, srcStart })),
    start: 0,
    end: ws.length,
  });

  it("applies an edit by source key, wherever the word has moved to", () => {
    const lines = [line(["status", 5.0], ["edge,", 6.0])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w6000: { text: "Zsh,", was: "edge," },
    });
    expect(out[0]!.words.map((w) => w.text)).toEqual(["status", "Zsh,"]);
    expect(dropped).toEqual([]);
  });

  it("still guards on `was` — a re-plan that changed the word drops the edit", () => {
    const lines = [line(["something-else", 6.0])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w6000: { text: "Zsh,", was: "edge," },
    });
    expect(out[0]!.words[0]!.text).toBe("something-else");
    expect(dropped).toEqual([{ key: "w6000", expected: "edge,", found: "something-else" }]);
  });

  it("migrates legacy positional keys by position when `was` still matches", () => {
    const lines = [line(["batch,", 1.7675], ["status", 5.0], ["edge,", 6.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "Bash,", was: "batch," }, "2": { text: "Zsh,", was: "edge," } },
      lines,
    );
    expect(edits).toEqual({
      w1768: { text: "Bash,", was: "batch," },
      w6000: { text: "Zsh,", was: "edge," },
    });
    expect(unresolved).toEqual([]);
  });

  it("RECOVERS a legacy key whose position drifted, by finding its `was` nearby", () => {
    const lines = [line(["status", 5.0], ["edge,", 6.0], ["power", 7.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "1": { text: "Zsh", was: "status" } },
      lines,
    );
    expect(edits).toEqual({ w5000: { text: "Zsh", was: "status" } });
    expect(unresolved).toEqual([]);
  });

  it("refuses to guess when `was` is ambiguous nearby", () => {
    const lines = [line(["the", 1.0], ["the", 2.0], ["the", 3.0], ["cat", 4.0])];
    const { edits, unresolved } = migrateCaptionKeys({ "3": { text: "a", was: "the" } }, lines);
    expect(edits).toEqual({});
    expect(unresolved).toEqual([{ key: "3", was: "the", reason: "ambiguous" }]);
  });

  it("an exact position hit WINS over an identical word nearby — it is a record, not a guess", () => {
    const lines = [line(["the", 1.0], ["the", 2.0], ["the", 3.0])];
    const { edits, unresolved } = migrateCaptionKeys({ "1": { text: "a", was: "the" } }, lines);
    expect(edits).toEqual({ w2000: { text: "a", was: "the" } });
    expect(unresolved).toEqual([]);
  });

  it("refuses BOTH edits when two of them resolve to the same word", () => {
    const lines = [
      line(["the", 1.0], ["cat", 2.0], ["sat", 3.0], ["on", 4.0], ["a", 5.0], ["mat", 6.0]),
    ];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "THE", was: "the" }, "5": { text: "A-THE", was: "the" } },
      lines,
    );
    expect(edits).toEqual({});
    expect(unresolved).toEqual([
      { key: "0", was: "the", reason: "collision" },
      { key: "5", was: "the", reason: "collision" },
    ]);
  });

  it("the SOURCE-KEYED edit wins a collision with a legacy one — this plan's own halfway state", () => {
    const lines = [line(["edge,", 6.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "Zsh,", was: "edge," }, w6000: { text: "Fish,", was: "edge," } },
      lines,
    );
    expect(edits).toEqual({ w6000: { text: "Fish,", was: "edge," } });
    expect(unresolved).toEqual([{ key: "0", was: "edge,", reason: "superseded" }]);
  });

  describe(`MIGRATION_SEARCH_RADIUS (${MIGRATION_SEARCH_RADIUS})`, () => {
    const driftLines = (n: number): CaptionLine[] => [
      line(
        ["batch,", 1],
        ...Array.from({ length: n }, (_, i): [string, number] => [`w${i}`, i + 2]),
      ),
    ];
    const migrateAtDrift = (drift: number) =>
      migrateCaptionKeys(
        { [String(drift)]: { text: "bash,", was: "batch," } },
        driftLines(drift + 1),
      );

    it("recovers an edit that drifted EXACTLY the radius", () => {
      const { edits, unresolved } = migrateAtDrift(MIGRATION_SEARCH_RADIUS);
      expect(edits).toEqual({ w1000: { text: "bash,", was: "batch," } });
      expect(unresolved).toEqual([]);
    });

    it("REPORTS one word further as out-of-range — it never says the cut removed it", () => {
      const migration = migrateAtDrift(MIGRATION_SEARCH_RADIUS + 1);
      expect(migration.edits).toEqual({});
      expect(migration.unresolved).toEqual([
        { key: String(MIGRATION_SEARCH_RADIUS + 1), was: "batch,", reason: "out-of-range" },
      ]);
      expect(
        captionEditsToKeep(
          { [String(MIGRATION_SEARCH_RADIUS + 1)]: { text: "bash,", was: "batch," } },
          migration,
        ),
      ).toEqual({
        [String(MIGRATION_SEARCH_RADIUS + 1)]: { text: "bash,", was: "batch," },
      });
    });
  });

  it("applies to AT MOST ONE word when two share a key — no fan-out", () => {
    const lines = [line(["hello", 2.4996], ["hello", 2.5004])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w2500: { text: "HI", was: "hello" },
    });
    expect(out[0]!.words.map((w) => w.text)).toEqual(["HI", "hello"]);
    expect(dropped).toEqual([
      { key: "w2500", expected: "hello", found: "hello", reason: "duplicate-anchor" },
    ]);
  });

  const legacyLine = (...ws: Array<[string, number]>): CaptionLine => ({
    words: ws.map(([text, start]) => ({ text, start, end: start + 0.5 }) as CaptionWord),
    start: 0,
    end: ws.length,
  });

  it("a word with NO srcStart carries no edit — reported, never a white screen", () => {
    const lines = [legacyLine(["hello", 0], ["world", 0.5])];
    const edits = { w0: { text: "HI", was: "hello" }, w500: { text: "YO", was: "world" } };
    expect(() => applyCaptionEdits(lines, edits)).not.toThrow();
    const { lines: out, dropped } = applyCaptionEdits(lines, edits);
    expect(out).toEqual(lines);
    expect(dropped).toEqual([
      { key: "w0", expected: "hello", found: null },
      { key: "w500", expected: "world", found: null },
    ]);
  });

  it("migrates nothing off unanchorable words — every edit comes back unresolved", () => {
    const lines = [legacyLine(["hello", 0], ["world", 0.5])];
    const call = () =>
      migrateCaptionKeys(
        { "0": { text: "HI", was: "hello" }, "1": { text: "YO", was: "world" } },
        lines,
      );
    expect(call).not.toThrow();
    const { edits, unresolved } = call();
    expect(edits).toEqual({});
    expect(unresolved).toEqual([
      { key: "0", was: "hello", reason: "unanchorable" },
      { key: "1", was: "world", reason: "unanchorable" },
    ]);
  });
});

describe("captionAnchorOf — the tolerant form callers outside core must use (§137)", () => {
  const word = (srcStart: unknown): CaptionWord =>
    ({ text: "batch,", start: 1.2, end: 1.5, srcStart }) as CaptionWord;

  it("returns null instead of throwing for every shape a pre-§137 file can hold", () => {
    expect(captionAnchorOf(undefined)).toBeNull();
    expect(captionAnchorOf(word(undefined))).toBeNull();
    expect(captionAnchorOf(word(Number.NaN))).toBeNull();
    expect(captionAnchorOf(word(Number.POSITIVE_INFINITY))).toBeNull();
  });
});

describe("captionEditsToKeep — what survives a migration (§137)", () => {
  const edit = (was: string) => ({ text: was.toUpperCase(), was });

  it("KEEPS an unresolved edit under its original key — a repair it cannot do is not a delete", () => {
    for (const reason of [
      "not-found",
      "out-of-range",
      "ambiguous",
      "unanchorable",
      "collision",
    ] as const) {
      const before = { "3": edit("batch,") };
      const m = { edits: {}, unresolved: [{ key: "3", was: "batch,", reason }] };
      expect(captionEditsToKeep(before, m)).toEqual(before);
    }
  });

  it("retires ONLY `superseded` — the one case that is not a loss", () => {
    const before = { "0": edit("edge,"), w6000: { text: "Fish,", was: "edge," } };
    const m = {
      edits: { w6000: { text: "Fish,", was: "edge," } },
      unresolved: [{ key: "0", was: "edge,", reason: "superseded" as const }],
    };
    expect(captionEditsToKeep(before, m)).toEqual({ w6000: { text: "Fish,", was: "edge," } });
  });
});
