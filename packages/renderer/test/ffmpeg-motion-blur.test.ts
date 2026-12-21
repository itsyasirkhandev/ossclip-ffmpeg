import { describe, expect, it } from "vite-plus/test";
import {
  blendFramesLinearLight,
  buildShutterMotionBlurFilter,
  linearToSrgb,
  srgbToLinear,
} from "../src/ffmpeg-motion-blur";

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
