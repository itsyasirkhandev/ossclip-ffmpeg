import { describe, expect, it } from "vitest";
import { parseCubeLut, sampleCubeLut } from "@ossclip/core";
import type { ColorGradeProps } from "@ossclip/scenes";
import { generateColorGradeCubeLut } from "../src/ffmpeg-effects";

describe("generateColorGradeCubeLut & writeColorGradeLut", () => {
  it("evaluates piecewise linear transfer tables followed by the 5x4 colorMatrix with clamping", () => {
    const grade: ColorGradeProps = {
      // R: piecewise linear [0 -> 0.2, 0.5 -> 0.8, 1 -> 1.0]
      tableR: [0.2, 0.8, 1.0],
      // G: constant 0.5
      tableG: [0.5],
      // B: inverted linear [1 -> 0]
      tableB: [1.0, 0.0],
      // r' = 0.5*rT + 0.2*gT + 0.1*bT + 0.05*1 + 0.05
      // g' = 2.0*gT + 0.5 (tests upper clamp to 1)
      // b' = -1.0*bT (tests lower clamp to 0)
      colorMatrix: [
        0.5, 0.2, 0.1, 0.05, 0.05,
        0, 2.0, 0, 0, 0.5,
        0, 0, -1.0, 0, 0,
        0, 0, 0, 1, 0,
      ],
    };

    const text = generateColorGradeCubeLut(grade, 5);
    const parsed = parseCubeLut(text);
    expect(parsed.size).toBe(5);

    // Sample at exact lattice point (r=0.25, g=0.75, b=0.25):
    // rT = 0.2 + 0.5*(0.8 - 0.2) = 0.5
    // gT = 0.5
    // bT = 1.0 + 0.25*(0.0 - 1.0) = 0.75
    // r' = 0.5*0.5 + 0.2*0.5 + 0.1*0.75 + 0.05 + 0.05 = 0.525
    // g' = clamp(2.0*0.5 + 0.5) = 1.0
    // b' = clamp(-0.75) = 0.0
    const out = sampleCubeLut(parsed, [0.25, 0.75, 0.25]);
    expect(out[0]).toBeCloseTo(0.525, 5);
    expect(out[1]).toBeCloseTo(1.0, 5);
    expect(out[2]).toBeCloseTo(0.0, 5);
  });
});
