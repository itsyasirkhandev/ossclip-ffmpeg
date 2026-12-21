import { describe, expect, it } from "vite-plus/test";
import type { ResolvedScreenFocus } from "@clipyk/core/browser";
import {
  activeScreenFocusAt,
  clampScreenFocusZoomScale,
  screenFocusBorderStyle,
  screenFocusPropsFor,
  screenFocusSpotlightStyles,
  screenFocusZoomAt,
} from "../src/screen-focus";

const sampleCue: ResolvedScreenFocus = {
  id: "tap-gmail",
  outStart: 6,
  outEnd: 8,
  rect: { x: 0.4, y: 0.4, w: 0.2, h: 0.1 },
  kind: "zoom+highlight",
  zoomScale: 1.6,
  highlightStyle: "box",
  color: "#FACC15",
  easeSec: 0.3,
  easing: "balanced",
};

describe("screenFocus preview helpers", () => {
  it("filters malformed entries in screenFocusPropsFor", () => {
    const parsed = screenFocusPropsFor([
      sampleCue,
      { ...sampleCue, outEnd: 5 }, // inverted window
      { id: "bad" },
      null,
    ]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.id).toBe("tap-gmail");
    expect(screenFocusPropsFor(undefined)).toEqual([]);
  });

  it("matches ffmpeg-screen-focus clampZoomScaleToRect", () => {
    expect(clampScreenFocusZoomScale(2.5, { w: 0.8, h: 0.1 })).toBeCloseTo(1 / 0.84, 5);
    expect(clampScreenFocusZoomScale(1.6, { w: 0.2, h: 0.1 })).toBe(1.6);
  });

  it("computes eased scale and clamped translation matching FFmpeg crop math", () => {
    expect(screenFocusZoomAt([sampleCue], 5.5)).toEqual({
      scale: 1,
      translateXPct: 0,
      translateYPct: 0,
    });

    // Mid-cue plateau: scale=1.6, cx=0.5, cy=0.45
    const mid = screenFocusZoomAt([sampleCue], 7.0);
    expect(mid.scale).toBeCloseTo(1.6, 5);
    // cropX = clamp(1.6 * 0.5 - 0.5, 0, 0.6) = 0.3 -> -30%
    expect(mid.translateXPct).toBeCloseTo(-30, 4);
    // cropY = clamp(1.6 * 0.45 - 0.5, 0, 0.6) = 0.22 -> -22%
    expect(mid.translateYPct).toBeCloseTo(-22, 4);

    // Corner clamping: target near top-left never translates positive
    const cornerCue: ResolvedScreenFocus = {
      ...sampleCue,
      rect: { x: 0.02, y: 0.02, w: 0.1, h: 0.1 },
    };
    const corner = screenFocusZoomAt([cornerCue], 7.0);
    expect(corner.translateXPct).toBeCloseTo(0, 5);
    expect(corner.translateYPct).toBeCloseTo(0, 5);
  });

  it("returns active cues and spotlight/box styles", () => {
    expect(activeScreenFocusAt([sampleCue], 7.0)).toHaveLength(1);
    expect(activeScreenFocusAt([sampleCue], 8.5)).toHaveLength(0);

    expect(screenFocusSpotlightStyles(sampleCue)).toHaveLength(0);
    const spotlight = screenFocusSpotlightStyles({ ...sampleCue, highlightStyle: "spotlight" });
    expect(spotlight).toHaveLength(4);

    const border = screenFocusBorderStyle(sampleCue);
    expect(border?.border).toBe("3px solid #FACC15");
    expect(screenFocusBorderStyle({ ...sampleCue, kind: "zoom" })).toBeNull();
  });
});
