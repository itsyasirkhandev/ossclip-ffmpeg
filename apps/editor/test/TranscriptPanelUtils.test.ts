// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { CaptionLine } from "@ossclip/core/browser";
import {
  captionWindowEntries,
  clampCaptionSpan,
  dragCaptionSpan,
  loadSourceAudio,
  menuPlacement,
  overlappingCaptionWindows,
  postHideLineIndices,
  timingAudioWindow,
} from "../src/transcriptPanelUtils";

describe("menuPlacement", () => {
  const base = {
    anchorTop: 100,
    anchorHeight: 20,
    anchorLeft: 100,
    anchorWidth: 40,
    menuW: 200,
    menuH: 40,
    scrollTop: 0,
    clientWidth: 400,
    clientHeight: 400,
  };

  it("sits below the anchor, centred on it", () => {
    // 6px gap under the word; centre 120 minus half the bar.
    expect(menuPlacement(base)).toEqual({ top: 126, left: 20 });
  });

  it("clamps to the pane's left and right margins", () => {
    expect(menuPlacement({ ...base, anchorLeft: 0, anchorWidth: 10 }).left).toBe(8);
    expect(menuPlacement({ ...base, anchorLeft: 380, anchorWidth: 20 }).left).toBe(400 - 200 - 8);
  });

  it("keeps the MARGIN when the pane is narrower than the bar — never a negative left", () => {
    // The clamp's upper bound goes negative here (150 − 200 − 8); taking it
    // would push the bar off the left edge, where the first buttons are.
    expect(menuPlacement({ ...base, clientWidth: 150 }).left).toBe(8);
  });

  it("flips ABOVE when the surface would fall past the body's visible bottom", () => {
    // Visible window [100, 250); below is 226 and 226 + 40 overruns it,
    // while above (154) is still inside — so the bar goes above.
    expect(menuPlacement({ ...base, scrollTop: 100, clientHeight: 150, anchorTop: 200 })).toEqual({
      top: 200 - 40 - 6,
      left: 20,
    });
  });

  it("stays BELOW when flipping would only trade one overflow for another", () => {
    // A pane shorter than the surface: above (−46) is outside the visible
    // window too, and below at least scrolls into reach.
    expect(menuPlacement({ ...base, anchorTop: 0, scrollTop: 0, clientHeight: 30 }).top).toBe(26);
  });
});

/**
 * The RENDERED-line → TIMED-line translation (2026-08-19 review). Pure, and
 * tested here rather than through the panel for the `menuPlacement` reason:
 * this is the whole decision, and the panel can only show one of its
 * consequences at a time.
 */
describe("postHideLineIndices", () => {
  const line = (words: Array<[string, number]>): CaptionLine => ({
    start: words[0]![1],
    end: words[words.length - 1]![1] + 1,
    words: words.map(([text, srcStart]) => ({
      text,
      start: srcStart,
      end: srcStart + 1,
      srcStart,
    })),
  });

  it("is the identity when nothing is hidden", () => {
    const lines = [line([["a", 1]]), line([["b", 2]]), line([["c", 3]])];
    expect(postHideLineIndices(lines, lines)).toEqual([0, 1, 2]);
  });

  it("pairs a line whose FIRST word was hidden — the caption survives, re-keyed", () => {
    const pre = [line([["a", 1], ["b", 2]]), line([["c", 3], ["d", 4]])];
    const post = [pre[0]!, line([["d", 4]])];
    expect(postHideLineIndices(pre, post)).toEqual([0, 1]);
  });

  it("maps a line the hides EMPTIED to null, and the rest keep their real indices", () => {
    const pre = [line([["a", 1]]), line([["b", 2]]), line([["c", 3]])];
    // The middle caption lost every word: post-hide it is gone, and caption
    // C — index 2 on screen — is index 1 in the timed track.
    const post = [pre[0]!, pre[2]!];
    expect(postHideLineIndices(pre, post)).toEqual([0, null, 1]);
  });

  it("pairs in ORDER, so a MANUFACTURED duplicate anchor cannot claim a namesake's line", () => {
    // `backfillSrcStart` manufactures shared source instants (captions.ts:
    // 44-50): two lines can legitimately open on the same anchor. An
    // anchor-keyed map would pair the second with the first's line.
    const pre = [line([["x", 5]]), line([["y", 6]]), line([["x", 5]])];
    const post = [pre[0]!, pre[2]!];
    expect(postHideLineIndices(pre, post)).toEqual([0, null, 1]);
  });

  it("maps an ANCHORLESS line to null rather than guessing — the §137 posture", () => {
    const anchorless: CaptionLine = {
      start: 0,
      end: 1,
      words: [{ text: "old", start: 0, end: 1 } as CaptionLine["words"][number]],
    };
    expect(postHideLineIndices([anchorless], [anchorless])).toEqual([null]);
  });
});

