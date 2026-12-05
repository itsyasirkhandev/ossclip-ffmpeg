// @vitest-environment jsdom
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { livePreviewMap, previewClockMappers, TimeMap, type CaptionLine, type Segment } from "@ossclip/core/browser";
import { TranscriptPanel } from "../src/TranscriptPanel";
import type { DeleteWordsPlan } from "../src/deleteWords";
import { rebuildCaptionTrack } from "../src/liveCaptionTrack";
import { useEdits } from "../src/useEdits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel bar chrome and placement", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const origGetContext = HTMLCanvasElement.prototype.getContext;

  /** The synthetic layout the stubs below report. Mutable so a test can put
   * the anchor word wherever the assertion needs it. */
  let layout: {
    wordTop: (i: number) => number;
    wordLeft: (i: number) => number;
    wordW: number;
    wordH: number;
    menuW: number;
    menuH: number;
    bodyW: number;
    bodyH: number;
    scrollTop: number;
  };

  const boxOf = (el: HTMLElement): { top: number; left: number; w: number; h: number } => {
    const id = el.getAttribute("data-testid") ?? "";
    const m = /^transcript-word-(\d+)$/.exec(id);
    if (m) {
      const i = Number(m[1]);
      return { top: layout.wordTop(i), left: layout.wordLeft(i), w: layout.wordW, h: layout.wordH };
    }
    if (
      id === "transcript-selection-menu" ||
      id === "transcript-range-popover" ||
      id === "transcript-timing-popover"
    ) {
      return { top: 0, left: 0, w: layout.menuW, h: layout.menuH };
    }
    return { top: 0, left: 0, w: 0, h: 0 };
  };

  /** Saved own-descriptors so the prototype is left exactly as found — some
   * of these live on Element.prototype, where an own-prop delete is the
   * restore and a redefine would MINT one. */
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const stub = (key: string, get: (el: HTMLElement) => number): void => {
    originals.set(key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key));
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get(this: HTMLElement) {
        return get(this);
      },
      // scrollTop is written by jsdom's own scrolling paths; swallow it.
      set() {},
    });
  };
  const isBody = (el: HTMLElement): boolean =>
    el.getAttribute("data-testid") === "transcript-body";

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

  const word = (i: number) =>
    container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
  const click = async (el: HTMLElement, shiftKey = false) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey }));
    });
  };
  const clickTestid = async (testid: string) => {
    await click(container.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!);
  };
  const menu = () => container.querySelector<HTMLElement>('[data-testid="transcript-selection-menu"]');

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as typeof HTMLCanvasElement.prototype.getContext;
    layout = {
      wordTop: () => 40,
      wordLeft: (i) => 20 + i * 50,
      wordW: 30,
      wordH: 20,
      menuW: 200,
      menuH: 40,
      bodyW: 400,
      bodyH: 400,
      scrollTop: 0,
    };
    stub("offsetTop", (el) => boxOf(el).top);
    stub("offsetLeft", (el) => boxOf(el).left);
    stub("offsetWidth", (el) => boxOf(el).w);
    stub("offsetHeight", (el) => boxOf(el).h);
    stub("clientWidth", (el) => (isBody(el) ? layout.bodyW : 0));
    stub("clientHeight", (el) => (isBody(el) ? layout.bodyH : 0));
    stub("scrollTop", (el) => (isBody(el) ? layout.scrollTop : 0));
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    HTMLCanvasElement.prototype.getContext = origGetContext;
    for (const [key, desc] of originals) {
      if (desc) Object.defineProperty(HTMLElement.prototype, key, desc);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
    }
    originals.clear();
  });

  it('pins the bar, the flyout and both popovers to dir="ltr" — chrome, not content', async () => {
    // The field screenshot: an Urdu transcript's bar read `word 1 · Delete ·
    // Timing · Edit` because the row inherited the body's rtl base.
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["سلام", "دنیا"])] }));
    });
    expect(
      container.querySelector('[data-testid="transcript-body"]')!.getAttribute("dir"),
    ).toBe("rtl");
    await click(word(0));
    expect(menu()!.getAttribute("dir")).toBe("ltr");
    await clickTestid("transcript-delete-menu");
    expect(
      container.querySelector('[data-testid="transcript-delete-flyout"]')!.getAttribute("dir"),
    ).toBe("ltr");
    await clickTestid("transcript-timing");
    expect(
      container.querySelector('[data-testid="transcript-timing-popover"]')!.getAttribute("dir"),
    ).toBe("ltr");
    await clickTestid("transcript-timing-cancel");
    await clickTestid("transcript-edit-range");
    const pop = container.querySelector('[data-testid="transcript-range-popover"]')!;
    expect(pop.getAttribute("dir")).toBe("ltr");
    // …but the box holding TRANSCRIPT text keeps a first-strong base, or an
    // Urdu rewrite would type left-to-right inside LTR chrome.
    expect(
      pop.querySelector('[data-testid="transcript-range-edit"]')!.getAttribute("dir"),
    ).toBe("auto");
  });

  it("orders the row Edit · Timing · Delete ▾, with the count LAST", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    const bar = menu()!;
    expect(Array.from(bar.querySelectorAll('[role="menuitem"]')).map((e) => e.textContent)).toEqual([
      "Edit",
      "Timing",
      "Delete ▾",
    ]);
    // The muted count is a readout, not an action — it trails the actions.
    expect(bar.lastElementChild!.textContent).toBe("1 word");
  });

  it("centres the bar on the selection's union and clamps it inside the pane", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    // Words 0 and 2 share a line here: union [20, 150), centre 85, so a
    // 200px bar wants left 85 − 100 = −15 and takes the 8px margin instead.
    await click(word(0));
    await click(word(2), true);
    expect(menu()!.style.left).toBe("8px");
    // Six px under the word's own line (top 40 + height 20 + 6).
    expect(menu()!.style.top).toBe("66px");
    // Shift the anchor right: the centre now clears both margins.
    layout.wordLeft = (i) => 100 + i * 50;
    await click(word(1));
    // Single word: the union IS the word — left 150, centre 165, minus half
    // the 200px bar.
    expect(menu()!.style.left).toBe("65px");
  });

  it("anchors to the LAST word when the endpoints wrapped onto different lines", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    // Word 2 wrapped: its own line, its own left. The union across a wrap
    // spans the whole pane and its centre means nothing.
    layout.wordTop = (i) => (i === 2 ? 80 : 40);
    layout.wordLeft = (i) => (i === 2 ? 120 : 20 + i * 50);
    await click(word(0));
    await click(word(2), true);
    expect(menu()!.style.top).toBe("106px");
    expect(menu()!.style.left).toBe("35px");
  });

  it("flips ABOVE the anchor when the bar would fall past the body's visible bottom", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    // The anchor sits near the bottom of a scrolled 150px window [500, 650):
    // below (626) plus the bar (40) overruns it, and above (554) does not.
    layout.wordTop = () => 600;
    layout.bodyH = 150;
    layout.scrollTop = 500;
    await click(word(0));
    expect(menu()!.style.top).toBe(`${600 - 40 - 6}px`);
  });

  it("re-measures for the TALLER popovers — they replace the bar at the same anchor", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    layout.wordTop = () => 300;
    await click(word(0));
    // The 40px bar fits below the word inside the 400px window.
    expect(menu()!.style.top).toBe("326px");
    // The timing popover is 160px tall: below (326 + 160) overruns the
    // window, so the SAME anchor must flip it above. Without the re-measure
    // it inherited the bar's placement and hung off the bottom of the pane.
    layout.menuH = 160;
    layout.menuW = 300;
    await clickTestid("transcript-timing");
    const pop = container.querySelector<HTMLElement>('[data-testid="transcript-timing-popover"]')!;
    expect(pop.style.top).toBe(`${300 - 160 - 6}px`);
    // 300 wide in a 400 pane, centred on a 30px word at 20 → clamped left.
    expect(pop.style.left).toBe("8px");
  });
});

