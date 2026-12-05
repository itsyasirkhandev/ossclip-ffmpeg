// @vitest-environment jsdom
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { captionKeyFor, type CaptionLine } from "@ossclip/core/browser";
import { TranscriptPanel } from "../src/TranscriptPanel";
import { useEdits } from "../src/useEdits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel retype guard (§137)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  /** A word as a REPAIRED file holds it. */
  const anchored = (text: string, start: number, srcStart: number): CaptionLine => ({
    words: [{ text, start, end: start + 0.3, srcStart }],
    start,
    end: start + 0.3,
  });

  /** A word as a pre-§137 file holds it: no `srcStart` at all. */
  const legacy = (text: string, start: number): CaptionLine => ({
    words: [{ text, start, end: start + 0.3 } as CaptionLine["words"][number]],
    start,
    end: start + 0.3,
  });

  function Harness({ lines }: { lines: CaptionLine[] }) {
    const edits = useEdits();
    const playerRef = useRef<PlayerRef>(null);
    // The doc is rendered so the assertions can read what the retype wrote
    // without reaching into the hook.
    return React.createElement(
      "div",
      null,
      React.createElement("div", {
        "data-testid": "doc",
        children: JSON.stringify(edits.doc.captions),
      }),
      React.createElement(TranscriptPanel, {
        baseLines: lines,
        liveLines: lines,
        // No hides in this harness, so the timed track IS the rendered one —
        // App passes the post-hide lines (`postHideLineIndices`).
        timingLines: lines,
        workdir: null,
        fps: 30,
        playerRef,
        edits,
        onDeleteWords: () => {},
        width: 300,
      }),
    );
  }

  const dblclick = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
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

  it("refuses to open the retype box on a word with no source anchor", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [legacy("Claude", 0.09)] }));
    });
    await dblclick(container.querySelector<HTMLElement>('[data-testid="transcript-word-0"]')!);
    expect(container.querySelector('[data-testid="transcript-edit"]')).toBeNull();
  });

  it("opens, and writes the SOURCE key, on a word that has one", async () => {
    // The other half of the guard: it must refuse the anchorless word without
    // refusing every word. Without this, deleting the retype entirely would
    // still pass the test above.
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [anchored("Claude", 0.09, 1.7675)] }));
    });
    await dblclick(container.querySelector<HTMLElement>('[data-testid="transcript-word-0"]')!);
    const input = container.querySelector<HTMLInputElement>('[data-testid="transcript-edit"]')!;
    expect(input).not.toBeNull();

    await act(async () => {
      // React tracks the DOM node's own value to dedupe change events, so a
      // plain `input.value = …` is swallowed; set it through the prototype.
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "CLAWD");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // `autoFocus` put the caret here (the same thing Overlay.test.ts relies
    // on), so a real `blur()` is the gesture the user makes — and React 17+
    // maps `onBlur` to the bubbling `focusout`, which a hand-built
    // non-bubbling `FocusEvent("blur")` would never reach.
    expect(document.activeElement).toBe(input);
    await act(async () => {
      input.blur();
    });

    // Keyed by SOURCE time (1.7675s → w1768), never by the word's OUTPUT start
    // (0.09s → w90) and never by its position ("0").
    const doc = JSON.parse(container.querySelector('[data-testid="doc"]')!.textContent!);
    expect(doc).toEqual({ w1768: { text: "CLAWD", was: "Claude" } });
  });
});

/**
 * RTL + search normalization. An Urdu transcript in an LTR-base paragraph had
 * unclickable words: UAX #9 visually reordered each wrapped line's RTL run
 * while DOM order stayed spoken order, so the span under the cursor was not
 * the word the eye targeted. The fix is a first-strong `dir` on the body plus
 * per-word bidi isolation — and it must not disturb the §65 space text nodes,
 * which are the pane's only line-break opportunities.
 */
