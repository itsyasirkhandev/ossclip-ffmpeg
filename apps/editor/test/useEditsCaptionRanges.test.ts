import { describe, expect, it } from "vite-plus/test";
import { OverrideDocSchema } from "@ossclip/core/browser";
import { editReducer, initialEditState } from "../src/useEdits";

describe("patchCaptionRange — multi-word free-text rewrite (2026-08-18)", () => {
  it("scrub-on-create: removes per-word edits and hides INSIDE the interval, keeps outside, appends — ONE commit", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaption",
      srcStart: 4,
      text: "in-a",
      was: "a",
    });
    s = editReducer(s, { type: "patchCaption", srcStart: 7, text: "out-b", was: "b" });
    s = editReducer(s, {
      type: "hideCaptionWords",
      words: [
        { srcStart: 5, was: "c" },
        { srcStart: 3, was: "d" },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      // `was` is the BASE-joined run ("a c e"), NEVER the live join carrying
      // the retype ("in-a c e"): this same commit scrubs the retype at 4, so
      // the run applyCaptionRangeEdits' whole-run guard reads at apply time
      // IS the base run — a live-joined `was` would drop the rewrite forever.
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "new run",
      was: "a c e",
    });
    // Inside [w4000, w6000]: the edit at 4 and the hide at 5 are superseded
    // (they would dangle as permanent drop reports over re-minted anchors);
    // outside: the edit at 7 and the hide at 3 survive untouched.
    expect(s.doc.captions).toEqual({ w7000: { text: "out-b", was: "b" } });
    expect(s.doc.captionWordsHidden).toEqual({ w3000: { was: "d" } });
    expect(s.doc.captionRangeEdits).toEqual([
      { fromKey: "w4000", toKey: "w6000", text: "new run", was: "a c e" },
    ]);
    // ONE commit for scrub + append...
    expect(s.past).toHaveLength(depth + 1);
    // ...so one undo reverses all of it together.
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captions).toEqual({
      w4000: { text: "in-a", was: "a" },
      w7000: { text: "out-b", was: "b" },
    });
    expect(s.doc.captionWordsHidden).toEqual({ w5000: { was: "c" }, w3000: { was: "d" } });
    expect(s.doc.captionRangeEdits).toEqual([]);
  });

  /**
   * The line-timing layer joins the same scrub (2026-08-19 review). Its keys
   * are a line's FIRST word's anchor, so a rewrite covering that word
   * re-mints it: the nudge then addresses a word no line begins on, core
   * reports `found: null` forever, and the drop banner blames a cut. Nothing
   * else in the doc prunes these records.
   */
  it("scrub-on-create: removes line-timing nudges INSIDE the interval, keeps the ones outside", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [
        // Keyed to a line whose first word sits INSIDE the rewritten run…
        { srcStart: 5, lead: -0.2, tail: 0 },
        // …and one whose first word is well outside it.
        { srcStart: 9, lead: 0.1, tail: 0.1 },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "new run",
      was: "a c e",
    });
    expect(s.doc.captionLineTiming).toEqual({ w9000: { lead: 0.1, tail: 0.1 } });
    // ONE commit for the whole scrub — the nudge goes with the rewrite it
    // could no longer address, in the same undo step.
    expect(s.past).toHaveLength(depth + 1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionLineTiming).toEqual({
      w5000: { lead: -0.2, tail: 0 },
      w9000: { lead: 0.1, tail: 0.1 },
    });
  });

  it("scrub-on-create: removes line WINDOWS keyed INSIDE the interval, keeps the ones outside", () => {
    // The line-timing scrub's hazard, one layer over: a window's key is a
    // line's FIRST word's anchor, and a rewrite covering that word re-mints
    // it — the record would dangle forever, `found: null`, misdiagnosed by
    // the banner as "the cut removed the caption you placed".
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [
        // Keyed to a line whose first word sits INSIDE the rewritten run…
        { srcStart: 5, window: { srcStart: 4.8, srcEnd: 6.5 } },
        // …and one whose first word is well outside it.
        { srcStart: 9, window: { srcStart: 8.9, srcEnd: 10.2 } },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "new run",
      was: "a c e",
    });
    expect(s.doc.captionLineWindows).toEqual({ w9000: { srcStart: 8.9, srcEnd: 10.2 } });
    // ONE commit for the whole scrub — the window goes with the rewrite it
    // could no longer address, in the same undo step.
    expect(s.past).toHaveLength(depth + 1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionLineWindows).toEqual({
      w5000: { srcStart: 4.8, srcEnd: 6.5 },
      w9000: { srcStart: 8.9, srcEnd: 10.2 },
    });
  });

  it("the LINE-TIMING scrub never coerces legacy positional keys either", () => {
    // The `patchCaptionRange` legacy guard covers all three maps: a bare
    // positional key is not source-time addressable, and `Number("17")`
    // would read position 17 as 7ms — inside a low interval — deleting a
    // record this scrub cannot honestly locate.
    const loaded = editReducer(initialEditState(), {
      type: "load",
      doc: OverrideDocSchema.parse({
        captionLineTiming: { "17": { lead: 0.1, tail: 0 }, w500: { lead: 0.2, tail: 0 } },
      }),
    });
    const s = editReducer(loaded, {
      type: "patchCaptionRange",
      fromSrcStart: 0,
      toSrcStart: 0.9,
      text: "new",
      was: "a b",
    });
    expect(s.doc.captionLineTiming).toEqual({ "17": { lead: 0.1, tail: 0 } });
  });

  it("the interval scrub never coerces LEGACY positional keys — preserved for write-back", () => {
    // `migrateLoadedDoc` keeps the positional edits it could not place IN
    // the doc, under their original bare-integer keys ("0", "17"), so a save
    // round-trips them. `Number(key.slice(1))` misreads position 17 as 7ms
    // and position 0 as 0ms — both inside a low interval — so an uncorrected
    // scrub silently deleted them. Parse, never coerce: a legacy key is not
    // source-time addressable at all.
    const loaded = editReducer(initialEditState(), {
      type: "load",
      doc: OverrideDocSchema.parse({
        captions: {
          "0": { text: "legacy-zero", was: "z" },
          "17": { text: "legacy-seventeen", was: "s" },
          w500: { text: "in-interval", was: "i" },
        },
      }),
    });
    const s = editReducer(loaded, {
      type: "patchCaptionRange",
      fromSrcStart: 0,
      toSrcStart: 0.9,
      text: "new",
      was: "a b",
    });
    // The source-keyed edit inside [0, 900]ms is scrubbed; both legacy keys
    // survive verbatim even though their coerced values land in the interval.
    expect(s.doc.captions).toEqual({
      "0": { text: "legacy-zero", was: "z" },
      "17": { text: "legacy-seventeen", was: "s" },
    });
  });

  it("an OVERLAPPING existing range edit is replaced; a disjoint one is kept", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "x y",
      was: "a b c",
    });
    s = editReducer(s, {
      type: "patchCaptionRange",
      fromSrcStart: 10,
      toSrcStart: 12,
      text: "p q",
      was: "d e f",
    });
    // [5, 8] overlaps [4, 6] but not [10, 12].
    s = editReducer(s, {
      type: "patchCaptionRange",
      fromSrcStart: 5,
      toSrcStart: 8,
      text: "z",
      was: "y g h",
    });
    expect(s.doc.captionRangeEdits).toEqual([
      { fromKey: "w10000", toKey: "w12000", text: "p q", was: "d e f" },
      { fromKey: "w5000", toKey: "w8000", text: "z", was: "y g h" },
    ]);
  });

  it("a re-edit of the SAME pair keeps the base `was` — the captionEditWas rule", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "x y",
      was: "a b c",
    });
    // The re-editor sees the LIVE rewritten text ("x y") — storing it as
    // `was` would stale the whole-run guard against the base lines.
    s = editReducer(s, {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "z w q",
      was: "x y",
    });
    expect(s.doc.captionRangeEdits).toEqual([
      { fromKey: "w4000", toKey: "w6000", text: "z w q", was: "a b c" },
    ]);
  });

  it("retyping the run back to its base `was` DELETES the entry", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "x y",
      was: "a b c",
    });
    s = editReducer(s, {
      type: "patchCaptionRange",
      fromSrcStart: 4,
      toSrcStart: 6,
      text: "a b c",
      was: "x y",
    });
    expect(s.doc.captionRangeEdits).toEqual([]);
  });
});
