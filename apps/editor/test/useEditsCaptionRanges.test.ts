import { describe, expect, it } from "vitest";
import { OverrideDocSchema } from "@ossclip/core/browser";
import { editReducer, initialEditState } from "../src/useEdits";

describe("patchCaptionRange — multi-word free-text rewrite (2026-08-18)", () => {
  it("scrub-on-create: removes per-word edits and hides INSIDE the interval, keeps outside, appends — ONE commit", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "in-a", was: "a",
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
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "new run", was: "a c e",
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
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "new run", was: "a c e",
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

  it("the bulk range apply scrubs line-timing per occurrence too", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [
        { srcStart: 5, lead: -0.2, tail: 0 },
        { srcStart: 12, lead: 0.3, tail: 0 },
        { srcStart: 20, lead: 0.1, tail: 0 },
      ],
    });
    s = editReducer(s, {
      type: "patchCaptionRangeAllOccurrences",
      entries: [
        { fromSrcStart: 4, toSrcStart: 6, was: "a c e" },
        { fromSrcStart: 11, toSrcStart: 13, was: "a c e" },
      ],
      text: "new run",
    });
    // Only the nudge outside every rewritten interval survives.
    expect(s.doc.captionLineTiming).toEqual({ w20000: { lead: 0.1, tail: 0 } });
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
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "new run", was: "a c e",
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

  it("the bulk range apply scrubs line WINDOWS per occurrence too", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [
        { srcStart: 5, window: { srcStart: 4.8, srcEnd: 6.5 } },
        { srcStart: 12, window: { srcStart: 11.9, srcEnd: 13.1 } },
        { srcStart: 20, window: { srcStart: 19.5, srcEnd: 21 } },
      ],
    });
    s = editReducer(s, {
      type: "patchCaptionRangeAllOccurrences",
      entries: [
        { fromSrcStart: 4, toSrcStart: 6, was: "a c e" },
        { fromSrcStart: 11, toSrcStart: 13, was: "a c e" },
      ],
      text: "new run",
    });
    // Only the window outside every rewritten interval survives.
    expect(s.doc.captionLineWindows).toEqual({ w20000: { srcStart: 19.5, srcEnd: 21 } });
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
      type: "patchCaptionRange", fromSrcStart: 0, toSrcStart: 0.9, text: "new", was: "a b",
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
      type: "patchCaptionRange", fromSrcStart: 0, toSrcStart: 0.9, text: "new", was: "a b",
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
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "x y", was: "a b c",
    });
    s = editReducer(s, {
      type: "patchCaptionRange", fromSrcStart: 10, toSrcStart: 12, text: "p q", was: "d e f",
    });
    // [5, 8] overlaps [4, 6] but not [10, 12].
    s = editReducer(s, {
      type: "patchCaptionRange", fromSrcStart: 5, toSrcStart: 8, text: "z", was: "y g h",
    });
    expect(s.doc.captionRangeEdits).toEqual([
      { fromKey: "w10000", toKey: "w12000", text: "p q", was: "d e f" },
      { fromKey: "w5000", toKey: "w8000", text: "z", was: "y g h" },
    ]);
  });

  it("a re-edit of the SAME pair keeps the base `was` — the captionEditWas rule", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "x y", was: "a b c",
    });
    // The re-editor sees the LIVE rewritten text ("x y") — storing it as
    // `was` would stale the whole-run guard against the base lines.
    s = editReducer(s, {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "z w q", was: "x y",
    });
    expect(s.doc.captionRangeEdits).toEqual([
      { fromKey: "w4000", toKey: "w6000", text: "z w q", was: "a b c" },
    ]);
  });

  it("retyping the run back to its base `was` DELETES the entry", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "x y", was: "a b c",
    });
    s = editReducer(s, {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "a b c", was: "x y",
    });
    expect(s.doc.captionRangeEdits).toEqual([]);
  });

  it("empty (or whitespace-only) text is a cancel — same state object, no commit", () => {
    const s = editReducer(initialEditState(), {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "x y", was: "a b c",
    });
    expect(
      editReducer(s, {
        type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "   ", was: "x y",
      }),
    ).toBe(s);
  });

  it("text === was with no stored entry is a no-op — nothing to clear, no phantom undo step", () => {
    const s = initialEditState();
    expect(
      editReducer(s, {
        type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "a b c", was: "a b c",
      }),
    ).toBe(s);
  });
});

