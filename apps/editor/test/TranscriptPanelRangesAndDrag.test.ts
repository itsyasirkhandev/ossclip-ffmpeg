// @vitest-environment jsdom
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyCaptionLineTiming, type CaptionLine } from "@ossclip/core/browser";
import { TranscriptPanel } from "../src/TranscriptPanel";
import type { DeleteWordsPlan } from "../src/deleteWords";
import { useEdits } from "../src/useEdits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel base lookup by anchor (range edits)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const lineOf = (ws: Array<[string, number]>): CaptionLine => ({
    words: ws.map(([text, srcStart], i) => ({
      text,
      start: i * 0.3,
      end: i * 0.3 + 0.3,
      srcStart,
    })),
    start: 0,
    end: ws.length * 0.3,
  });

  function Harness({
    baseLines,
    liveLines,
    seedRange,
  }: {
    baseLines: CaptionLine[];
    liveLines: CaptionLine[];
    /** A stored range edit, so a minted word's title can name its `was`. */
    seedRange?: { from: number; to: number; text: string; was: string };
  }) {
    const edits = useEdits();
    const playerRef = useRef({
      seekTo: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as PlayerRef);
    const seeded = useRef(false);
    React.useEffect(() => {
      if (!seedRange || seeded.current) return;
      seeded.current = true;
      edits.patchCaptionRange(seedRange.from, seedRange.to, seedRange.text, seedRange.was);
    });
    return React.createElement(TranscriptPanel, {
      baseLines,
      liveLines,
      // No hides in this harness: the timed track is the rendered one.
      timingLines: liveLines,
      workdir: null,
      fps: 30,
      playerRef,
      edits,
      onDeleteWords: () => {},
      width: 300,
    });
  }

  const word = (i: number) =>
    container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("a NEIGHBOUR after a shrunk run keeps its OWN base — positional pairing would blame it", async () => {
    // Base "a b c d"; a rewrite collapsed "b c" into one word "X" (which
    // carries the run's fromSrc verbatim — the endpoint-preservation rule).
    // Positionally, live index 2 ("d") would pair with base "c" and show as
    // edited; by anchor it pairs with its own base "d" and stays neutral.
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          baseLines: [lineOf([["a", 10], ["b", 11], ["c", 12], ["d", 13]])],
          liveLines: [lineOf([["a", 10], ["X", 11], ["d", 13]])],
        }),
      );
    });
    expect(word(1).title).toContain("was “b”");
    expect(word(2).title).toBe("click to jump · double-click to retype");
    expect(word(2).title).not.toContain("was “c”");
  });

  it("a MINTED word (no base word at its anchor) is edited-styled, titled with the range's was", async () => {
    // "b c" (11..12) rewritten to three tokens: the middle one's srcStart is
    // interpolated (11.5) and matches no base word.
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          baseLines: [lineOf([["a", 10], ["b", 11], ["c", 12], ["d", 13]])],
          liveLines: [lineOf([["a", 10], ["t1", 11], ["t2", 11.5], ["t3", 12], ["d", 13]])],
          seedRange: { from: 11, to: 12, text: "t1 t2 t3", was: "b c" },
        }),
      );
    });
    const minted = word(2);
    // Covered by the LIVE entry, so the title routes to the range editor —
    // the 1:1 retype is refused on it (`openRetype`'s coverage refusal).
    expect(minted.title).toBe("part of a rewritten range (was “b c”), select it and use Edit");
    // Same edited color as a retyped word — the base-map miss is the flag.
    expect(minted.style.color).toBe(word(1).style.color);
    expect(word(4).title).toBe("click to jump · double-click to retype");
  });

  it("duplicate-anchor base words pair by ORDINAL — the second claimant keeps its OWN base", async () => {
    // `backfillSrcStart` MANUFACTURES shared source instants
    // (captions.ts:44-50 — a seam's two preimages, a word clamped to a kept
    // edge), so two DIFFERENT words can carry one anchor. First-claimant
    // pairing handed the second word the first's base text ("foo"), styling
    // it falsely edited and capturing the wrong `was`.
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          baseLines: [lineOf([["foo", 5], ["bar", 5]])],
          liveLines: [lineOf([["foo", 5], ["bar", 5]])],
        }),
      );
    });
    expect(word(0).title).toBe("click to jump · double-click to retype");
    // The second claimant pairs with ITS base ("bar"), not its neighbour's.
    expect(word(1).title).toBe("click to jump · double-click to retype");
  });
});

/**
 * Gestures over an ALREADY-REWRITTEN run (2026-08-18 review fixes). A live
 * `captionRangeEdits` entry owns every word inside its interval: the 1:1
 * retype is refused on them (either it stales the whole entry or it keys to
 * a minted anchor no apply pass ever finds), a partial selection's Edit
 * expands to the entry's full run and commits under the entry's OWN pair
 * (minted anchors exist only while their entry does — re-keying a partial
 * overlap loses BOTH rewrites), and Delete never offers the video cut
 * through a minted word (its stamps are interpolations, not measurements).
 */
