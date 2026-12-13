import { describe, expect, it, vi } from "vite-plus/test";
import {
  computePopoverPosition,
  syncTopLayerPopover,
  topLayerPopoverStyle,
} from "../src/popoverPosition";

describe("computePopoverPosition", () => {
  it("places below the anchor when enough space exists below", () => {
    const pos = computePopoverPosition({
      anchor: { left: 100, top: 80, width: 120, height: 40 },
      popover: { width: 292, height: 220 },
      viewport: { width: 1280, height: 720 },
      preferredSide: "below",
    });
    expect(pos.placement).toBe("below");
    expect(pos.left).toBe(100);
    expect(pos.top).toBe(128);
    expect(pos.transformOrigin).toBe("top left");
  });

  it("flips above the anchor when flagging near the bottom of the stage", () => {
    const pos = computePopoverPosition({
      anchor: { left: 200, top: 430, width: 160, height: 80 },
      popover: { width: 292, height: 250 },
      viewport: { width: 1280, height: 640 },
      preferredSide: "below",
    });
    expect(pos.placement).toBe("above");
    expect(pos.top).toBe(430 - 8 - 250);
    expect(pos.top).toBeGreaterThanOrEqual(8);
    expect(pos.top + 250).toBeLessThanOrEqual(640 - 8);
    expect(pos.transformOrigin).toBe("bottom left");
  });

  it("flips below when preferredSide is above and top space is insufficient", () => {
    const pos = computePopoverPosition({
      anchor: { left: 120, top: 60, width: 0, height: 24 },
      popover: { width: 300, height: 260 },
      viewport: { width: 1280, height: 720 },
      preferredSide: "above",
      gap: 6,
    });
    expect(pos.placement).toBe("below");
    expect(pos.top).toBe(90);
    expect(pos.top).toBeGreaterThanOrEqual(8);
  });

  it("clamps vertically and caps maxHeight when viewport is shorter than the popover", () => {
    const pos = computePopoverPosition({
      anchor: { left: 40, top: 150, width: 100, height: 40 },
      popover: { width: 292, height: 320 },
      viewport: { width: 800, height: 280 },
      preferredSide: "below",
    });
    expect(pos.placement).toBe("clamped");
    expect(pos.maxHeight).toBe(264);
    expect(pos.top).toBeGreaterThanOrEqual(8);
    expect(pos.top + Math.min(320, pos.maxHeight)).toBeLessThanOrEqual(280 - 8);
  });

  it("clamps inside viewport when the anchor itself is scrolled off-screen above or below", () => {
    const scrolledAbove = computePopoverPosition({
      anchor: { left: 100, top: -120, width: 100, height: 40 },
      popover: { width: 240, height: 180 },
      viewport: { width: 1000, height: 600 },
      preferredSide: "below",
    });
    expect(scrolledAbove.placement).toBe("clamped");
    expect(scrolledAbove.top).toBeGreaterThanOrEqual(8);

    const scrolledBelow = computePopoverPosition({
      anchor: { left: 100, top: 900, width: 100, height: 40 },
      popover: { width: 240, height: 180 },
      viewport: { width: 1000, height: 600 },
      preferredSide: "above",
    });
    expect(scrolledBelow.placement).toBe("clamped");
    expect(scrolledBelow.top + 180).toBeLessThanOrEqual(600 - 8);
  });

  it("clamps horizontally at both right and left viewport edges", () => {
    const rightEdge = computePopoverPosition({
      anchor: { left: 940, top: 100, width: 60, height: 30 },
      popover: { width: 292, height: 180 },
      viewport: { width: 1000, height: 720 },
    });
    expect(rightEdge.left).toBe(1000 - 8 - 292);

    const leftEdge = computePopoverPosition({
      anchor: { left: -40, top: 100, width: 60, height: 30 },
      popover: { width: 292, height: 180 },
      viewport: { width: 1000, height: 720 },
    });
    expect(leftEdge.left).toBe(8);
  });

  it("enforces minimum bounds on tiny viewports", () => {
    const tiny = computePopoverPosition({
      anchor: { left: 10, top: 10, width: 20, height: 20 },
      popover: { width: 300, height: 300 },
      viewport: { width: 100, height: 70 },
    });
    expect(tiny.maxWidth).toBe(120);
    expect(tiny.maxHeight).toBe(80);
    expect(tiny.left).toBe(8);
    expect(tiny.top).toBe(8);
  });

  it("centers horizontally when align is center and clamps to viewport", () => {
    const centered = computePopoverPosition({
      anchor: { left: 450, top: 100, width: 100, height: 30 },
      popover: { width: 200, height: 120 },
      viewport: { width: 1000, height: 720 },
      align: "center",
    });
    expect(centered.left).toBe(400);
    expect(centered.transformOrigin).toBe("top center");
  });
});

describe("topLayerPopoverStyle", () => {
  it("hides popover before measurement and applies computed bounds afterwards", () => {
    const unmeasured = topLayerPopoverStyle(null, { zIndex: 30 });
    expect(unmeasured.visibility).toBe("hidden");
    expect(unmeasured.left).toBe(8);

    const pos = computePopoverPosition({
      anchor: { left: 100, top: 100, width: 80, height: 30 },
      popover: { width: 200, height: 120 },
      viewport: { width: 800, height: 600 },
    });
    const measured = topLayerPopoverStyle(pos, { zIndex: 30 }, 150);
    expect(measured.visibility).toBe("visible");
    expect(measured.left).toBe(100);
    expect(measured.top).toBe(138);
    expect(measured.maxHeight).toBe(150);
    expect(measured.overflowY).toBe("auto");
  });
});

describe("syncTopLayerPopover", () => {
  it("opens and closes popover elements when state differs", () => {
    let open = false;
    const showPopover = vi.fn(() => {
      open = true;
    });
    const hidePopover = vi.fn(() => {
      open = false;
    });
    const mockEl = {
      showPopover,
      hidePopover,
      matches: () => open,
    } as unknown as HTMLElement;

    syncTopLayerPopover(mockEl, true);
    expect(showPopover).toHaveBeenCalledTimes(1);
    syncTopLayerPopover(mockEl, true);
    expect(showPopover).toHaveBeenCalledTimes(1);

    syncTopLayerPopover(mockEl, false);
    expect(hidePopover).toHaveBeenCalledTimes(1);
    syncTopLayerPopover(mockEl, false);
    expect(hidePopover).toHaveBeenCalledTimes(1);
    syncTopLayerPopover(null, true);
  });
});
