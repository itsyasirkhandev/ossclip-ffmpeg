import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach } from "vitest";
import type { CaptionLine } from "@ossclip/core/browser";
import { TranscriptPanel } from "../src/TranscriptPanel";
import type { DeleteWordsPlan } from "../src/deleteWords";
import { useEdits } from "../src/useEdits";

export function createTranscriptDomHelpers(getContainer: () => HTMLDivElement) {
  const word = (i: number) =>
    getContainer().querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
  const click = async (el: HTMLElement, shiftKey = false) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey }));
    });
  };
  const menu = () => getContainer().querySelector('[data-testid="transcript-selection-menu"]');
  return { word, click, menu };
}

export function mountTranscriptTestContainer() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
  return { container, root };
}

export function createSelectionSuite() {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  /** One line of anchored words, 0.3s apart, srcStart offset so the SOURCE
   * key is visibly distinct from the output start. */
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

  /** A line whose SECOND word predates source anchors (no `srcStart`). */
  const withAnchorless = (): CaptionLine => ({
    words: [
      { text: "alpha", start: 0, end: 0.3, srcStart: 10 },
      { text: "beta", start: 0.3, end: 0.6 } as CaptionLine["words"][number],
    ],
    start: 0,
    end: 0.6,
  });

  function Harness({
    lines,
    baseLines,
    seekTo,
    onDeleteWords,
    onFrame,
    toPlayerSec,
  }: {
    lines: CaptionLine[];
    /** Pristine pre-edit lines when they differ from the live ones — the
     * base-`was` capture assertions need the two to diverge. */
    baseLines?: CaptionLine[];
    seekTo?: (frame: number) => void;
    /** Spy on the plan the Delete gesture hands App. */
    onDeleteWords?: (plan: DeleteWordsPlan) => void;
    /** Captures the panel's frameupdate listener so a test can DRIVE the
     * playhead — the underline-composition assertions need `currentIndex`
     * set, and only the player event sets it. */
    onFrame?: (fire: (frame: number) => void) => void;
    /** The live-clock mapping App threads under a cleanup veto (step 4
     * follow-up); absent takes the panel's own identity default, exactly
     * like a session with no veto. */
    toPlayerSec?: (sec: number) => number;
  }) {
    const edits = useEdits();
    // A fake player rather than a null ref: the seek-suppression assertion
    // needs `seekTo` observable, and the frameupdate effect needs the
    // listener pair to exist.
    const playerRef = useRef({
      seekTo: seekTo ?? (() => {}),
      addEventListener: (name: string, cb: (e: { detail: { frame: number } }) => void) => {
        if (name === "frameupdate") onFrame?.((frame) => cb({ detail: { frame } }));
      },
      removeEventListener: () => {},
    } as unknown as PlayerRef);
    return React.createElement(
      "div",
      null,
      React.createElement("div", {
        "data-testid": "hidden-doc",
        children: JSON.stringify(edits.doc.captionWordsHidden),
      }),
      React.createElement("div", {
        "data-testid": "range-doc",
        children: JSON.stringify(edits.doc.captionRangeEdits),
      }),
      React.createElement("div", {
        "data-testid": "captions-doc",
        children: JSON.stringify(edits.doc.captions),
      }),
      React.createElement(TranscriptPanel, {
        baseLines: baseLines ?? lines,
        liveLines: lines,
        // No hides in this harness, so the timed track IS the rendered one —
        // App passes the post-hide lines (`postHideLineIndices`).
        timingLines: lines,
        workdir: null,
        fps: 30,
        playerRef,
        edits,
        // App's shape, collapsed for the harness: the spy stands in for the
        // modal opening, and the caption-only arm — the modal's preselected
        // default — is applied immediately so the hide-layer assertions
        // below exercise the same reducer path App's confirm does.
        onDeleteWords: (plan) => {
          onDeleteWords?.(plan);
          edits.hideCaptionWords(plan.words);
        },
        width: 300,
        ...(toPlayerSec ? { toPlayerSec } : {}),
      }),
    );
  }

  const { word, click, menu } = createTranscriptDomHelpers(() => container);
  const keydown = async (key: string) => {
    const body = container.querySelector<HTMLElement>('[data-testid="transcript-body"]')!;
    await act(async () => {
      body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  };
  // The selection bar (2026-08-18, round 3: a horizontal row anchored INSIDE
  // the scrollable body) — the item testids carried over from the old header
  // toolbar and vertical menu, so tests re-anchor rather than rewrite.
  /** Both delete scopes live behind the bar's Delete ▾ flyout now. */
  const openDeleteFlyout = async () => {
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="transcript-delete-menu"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  };
  const hiddenDoc = () =>
    JSON.parse(container.querySelector('[data-testid="hidden-doc"]')!.textContent!);
  const rangeDoc = () =>
    JSON.parse(container.querySelector('[data-testid="range-doc"]')!.textContent!);
  const captionsDoc = () =>
    JSON.parse(container.querySelector('[data-testid="captions-doc"]')!.textContent!);
  const origGetContext = HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    ({ container, root } = mountTranscriptTestContainer());
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    HTMLCanvasElement.prototype.getContext = origGetContext;
  });


  return {
    get container() { return container; },
    get root() { return root; },
    line, withAnchorless, Harness, word, click, keydown, menu, openDeleteFlyout, hiddenDoc, rangeDoc, captionsDoc,
  };
}
