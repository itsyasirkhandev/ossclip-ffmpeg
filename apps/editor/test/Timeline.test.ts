// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  livePreviewMap,
  previewClockMappers,
  type KeptSpan,
  type SceneCue,
  type Segment,
} from "@ossclip/core/browser";
import { Timeline } from "../src/Timeline";
import { useEdits } from "../src/useEdits";
import { cue, Harness } from "./timelineTestHarness";

describe("Timeline — mousedown blurs a stale-focused field (PLAN 2026-08-04 Task 2, bug 6)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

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

  it("mousedown on the track background blurs a focused input elsewhere in the app", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const field = container.querySelector<HTMLInputElement>('[data-testid="outside-field"]')!;
    field.focus();
    expect(document.activeElement).toBe(field);
    const track = container.querySelector<HTMLElement>('[data-testid="ruler"]')!.nextElementSibling as HTMLElement;
    act(() => {
      track.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 5 }));
    });
    expect(document.activeElement).toBe(document.body);
  });

  it("mousedown on a scene block blurs it too — capture phase on the wrapping strip runs before the block's own bubble-phase handler (and its stopPropagation) ever gets a turn", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const field = container.querySelector<HTMLInputElement>('[data-testid="outside-field"]')!;
    field.focus();
    const block = container.querySelector<HTMLElement>('[data-testid="timeline-block-scene-0"]')!;
    act(() => {
      block.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 5 }));
    });
    expect(document.activeElement).toBe(document.body);
  });
});

/**
 * Field report 2026-08-07: "when I click to select a scene, the play head
 * moves there as well. Which is incorrect." A block click used to select on
 * mousedown and then ALSO seek on mouseup (graphic blocks) or seek on the
 * mousedown itself (plain takes). Selection and seeking are now separate:
 * a click on ANY block only selects; seeking lives on the intentional
 * surfaces — the ruler, the bare track background, and a press that
 * actually TRAVELS over a take (the scrub gesture).
 */
describe("Timeline — selecting a block never moves the playhead (field report 2026-08-07)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const playerStub = () => ({
    seekTo: vi.fn(),
    getCurrentFrame: () => 0,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });

  const takeCue: SceneCue = {
    id: "take-0",
    kind: "plain",
    layout: "video-top",
    startSec: 0,
    endSec: 10,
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

  const press = (el: HTMLElement, clientX: number) =>
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX }));
  const release = (clientX: number) =>
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, clientX }));

  it("a click on a GRAPHIC block selects and does not seek", async () => {
    const player = playerStub();
    const onSelect = vi.fn();
    await act(async () => {
      root.render(React.createElement(Harness, { playerRef: { current: player }, onSelect }));
    });
    const block = container.querySelector<HTMLElement>('[data-testid="timeline-block-scene-0"]')!;
    act(() => {
      press(block, 5);
      release(5);
    });
    expect(onSelect).toHaveBeenCalledWith({ sceneId: "scene-0", elementId: null });
    expect(player.seekTo).not.toHaveBeenCalled();
  });

  it("a click on a PLAIN take selects and does not seek — the old seek-on-mousedown is gone", async () => {
    const player = playerStub();
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cues: [takeCue],
          playerRef: { current: player },
          onSelect,
        }),
      );
    });
    const block = container.querySelector<HTMLElement>('[data-testid="timeline-block-take-0"]')!;
    act(() => {
      press(block, 5);
      release(5);
    });
    expect(onSelect).toHaveBeenCalledWith({ sceneId: "take-0", elementId: null });
    expect(player.seekTo).not.toHaveBeenCalled();
  });

  it("a press that TRAVELS over a take still scrubs — the drag gesture survives, only the click-seek is gone", async () => {
    const player = playerStub();
    await act(async () => {
      root.render(
        React.createElement(Harness, { cues: [takeCue], playerRef: { current: player } }),
      );
    });
    const block = container.querySelector<HTMLElement>('[data-testid="timeline-block-take-0"]')!;
    act(() => {
      press(block, 5);
      // Past MOVE_THRESHOLD_PX — the press commits to being a scrub.
      window.dispatchEvent(
        new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 40 }),
      );
      release(40);
    });
    expect(player.seekTo).toHaveBeenCalled();
  });

  it("the ruler still seeks on a bare click — the intentional seek surface", async () => {
    const player = playerStub();
    await act(async () => {
      root.render(React.createElement(Harness, { playerRef: { current: player } }));
    });
    const ruler = container.querySelector<HTMLElement>('[data-testid="ruler"]')!;
    act(() => {
      press(ruler, 5);
      release(5);
    });
    expect(player.seekTo).toHaveBeenCalled();
  });
});

