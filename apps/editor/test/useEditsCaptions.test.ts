import { describe, expect, it } from "vitest";
import { OverrideDocSchema } from "@ossclip/core/browser";
import { editReducer, initialEditState } from "../src/useEdits";

describe("caption retype re-edit (R15 §59)", () => {
  // Keyed by the word's SOURCE start since §137 — 4.0s here, where this used
  // to say `index: 4`. The re-edit semantics below are unchanged; only the
  // key space moved.
  it("a second edit of the same word keeps the BASE was, so the guard holds", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "hello", was: "helo",
    });
    // The re-editor sees the LIVE text ("hello") — the stored guard must
    // stay anchored to the base ("helo") or applyCaptionEdits drops it.
    s = editReducer(s, { type: "patchCaption", srcStart: 4, text: "hullo", was: "hello" });
    expect(s.doc.captions.w4000).toEqual({ text: "hullo", was: "helo" });
  });

  it("retyping back to the BASE text clears the override, even via the live text", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaption", srcStart: 4, text: "hello", was: "helo",
    });
    s = editReducer(s, { type: "patchCaption", srcStart: 4, text: "helo", was: "hello" });
    expect("w4000" in s.doc.captions).toBe(false);
  });
});

describe("caption word hide / restore (§59b, revisited 2026-08-18)", () => {
  it("hides a whole selection in ONE commit — one undo step restores every word", () => {
    let s = editReducer(initialEditState(), {
      type: "hideCaptionWords",
      words: [
        { srcStart: 4, was: "hello" },
        { srcStart: 5.5, was: "world" },
      ],
    });
    expect(s.doc.captionWordsHidden).toEqual({
      w4000: { was: "hello" },
      w5500: { was: "world" },
    });
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionWordsHidden).toEqual({});
  });

  it("skips already-hidden keys — the original `was` guard survives a re-hide", () => {
    const first = editReducer(initialEditState(), {
      type: "hideCaptionWords",
      words: [{ srcStart: 4, was: "hello" }],
    });
    // Re-hiding with a different observed text must not overwrite the stored
    // guard: `was` anchors the stale check, like `captionEditWas` for retypes.
    const mixed = editReducer(first, {
      type: "hideCaptionWords",
      words: [
        { srcStart: 4, was: "hullo" },
        { srcStart: 6, was: "there" },
      ],
    });
    expect(mixed.doc.captionWordsHidden).toEqual({
      w4000: { was: "hello" },
      w6000: { was: "there" },
    });
  });

  it("mints NO undo step when every word is already hidden — same state object", () => {
    const s = editReducer(initialEditState(), {
      type: "hideCaptionWords",
      words: [{ srcStart: 4, was: "hello" }],
    });
    expect(
      editReducer(s, { type: "hideCaptionWords", words: [{ srcStart: 4, was: "hello" }] }),
    ).toBe(s);
  });

  it("restore DELETES the keys; absent keys are skipped without failing the rest", () => {
    let s = editReducer(initialEditState(), {
      type: "hideCaptionWords",
      words: [
        { srcStart: 4, was: "hello" },
        { srcStart: 5.5, was: "world" },
      ],
    });
    s = editReducer(s, { type: "restoreCaptionWords", srcStarts: [4, 99] });
    expect(s.doc.captionWordsHidden).toEqual({ w5500: { was: "world" } });
    // DELETE, never `false` — the restoreScene rule.
    expect("w4000" in s.doc.captionWordsHidden).toBe(false);
  });

  it("restore with nothing to delete returns the SAME state — no phantom undo step", () => {
    const s = initialEditState();
    expect(editReducer(s, { type: "restoreCaptionWords", srcStarts: [4] })).toBe(s);
  });

  it("hide → restore round-trips the doc to exactly what it was", () => {
    const before = initialEditState();
    let s = editReducer(before, {
      type: "hideCaptionWords",
      words: [
        { srcStart: 4, was: "hello" },
        { srcStart: 5.5, was: "world" },
      ],
    });
    s = editReducer(s, { type: "restoreCaptionWords", srcStarts: [4, 5.5] });
    expect(s.doc).toEqual(before.doc);
  });
});