describe("TranscriptPanel re-editing a rewritten run", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const lineOf = (ws: Array<[string, number]>): CaptionLine => ({
    words: ws.map(([text, srcStart], i) => ({
      text,
      start: i * 0.3,
      end: i * 0.3 + 0.3,
      srcStart,
    })),
    start: 0,
    end: ws.length * 0.3,
  });

  // Base "a b c d"; "b c" (11..12) rewritten to "t1 t2 t3" — endpoints keep
  // verbatim anchors, t2's srcStart is interpolated (11.5): synthetic.
  const baseLines = [lineOf([["a", 10], ["b", 11], ["c", 12], ["d", 13]])];
  const liveLines = [lineOf([["a", 10], ["t1", 11], ["t2", 11.5], ["t3", 12], ["d", 13]])];

  function Harness({ onDeleteWords }: { onDeleteWords?: (plan: DeleteWordsPlan) => void }) {
    const edits = useEdits();
    const playerRef = useRef({
      seekTo: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as PlayerRef);
    const seeded = useRef(false);
    React.useEffect(() => {
      if (seeded.current) return;
      seeded.current = true;
      edits.patchCaptionRange(11, 12, "t1 t2 t3", "b c");
    });
    return React.createElement(
      "div",
      null,
      React.createElement("div", {
        "data-testid": "range-doc",
        children: JSON.stringify(edits.doc.captionRangeEdits),
      }),
      React.createElement(TranscriptPanel, {
        baseLines,
        liveLines,
        // No hides here: the timed (post-hide) track is the rendered one.
        timingLines: liveLines,
        workdir: null,
        fps: 30,
        playerRef,
        edits,
        onDeleteWords: onDeleteWords ?? (() => {}),
        width: 300,
      }),
    );
  }

  const word = (i: number) =>
    container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
  const click = async (el: HTMLElement, shiftKey = false) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey }));
    });
  };
  const rangeDoc = () =>
    JSON.parse(container.querySelector('[data-testid="range-doc"]')!.textContent!);

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("refuses the 1:1 retype on a word covered by a live rewrite — even a verbatim endpoint", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, {}));
    });
    // t1 keeps a VERBATIM base anchor (w11000), so the anchor guard alone
    // would let it through — the coverage refusal is what stops it: an
    // equal-count retype would stale the whole entry's `was` guard, and a
    // retype on minted t2 would key to an anchor no apply pass ever finds.
    await act(async () => {
      word(1).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="transcript-edit"]')).toBeNull();
    await act(async () => {
      word(2).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="transcript-edit"]')).toBeNull();
    // An uncovered neighbour still opens — the refusal is scoped to the run.
    await act(async () => {
      word(4).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="transcript-edit"]')).not.toBeNull();
  });

  it("Edit on a PARTIAL selection expands to the entry's run and commits under the ORIGINAL pair", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, {}));
    });
    // Select ONLY the minted middle word.
    await click(word(2));
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    // The selection expanded to the entry's whole run: the editor prefills
    // the FULL run's current text, not the one selected word. (The menu
    // itself is gone while the popover is open — the popover replaces it at
    // the same anchor — so the prefill is the observable expansion.)
    const input = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    expect(input.value).toBe("t1 t2 t3");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, "q r");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    // ONE entry, keyed to the ORIGINAL pair, `was` inherited from the
    // original base run (`captionRangeEditWas`) — never a second entry keyed
    // to minted anchors that would resolve `found: null` forever.
    expect(rangeDoc()).toEqual([
      { fromKey: "w11000", toKey: "w12000", text: "q r", was: "b c" },
    ]);
  });

  it("Delete on a selection containing a MINTED word withholds the video cut", async () => {
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      root.render(
        React.createElement(Harness, { onDeleteWords: (p: DeleteWordsPlan) => plans.push(p) }),
      );
    });
    await click(word(1));
    await click(word(3), true);
    // The delete scopes live behind the bar's Delete ▾ flyout (round 3).
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="transcript-delete-menu"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="transcript-delete"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(plans).toHaveLength(1);
    // t2's stamps are interpolations — caption-only is all that is offered.
    expect(plans[0]!.targets).toEqual(["caption"]);
  });
});

/**
 * The timing popover — the "when does this caption appear, and when does it
 * leave" adjuster, CAPTION-shaped since the `captionLineTiming` rewrite.
 *
 * IT IS TESTED AGAINST A PACKED FIXTURE, and that is the point. The previous
 * suite's fixture gave its words 0.2s of slack between them and parked the
 * next word 0.8s away, "so an unclamped nudge has room to land" — on a real
 * transcript there is no such room (116/116 inter-line gaps and 184/184
 * intra-line word boundaries measured exactly 0.0; `captionLineTiming`'s
 * docstring has the numbers). Against the packed stream the old per-word
 * clamp collapsed to each word's own `[start, end]`: every drag was clamped
 * to identity and Apply stored nothing — the field bug, invisible because the
 * fixture had slack the product does not. `describe("the fixture itself")`
 * below pins the packing so this can never quietly come back.
 *
 * jsdom ground rules, unchanged: no AudioContext (the waveform loader must
 * resolve null, never throw) and no 2d canvas context (the draw effect must
 * bail) — the popover still opens, drags and applies.
 */