describe("Timeline — user cuts render as a dead-region overlay (PLAN 2026-08-04 Task 4c)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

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

  it("draws one overlay per cut, positioned at the cut's own window — and none when `cuts` is omitted", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    // No `cuts` prop at all (the default-parameter path every pre-existing
    // caller/test takes) — nothing renders, nothing throws.
    expect(container.querySelectorAll('[data-testid^="timeline-cut-"]')).toHaveLength(0);

    await act(async () => {
      root.render(React.createElement(Harness, { cuts: [{ startSec: 2, endSec: 4 }] }));
    });
    const overlay = container.querySelector<HTMLElement>('[data-testid="timeline-cut-2-4"]')!;
    expect(overlay).not.toBeNull();
    // durationSec is 10 in the Harness — 20%/20% for a [2, 4] window.
    expect(overlay.style.left).toBe("20%");
    expect(overlay.style.width).toBe("20%");
  });

  it("draws every cut independently, and the overlay is pointer-inert (the real block underneath stays the click target)", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cuts: [
            { startSec: 1, endSec: 2 },
            { startSec: 7, endSec: 9 },
          ],
        }),
      );
    });
    // NOT the seam prefix too (`^=` would also match `timeline-cut-seam-…`,
    // which starts with the same string) — both of these are band-mode.
    const bands = Array.from(container.querySelectorAll('[data-testid^="timeline-cut-"]')).filter(
      (el) => !el.getAttribute("data-testid")!.startsWith("timeline-cut-seam-"),
    );
    expect(bands).toHaveLength(2);
    const overlay = container.querySelector<HTMLElement>('[data-testid="timeline-cut-1-2"]')!;
    expect(overlay.style.pointerEvents).toBe("none");
  });

  it("draws a NOT-YET-APPLIED band at toLive(docTime) under a live veto — old-clock window, live ruler (step 4 follow-up)", async () => {
    // The real mappers, produce's own functions end to end — not a stub —
    // so this pins the same walk App threads: a 2s pause at source 1..3 is
    // vetoed, the last render's spans kept [0,1]+[3,11], and the Harness's
    // 10s ruler is the LIVE (revived) clock. The doc cut [2, 4] speaks the
    // OLD clock (source 4..6), which the live ruler holds at 4..6 — 40%/20%
    // of 10s, NOT the unmapped 20%/20% the identity test above pins for the
    // no-veto path.
    const proposal: Segment[] = [
      { srcIn: 0, srcOut: 1, kind: "keep" },
      { srcIn: 1, srcOut: 3, kind: "remove", reason: "pause", confidence: 0.9 },
      { srcIn: 3, srcOut: 11, kind: "keep" },
    ];
    const oldSpans: KeptSpan[] = [
      { srcIn: 0, srcOut: 1, outIn: 0, outOut: 1 },
      { srcIn: 3, srcOut: 11, outIn: 1, outOut: 9 },
    ];
    const { toLive } = previewClockMappers(
      livePreviewMap(proposal, { reasons: { pause: false } }, [], oldSpans),
    );
    await act(async () => {
      root.render(
        React.createElement(Harness, { cuts: [{ startSec: 2, endSec: 4 }], toLive }),
      );
    });
    // The testid keeps the DOC's own numbers — it identifies the entry, not
    // its pixels — while the geometry is the mapped window.
    const overlay = container.querySelector<HTMLElement>('[data-testid="timeline-cut-2-4"]')!;
    expect(overlay).not.toBeNull();
    expect(overlay.style.left).toBe("40%");
    expect(overlay.style.width).toBe("20%");
  });

  it("clamps a stale (past-duration) NOT-YET-APPLIED cut to the timeline's own bounds (review finding 1)", async () => {
    // durationSec is 10 in the Harness — a [12, 15] window is entirely past
    // the current (shorter, in this scenario) output.
    await act(async () => {
      root.render(React.createElement(Harness, { cuts: [{ startSec: 12, endSec: 15 }] }));
    });
    const overlay = container.querySelector<HTMLElement>('[data-testid="timeline-cut-12-15"]')!;
    expect(overlay).not.toBeNull();
    expect(overlay.style.left).toBe("100%");
    expect(overlay.style.width).toBe("0%"); // never past the right edge
  });

  it("an ALREADY-APPLIED cut (src present) draws a SEAM, not a band — positioned via spans, never the stale startSec/endSec (review finding 1)", async () => {
    const spans: KeptSpan[] = [{ srcIn: 0, srcOut: 5, outIn: 0, outOut: 5 }];
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          // startSec/endSec are deliberately wild/stale — a src-anchored
          // cut must NEVER be positioned from them.
          cuts: [{ startSec: 99, endSec: 999, src: { startSec: 2, endSec: 4 } }],
          spans,
        }),
      );
    });
    expect(container.querySelector('[data-testid="timeline-cut-99-999"]')).toBeNull();
    const seam = container.querySelector<HTMLElement>('[data-testid="timeline-cut-seam-99-999"]')!;
    expect(seam).not.toBeNull();
    // sourceToOutputClamped(spans, 2) = 2 (inside the one kept span,
    // 0-5, mapped directly) — 2/10 * 100 = 20%, NOT anything derived from
    // 99/999.
    expect(seam.style.left).toBe("20%");
  });

  it("a cut written THIS SESSION (src resolved by the editor) draws the applied SEAM, placed on the LIVE spans — no band, no Timeline special case", async () => {
    // Cut-review rework: "applied" now means by produce OR by the live
    // preview, and the seam positions itself with zero new wiring because App
    // passes `spans={live.spans}` — the re-cut clock's own spans. Real core
    // functions, so this is the same walk App does: the last render kept all
    // of 0..10, the user cuts SOURCE 2..4, and `livePreviewMap` subtracts it.
    const oldSpans: KeptSpan[] = [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }];
    const clocks = livePreviewMap(
      [],
      undefined,
      [{ startSec: 2, endSec: 4, src: { startSec: 2, endSec: 4 } }],
      oldSpans,
    )!;
    expect(clocks).not.toBeNull();
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cuts: [{ startSec: 2, endSec: 4, src: { startSec: 2, endSec: 4 } }],
          spans: clocks.newMap.spans,
          durationSec: clocks.newMap.outputDuration,
        }),
      );
    });
    // No struck band: there is no live block left underneath to strike.
    expect(container.querySelector('[data-testid="timeline-cut-2-4"]')).toBeNull();
    const seam = container.querySelector<HTMLElement>('[data-testid="timeline-cut-seam-2-4"]')!;
    expect(seam).not.toBeNull();
    // Source 2 lands at output 2 on the live clock (8s long) — 25%.
    expect(seam.style.left).toBe("25%");
  });

  it("clicking the seam restores the cut directly — the entry (and the seam) disappears", async () => {
    const spans: KeptSpan[] = [{ srcIn: 0, srcOut: 5, outIn: 0, outOut: 5 }];
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cuts: [{ startSec: 1, endSec: 3, src: { startSec: 1, endSec: 2 } }],
          spans,
        }),
      );
    });
    const seam = container.querySelector<HTMLElement>('[data-testid="timeline-cut-seam-1-3"]')!;
    expect(seam).not.toBeNull();
    act(() => {
      seam.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 5 }));
    });
    expect(container.querySelector('[data-testid="timeline-cut-seam-1-3"]')).toBeNull();
  });

  it("re-review fix round 2: no seam when `spans` is empty — never a misleading Restore target at 0%", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cuts: [{ startSec: 2, endSec: 4, src: { startSec: 1, endSec: 3 } }],
          // `spans` deliberately omitted — sourceToOutputClamped([], …)
          // returns 0, which used to paint a clickable Restore target at
          // the timeline's very start. It must not.
        }),
      );
    });
    expect(container.querySelector('[data-testid="timeline-cut-seam-2-4"]')).toBeNull();
    // Nor does it fall back to a band — this cut IS applied (src present),
    // it just can't be placed yet.
    expect(container.querySelector('[data-testid="timeline-cut-2-4"]')).toBeNull();
  });

  it("re-review fix round 2: the SEAM-COINCIDENCE scenario — a src-anchored and a src-less entry sharing one window render BOTH a seam and a band, and restoring one leaves the other untouched", async () => {
    const spans: KeptSpan[] = [{ srcIn: 0, srcOut: 5, outIn: 0, outOut: 5 }];
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cuts: [
            { startSec: 2, endSec: 4, src: { startSec: 1, endSec: 3 } }, // applied — the seam
            { startSec: 2, endSec: 4 }, // fresh — the band, same window
          ],
          spans,
        }),
      );
    });
    expect(container.querySelector('[data-testid="timeline-cut-2-4"]')).not.toBeNull(); // band
    expect(container.querySelector('[data-testid="timeline-cut-seam-2-4"]')).not.toBeNull(); // seam

    // Restoring the SEAM removes only the applied entry — the band (and its
    // own, independent, restore-later chance) survives untouched. This is
    // the exact bug the reviewer caught: the original window-filter
    // `restoreChunk` would have deleted BOTH from this one click.
    act(() => {
      container
        .querySelector<HTMLElement>('[data-testid="timeline-cut-seam-2-4"]')!
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 5 }));
    });
    expect(container.querySelector('[data-testid="timeline-cut-seam-2-4"]')).toBeNull();
    expect(container.querySelector('[data-testid="timeline-cut-2-4"]')).not.toBeNull();
  });

  it("Minor (a): duplicate-window cuts don't collide on their React key", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          cuts: [
            { startSec: 2, endSec: 4 },
            { startSec: 2, endSec: 4 },
          ],
        }),
      );
    });
    const warnedAboutKeys = consoleError.mock.calls.some((args) =>
      String(args[0]).includes("same key"),
    );
    expect(warnedAboutKeys).toBe(false);
    consoleError.mockRestore();
  });
});

/**
 * Field report 2026-08-26: dragging a block with the timeline zoomed threw
 * it somewhere else entirely. Cause: mousedown SELECTS the block, the
 * selection-follow effect scrollIntoView'd it, and at zoom that scroll
 * shifted the track under the in-flight press — whose content-space anchor
 * (`startContentX`) was captured against the PRE-scroll rect. The view must
 * never move under a live gesture; keyboard selection (no gesture) keeps
 * the follow.
 */