describe("caption LINE timing (patchCaptionLineTiming, 2026-08-18)", () => {
  it("writes every entry in ONE undo step — one drag of a seam is one gesture", () => {
    // A drag writes BOTH sides of the seam it moved (the moved line and the
    // neighbour that meets it there), so the bulk shape is the only shape.
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [
        { srcStart: 4, lead: 0, tail: -0.5 },
        { srcStart: 6, lead: -0.5, tail: 0.2 },
        { srcStart: 9, lead: 0.2, tail: 0 },
      ],
    });
    expect(s.doc.captionLineTiming).toEqual({
      w4000: { lead: 0, tail: -0.5 },
      w6000: { lead: -0.5, tail: 0.2 },
      w9000: { lead: 0.2, tail: 0 },
    });
    expect(s.past).toHaveLength(1);
    // ONE undo puts the whole seam move back — not three.
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionLineTiming).toEqual({});
  });

  it("keys by SOURCE time (§137), never by output time or position", () => {
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4.25, lead: 0.12, tail: -0.08 }],
    });
    expect(s.doc.captionLineTiming).toEqual({ w4250: { lead: 0.12, tail: -0.08 } });
  });

  it("a second patch of the same line OVERWRITES the entry", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: 0.12, tail: -0.08 }],
    });
    s = editReducer(s, {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: 0.2, tail: 0 }],
    });
    expect(s.doc.captionLineTiming).toEqual({ w4000: { lead: 0.2, tail: 0 } });
  });

  it("sub-millisecond entries DELETE their keys, in the same commit", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [
        { srcStart: 4, lead: 0.2, tail: 0.2 },
        { srcStart: 5, lead: 0.2, tail: 0.2 },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      type: "patchCaptionLineTiming",
      entries: [
        { srcStart: 4, lead: 0.0004, tail: -0.0002 },
        { srcStart: 5, lead: 0, tail: 0 },
      ],
    });
    // DELETE, never a pair of zeros — the clearVideo/restoreScene rule.
    expect(s.doc.captionLineTiming).toEqual({});
    expect("w4000" in s.doc.captionLineTiming).toBe(false);
    expect(s.past).toHaveLength(depth + 1);
  });

  it("ONE delta over a millisecond is still a real nudge, not a delete", () => {
    // The clear rule needs BOTH deltas near zero — a pure lead nudge with
    // tail 0 is exactly what a neighbour of a moved seam carries.
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: 0.05, tail: 0 }],
    });
    expect(s.doc.captionLineTiming).toEqual({ w4000: { lead: 0.05, tail: 0 } });
  });

  it("mixes writes and deletes in ONE commit — the shape a re-drag actually has", () => {
    // Dragging a seam back to base clears the line it came from while the
    // line it moved onto takes a real delta; both land together.
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [
        { srcStart: 4, lead: 0.2, tail: 0.2 },
        { srcStart: 5, lead: 0.2, tail: 0.2 },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      type: "patchCaptionLineTiming",
      entries: [
        { srcStart: 4, lead: 0.0001, tail: 0 },
        { srcStart: 5, lead: -0.3, tail: -0.3 },
        { srcStart: 6, lead: 0.4, tail: 0.4 },
      ],
    });
    expect(s.doc.captionLineTiming).toEqual({
      w5000: { lead: -0.3, tail: -0.3 },
      w6000: { lead: 0.4, tail: 0.4 },
    });
    expect(s.past).toHaveLength(depth + 1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionLineTiming).toEqual({
      w4000: { lead: 0.2, tail: 0.2 },
      w5000: { lead: 0.2, tail: 0.2 },
    });
  });

  it("a fold that changes nothing returns the SAME state — no phantom undo step", () => {
    // A drag that ends where it started re-sends every line's existing deltas,
    // plus near-zero ones for lines that never had a key.
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: 0.2, tail: 0.2 }],
    });
    expect(
      editReducer(s, {
        type: "patchCaptionLineTiming",
        entries: [
          { srcStart: 4, lead: 0.2, tail: 0.2 },
          { srcStart: 5, lead: 0, tail: 0 },
        ],
      }),
    ).toBe(s);
  });

  it("an empty entry list is a no-op", () => {
    const s = initialEditState();
    expect(editReducer(s, { type: "patchCaptionLineTiming", entries: [] })).toBe(s);
  });

  it("nudge → reset round-trips the doc to exactly what it was", () => {
    const before = initialEditState();
    let s = editReducer(before, {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: 0.12, tail: -0.08 }],
    });
    s = editReducer(s, {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: 0, tail: 0 }],
    });
    expect(s.doc).toEqual(before.doc);
  });

  it("writes a doc the schema still accepts — the seam deltas are in range", () => {
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineTiming",
      entries: [{ srcStart: 4, lead: -1.5, tail: 2.25 }],
    });
    expect(OverrideDocSchema.parse(s.doc).captionLineTiming).toEqual({
      w4000: { lead: -1.5, tail: 2.25 },
    });
  });
});