describe("TranscriptPanel direction and search normalization", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  /** One line of anchored words, 0.3s apart — the shape a repaired file holds. */
  const line = (texts: string[]): CaptionLine => ({
    words: texts.map((text, i) => ({
      text,
      start: i * 0.3,
      end: i * 0.3 + 0.3,
      srcStart: i * 0.3,
    })),
    start: 0,
    end: texts.length * 0.3,
  });

  function Harness({ lines }: { lines: CaptionLine[] }) {
    const edits = useEdits();
    const playerRef = useRef<PlayerRef>(null);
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

  it('sets dir="rtl" on the body for an Urdu transcript', async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["سلام", "دنیا"])] }));
    });
    const body = container.querySelector('[data-testid="transcript-body"]')!;
    expect(body.getAttribute("dir")).toBe("rtl");
  });

  it('sets dir="ltr" on the body for an English transcript', async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["hello", "world"])] }));
    });
    const body = container.querySelector('[data-testid="transcript-body"]')!;
    expect(body.getAttribute("dir")).toBe("ltr");
  });

  it("keeps the §65 spaces as BARE text nodes BETWEEN the spans, never inside them", async () => {
    // The §65 guard. The space moved INSIDE the preceding span for one
    // release (2026-08-18 round 3, to paint the selection band across the
    // gap) and is back out: a trailing space at the end of a visual line
    // HANGS and costs no width, but inside a padded inline box the box keeps
    // it — the e2e wrap assertion measured scrollWidth 289 vs clientWidth 285
    // on the fixture, exactly one space (CI run 32195920547). The band is
    // bridged by `selectedStyle`'s box-shadow instead, which paints outside
    // the border box and adds nothing to `scrollWidth`.
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line(["سلام", "دنیا"])] }));
    });
    const body = container.querySelector('[data-testid="transcript-body"]')!;
    const bareSpaces = Array.from(body.childNodes).filter(
      (n) => n.nodeType === Node.TEXT_NODE && n.textContent === " ",
    );
    // One per inter-word gap — real whitespace, not a margin (§65: margins
    // are not line-break opportunities).
    expect(bareSpaces).toHaveLength(1);
    // No span carries whitespace of its own.
    const spans = Array.from(body.querySelectorAll('[data-testid^="transcript-word-"]'));
    expect(spans.map((s) => s.textContent)).toEqual(["سلام", "دنیا"]);
    expect(body.textContent).toBe("سلام دنیا");
  });

  it("matches a composed word from a decomposed query (NFC)", async () => {
    // The word carries composed \u0622 (alef-with-madda); the query spells
    // the SAME glyph decomposed (\u0627 alef + \u0653 madda). Escapes, not
    // literals: the two render identically, and a literal would let any tool
    // that normalizes on save quietly rewrite this test into a tautology.
    // Without NFC on both sides, byte-wise `includes` finds nothing.
    const composedWord = "\u0622\u0645";
    const decomposedQuery = "\u0627\u0653\u0645";
    await act(async () => {
      root.render(React.createElement(Harness, { lines: [line([composedWord, "\u062F\u0646\u06CC\u0627"])] }));
    });
    const input = container.querySelector<HTMLInputElement>('[data-testid="transcript-search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, decomposedQuery);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="transcript-match-count"]')!.textContent).toBe(
      "1/1 match",
    );
  });
});

/**
 * Multi-word selection + the caption word-hide layer (§59b, revisited
 * 2026-08-18). The selection is a range over LOGICAL word indices; the hide
 * writes `OverrideDoc.captionWordsHidden` (source-time keys, §137) and the
 * word stays in the transcript struck-through — non-destructive, restorable.
 * Keyboard handling is PANEL-scoped (`onKeyDown` on the focusable body, never
 * a window listener): Overlay owns the global Delete for scenes, and a second
 * window listener would fire both gestures from one keypress.
 */

describe("TranscriptPanel hint and help toggle", () => {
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

  function Harness() {
    const edits = useEdits();
    const playerRef = useRef<PlayerRef>(null);
    return React.createElement(TranscriptPanel, {
      baseLines: [line(["a", "b"])],
      liveLines: [line(["a", "b"])],
      timingLines: [line(["a", "b"])],
      workdir: null,
      fps: 30,
      playerRef,
      edits,
      onDeleteWords: () => {},
      width: 300,
    });
  }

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

  it("shows the one-line hint; the full help is collapsed until ? toggles it", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    expect(container.textContent).toContain(
      "Click to jump · double-click to retype · drag to select",
    );
    expect(container.querySelector('[data-testid="transcript-help"]')).toBeNull();
    const toggle = container.querySelector<HTMLElement>(
      '[data-testid="transcript-help-toggle"]',
    )!;
    await act(async () => {
      toggle.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const help = container.querySelector('[data-testid="transcript-help"]')!;
    // The tightened paragraph keeps the two load-bearing distinctions: the
    // caption-only vs video delete, and the split-a-merged-word tip.
    expect(help.textContent).toContain("captions only");
    expect(help.textContent).toContain("from the video too");
    expect(help.textContent).toContain("split a merged one");
    await act(async () => {
      toggle.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="transcript-help"]')).toBeNull();
  });
});

/**
 * Base lookup by ANCHOR, not position (2026-08-18). Range edits change word
 * COUNT, so positional base/live pairing (`base.words[wi]`) misaligns every
 * word after a rewritten run — mis-titling neighbours the user never touched.
 * A live word with no base match at its anchor was MINTED by a rewrite and is
 * styled as edited, its title naming the range's `was`.
 */