/**
 * The waveform cache belongs to ONE project: `/media/*` resolves against the
 * server's CURRENT workdir, and switches happen in-page (R17 §83), so a bare
 * module singleton aligned project B's captions against project A's audio.
 */
describe("loadSourceAudio", () => {
  it("re-fetches when the workdir changes, and only then", async () => {
    const g = globalThis as unknown as { fetch?: unknown; AudioContext?: unknown };
    const origFetch = g.fetch;
    const origAudioContext = g.AudioContext;
    const fetched: string[] = [];
    g.fetch = async (url: string) => {
      fetched.push(url);
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    };
    g.AudioContext = class {
      async decodeAudioData() {
        return { getChannelData: () => new Float32Array([0.5]), sampleRate: 48000 };
      }
      async close() {}
    };
    try {
      await loadSourceAudio("/w/a");
      await loadSourceAudio("/w/a");
      // One decode per project, however many popovers open in it.
      expect(fetched.length).toBe(1);
      await loadSourceAudio("/w/b");
      expect(fetched.length).toBe(2);
      // Switching BACK re-fetches too: the cache holds one project's decode,
      // never a map that outlives the projects in it.
      await loadSourceAudio("/w/a");
      expect(fetched.length).toBe(3);
    } finally {
      g.fetch = origFetch;
      g.AudioContext = origAudioContext;
    }
  });
});

/**
 * The timing widget's arithmetic — the `menuPlacement` split again: the whole
 * decision is pure, and the window listener only feeds it pixels. Every value
 * below is in SOURCE seconds, the waveform's own clock and the one
 * `captionLineWindows` stores, over a packed three-caption track whose source
 * extents are `[10, 11.2] [11.2, 12.4] [12.4, 13.6]`.
 */