/**
 * The timing handle drag (2026-08-18 round 5). Field report: "dragged and
 * left the mouse button and it was still dragging." The listeners lived on
 * the 10px handle and relied on a `setPointerCapture` whose every failure was
 * swallowed, so a pointer that left the strip — which every real drag does
 * immediately — lost both the moves and the UP; and the drag lived in a ref
 * no close path cleared, so a stale `startX` made the next BARE HOVER jump
 * the handle. Window listeners plus drag-as-state are the fix.
 */

describe("TranscriptPanel over REBUILT live lines (cut-review rework)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  /** The last render cut source 5..7; the user's veto revives it. */
  const proposal: Segment[] = [
    { srcIn: 0, srcOut: 5, kind: "keep" },
    { srcIn: 5, srcOut: 7, kind: "remove", reason: "pause", confidence: 0.9 },
    { srcIn: 7, srcOut: 10, kind: "keep" },
  ];
  /** "during" is the revived word — inside the stretch the render removed. */
  const transcript = {
    language: "en",
    words: [
      { text: "early", start: 3, end: 3.3 },
      { text: "during", start: 6, end: 6.3 },
      { text: "late", start: 8, end: 8.3 },
    ],
  };

  function Harness({ onDeleteWords }: { onDeleteWords?: (plan: DeleteWordsPlan) => void }) {
    const edits = useEdits();
    const playerRef = useRef(null as unknown as PlayerRef);
    // App's own composition, collapsed: `livePreviewMap` → the live clock →
    // `rebuildCaptionTrack` over the doc the user is editing RIGHT NOW, which
    // is why it lives inside the render rather than beside the fixture.
    const clocks = livePreviewMap(
      proposal,
      { reasons: { pause: false } },
      [],
      new TimeMap(proposal).spans,
    )!;
    const track = rebuildCaptionTrack(transcript, clocks.newMap, edits.doc, {
      breakpoints: [],
      landscape: false,
    });
    return React.createElement(
      "div",
      null,
      React.createElement("div", {
        "data-testid": "captions-doc",
        children: JSON.stringify(edits.doc.captions),
      }),
      React.createElement("div", {
        "data-testid": "hidden-doc",
        children: JSON.stringify(edits.doc.captionWordsHidden),
      }),
      React.createElement(TranscriptPanel, {
        baseLines: track.baseLines,
        liveLines: track.liveLines,
        // DISTINCT from `liveLines` here, unlike the older harnesses: the hide
        // below removes a word, and the timing surfaces must key against the
        // surviving track (`postHideLineIndices`).
        timingLines: track.timingLines,
        workdir: null,
        fps: 30,
        playerRef,
        edits,
        onDeleteWords: (plan) => {
          onDeleteWords?.(plan);
          edits.hideCaptionWords(plan.words);
        },
        width: 300,
        // App's `identitySec`, both directions — the phase-2 wiring.
        toPlayerSec: (sec: number) => sec,
        fromPlayerSec: (sec: number) => sec,
      }),
    );
  }

  const word = (i: number) =>
    container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
  const click = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  };
  const keydown = async (key: string) => {
    const body = container.querySelector<HTMLElement>('[data-testid="transcript-body"]')!;
    await act(async () => {
      body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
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
  });

  it("the revived word is ON SCREEN, in spoken order", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, {}));
    });
    expect([word(0).textContent, word(1).textContent, word(2).textContent]).toEqual([
      "early",
      "during",
      "late",
    ]);
  });

  it("retyping the revived word writes its SOURCE key — the gesture that was impossible", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, {}));
    });
    await act(async () => {
      word(1).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    const input = container.querySelector<HTMLInputElement>('[data-testid="transcript-edit"]')!;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "DURING",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.blur();
    });
    // Keyed by SOURCE time (6s → w6000), so the edit outlives the veto: the
    // next render bakes the revived stretch in and the key still finds it.
    const doc = JSON.parse(container.querySelector('[data-testid="captions-doc"]')!.textContent!);
    expect(doc).toEqual({ w6000: { text: "DURING", was: "during" } });
    // And it lands on the rebuilt lines the panel re-renders from.
    expect(word(1).textContent).toBe("DURING");
  });

  it("hiding the revived word lands, and it stays on screen struck through", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, {}));
    });
    await click(word(1));
    await keydown("Delete");
    expect(JSON.parse(container.querySelector('[data-testid="hidden-doc"]')!.textContent!)).toEqual({
      w6000: { was: "during" },
    });
    // The pre-hide stream is what renders, so the word is still selectable
    // and restorable — the same contract the old-clock wiring had.
    expect(word(1).textContent).toBe("during");
    expect(word(1).style.textDecoration).toBe("line-through");
  });

  it("the delete PLAN's window is LIVE-clock seconds — what routes App's `src` resolution", async () => {
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      root.render(React.createElement(Harness, { onDeleteWords: (p) => plans.push(p) }));
    });
    await click(word(1));
    await keydown("Delete");
    expect(plans).toHaveLength(1);
    // Source 6 plays at 6 with the pause revived. On the OLD clock output 6
    // is source 8 — a different word entirely — which is exactly why App
    // resolves this window's `src` through `clock.toSourceSec` (live) rather
    // than `oldToSourceSec` whenever these rebuilt streams are the ones fed,
    // routed on the SAME boolean that chose them.
    expect(plans[0]!.windows).toHaveLength(1);
    expect(plans[0]!.windows[0]!.startSec).toBeCloseTo(6, 6);
    expect(plans[0]!.windows[0]!.endSec).toBeCloseTo(6.3, 6);
    expect(plans[0]!.words).toEqual([{ srcStart: 6, was: "during" }]);
  });
});
