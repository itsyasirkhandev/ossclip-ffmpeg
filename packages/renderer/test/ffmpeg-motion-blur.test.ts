import { describe, expect, it } from "vite-plus/test";
import {
  blendFramesLinearLight,
  buildShutterMotionBlurFilter,
  linearToSrgb,
  srgbToLinear,
} from "../src/ffmpeg-motion-blur";

function expectedLinearByte(
  subset: readonly Uint8Array[],
  weights: readonly number[],
  sumW: number,
  idx: number,
): number {
  const isAlpha = idx % 4 === 3;
  let acc = 0;
  for (let f = 0; f < subset.length; f++) {
    const val = subset[f]![idx]!;
    acc += (isAlpha ? val / 255 : srgbToLinear(val)) * (weights[f]! / sumW);
  }
  return isAlpha ? Math.round(acc * 255) : linearToSrgb(acc);
}

describe("180-degree shutter linear-light motion blur", () => {
  it("round-trips IEC 61966-2-1 sRGB <-> linear light accurately", () => {
    for (const v of [0, 12, 64, 128, 200, 255]) {
      expect(linearToSrgb(srgbToLinear(v))).toBe(v);
    }
  });

  it("blends black and white frames in linear light brighter than naive sRGB average (188 vs 128)", () => {
    const black = new Uint8Array([0, 0, 0, 255]);
    const white = new Uint8Array([255, 255, 255, 255]);
    const blended = blendFramesLinearLight([black, white], [0.5, 0.5], 4);
    expect(blended[0]).toBeGreaterThan(180);
    expect(blended[0]).toBeLessThan(195);
    expect(blended[3]).toBe(255);
  });

  it("matches exact linear-light math across 2, 3, 4, and 5-frame RGBA and 3-channel RGB paths", () => {
    const palette = [
      new Uint8Array([10, 40, 200, 120, 255, 0, 128, 255]),
      new Uint8Array([220, 180, 30, 240, 0, 255, 64, 128]),
      new Uint8Array([90, 110, 150, 180, 128, 128, 128, 64]),
      new Uint8Array([255, 20, 80, 255, 60, 200, 10, 200]),
      new Uint8Array([30, 240, 240, 90, 190, 40, 250, 255]),
    ];

    for (const count of [2, 3, 4, 5]) {
      const subset = palette.slice(0, count);
      const weights = Array.from({ length: count }, (_, i) => i + 1);
      const sumW = weights.reduce((a, b) => a + b, 0);
      const out = blendFramesLinearLight(subset, weights, 4);
      for (let i = 0; i < out.length; i++) {
        expect(
          Math.abs(out[i]! - expectedLinearByte(subset, weights, sumW, i)),
        ).toBeLessThanOrEqual(1);
      }
    }

    const rgb0 = new Uint8Array([0, 128, 255]);
    const rgb1 = new Uint8Array([255, 128, 0]);
    const rgbOut = blendFramesLinearLight([rgb0, rgb1], [1, 1], 3);
    expect(rgbOut[0]).toBeGreaterThan(180);
    expect(rgbOut[1]).toBe(128);
    expect(rgbOut[2]).toBeGreaterThan(180);
  });

  it("builds a tmix filter string calibrated to 180-degree shutter angle and optional windows", () => {
    expect(buildShutterMotionBlurFilter({ shutterAngleDeg: 0 })).toBe("null");
    const full = buildShutterMotionBlurFilter({ shutterAngleDeg: 180, subframes: 4 });
    expect(full).toContain("tmix=frames=4");
    expect(full).toContain("weights='1 0.5 0.325 0.211'");

    const windowed = buildShutterMotionBlurFilter({
      shutterAngleDeg: 180,
      subframes: 3,
      windows: [{ startSec: 6.5, endSec: 7.2 }],
    });
    expect(windowed).toContain("enable='between(t,6.500,7.200)'");
  });
});