describe("caption line WINDOWS (patchCaptionLineWindows, 2026-08-26)", () => {
  it("writes every selected line's window in ONE undo step — one Apply is one gesture", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [
        { srcStart: 4, window: { srcStart: 3.5, srcEnd: 5.5 } },
        { srcStart: 6, window: { srcStart: 5.5, srcEnd: 7.25 } },
      ],
    });
    expect(s.doc.captionLineWindows).toEqual({
      w4000: { srcStart: 3.5, srcEnd: 5.5 },
      w6000: { srcStart: 5.5, srcEnd: 7.25 },
    });
    expect(s.past).toHaveLength(1);
    // ONE undo puts the whole placement back — not two.
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionLineWindows).toEqual({});
  });

  it("keys by SOURCE time (§137) and stores SOURCE seconds — one clock end to end", () => {
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [{ srcStart: 4.25, window: { srcStart: 4.25, srcEnd: 6 } }],
    });
    expect(s.doc.captionLineWindows).toEqual({ w4250: { srcStart: 4.25, srcEnd: 6 } });
  });

  it("a null window DELETES the key — a window that restates the derivation is not an override", () => {
    let s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [
        { srcStart: 4, window: { srcStart: 3.5, srcEnd: 5.5 } },
        { srcStart: 6, window: { srcStart: 5.5, srcEnd: 7.25 } },
      ],
    });
    const depth = s.past.length;
    s = editReducer(s, {
      type: "patchCaptionLineWindows",
      entries: [
        { srcStart: 4, window: null },
        // Mixed with a real write, the shape a re-drag actually has: one line
        // back on its derived position, its neighbour moved again.
        { srcStart: 6, window: { srcStart: 5.6, srcEnd: 7.4 } },
      ],
    });
    expect(s.doc.captionLineWindows).toEqual({ w6000: { srcStart: 5.6, srcEnd: 7.4 } });
    expect("w4000" in s.doc.captionLineWindows).toBe(false);
    expect(s.past).toHaveLength(depth + 1);
  });

  it("a fold that changes nothing returns the SAME state — no phantom undo step", () => {
    // Apply re-sends every selected line, including neighbours the drag never
    // moved and lines that never had a key.
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [{ srcStart: 4, window: { srcStart: 3.5, srcEnd: 5.5 } }],
    });
    expect(
      editReducer(s, {
        type: "patchCaptionLineWindows",
        entries: [
          { srcStart: 4, window: { srcStart: 3.5, srcEnd: 5.5 } },
          { srcStart: 6, window: null },
        ],
      }),
    ).toBe(s);
  });

  it("an empty entry list is a no-op", () => {
    const s = initialEditState();
    expect(editReducer(s, { type: "patchCaptionLineWindows", entries: [] })).toBe(s);
  });

  it("place → clear round-trips the doc to exactly what it was", () => {
    const before = initialEditState();
    let s = editReducer(before, {
      type: "patchCaptionLineWindows",
      entries: [{ srcStart: 4, window: { srcStart: 3.5, srcEnd: 5.5 } }],
    });
    s = editReducer(s, {
      type: "patchCaptionLineWindows",
      entries: [{ srcStart: 4, window: null }],
    });
    expect(s.doc).toEqual(before.doc);
  });

  it("writes a doc the schema still accepts — ordered and at least the floor wide", () => {
    const s = editReducer(initialEditState(), {
      type: "patchCaptionLineWindows",
      entries: [{ srcStart: 4, window: { srcStart: 12.5, srcEnd: 14 } }],
    });
    expect(OverrideDocSchema.parse(s.doc).captionLineWindows).toEqual({
      w4000: { srcStart: 12.5, srcEnd: 14 },
    });
  });
});

