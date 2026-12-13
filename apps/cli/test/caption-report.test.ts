import { describe, expect, it } from "vite-plus/test";
import { OverrideDocSchema, TimeMap, type CaptionLine, type OverrideDoc } from "@ossclip/core";
import { reconcileCaptionEdits } from "../src/caption-report";

/**
 * Every `reconcileCaptionEdits` case in this file reasons about the TEXT
 * layers, not the clock. One kept span over the whole source makes the pass's
 * `map` an identity (`toOutputClamped(t) === t`), so the window layer
 * (`applyCaptionLineWindows`, which is the only thing the map is there for) is
 * a no-op and these cases read exactly as they did before it existed — the
 * window layer's own behaviour is pinned in core, over a map with a cut in it,
 * where it can actually say something.
 */
const IDENTITY_MAP = new TimeMap([{ srcIn: 0, srcOut: 3600, kind: "keep" }]);
const reconcile = (d: OverrideDoc, ls: readonly CaptionLine[]) =>
  reconcileCaptionEdits(d, ls, IDENTITY_MAP);

describe("reconcileCaptionEdits — produce's caption pass (§137 Task 6, Critical 1)", () => {
  const lines = (...ws: Array<[string, number]>): CaptionLine[] => [
    {
      words: ws.map(([text, srcStart], i) => ({ text, start: i, end: i + 1, srcStart })),
      start: 0,
      end: ws.length,
    },
  ];
  const doc = (captions: Record<string, { text: string; was: string }>) =>
    OverrideDocSchema.parse({ captions });

  it("APPLIES a pre-§137 positional edit — the render used to ship without it", () => {
    // The field case this fix exists for: the editor repairs the doc in
    // memory, `edits.load` leaves it clean, and a Render that saves nothing
    // hands produce the untouched legacy doc. Migrate-then-apply is what puts
    // the retype in the video.
    const out = reconcile(
      doc({ "1": { text: "Zsh,", was: "edge," } }),
      lines(["status", 5], ["edge,", 6]),
    );
    expect(out.lines[0]!.words.map((w) => w.text)).toEqual(["status", "Zsh,"]);
    expect(out.doc.captions).toEqual({ w6000: { text: "Zsh,", was: "edge," } });
    expect(out.reanchored).toBe(true);
    expect(out.log.join("\n")).toContain("re-anchored");
  });

  it("reports an edit it could not re-anchor, KEEPS it, and does not earn the write", () => {
    // Final review, Criticals 1 and 2 in one case. This used to return an
    // EMPTY caption map with `keysChanged: true`: pure destruction, on a run
    // that repaired nothing — every retype gone from the user's file and the
    // `.bak` (their last pre-cut copy) spent to record it.
    const before = doc({ "0": { text: "Zsh", was: "gone" } });
    const out = reconcile(before, lines(["status", 5]));
    expect(out.doc.captions).toEqual({ "0": { text: "Zsh", was: "gone" } });
    expect(out.reanchored).toBe(false);
    expect(out.log.join("\n")).toContain('"gone"');
    // Never the old misdiagnosis: the doc's key was a POSITION, so nothing was
    // "cut" out from under a source anchor.
    expect(out.log.join("\n")).not.toContain("the cut removed the word");
    // And no "0 caption edit(s) re-anchored" over the top of the explanation:
    // nothing was moved.
    expect(out.log.join("\n")).not.toContain("re-anchored from word positions");
    // One report per edit, not two. The unplaceable edit is deliberately kept
    // OUT of the apply pass (it addresses no word), so `applyCaptionEdits`
    // cannot report it a second time under a different, wronger sentence.
    expect(out.log.filter((l) => l.includes('"gone"'))).toHaveLength(1);
  });

  it("a MIXED doc keeps the source-keyed edit, retires the legacy one, and does NOT earn the write", () => {
    // Important 3 reaching produce: a project edited before AND after this
    // change holds both key spaces over one word. The newer edit is the one
    // that renders and the legacy one is retired by name — but nothing MOVED,
    // so neither the count line nor the write-back fires. The gate is "did
    // anything re-anchor", not "did the doc change" (final review, Critical
    // 2): a retirement costs nothing to leave on disk for another run, and an
    // unnecessary write is one more overwrite of a single-generation `.bak`.
    const out = reconcile(
      doc({ "0": { text: "Zsh,", was: "edge," }, w6000: { text: "Fish,", was: "edge," } }),
      lines(["edge,", 6]),
    );
    expect(out.doc.captions).toEqual({ w6000: { text: "Fish,", was: "edge," } });
    expect(out.lines[0]!.words.map((w) => w.text)).toEqual(["Fish,"]);
    expect(out.reanchored).toBe(false);
    expect(out.log.join("\n")).not.toContain("re-anchored from word positions");
    expect(out.log.join("\n")).toContain("a newer edit already covers that word");
  });
});

describe("reconcileCaptionEdits — the caption word-hide layer (§59b, revisited 2026-08-18)", () => {
  const lines = (...ws: Array<[string, number]>): CaptionLine[] => [
    {
      words: ws.map(([text, srcStart], i) => ({ text, start: i, end: i + 1, srcStart })),
      start: 0,
      end: ws.length,
    },
  ];

  it("applies hides AFTER retypes — a hide whose `was` is the post-retype text lands", () => {
    // The layering contract (`applyCaptionLayers`): the user retyped "edge,"
    // to "Zsh," and THEN hid the word they saw, so the hide's `was` is the
    // live text. Hides running first would stale it against the base.
    const before = OverrideDocSchema.parse({
      captions: { w6000: { text: "Zsh,", was: "edge," } },
      captionWordsHidden: { w6000: { was: "Zsh," } },
    });
    const out = reconcile(before, lines(["status", 5], ["edge,", 6]));
    expect(out.lines[0]!.words.map((w) => w.text)).toEqual(["status"]);
    expect(out.log.join("\n")).not.toContain("hidden word");
  });
});

describe("reconcileCaptionEdits — the caption RANGE-edit layer (2026-08-18)", () => {
  const lines = (...ws: Array<[string, number]>): CaptionLine[] => [
    {
      words: ws.map(([text, srcStart], i) => ({ text, start: i, end: i + 1, srcStart })),
      start: 0,
      end: ws.length,
    },
  ];

  it("applies range rewrites AFTER retypes — a run whose `was` is the post-retype text lands", () => {
    // The layering contract (`applyCaptionLayers`): the user retyped "edge,"
    // to "Zsh," and then rewrote the run they SAW, so the run's `was` holds
    // the live text. Ranges running first would stale it against the base.
    const before = OverrideDocSchema.parse({
      captions: { w6000: { text: "Zsh,", was: "edge," } },
      captionRangeEdits: [
        { fromKey: "w5000", toKey: "w6000", text: "rewritten run", was: "status Zsh," },
      ],
    });
    const out = reconcile(before, lines(["status", 5], ["edge,", 6]));
    expect(out.lines[0]!.words.map((w) => w.text)).toEqual(["rewritten", "run"]);
    expect(out.log.join("\n")).not.toContain("range edit");
  });
});
