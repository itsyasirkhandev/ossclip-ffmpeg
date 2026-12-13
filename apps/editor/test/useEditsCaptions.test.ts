import { describe, expect, it } from "vite-plus/test";
import { editReducer, initialEditState } from "../src/useEdits";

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
});
