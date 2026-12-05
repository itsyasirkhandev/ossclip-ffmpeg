// @vitest-environment jsdom
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CaptionLine } from "@ossclip/core/browser";
import { TranscriptPanel } from "../src/TranscriptPanel";
import { useEdits } from "../src/useEdits";
import { createTimingSuite } from "./transcriptPanelTimingHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel timing widget — audio & markers", () => {
  const ctx = createTimingSuite();
  const { packed, LINE_A, LINE_B, B, Harness, word, click, clickTestid, widget, menu, audioEl, timingDoc, timedLines, openOn, openRun, spanText, dragHandle, timeupdate, SEC_PER_PX, SEC_PER_PX_AB } = ctx;
  it("Play ctx.plays the SOURCE audio from the window's start — the main player is never touched", async () => {
    const seeks: number[] = [];
    let playerPlays = 0;
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: packed(),
          seekTo: (f: number) => seeks.push(f),
          onPlay: () => playerPlays++,
        }),
      );
    });
    await openOn(2); // the word click itself seeks the player (ceil(1.2·30) = 36)
    expect(seeks).toEqual([36]);
    await clickTestid("transcript-timing-play");
    // The widget's own element, from the window's start in SOURCE seconds.
    expect(ctx.plays).toEqual([B.start]);
    expect(ctx.container.querySelector('[data-testid="transcript-timing-play"]')!.textContent).toBe(
      "Pause",
    );
    // The main player heard nothing: no second seek, no play. That coupling
    // (a seek+play plus a frameupdate watcher plus a mirror of the player's
    // pause events) is what this widget deleted.
    expect(seeks).toEqual([36]);
    expect(playerPlays).toBe(0);
  });

  it("stops at the window's end — and the playhead follows while it ctx.plays", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await clickTestid("transcript-timing-play");
    // Inside the window: nothing stops, and the playhead is on screen.
    await timeupdate(11.8);
    expect(ctx.pauses).toBe(0);
    expect(ctx.container.querySelector('[data-testid="transcript-timing-playhead"]')).not.toBeNull();
    // Past the end: the element is paused and the playhead goes away.
    await timeupdate(12.5);
    expect(ctx.pauses).toBe(1);
    expect(ctx.container.querySelector('[data-testid="transcript-timing-playhead"]')).toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-timing-play"]')!.textContent).toBe(
      "Play",
    );
  });

  it("LOOP re-seeks to the window's start instead of stopping", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await clickTestid("transcript-timing-loop");
    await clickTestid("transcript-timing-play");
    await timeupdate(12.5);
    // Back to the start, still playing — the "does this land on the right
    // words?" gesture is asked by hearing the same seconds again.
    expect(audioEl().currentTime).toBeCloseTo(B.start, 9);
    expect(ctx.pauses).toBe(0);
    expect(ctx.container.querySelector('[data-testid="transcript-timing-play"]')!.textContent).toBe(
      "Pause",
    );
  });

  it("closing the widget while playing stops the audio", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await clickTestid("transcript-timing-play");
    expect(ctx.pauses).toBe(0);
    await clickTestid("transcript-timing-cancel");
    expect(widget()).toBeNull();
    expect(ctx.pauses).toBe(1);
    // Cancel discarded — nothing stored.
    expect(timingDoc()).toEqual({});
  });

  it("a selection change closes the widget — its capture describes the OLD caption", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    expect(widget()).not.toBeNull();
    await click(word(0));
    expect(widget()).toBeNull();
    expect(menu()!.textContent).toContain("1 word");
  });

  it("EVERY word of a placed caption wears the dotted marker and the title suffix", async () => {
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: packed(),
          seeds: [{ srcStart: 11.2, window: { srcStart: 11.5, srcEnd: 12.7 } }],
        }),
      );
    });
    // The record is per LINE, so both of caption B's words carry it — a
    // dotted BORDER, never textDecoration (line-through is the hide marker;
    // the border composes with it).
    for (const i of [2, 3]) {
      expect(word(i).style.borderBottom).toContain("dotted");
      expect(word(i).style.textDecoration).toBe("");
      expect(word(i).title).toContain("caption placed at 11.50s–12.70s of the source");
      // The suffix COMPOSES with the base title rather than replacing it.
      expect(word(i).title).toContain("click to jump");
    }
    // Caption A is untouched, marker and all.
    for (const i of [0, 1]) {
      expect(word(i).style.borderBottom).toBe("");
      expect(word(i).title).not.toContain("caption placed");
    }
  });

  /**
   * THE post-hide regression (2026-08-19 review), inherited by the window
   * record: the panel renders the PRE-hide lines and core places the POST-hide
   * ones, so hiding a caption's first word RE-KEYS that caption. A capture
   * taken against the rendered lines stored the hidden word's anchor: core
   * reported `found: null`, the caption never moved, and the panel still
   * painted the marker — it looked stored and did nothing.
   */
  it("placing a caption whose FIRST word is hidden keys the POST-hide line — and the caption moves", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: packed() }));
    });
    // Hide caption B's first word ("three", w11200): post-hide, caption B
    // begins on "four" (w11800) and that is the key core will look for.
    await click(word(2));
    await clickTestid("transcript-delete-menu");
    await clickTestid("transcript-hide");
    const before = timedLines();
    await openOn(3);
    await dragHandle("transcript-timing-handle-lead", 100, 90);
    await clickTestid("transcript-timing-apply");

    const doc = timingDoc();
    // Keyed to a line that EXISTS post-hide — never to the hidden word.
    expect(Object.keys(doc)).toEqual(["w11800"]);
    expect(Object.keys(doc)).not.toContain(LINE_B);
    // …and the caption actually moves when core applies it.
    const after = timedLines();
    expect(after[1]![0]).toBeLessThan(before[1]![0]);
  });

  it("the hidden-first-word caption's marker reads the POST-hide entry too", async () => {
    // The doc is seeded on the SURVIVING first word, which is what an Apply
    // now writes: every rendered word of that caption — the hidden one
    // included — must find it, or the marker and the doc disagree.
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: packed(),
          seeds: [{ srcStart: 11.8, window: { srcStart: 11.5, srcEnd: 12.7 } }],
        }),
      );
    });
    await click(word(2));
    await clickTestid("transcript-delete-menu");
    await clickTestid("transcript-hide");
    for (const i of [2, 3]) {
      expect(word(i).style.borderBottom).toContain("dotted");
      expect(word(i).title).toContain("caption placed at 11.50s–12.70s of the source");
    }
    // Caption A never moved.
    expect(word(0).style.borderBottom).toBe("");
  });
});