describe("patchCaptionAllOccurrences — Apply to all, single-token (2026-08-18)", () => {
  it("writes every occurrence in ONE commit — one undo step reverses all of them", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionAllOccurrences",
      entries: [
        { srcStart: 4, was: "helo" },
        { srcStart: 7, was: "helo" },
        { srcStart: 9.5, was: "helo" },
      ],
      text: "hello",
    });
    expect(s.doc.captions).toEqual({
      w4000: { text: "hello", was: "helo" },
      w7000: { text: "hello", was: "helo" },
      w9500: { text: "hello", was: "helo" },
    });
    // "Retype every helo" is one gesture (the patchCaptionStyleAll rule).
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captions).toEqual({});
  });

  it("per-key captionEditWas: a re-edit sees the LIVE text but the stored guard stays base", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "hello", was: "helo",
    });
    s = editReducer(s, {
      type: "patchCaptionAllOccurrences",
      // The caller observed the live "hello" at 4, the base "helo" at 7.
      entries: [
        { srcStart: 4, was: "hello" },
        { srcStart: 7, was: "helo" },
      ],
      text: "hullo",
    });
    expect(s.doc.captions).toEqual({
      w4000: { text: "hullo", was: "helo" },
      w7000: { text: "hullo", was: "helo" },
    });
  });

  it("text === was CLEARS that entry's key, per entry — the clearVideo rule, occurrence-wise", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "hullo", was: "helo",
    });
    // Retyping every occurrence back to "helo": key 4's override is cleared;
    // key 7 never had one and must not gain a base-restating entry.
    s = editReducer(s, {
      type: "patchCaptionAllOccurrences",
      entries: [
        { srcStart: 4, was: "hullo" },
        { srcStart: 7, was: "helo" },
      ],
      text: "helo",
    });
    expect(s.doc.captions).toEqual({});
  });

  it("an unchanged document is a no-op — same state object, no phantom undo step", () => {
    const s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "hello", was: "helo",
    });
    expect(
      editReducer(s, {
        type: "patchCaptionAllOccurrences",
        entries: [
          // Already carrying exactly this text/guard...
          { srcStart: 4, was: "hello" },
          // ...and a text===was with no stored key to clear.
          { srcStart: 7, was: "hello" },
        ],
        text: "hello",
      }),
    ).toBe(s);
  });
});

