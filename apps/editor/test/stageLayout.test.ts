// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { computeStageLayout } from "../src/stageLayout";

describe("computeStageLayout", () => {
  it("floors fitted width so width and height never exceed stageAvail at 100% zoom", () => {
    // Exact boundary from the landscape resize-loop report: 949x533 at 16:9
    // yields 533 * (16/9) = 947.555..., which Math.round pushed to 948 and
    // 948 / (16/9) = 533.25 > 533, triggering a scrollbar-resize feedback loop.
    const layout = computeStageLayout({ w: 949, h: 533 }, 16 / 9, 1);
    expect(layout.playerW).toBe(947);
    expect(layout.playerW).toBeLessThanOrEqual(949);
    expect(layout.playerW / (16 / 9)).toBeLessThanOrEqual(533);
    expect(layout.needsScroll).toBe(false);
  });

  it("disables stage scrollbars at or below 100% zoom when fitted", () => {
    expect(computeStageLayout({ w: 949, h: 533 }, 16 / 9, 0.75).needsScroll).toBe(false);
    expect(computeStageLayout({ w: 644, h: 533 }, 16 / 9, 1).needsScroll).toBe(false);
  });

  it("enables stage scrollbars when zoomed in or clamped to the 220px floor", () => {
    expect(computeStageLayout({ w: 949, h: 533 }, 16 / 9, 1.25).needsScroll).toBe(true);
    expect(computeStageLayout({ w: 200, h: 400 }, 16 / 9, 1)).toEqual({
      fitW: 220,
      playerW: 220,
      needsScroll: true,
    });
  });
});