describe("timingAudioWindow / clampCaptionSpan / dragCaptionSpan / captionWindowEntries", () => {
  /** The middle caption's derived source span. */
  const SPAN = { start: 11.2, end: 12.4 };

  it("shows ±10s of audio around the selection", () => {
    // `toBeCloseTo`, not `toEqual`: 11.2 − 10 is 1.1999999999999993 in binary
    // floating point, and pinning the bit pattern of a window whose only job
    // is to be wide enough to hear would be a test about IEEE 754.
    const win = timingAudioWindow(SPAN, 600);
    expect(win.start).toBeCloseTo(1.2, 10);
    expect(win.end).toBeCloseTo(22.4, 10);
  });

  it("clamps into the recording — never before 0, never past the last sample", () => {
    // A selection near either end of a short file: the window shrinks rather
    // than offering seconds that do not exist to drag into.
    expect(timingAudioWindow({ start: 2, end: 3 }, 600)).toEqual({ start: 0, end: 13 });
    expect(timingAudioWindow({ start: 2, end: 3 }, 8)).toEqual({ start: 0, end: 8 });
  });

  it("leaves the right edge alone when nothing has reported a duration yet", () => {
    // jsdom, a 404 on a hand-built workdir, metadata still in flight: the
    // widget opens on something usable instead of collapsing to nothing.
    expect(timingAudioWindow(SPAN, 0).end).toBeCloseTo(22.4, 10);
    expect(timingAudioWindow(SPAN, Number.NaN).end).toBeCloseTo(22.4, 10);
  });

  it("seeds a stored window clamped into what is audible", () => {
    // `clampCaptionSpan` on the reopen path: a hand-edited doc can hold a
    // window outside the strip, and the widget must never open on a span its
    // own drag could not reach.
    expect(clampCaptionSpan({ start: 30, end: 40 }, 1.2, 22.4)).toEqual({
      start: 22.4,
      end: 22.4,
    });
    expect(clampCaptionSpan({ start: 0, end: 0.5 }, 1.2, 22.4)).toEqual({
      start: 1.2,
      end: 1.2,
    });
    expect(clampCaptionSpan({ start: 11.5, end: 12 }, 1.2, 22.4)).toEqual({
      start: 11.5,
      end: 12,
    });
  });

  it("a BAND drag pans both edges by the same delta — the caption keeps its duration", () => {
    expect(dragCaptionSpan({ edge: "band", span: SPAN, dSec: 1.5, lo: 1.2, hi: 22.4 })).toEqual({
      start: 12.7,
      end: 13.9,
    });
  });

  it("a pan into the window's edge is LIMITED, never squashed", () => {
    // The delta shrinks until both edges fit; the span keeps its width, since
    // a squash is the stretch gesture the user did not ask for.
    const out = dragCaptionSpan({ edge: "band", span: SPAN, dSec: -100, lo: 1.2, hi: 22.4 });
    expect(out.start).toBeCloseTo(1.2, 10);
    expect(out.end - out.start).toBeCloseTo(1.2, 10);
  });

  it("a handle drag moves ONE edge and can collapse the span but never invert it", () => {
    expect(dragCaptionSpan({ edge: "lead", span: SPAN, dSec: -2, lo: 1.2, hi: 22.4 })).toEqual({
      start: 9.2,
      end: 12.4,
    });
    // Past the opposite edge: it stops there. An inverted span would mirror
    // the group's caption order through `captionWindowEntries`' ratio.
    expect(dragCaptionSpan({ edge: "lead", span: SPAN, dSec: 5, lo: 1.2, hi: 22.4 })).toEqual({
      start: 12.4,
      end: 12.4,
    });
  });

  it("a pan writes ONE absolute window per caption — and NO neighbour entry", () => {
    // The difference from the old seam-delta model in one assertion: an
    // absolute window shares no boundary, so the untouched neighbours stay
    // out of the doc entirely (`captionLineWindows`: overlap is legal, and a
    // neighbour is the user's to move).
    expect(
      captionWindowEntries({
        lines: [
          { srcStart: 11.2, srcEnd: 12.4 },
          { srcStart: 12.4, srcEnd: 13.6 },
        ],
        span: { start: 11.2, end: 13.6 },
        newSpan: { start: 12.2, end: 14.6 },
      }),
    ).toEqual([
      { srcStart: 11.2, window: { srcStart: 12.2, srcEnd: 13.4 } },
      { srcStart: 12.4, window: { srcStart: 13.4, srcEnd: 14.6 } },
    ]);
  });

  it("a stretch scales the INTERIOR proportionally — a multi-caption group keeps its rhythm", () => {
    const out = captionWindowEntries({
      lines: [
        { srcStart: 11.2, srcEnd: 12.4 },
        { srcStart: 12.4, srcEnd: 13.6 },
      ],
      span: { start: 11.2, end: 13.6 },
      // Doubled width, same start.
      newSpan: { start: 11.2, end: 16 },
    });
    expect(out[0]!.window!.srcStart).toBeCloseTo(11.2, 10);
    expect(out[0]!.window!.srcEnd).toBeCloseTo(13.6, 10);
    expect(out[1]!.window!.srcStart).toBeCloseTo(13.6, 10);
    expect(out[1]!.window!.srcEnd).toBeCloseTo(16, 10);
  });

  it("a line back on its DERIVED window yields null — the reducer's delete", () => {
    // Dragging a group back where it started must clear the doc, not store a
    // window that restates the derivation.
    expect(
      captionWindowEntries({
        lines: [{ srcStart: 11.2, srcEnd: 12.4 }],
        span: SPAN,
        newSpan: { start: 11.2, end: 12.4 },
      }),
    ).toEqual([{ srcStart: 11.2, window: null }]);
    // Sub-millisecond is the same answer — the reducer's own rule, in source
    // seconds.
    expect(
      captionWindowEntries({
        lines: [{ srcStart: 11.2, srcEnd: 12.4 }],
        span: SPAN,
        newSpan: { start: 11.2004, end: 12.4002 },
      })[0]!.window,
    ).toBeNull();
  });

  it("a degenerate derived span moves the group rigidly instead of storing NaN", () => {
    // `0/0` would put NaN windows in the doc; the group follows the opening
    // edge instead (`scaleWordsIntoWindow`'s identity escape).
    expect(
      captionWindowEntries({
        lines: [{ srcStart: 5, srcEnd: 5 }],
        span: { start: 5, end: 5 },
        newSpan: { start: 7, end: 7 },
      }),
    ).toEqual([{ srcStart: 5, window: { srcStart: 7, srcEnd: 7 } }]);
  });
});

describe("overlappingCaptionWindows", () => {
  it("names BOTH sides of every overlap — a conflict is not one caption's fault", () => {
    expect(
      overlappingCaptionWindows([
        { key: "a", srcStart: 0, srcEnd: 2 },
        { key: "b", srcStart: 1.5, srcEnd: 3 },
        { key: "c", srcStart: 4, srcEnd: 5 },
      ]),
    ).toEqual(new Set(["a", "b"]));
  });

  it("does NOT tint a packed stream — touching edges are not an overlap", () => {
    // The caption stream is gap-free by construction (116/116 seams measured
    // exactly 0.0), so a non-strict test would tint every caption in the
    // project the moment the widget opened.
    expect(
      overlappingCaptionWindows([
        { key: "a", srcStart: 0, srcEnd: 2 },
        { key: "b", srcStart: 2, srcEnd: 4 },
      ]),
    ).toEqual(new Set());
  });

  it("finds an overlap between NON-adjacent captions — a big pan crosses several", () => {
    expect(
      overlappingCaptionWindows([
        { key: "a", srcStart: 0, srcEnd: 6 },
        { key: "b", srcStart: 2, srcEnd: 3 },
        { key: "c", srcStart: 8, srcEnd: 9 },
      ]),
    ).toEqual(new Set(["a", "b"]));
  });
});

