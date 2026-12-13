import { describe, expect, it } from "vite-plus/test";
import {
  GRADE_PRESETS,
  IDENTITY_LOOK,
  applyGrade,
  bakeCube,
  gradeToSvgFilterSpec,
  lutHash,
  parseCubeLut,
  sampleCubeLut,
  type LookParams,
} from "../src/color-grade";

/** Rec.709 luma weights — duplicated here so the test is its own oracle. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

const look = (over: Partial<LookParams> = {}): LookParams => ({ ...IDENTITY_LOOK, ...over });

describe("applyGrade", () => {
  it("mono preset yields R=G=B", () => {
    const out = applyGrade(GRADE_PRESETS.mono, [0.2, 0.5, 0.8]);
    expect(out[0]).toBeCloseTo(out[1], 10);
    expect(out[1]).toBeCloseTo(out[2], 10);
  });

  it("exposure +1 EV doubles mid-gray before the clamp", () => {
    const out = applyGrade(look({ exposure: 1 }), [0.25, 0.25, 0.25]);
    for (const c of out) expect(c).toBeCloseTo(0.5, 10);
  });

  it("lift raises black to the lift value", () => {
    const out = applyGrade(look({ lift: 0.06 }), [0, 0, 0]);
    for (const c of out) expect(c).toBeCloseTo(0.06, 10);
  });
});

describe("parseCubeLut", () => {
  const identity2 = [
    "LUT_3D_SIZE 2",
    "0 0 0",
    "1 0 0",
    "0 1 0",
    "1 1 0",
    "0 0 1",
    "1 0 1",
    "0 1 1",
    "1 1 1",
  ].join("\n");

  it("tolerates BOM, CRLF, tabs, comments between data lines, TITLE with spaces, DOMAIN lines", () => {
    const text =
      "\uFEFF" +
      [
        'TITLE "My Cool LUT"',
        "# an exporter comment",
        "DOMAIN_MIN 0 0 0",
        "DOMAIN_MAX 1 1 2",
        "LUT_3D_SIZE 2",
        "0\t0\t0",
        "1 0 0",
        "# comment right in the data",
        "0 1 0",
        "1 1 0",
        "0 0 1",
        "1 0 1",
        "0 1 1",
        "1 1 1",
      ].join("\r\n");
    const lut = parseCubeLut(text);
    expect(lut.title).toBe("My Cool LUT");
    expect(lut.size).toBe(2);
    expect(lut.domainMax).toEqual([1, 1, 2]);
  });

  it("preserves values above 1 at parse time (log/HDR LUTs)", () => {
    const text = identity2.replace("1 1 1", "1.5 1.5 1.5");
    const lut = parseCubeLut(text);
    expect(lut.data[23]).toBeCloseTo(1.5, 5);
  });

  it("throws on the wrong data line count", () => {
    const short = identity2.split("\n").slice(0, -1).join("\n");
    expect(() => parseCubeLut(short)).toThrow(/expected 2/);
  });

  it("throws on non-numeric data (and never locale-parses)", () => {
    expect(() => parseCubeLut(identity2.replace("1 1 1", "1 one 1"))).toThrow(/non-numeric/);
    expect(() => parseCubeLut(identity2.replace("1 1 1", "1 1,0 1"))).toThrow(/non-numeric/);
  });

  it("rejects 1D LUTs with a clear error", () => {
    expect(() => parseCubeLut("LUT_1D_SIZE 4\n0\n0.3\n0.6\n1")).toThrow(/1D LUTs not supported/);
  });

  it("throws when LUT_3D_SIZE is missing or out of range", () => {
    expect(() => parseCubeLut("0 0 0")).toThrow(/missing LUT_3D_SIZE/);
    expect(() => parseCubeLut("LUT_3D_SIZE 1\n0 0 0")).toThrow(/2\.\.256/);
  });
});

describe("sampleCubeLut", () => {
  const identity = parseCubeLut(bakeCube({ params: look(), intensity: 0, size: 3 }));

  it("lattice points are exact", () => {
    const out = sampleCubeLut(identity, [0.5, 0, 1]);
    expect(out[0]).toBeCloseTo(0.5, 6);
    expect(out[1]).toBeCloseTo(0, 6);
    expect(out[2]).toBeCloseTo(1, 6);
  });
});

describe("bakeCube", () => {
  it("round-trips through parseCubeLut", () => {
    const text = bakeCube({ params: GRADE_PRESETS.punchy, intensity: 0.7, size: 5 });
    const lut = parseCubeLut(text);
    expect(lut.size).toBe(5);
    expect(lut.title).toBe("ossclip");
    expect(lut.data).toHaveLength(3 * 125);
  });

  it("a lattice point maps to the hand-computed applyGrade value", () => {
    const params = GRADE_PRESETS["teal-orange"];
    const lut = parseCubeLut(bakeCube({ params, intensity: 1, size: 3 }));
    const expected = applyGrade(params, [0.5, 0.5, 0.5]);
    for (let i = 0; i < 3; i++) expect(lut.data[39 + i]).toBeCloseTo(expected[i]!, 5);
  });

  it("is deterministic, so lutHash is a stable cache key", () => {
    const a = bakeCube({ params: GRADE_PRESETS.mono, intensity: 1, size: 3 });
    const b = bakeCube({ params: GRADE_PRESETS.mono, intensity: 1, size: 3 });
    expect(lutHash(a)).toBe(lutHash(b));
    expect(lutHash(a)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("composes params ON TOP of a base LUT: identity base + params == pure params bake", () => {
    const identityBase = parseCubeLut(bakeCube({ intensity: 0, size: 5 }));
    const composed = bakeCube({
      base: identityBase,
      params: GRADE_PRESETS["teal-orange"],
      intensity: 0.7,
      size: 5,
    });
    expect(composed).toBe(
      bakeCube({ params: GRADE_PRESETS["teal-orange"], intensity: 0.7, size: 5 }),
    );
  });

  it("bakes a base LUT through mix, defaulting size to the base's", () => {
    const base = parseCubeLut(bakeCube({ params: GRADE_PRESETS.punchy, intensity: 1, size: 5 }));
    const text = bakeCube({ base, intensity: 0.5 });
    const lut = parseCubeLut(text);
    expect(lut.size).toBe(5);
    const p: [number, number, number] = [0.5, 0.5, 0.5];
    const full = sampleCubeLut(base, p);
    const out = sampleCubeLut(lut, p);
    for (let i = 0; i < 3; i++) expect(out[i]).toBeCloseTo((p[i]! + full[i]!) / 2, 4);
  });
});

describe("gradeToSvgFilterSpec", () => {
  it("mono at full intensity puts the luma weights on every color row", () => {
    const spec = gradeToSvgFilterSpec({ params: GRADE_PRESETS.mono, intensity: 1 });
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        expect(spec.colorMatrix[row * 5 + col]).toBeCloseTo(LUMA[col]!, 10);
      }
      expect(spec.colorMatrix[row * 5 + 3]).toBeCloseTo(0, 10);
      expect(spec.colorMatrix[row * 5 + 4]).toBeCloseTo(0, 10);
    }
  });

  it("the matrix stage matches applyGrade's split-tone + saturation exactly", () => {
    const params = look({
      shadowTint: [-0.03, 0.01, 0.04],
      highlightTint: [0.04, 0.01, -0.03],
      saturation: 1.2,
    });
    const spec = gradeToSvgFilterSpec({ params, intensity: 1 });
    const rgb: [number, number, number] = [0.3, 0.5, 0.7];
    const viaMatrix = ([0, 1, 2] as const).map(
      (r) =>
        spec.colorMatrix[r * 5]! * rgb[0] +
        spec.colorMatrix[r * 5 + 1]! * rgb[1] +
        spec.colorMatrix[r * 5 + 2]! * rgb[2] +
        spec.colorMatrix[r * 5 + 4]!,
    );
    const viaEval = applyGrade(params, rgb);
    for (let i = 0; i < 3; i++) expect(viaMatrix[i]).toBeCloseTo(viaEval[i]!, 10);
  });
});