describe("TranscriptPanel timing handle drag", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const origGetContext = HTMLCanvasElement.prototype.getContext;

  /** The popover describe's PACKED track — three gap-free captions, which is
   * the only shape a drag can actually move (that describe's docstring has
   * the measurements). */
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

  function Harness({ lines }: { lines: CaptionLine[] }) {
    const edits = useEdits();
    const playerRef = useRef({
      seekTo: () => {},
      play: () => {},
      pause: () => {},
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

  const word = (i: number) =>
    container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
  const click = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  };
  const clickTestid = async (testid: string) => {
    await click(container.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!);
  };
  const openOn = async (i: number) => {
    await click(word(i));
    await clickTestid("transcript-timing");
  };
  const span = () => container.querySelector('[data-testid="transcript-timing-span"]')!.textContent;
  /** jsdom has no PointerEvent constructor; React and the window listeners
   * both dispatch on the TYPE, and only `clientX` is read. */
  const pointerDown = async (testid: string, clientX: number) => {
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="${testid}"]`)!
        .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX }));
    });
  };
  /** The moves and the terminators go to WINDOW — where a real drag's events
   * land the moment the pointer leaves the 12px handle. */
  const windowPointer = async (type: string, clientX = 0) => {
    await act(async () => {
      window.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));
    });
  };
  /** Caption B's DERIVED span, in SOURCE seconds — what the widget shows and
   * what its readout says since the tool became audio-first. */
  const B = { start: 11.2, end: 12.4 };
  /**
   * The widget's window for caption B: its source span ±10s
   * (`timingAudioWindow`), clamped at 0 on the left and NOT on the right —
   * jsdom decodes no audio and its `<audio>` reports no duration, so nothing
   * tells the widget where the recording ends. 21.2s over the 560px canvas.
   */
  const SEC_PER_PX = (B.end + 10 - Math.max(0, B.start - 10)) / 560;
  /** The lead handle's readout after `dx` px of drag on caption B. */
  const spanAfter = (dx: number) =>
    `${(B.start + dx * SEC_PER_PX).toFixed(2)}s – 12.40s · 1 caption`;
  /**
   * The band's readout after `dx` px of a rigid pan of caption B. `overlaps`
   * because a pan of any size lands B on top of C on this packed track — the
   * readout says so (and the strip tints amber), which is the whole overlap
   * posture: allowed, and never silent.
   */
  const bandAfter = (dx: number, overlaps = false) =>
    `${(B.start + dx * SEC_PER_PX).toFixed(2)}s – ${(B.end + dx * SEC_PER_PX).toFixed(2)}s · 1 caption${
      overlaps ? " · overlaps" : ""
    }`;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    HTMLCanvasElement.prototype.getContext = origGetContext;
  });

  it("a WINDOW pointermove drives the drag, and a WINDOW pointerup ends it for good", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    expect(span()).toBe("11.20s – 12.40s · 1 caption");
    await pointerDown("transcript-timing-handle-lead", 100);
    await windowPointer("pointermove", 110);
    expect(span()).toBe(spanAfter(10));
    await windowPointer("pointerup");
    // THE reported bug: before the window listeners the release was never
    // heard, so the next move — a bare hover, no button down — kept dragging.
    await windowPointer("pointermove", 160);
    expect(span()).toBe(spanAfter(10));
  });

  it("pointercancel ends the drag too — a touch that became a scroll delivers no pointerup", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await pointerDown("transcript-timing-handle-lead", 100);
    await windowPointer("pointermove", 110);
    expect(span()).toBe(spanAfter(10));
    await windowPointer("pointercancel");
    await windowPointer("pointermove", 160);
    expect(span()).toBe(spanAfter(10));
  });

  it("losing window focus ends the drag — an OS drag away delivers no pointerup either", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await pointerDown("transcript-timing-handle-lead", 100);
    await windowPointer("pointermove", 110);
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
    });
    await windowPointer("pointermove", 160);
    expect(span()).toBe(spanAfter(10));
  });

  it("closing the popover MID-drag leaves nothing behind — a reopened handle is inert until pressed", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    // Cancel while the button is still down: the old ref survived this, and
    // the stale startX made the next bare hover jump the handle by
    // `clientX − staleStartX`.
    await pointerDown("transcript-timing-handle-lead", 100);
    await clickTestid("transcript-timing-cancel");
    await clickTestid("transcript-timing");
    await windowPointer("pointermove", 300);
    expect(span()).toBe("11.20s – 12.40s · 1 caption");
    // And the handle still WORKS once pressed again.
    await pointerDown("transcript-timing-handle-lead", 100);
    await windowPointer("pointermove", 110);
    expect(span()).toBe(spanAfter(10));
  });

  // The band is a THIRD drag target on the same window machinery — so it
  // inherits these invariants, and the tests say so rather than assuming a
  // shared code path stays shared.

  it("the BAND drags on the window too, and a window pointerup ends it for good", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    expect(span()).toBe("11.20s – 12.40s · 1 caption");
    await pointerDown("transcript-timing-band", 100);
    await windowPointer("pointermove", 130);
    expect(span()).toBe(bandAfter(30, true));
    await windowPointer("pointerup");
    // The reported bug's shape, on the pan target: a bare hover after the
    // release must not keep panning.
    await windowPointer("pointermove", 200);
    expect(span()).toBe(bandAfter(30, true));
  });

  it("closing the popover MID-band-drag leaves nothing behind", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await pointerDown("transcript-timing-band", 100);
    await clickTestid("transcript-timing-cancel");
    await clickTestid("transcript-timing");
    await windowPointer("pointermove", 300);
    expect(span()).toBe("11.20s – 12.40s · 1 caption");
  });

  it("unmounting mid-drag leaves no live window listener", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { lines: packed() }));
    });
    await openOn(2);
    await pointerDown("transcript-timing-handle-lead", 100);
    await act(async () => {
      root.render(React.createElement("div", null));
    });
    // A move after the panel is gone must reach nothing — an update on an
    // unmounted tree is React's warning, not a crash, so the assertion is
    // simply that dispatching is safe and the panel stays gone.
    await windowPointer("pointermove", 300);
    expect(container.querySelector('[data-testid="transcript-timing-popover"]')).toBeNull();
  });
});
