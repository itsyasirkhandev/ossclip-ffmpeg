import { describe, expect, it } from "vite-plus/test";
import type { FramingSegment } from "@ossclip/core";
import { activeCropBox, contentBox, contentCoverBox, contentFitBox } from "../src/content-crop";

const SOURCE = { width: 1440, height: 2560 };
/** The author's clip: a landscape strip inside a portrait can. */
const STRIP = { x: 0, y: 876, w: 1440, h: 808 };
const FULL = { x: 0, y: 0, w: 1440, h: 2560 };

/** What the returned box makes visible in the slot, back in source pixels. */
function visibleRect(
  box: ReturnType<typeof contentCoverBox>,
  slot: { width: number; height: number },
) {
  const k = box.width / SOURCE.width;
  return {
    x: -box.left / k,
    y: -box.top / k,
    w: slot.width / k,
    h: slot.height / k,
  };
}

describe("contentCoverBox", () => {
  const slot = { width: 1080, height: 806 }; // a `video-top` slot

  it("never leaves a gap — the rect always covers the slot", () => {
    for (const s of [
      { width: 1080, height: 806 },
      { width: 1080, height: 1920 },
      { width: 500, height: 1200 },
    ]) {
      const box = contentCoverBox(SOURCE, STRIP, s);
      const vis = visibleRect(box, s);
      expect(vis.x).toBeGreaterThanOrEqual(STRIP.x - 1e-6);
      expect(vis.y).toBeGreaterThanOrEqual(STRIP.y - 1e-6);
      expect(vis.x + vis.w).toBeLessThanOrEqual(STRIP.x + STRIP.w + 1e-6);
      expect(vis.y + vis.h).toBeLessThanOrEqual(STRIP.y + STRIP.h + 1e-6);
    }
  });

  it("shows NO bar for the letterboxed strip — the whole point", () => {
    const box = contentCoverBox(SOURCE, STRIP, slot);
    const vis = visibleRect(box, slot);
    expect(vis.y).toBeGreaterThanOrEqual(876 - 1e-6);
    expect(vis.y + vis.h).toBeLessThanOrEqual(1684 + 1e-6);
  });
});

describe("contentFitBox (option (b) — the inset fallback)", () => {
  const source = { width: 1440, height: 2560 };
  const strip = { x: 0, y: 1100, w: 1440, h: 300 };
  const slot = { width: 1080, height: 1920 };

  it("insets the rect whole — nothing cropped, nothing fake-zoomed", () => {
    const box = contentFitBox(source, strip, slot);
    const k = box.width / source.width;
    expect(strip.w * k).toBeLessThanOrEqual(slot.width + 1e-6);
    expect(strip.h * k).toBeLessThanOrEqual(slot.height + 1e-6);
    expect(Math.max(strip.w * k - slot.width, strip.h * k - slot.height)).toBeCloseTo(0, 6);
  });
});

describe("framingWindowAtOutput + activeCropBox (2026-08-16 non-destructive framing)", () => {
  const slot = { width: 1080, height: 1920 };
  const noCuts = [{ outIn: 0, outOut: 20, srcIn: 0, srcOut: 20 }];

  it("a face window covers the slot with the head at its bias point", () => {
    const window = { x: 200, y: 300, w: 900, h: 1280 };
    const seg: FramingSegment = {
      startSec: 0,
      endSec: 20,
      window,
      subject: "face",
      bias: { x: 0.4, y: 0.3 },
    };
    const box = activeCropBox([seg], undefined, noCuts, 1, SOURCE, "cover", slot, 0.5, 0.5)!;
    expect(box).toEqual(contentCoverBox(SOURCE, window, slot, 0.4, 0.3));
    const k = box.width / SOURCE.width;
    expect(k).toBeCloseTo(1.5, 9);
    const visibleX = -box.left / k;
    expect(visibleX).toBeCloseTo(window.x + (window.w - slot.width / k) * 0.4, 6);
    expect(-box.top / k).toBeCloseTo(window.y, 6);
  });

  it("framingTimeline wins over contentTimeline when both are present", () => {
    const contentTimeline = [
      { startSec: 0, endSec: 2.5, rect: { ...STRIP, full: false } },
      { startSec: 2.5, endSec: 14.5, rect: { ...FULL, full: true } },
    ];
    const window = { x: 100, y: 900, w: 1200, h: 700 };
    const framing: FramingSegment[] = [
      { startSec: 0, endSec: 20, window, subject: "face", bias: { x: 0.5, y: 0.5 } },
    ];
    const both = activeCropBox(
      framing,
      contentTimeline,
      noCuts,
      1,
      SOURCE,
      "cover",
      slot,
      0.5,
      0.5,
    );
    expect(both).toEqual(contentCoverBox(SOURCE, window, slot, 0.5, 0.5));
    expect(both).not.toEqual(contentBox("cover", SOURCE, STRIP, slot, 0.5, 0.5));
    expect(
      activeCropBox(framing, contentTimeline, noCuts, 8, SOURCE, "cover", slot, 0.5, 0.5),
    ).toEqual(contentCoverBox(SOURCE, window, slot, 0.5, 0.5));
    expect(
      activeCropBox(undefined, contentTimeline, noCuts, 1, SOURCE, "cover", slot, 0.5, 0.5),
    ).toEqual(contentBox("cover", SOURCE, STRIP, slot, 0.5, 0.5));
  });
});
