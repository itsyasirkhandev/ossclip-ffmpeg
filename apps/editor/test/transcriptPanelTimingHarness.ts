import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach } from "vitest";
import {
  applyCaptionLineTiming,
  applyCaptionLineWindows,
  applyCaptionWordHides,
  captionKeyFor,
  TimeMap,
  type CaptionLine,
} from "@ossclip/core/browser";
import { TranscriptPanel } from "../src/TranscriptPanel";
import { useEdits } from "../src/useEdits";
import { createTranscriptDomHelpers, mountTranscriptTestContainer } from "./transcriptPanelSelectionHarness";

export function createTimingSuite() {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origPlay = HTMLMediaElement.prototype.play;
  const origPause = HTMLMediaElement.prototype.pause;
  const origCurrentTime = Object.getOwnPropertyDescriptor(
    HTMLMediaElement.prototype,
    "currentTime",
  );
  /** Every `play()` the widget's audio element received, with the
   * `currentTime` it was told to start from. */
  let plays: number[] = [];
  let pauses = 0;

  /**
   * Three captions, GAP-FREE: every word chains onto the next, every line
   * ends exactly where the next begins, and each line's window is its own
   * words' extent. `srcStart` is the output start + 10 — a distinct key space
   * (§137), so a test that confused source and output time fails instead of
   * passing by coincidence, and an identity-plus-offset source map, which is
   * what a workdir with no cut inside the window has.
   */
  const packed = (): CaptionLine[] => [
    {
      start: 0,
      end: 1.2,
      words: [
        { text: "one", start: 0, end: 0.6, srcStart: 10 },
        { text: "two", start: 0.6, end: 1.2, srcStart: 10.6 },
      ],
    },
    {
      start: 1.2,
      end: 2.4,
      words: [
        { text: "three", start: 1.2, end: 1.8, srcStart: 11.2 },
        { text: "four", start: 1.8, end: 2.4, srcStart: 11.8 },
      ],
    },
    {
      start: 2.4,
      end: 3.6,
      words: [
        { text: "five", start: 2.4, end: 3, srcStart: 12.4 },
        { text: "six", start: 3, end: 3.6, srcStart: 13 },
      ],
    },
  ];

  /** The three lines' keys — each caption is addressed by its FIRST word's
   * source anchor (`applyCaptionLineWindows`). */
  const LINE_A = "w10000";
  const LINE_B = "w11200";
  const LINE_C = "w12400";

  /** Caption B's derived SOURCE span, and the whole track's. */
  const B = { start: 11.2, end: 12.4 };

  /**
   * The clock this fixture's `srcStart`s imply: one kept span from source 10,
   * landing at output 0. The `timed-lines` probe below needs it because a
   * window is stored in source seconds and the caption track speaks output
   * ones — which is exactly what `applyCaptionLineWindows` converts.
   */
  const MAP = new TimeMap([{ srcIn: 10, srcOut: 23.6, kind: "keep" }]);

  function Harness({
    lines,
    seeds,
    seekTo,
    onPlay,
  }: {
    lines: CaptionLine[];
    /** Pre-stored WINDOWS — the marker tests need the doc primed (the
     * seedRange idiom). */
    seeds?: Array<{ srcStart: number; window: { srcStart: number; srcEnd: number } }>;
    /** The MAIN player's seek, which the widget must never call: the tool
     * plays its own audio element now. */
    seekTo?: (frame: number) => void;
    onPlay?: () => void;
  }) {
    const edits = useEdits();
    const playerRef = useRef({
      seekTo: seekTo ?? (() => {}),
      play: onPlay ?? (() => {}),
      pause: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as PlayerRef);
    const seeded = useRef(false);
    React.useEffect(() => {
      if (!seeds || seeded.current) return;
      seeded.current = true;
      edits.patchCaptionLineWindows(seeds);
    });
    // App's own layer order, collapsed to the two layers this suite
    // exercises: the panel RENDERS the pre-hide lines (a hidden word stays on
    // screen, struck through) while the window layer runs on the POST-hide
    // ones, which is the whole reason `timingLines` is a separate prop.
    const timingLines = applyCaptionWordHides(lines, edits.doc.captionWordsHidden).lines;
    return React.createElement(
      "div",
      null,
      // The doc probe: what the reducer actually stored, without reaching
      // into the hook.
      React.createElement("div", {
        "data-testid": "timing-doc",
        children: JSON.stringify(edits.doc.captionLineWindows),
      }),
      // What the RENDER will actually show: core's own apply pass over the
      // timed track, through the same map produce would use. A stored window
      // that addresses no post-hide line leaves this identical to the input,
      // which is the "it looks stored but the caption never moves" failure in
      // its observable form.
      React.createElement("div", {
        "data-testid": "timed-lines",
        children: JSON.stringify(
          applyCaptionLineWindows(timingLines, edits.doc.captionLineWindows, MAP).lines.map((l) => [
            Number(l.start.toFixed(4)),
            Number(l.end.toFixed(4)),
          ]),
        ),
      }),
      // A placement's promise is ONE undo step for the whole gesture, however
      // many captions — which only the hook's own undo can prove.
      React.createElement("button", {
        "data-testid": "timing-undo",
        onClick: () => edits.undo(),
      }),
      React.createElement(TranscriptPanel, {
        baseLines: lines,
        // The panel is fed the PRE-timing stream (App.tsx passes the
        // post-range, pre-hide lines).
        liveLines: lines,
        timingLines,
        workdir: null,
        fps: 30,
        playerRef,
        edits,
        onDeleteWords: () => {},
        width: 300,
      }),
    );
  }

  const { word, click, menu } = createTranscriptDomHelpers(() => container);
  const clickTestid = async (testid: string) => {
    await click(container.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!);
  };
  const widget = () => container.querySelector('[data-testid="transcript-timing-popover"]');
  const audioEl = () =>
    container.querySelector<HTMLAudioElement>('[data-testid="transcript-timing-audio"]')!;
  const timingDoc = () =>
    JSON.parse(container.querySelector('[data-testid="timing-doc"]')!.textContent!);
  /** The timed track core would render — `[start, end]` per post-hide line. */
  const timedLines = (): Array<[number, number]> =>
    JSON.parse(container.querySelector('[data-testid="timed-lines"]')!.textContent!);
  /** Open the widget over word `i` — select it, then hit Timing. */
  const openOn = async (i: number) => {
    await click(word(i));
    await clickTestid("transcript-timing");
  };
  /** The same, over the word run `from…to` — shift-click extends. */
  const openRun = async (from: number, to: number) => {
    await click(word(from));
    await click(word(to), true);
    await clickTestid("transcript-timing");
  };
  const spanText = () =>
    container.querySelector('[data-testid="transcript-timing-span"]')!.textContent;
  /** Drag a handle by dispatching pointer-typed MouseEvents (jsdom has no
   * PointerEvent constructor; React dispatches on the TYPE, and the handler
   * only reads clientX). The move and the release go to WINDOW, where a real
   * drag's events land the moment the pointer leaves the 12px zone. */
  const dragHandle = async (testid: string, fromX: number, toX: number) => {
    const h = container.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!;
    await act(async () => {
      h.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: fromX }),
      );
    });
    await act(async () => {
      window.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: toX }),
      );
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true }));
    });
  };
  /** Move the widget's audio element and let it say so, the way a real
   * element does several times a second while it plays. */
  const timeupdate = async (at: number) => {
    await act(async () => {
      audioEl().currentTime = at;
      audioEl().dispatchEvent(new Event("timeupdate"));
    });
  };
  /**
   * The px→seconds factor for a one-caption selection on caption B: its
   * source span ±10s (`timingAudioWindow`), clamped at 0 on the left and NOT
   * on the right — jsdom decodes no audio and its `<audio>` reports no
   * duration, so nothing tells the widget where the recording ends. 21.2s
   * over the 560px canvas.
   */
  const SEC_PER_PX = (B.end + 10 - Math.max(0, B.start - 10)) / 560;
  /** The same for a selection of captions A AND B (source 10 → 12.4): its
   * window is [0, 22.4], so 0.04 s/px exactly. */
  const SEC_PER_PX_AB = (12.4 + 10 - Math.max(0, 10 - 10)) / 560;

  beforeEach(() => {
    ({ container, root } = mountTranscriptTestContainer());
    // jsdom implements no media PLAYBACK at all (`play()` throws "Not
    // implemented" and `currentTime` is read-only), so the element is stubbed
    // the way the Player has always been stubbed in this file: the assertions
    // are about what the widget ASKS the audio to do, never about sound.
    plays = [];
    pauses = 0;
    HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      plays.push(this.currentTime);
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
      pauses++;
    };
    Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
      configurable: true,
      get(this: { _t?: number }) {
        return this._t ?? 0;
      },
      set(this: { _t?: number }, v: number) {
        this._t = v;
      },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLMediaElement.prototype.play = origPlay;
    HTMLMediaElement.prototype.pause = origPause;
    if (origCurrentTime) {
      Object.defineProperty(HTMLMediaElement.prototype, "currentTime", origCurrentTime);
    }
  });


  return {
    get container() { return container; },
    get root() { return root; },
    get plays() { return plays; },
    get pauses() { return pauses; },
    packed, LINE_A, LINE_B, B, Harness, word, click, clickTestid, widget, menu, audioEl, timingDoc, timedLines, openOn, openRun, spanText, dragHandle, timeupdate, SEC_PER_PX, SEC_PER_PX_AB,
  };
}