describe("patchCaptionRangeAllOccurrences — Apply to all, multi-word (2026-08-18)", () => {
  it("appends an entry per occurrence with the per-interval scrub applied to EACH — one commit, one undo", () => {
    // Seed a retype and a hide inside the FIRST interval, a retype inside
    // the SECOND, and a hide outside both — the scrub must run per
    // occurrence, and the outsider must survive.
    let s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "in-first", was: "a",
    });
    s = editReducer(s, { type: "patchCaption", srcStart: 11, text: "in-second", was: "d" });
    s = editReducer(s, {
      type: "hideCaptionWords",
      words: [
        { srcStart: 5, was: "b" },
        { srcStart: 20, was: "z" },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      type: "patchCaptionRangeAllOccurrences",
      entries: [
        { fromSrcStart: 4, toSrcStart: 6, was: "a b c" },
        { fromSrcStart: 10, toSrcStart: 12, was: "a b c" },
      ],
      text: "q r",
    });
    expect(s.doc.captions).toEqual({});
    expect(s.doc.captionWordsHidden).toEqual({ w20000: { was: "z" } });
    expect(s.doc.captionRangeEdits).toEqual([
      { fromKey: "w4000", toKey: "w6000", text: "q r", was: "a b c" },
      { fromKey: "w10000", toKey: "w12000", text: "q r", was: "a b c" },
    ]);
    // ONE commit for the whole gesture, selection and occurrences together...
    expect(s.past).toHaveLength(depth + 1);
    // ...so one undo reverses everything.
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captions).toEqual({
      w4000: { text: "in-first", was: "a" },
      w11000: { text: "in-second", was: "d" },
    });
    expect(s.doc.captionWordsHidden).toEqual({ w5000: { was: "b" }, w20000: { was: "z" } });
    expect(s.doc.captionRangeEdits).toEqual([]);
  });

  it("legacy positional keys are immune to every occurrence's scrub — the patchCaptionRange guard", () => {
    const loaded = editReducer(initialEditState(), {
      type: "load",
      doc: OverrideDocSchema.parse({
        captions: {
          "0": { text: "legacy-zero", was: "z" },
          "17": { text: "legacy-seventeen", was: "s" },
        },
      }),
    });
    // Both coerced values (0ms, 7ms) would land inside these low intervals —
    // parse, never coerce (the F7 lesson): a positional key is not
    // source-time addressable at all.
    const s = editReducer(loaded, {
      type: "patchCaptionRangeAllOccurrences",
      entries: [
        { fromSrcStart: 0, toSrcStart: 0.005, was: "a" },
        { fromSrcStart: 0.006, toSrcStart: 0.01, was: "a" },
      ],
      text: "b",
    });
    expect(s.doc.captions).toEqual({
      "0": { text: "legacy-zero", was: "z" },
      "17": { text: "legacy-seventeen", was: "s" },
    });
  });

  it("text === was per entry DELETES that pair's entry while other entries still apply", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "x y", was: "a b c",
    });
    // The bulk rewrite lands the FIRST pair back on its base run (its `was`
    // inherits "a b c" — the same-pair captionRangeEditWas rule), so that
    // entry is deleted; the second pair gains a fresh entry.
    s = editReducer(s, {
      type: "patchCaptionRangeAllOccurrences",
      entries: [
        { fromSrcStart: 4, toSrcStart: 6, was: "x y" },
        { fromSrcStart: 10, toSrcStart: 12, was: "a b c" },
      ],
      text: "a b c",
    });
    expect(s.doc.captionRangeEdits).toEqual([]);
    // The second pair's text ("a b c") differs from... its was is "a b c"
    // too, so BOTH resolve as back-to-base: no entries at all. Assert the
    // asymmetric case explicitly with a diverging second base:
    let t = editReducer(initialEditState(), {
      type: "patchCaptionRange", fromSrcStart: 4, toSrcStart: 6, text: "x y", was: "a b c",
    });
    t = editReducer(t, {
      type: "patchCaptionRangeAllOccurrences",
      entries: [
        { fromSrcStart: 4, toSrcStart: 6, was: "x y" },
        { fromSrcStart: 10, toSrcStart: 12, was: "d e f" },
      ],
      text: "a b c",
    });
    expect(t.doc.captionRangeEdits).toEqual([
      { fromKey: "w10000", toKey: "w12000", text: "a b c", was: "d e f" },
    ]);
  });

  it("empty text and all-no-op entries return the SAME state", () => {
    const s = initialEditState();
    expect(
      editReducer(s, {
        type: "patchCaptionRangeAllOccurrences",
        entries: [{ fromSrcStart: 4, toSrcStart: 6, was: "a b" }],
        text: "   ",
      }),
    ).toBe(s);
    // text === was with nothing stored for either pair: nothing to delete,
    // nothing to append — no phantom undo step.
    expect(
      editReducer(s, {
        type: "patchCaptionRangeAllOccurrences",
        entries: [
          { fromSrcStart: 4, toSrcStart: 6, was: "a b" },
          { fromSrcStart: 10, toSrcStart: 12, was: "a b" },
        ],
        text: "a b",
      }),
    ).toBe(s);
  });
});

