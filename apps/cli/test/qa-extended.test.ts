import { describe, expect, it } from "vite-plus/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditElementWcagContrast,
  pickHighContrastTextRgb,
  sampleBorderRingMedianRgb,
  wcagContrastRatio,
  wcagRelativeLuminance,
} from "../src/qa-wcag";
import { renderQaDashboardHtml, writeQaDashboardHtml } from "../src/qa-visualize";

describe("WCAG 2.1 element-level contrast checks", () => {
  it("computes exact luminance and contrast ratios for black/white and picks crisp text color", () => {
    expect(wcagRelativeLuminance([0, 0, 0])).toBe(0);
    expect(wcagRelativeLuminance([255, 255, 255])).toBeCloseTo(1, 4);
    expect(wcagContrastRatio([255, 255, 255], [0, 0, 0])).toBe(21);
    expect(pickHighContrastTextRgb([255, 225, 77])).toEqual([10, 10, 12]);
    expect(pickHighContrastTextRgb([15, 23, 42])).toEqual([255, 255, 255]);
  });

  it("samples border ring median RGB and flags low-contrast text on bright backgrounds", () => {
    const w = 40;
    const h = 40;
    const brightFrame = new Uint8Array(w * h * 3).fill(245);
    const bg = sampleBorderRingMedianRgb(brightFrame, w, h, { x: 0.2, y: 0.2, w: 0.5, h: 0.3 });
    expect(bg).toEqual([245, 245, 245]);

    const res = auditElementWcagContrast(brightFrame, w, h, [
      { id: "white-on-white", fgRgb: [255, 255, 255], box: { x: 0.2, y: 0.2, w: 0.5, h: 0.3 } },
      { id: "dark-on-white", fgRgb: [15, 15, 18], box: { x: 0.2, y: 0.2, w: 0.5, h: 0.3 } },
    ]);
    expect(res[0]!.passed).toBe(false);
    expect(res[1]!.passed).toBe(true);
  });
});

describe("QA telemetry HTML dashboard", () => {
  it("renders self-contained HTML with score, waveform SVG, and findings rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-qa-dash-"));
    try {
      const out = join(dir, "qa-dashboard.html");
      const input = {
        videoPath: "edited_video.mp4",
        durationSec: 185.9,
        score: 88,
        grade: "B",
        audio: { integratedLufs: -14.1, truePeakDbtp: -1.2, hasAudio: true },
        sceneCount: 6,
        screenCueCount: 7,
        lumaWaveform: [40, 120, 210, 180],
        findings: [
          {
            pillar: "captions",
            severity: "warning" as const,
            code: "multi-word-emphasis",
            message: 'Multi-word emphasis token "Pro plan"',
            atSec: 2.36,
          },
        ],
      };
      const html = renderQaDashboardHtml(input);
      expect(html).toContain("88/100 (B)");
      expect(html).toContain("<polyline");
      expect(html).toContain("Pro plan");
      writeQaDashboardHtml(input, out);
      expect(readFileSync(out, "utf8")).toContain("clipyk QA Telemetry Dashboard");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