/**
 * The TIMING WIDGET (audio-first, 2026-08-26) — the tool that replaced the
 * seam-nudge popover. Field case: inside a kept retake whisper puts the words
 * in the WRONG PLACE, so "move this caption's seam by 80ms against its
 * neighbour" is the wrong question; "this caption belongs on THAT sound" is
 * the right one. Everything below is therefore in SOURCE seconds, the
 * waveform's own clock and the one `captionLineWindows` stores.
 */

describe("TranscriptPanel native drag-select", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const line = (texts: string[]): CaptionLine => ({
    words: texts.map((text, i) => ({
      text,
      start: i * 0.3,
      end: i * 0.3 + 0.3,
      srcStart: 10 + i,
    })),
    start: 0,
    end: texts.length * 0.3,
  });

  function Harness({ lines }: { lines: CaptionLine[] }) {
    const edits = useEdits();
    const playerRef = useRef({
      seekTo: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as PlayerRef);
    return React.createElement(TranscriptPanel, {
      baseLines: lines,
      liveLines: lines,
      // No hides here, so the timed (post-hide) track IS the rendered one.
      timingLines: lines,
      workdir: null,
      fps: 30,
      playerRef,
      edits,
      onDeleteWords: () => {},
      width: 300,
    });
  }

  const body = () => container.querySelector<HTMLElement>('[data-testid="transcript-body"]')!;
  const word = (i: number) =>
    container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
  const menu = () => container.querySelector('[data-testid="transcript-selection-menu"]');
  /** The Range a mouse drag from word `from` to word `to` would leave: the
   * endpoints are TEXT nodes (a selection's boundaries are offsets into
   * text), which is why the panel's mapping walks to `parentElement` first. */
  const selectWords = (from: number, to: number) => {
    const range = document.createRange();
    range.setStart(word(from).firstChild!, 0);
    range.setEnd(word(to).firstChild!, word(to).firstChild!.textContent!.length);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  };
  /** The mouseup that COMMITS the drag. `detail` is the click count the
   * browser stamps on it — 2 on the second click of a double-click. */
  const mouseup = async (detail = 1) => {
    await act(async () => {
      body().dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, detail }));
    });
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.getSelection()?.removeAllRanges();
  });

  it("a drag across two words selects the run and DROPS the native highlight", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    selectWords(0, 1);
    await mouseup();
    expect(menu()!.textContent).toContain("2 words");
    // Exactly ONE selection on screen: the yellow band every gesture acts on.
    // Two would disagree at the edges — the band snaps to whole words, the
    // native range does not.
    expect(document.getSelection()!.rangeCount).toBe(0);
    expect(word(0).style.background.toLowerCase()).toMatch(/ffe14d|255,\s*225,\s*77/);
    expect(word(1).style.background.toLowerCase()).toMatch(/ffe14d|255,\s*225,\s*77/);
    expect(word(2).style.background).toBe("");
  });

  it("a drag that ends where it started (COLLAPSED) changes nothing — the click path seeks", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    const range = document.createRange();
    range.setStart(word(1).firstChild!, 1);
    range.collapse(true);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    await mouseup();
    // No selection was made: a plain click must stay a seek, and the word's
    // own onClick owns it.
    expect(menu()).toBeNull();
  });

  it("the browser's DOUBLE-CLICK word-select is left alone — the retype path keeps it", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    // Both endpoints inside ONE word, detail 2: this is the UA selecting the
    // word under a double-click, not a drag. Consuming it would clear the
    // highlight and steal the gesture from the retype box.
    selectWords(1, 1);
    await mouseup(2);
    expect(menu()).toBeNull();
    expect(document.getSelection()!.rangeCount).toBe(1);
  });

  it("ignores a mouseup while the range editor is open — an open box owns the pointer", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    await act(async () => {
      word(0).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    expect(textarea.value).toBe("a");
    // A drag inside the popover (selecting text to retype) ends with a
    // mouseup that BUBBLES through the body — the popover renders inside it.
    // Re-selecting words here would move the selection and the staleness
    // sweep would close the very box being typed into.
    selectWords(1, 2);
    await mouseup();
    expect(container.querySelector('[data-testid="transcript-range-edit"]')).not.toBeNull();
    expect(
      container.querySelector<HTMLTextAreaElement>('[data-testid="transcript-range-edit"]')!.value,
    ).toBe("a");
  });
});

/**
 * The anchored surfaces' placement (2026-08-18 round 5). `menuPlacement` is
 * the whole decision — jsdom lays nothing out, so the clamp and the flip can
 * only be tested by handing it numbers, exactly the openCommand/openInBrowser
 * split. The panel-level tests below stub the offsets the layout effect
 * reads, which is the other half: that the effect feeds it the right ones.
 */
