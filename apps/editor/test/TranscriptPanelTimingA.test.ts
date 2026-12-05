// @vitest-environment jsdom
import React, { act } from "react";
import { describe, expect, it } from "vitest";
import { createTimingSuite } from "./transcriptPanelTimingHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel timing widget — windows & dragging", () => {
  const ctx = createTimingSuite();
  const { packed, LINE_A, LINE_B, B, Harness, word, click, clickTestid, widget, menu, audioEl, timingDoc, timedLines, openOn, openRun, spanText, dragHandle, timeupdate, SEC_PER_PX, SEC_PER_PX_AB } = ctx;
  describe("the fixture itself", () => {
    // The suite's own foundation, asserted rather than assumed: the previous
    // fixture's accidental slack is exactly what let an inert feature pass
    // its tests for two rounds.
    it("is a GAP-FREE PARTITION — no inter-line gaps, no intra-line gaps, edges on the words", () => {
      const lines = packed();
      for (let i = 1; i < lines.length; i++) {
        expect(lines[i]!.start - lines[i - 1]!.end).toBe(0);
      }
      for (const line of lines) {
        for (let w = 1; w < line.words.length; w++) {
          expect(line.words[w]!.start - line.words[w - 1]!.end).toBe(0);
        }
        expect(line.start).toBe(line.words[0]!.start);
        expect(line.end).toBe(line.words[line.words.length - 1]!.end);
      }
    });
  });

  it("opens on a word selection and SNAPS to its caption — waveform, audio element, handles, readout", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    // jsdom defines no AudioContext: the waveform loader must resolve null
    // (the useTakeThumbs failure posture) — opening simply draws flat.
    expect((globalThis as { AudioContext?: unknown }).AudioContext).toBeUndefined();
    // Word 3 is the SECOND word of caption B — the widget still opens on the
    // whole caption, because a window places a line and nothing smaller.
    await openOn(3);
    const pop = widget()!;
    expect(pop).not.toBeNull();
    expect(menu()).toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-canvas"]')).not.toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-handle-lead"]')).not.toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-handle-tail"]')).not.toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-play"]')).not.toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-loop"]')).not.toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-apply"]')).not.toBeNull();
    expect(pop.querySelector('[data-testid="transcript-timing-cancel"]')).not.toBeNull();
    // Its own audio, over the SOURCE file — not the main player.
    expect(audioEl().getAttribute("src")).toBe("/media/audio.wav");
    // Caption B's own SOURCE window (11.2–12.4), not word 3's, and not the
    // OUTPUT window (1.2–2.4) the old popover read.
    expect(spanText()).toBe("11.20s – 12.40s · 1 caption");
  });

  it("a selection spanning two captions opens on BOTH — the readout counts captions, not words", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    // Words 1–2 straddle the A/B seam: one word of each caption.
    await openRun(1, 2);
    expect(spanText()).toBe("10.00s – 12.40s · 2 captions");
  });

  it("dragging the opening handle stores an ABSOLUTE source window — and NO neighbour entry", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    expect(spanText()).toBe("11.20s – 12.40s · 1 caption");
    const d = -10 * SEC_PER_PX;
    await dragHandle("transcript-timing-handle-lead", 100, 90);
    // "· overlaps": pulling B's opening edge back reaches INTO caption A,
    // which the old seam model would have paid for by moving A's closing seam
    // with it. An absolute window takes nothing from anyone — the two simply
    // share those milliseconds until the user says otherwise, and the readout
    // says so rather than the tool deciding.
    expect(spanText()).toBe(`${(B.start + d).toFixed(2)}s – 12.40s · 1 caption · overlaps`);
    await clickTestid("transcript-timing-apply");
    const doc = timingDoc();
    // ONE key: the caption the user placed. The seam model wrote the
    // neighbour too, because a seam belongs to two lines — an absolute window
    // belongs to one, and the previous caption keeps whatever it had.
    expect(Object.keys(doc)).toEqual([LINE_B]);
    expect(doc[LINE_B].srcStart).toBeCloseTo(B.start + d, 9);
    expect(doc[LINE_B].srcEnd).toBeCloseTo(B.end, 9);
    // Apply keeps the selection (timing is iterated on) — the bar is back.
    expect(widget()).toBeNull();
    expect(menu()).not.toBeNull();
  });

  it("the stored window MOVES the caption in the render", async () => {
    // The stored key is only worth anything if core's apply pass sees it: the
    // probe runs `applyCaptionLineWindows` over the same map produce uses.
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    const before = timedLines();
    await openOn(2);
    await dragHandle("transcript-timing-handle-lead", 100, 90);
    await clickTestid("transcript-timing-apply");
    const after = timedLines();
    // The probe rounds to 4dp (it is a JSON string in the DOM), so the
    // comparison is to 3.
    expect(after[1]![0]).toBeCloseTo(before[1]![0] - 10 * SEC_PER_PX, 3);
    // Untouched captions are untouched — no sweep pushes A or C anywhere.
    expect(after[0]).toEqual(before[0]);
    expect(after[2]).toEqual(before[2]);
  });

  it("the BAND pans every caption in the group by the SAME delta, each keeping its duration", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openRun(0, 2); // captions A and B
    const d = 10 * SEC_PER_PX_AB;
    await dragHandle("transcript-timing-band", 100, 110);
    await clickTestid("transcript-timing-apply");
    const doc = timingDoc();
    expect(Object.keys(doc).sort()).toEqual([LINE_A, LINE_B]);
    expect(doc[LINE_A].srcStart).toBeCloseTo(10 + d, 9);
    expect(doc[LINE_A].srcEnd).toBeCloseTo(11.2 + d, 9);
    expect(doc[LINE_B].srcStart).toBeCloseTo(11.2 + d, 9);
    expect(doc[LINE_B].srcEnd).toBeCloseTo(12.4 + d, 9);
    // ONE gesture, ONE undo step — both captions go back together.
    await clickTestid("timing-undo");
    expect(timingDoc()).toEqual({});
  });

  it("a caption may be placed ON TOP of its neighbour — the overlap is stored, said and tinted", async () => {
    // The rule the sweep used to enforce, deliberately gone
    // (`captionLineWindows`): the user placed both windows against the audio,
    // and only they can say which one should move. The tool reports.
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    // +30px ≈ +1.14s lands caption B inside caption C's derived window.
    await dragHandle("transcript-timing-band", 100, 130);
    expect(spanText()).toContain("· overlaps");
    await clickTestid("transcript-timing-apply");
    const doc = timingDoc();
    // B now ENDS inside caption C's derived window (12.4 – 13.6).
    expect(doc[LINE_B].srcEnd).toBeGreaterThan(12.4);
    expect(doc[LINE_B].srcStart).toBeLessThan(13.6);
    // Both sides of the conflict are named, on EVERY word of each caption —
    // the tint is per line, like the window itself.
    for (const i of [2, 3, 4, 5]) {
      expect(word(i).title).toContain("overlaps another caption");
    }
    // Every unselected word of both captions shows the amber.
    for (const i of [3, 4, 5]) {
      expect(word(i).style.color.toLowerCase()).toMatch(/f0a53c|240,\s*165,\s*60/);
    }
    // Word 2 is still SELECTED (Apply keeps the selection), and the band wins
    // over the tint there — amber-on-yellow would be invisible — but the
    // conflict is tinted again the moment the selection moves on.
    expect(word(2).style.background.toLowerCase()).toMatch(/ffe14d|255,\s*225,\s*77/);
    await click(word(0));
    expect(word(2).style.color.toLowerCase()).toMatch(/f0a53c|240,\s*165,\s*60/);
    // Caption A is not in the conflict.
    expect(word(0).style.color.toLowerCase()).not.toMatch(/f0a53c|240,\s*165,\s*60/);
  });

  it("the drag is bounded by what is AUDIBLE, not by the neighbours", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    // Far left: straight through caption A, which is allowed now, and it
    // stops at the window's own start (source 1.2 — 10s before the
    // selection, clamped at 0 by nothing here).
    await dragHandle("transcript-timing-handle-lead", 1000, 0);
    // It reaches straight through caption A ("· overlaps" — legal now) and
    // stops at the window's own start, 10s before the selection.
    expect(spanText()).toBe("1.20s – 12.40s · 1 caption · overlaps");
  });

  it("reopening resumes from the stored window, and re-applying changes nothing (a fixpoint)", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await dragHandle("transcript-timing-handle-lead", 100, 90);
    const moved = spanText();
    await clickTestid("transcript-timing-apply");
    const before = timingDoc();
    // Apply keeps the selection, so Timing reopens on the same caption — and
    // it must resume where the drag left it, not snap back to the derived
    // window. The panel's `liveLines` are PRE-timing, so this only works if
    // the seed reads the doc.
    await clickTestid("transcript-timing");
    expect(spanText()).toBe(moved);
    // Re-applying an undragged reopen re-derives the SAME window, so the doc
    // is byte-identical and the reducer mints no phantom undo step.
    await clickTestid("transcript-timing-apply");
    expect(timingDoc()).toEqual(before);
  });

  it("dragging back onto the derived window DELETES the entry", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await dragHandle("transcript-timing-handle-lead", 100, 90);
    await clickTestid("transcript-timing-apply");
    expect(Object.keys(timingDoc())).toEqual([LINE_B]);
    // The same drag backwards lands the window back on the derivation — and
    // that is a DELETE (the clear-override rule), not a stored restatement.
    await clickTestid("transcript-timing");
    await dragHandle("transcript-timing-handle-lead", 90, 100);
    await clickTestid("transcript-timing-apply");
    expect(timingDoc()).toEqual({});
  });

  it("Escape cancels the widget but KEEPS the selection — the bar returns", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    expect(widget()).not.toBeNull();
    const body = ctx.container.querySelector<HTMLElement>('[data-testid="transcript-body"]')!;
    await act(async () => {
      body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(widget()).toBeNull();
    expect(menu()).not.toBeNull();
    expect(timingDoc()).toEqual({});
  });

});
