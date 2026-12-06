import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  GRADE_PRESETS,
  gradeToSvgFilterSpec,
  parseCubeLut,
  sampleCubeLut,
} from "@ossclip/core";
import type { Theme } from "@ossclip/core/browser";
import {
  COVER_IN_VIDEO_FADE_FRAMES,
  coverInVideoFrames,
  coverInVideoOpacity,
  watermarkLayout,
  type ColorGradeProps,
} from "@ossclip/scenes";
import {
  generateColorGradeCubeLut,
  renderWatermarkPng,
  resolveCoverInVideoSpec,
  writeColorGradeLut,
} from "../src/ffmpeg-effects";

const IDENTITY_GRADE: ColorGradeProps = {
  tableR: [0, 0.5, 1],
  tableG: [0, 0.5, 1],
  tableB: [0, 0.5, 1],
  colorMatrix: [
    1, 0, 0, 0, 0,
    0, 1, 0, 0, 0,
    0, 0, 1, 0, 0,
    0, 0, 0, 1, 0,
  ],
};

const TEST_THEME: Theme = {
  id: "test",
  name: "Test",
  bg: "#0B0B0E",
  fg: "#F8FAFC",
  muted: "#94A3B8",
  accent: "#38BDF8",
  accent2: "#818CF8",
  fontDisplay: '"Inter", sans-serif',
  fontBody: "Inter, sans-serif",
  fontMono: "monospace",
};

describe("generateColorGradeCubeLut & writeColorGradeLut", () => {
  it("emits an exact identity 3D LUT with default size 17 in B-major -> G -> R order", () => {
    const text = generateColorGradeCubeLut(IDENTITY_GRADE);
    expect(text).toContain("LUT_3D_SIZE 17");

    const parsed = parseCubeLut(text);
    expect(parsed.size).toBe(17);

    const probes: Array<[number, number, number]> = [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0.25, 0.5, 0.75],
      [1, 1, 1],
    ];
    for (const rgb of probes) {
      const out = sampleCubeLut(parsed, rgb);
      expect(out[0]).toBeCloseTo(rgb[0], 5);
      expect(out[1]).toBeCloseTo(rgb[1], 5);
      expect(out[2]).toBeCloseTo(rgb[2], 5);
    }
  });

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

  it("matches a real preset from gradeToSvgFilterSpec and writes color-grade.cube to publicDir", async () => {
    const spec = gradeToSvgFilterSpec({ params: GRADE_PRESETS["teal-orange"], intensity: 0.7 });
    const dir = mkdtempSync(join(tmpdir(), "ossclip-lut-"));
    try {
      const lutPath = await writeColorGradeLut(spec, dir);
      expect(lutPath).toBe(join(dir, "color-grade.cube"));
      expect(existsSync(lutPath)).toBe(true);
      const parsed = parseCubeLut(readFileSync(lutPath, "utf8"));
      expect(parsed.size).toBe(17);
      // Shadows in teal-orange shift blue > red
      const shadow = sampleCubeLut(parsed, [0.1, 0.1, 0.1]);
      expect(shadow[2]).toBeGreaterThan(shadow[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("renderWatermarkPng", () => {
  it("renders a transparent RGBA PNG at frame/watermark.png with watermarkLayout coordinates", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-wm-"));
    try {
      const frame = { width: 1080, height: 1920 };
      const expectedLayout = watermarkLayout(frame);
      const result = await renderWatermarkPng(TEST_THEME, frame, dir);

      expect(result.filePath).toBe(join(dir, "frame", "watermark.png"));
      expect(result.x).toBe(expectedLayout.xPx);
      expect(result.y).toBe(expectedLayout.yPx);
      expect(existsSync(result.filePath)).toBe(true);

      const meta = await sharp(result.filePath).metadata();
      expect(meta.format).toBe("png");
      expect(meta.channels).toBe(4);
      expect(meta.hasAlpha).toBe(true);
      expect(meta.width).toBeGreaterThan(100);
      expect(meta.height).toBeGreaterThan(20);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("resolveCoverInVideoSpec", () => {
  it("returns null when cover is undefined, malformed, or the file does not exist", () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-cover-missing-"));
    try {
      expect(resolveCoverInVideoSpec(undefined, dir, 30)).toBeNull();
      expect(resolveCoverInVideoSpec({ fileName: "missing.png", durationSec: 0.5 }, dir, 30)).toBeNull();
      expect(resolveCoverInVideoSpec({ fileName: "cover.png", durationSec: 0 }, dir, 30)).toBeNull();
      expect(resolveCoverInVideoSpec({ fileName: "cover.png", durationSec: 0.5 }, dir, 0)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("computes exact fade timing matching coverInVideoOpacity", () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-cover-ok-"));
    try {
      const coverPath = join(dir, "cover.png");
      writeFileSync(coverPath, "fake-png");

      const fps = 30;
      const spec = resolveCoverInVideoSpec({ fileName: "cover.png", durationSec: 0.5 }, dir, fps);
      expect(spec).not.toBeNull();
      const { durationInFrames } = coverInVideoFrames(0.5, fps);
      expect(durationInFrames).toBe(15);

      expect(spec!.filePath).toBe(coverPath);
      expect(spec!.durationSec).toBeCloseTo(15 / 30, 6);
      expect(spec!.fadeDurSec).toBeCloseTo(COVER_IN_VIDEO_FADE_FRAMES / 30, 6);
      expect(spec!.fadeStartSec).toBeCloseTo((15 - COVER_IN_VIDEO_FADE_FRAMES) / 30, 6);

      // Verify frame-by-frame opacity matches coverInVideoOpacity(frame, durationInFrames)
      for (let frame = 0; frame <= durationInFrames; frame++) {
        const t = frame / fps;
        const ffmpegAlpha =
          t <= spec!.fadeStartSec
            ? 1
            : Math.max(0, Math.min(1, 1 - (t - spec!.fadeStartSec) / spec!.fadeDurSec));
        expect(ffmpegAlpha).toBeCloseTo(coverInVideoOpacity(frame, durationInFrames), 6);
      }

      // Sub-fade window: duration shorter than COVER_IN_VIDEO_FADE_FRAMES fades from t=0
      const shortSpec = resolveCoverInVideoSpec({ fileName: "cover.png", durationSec: 0.2 }, dir, 10);
      expect(shortSpec).not.toBeNull();
      expect(shortSpec!.fadeStartSec).toBe(0);
      expect(shortSpec!.fadeDurSec).toBeCloseTo(0.2, 6);
      expect(shortSpec!.durationSec).toBeCloseTo(0.2, 6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
