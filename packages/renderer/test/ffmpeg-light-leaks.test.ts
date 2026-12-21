import { describe, expect, it } from "vite-plus/test";
import {
  buildLightLeakFilterSegment,
  computeLightLeakEnvelope,
  renderLightLeakFrameRgba,
} from "../src/ffmpeg-light-leaks";

describe("procedural light-leak transition overlays", () => {
  it("keeps envelope strictly zero at endpoints and peaks at mid-transition", () => {
    expect(computeLightLeakEnvelope(0)).toBe(0);
    expect(computeLightLeakEnvelope(1)).toBe(0);
    expect(computeLightLeakEnvelope(0.5)).toBe(1);
  });

  it("renders deterministic RGBA32 optical flares with zero alpha at endpoints", () => {
    const start = renderLightLeakFrameRgba(32, 32, 0, { seed: 7 });
    expect(start.every((v) => v === 0)).toBe(true);

    const midA = renderLightLeakFrameRgba(32, 32, 0.5, { seed: 7, hueShiftDeg: 15 });
    const midB = renderLightLeakFrameRgba(32, 32, 0.5, { seed: 7, hueShiftDeg: 15 });
    expect(midA).toEqual(midB);
    expect(midA.some((v) => v > 40)).toBe(true);
  });

  it("builds a screen-blended FFmpeg filter segment gated to transition windows", () => {
    const empty = buildLightLeakFilterSegment("v0", "v1", []);
    expect(empty).toBe("[v0]null[v1]");

    const seg = buildLightLeakFilterSegment("v0", "v1", [{ startSec: 1.5, endSec: 2.1 }], {
      intensity: 0.4,
    });
    expect(seg).toContain("blend=all_mode=screen");
    expect(seg).toContain("between(t,1.500,2.100)");
  });
});
