import { describe, expect, it } from "vite-plus/test";
import {
  analyzeRgbFrameStats,
  auditCaptionsFromProps,
  computeQaScore,
  parseEbur128Summary,
  resolveSceneMidTimestamps,
} from "../src/qa";

describe("clipyk qa pure checks", () => {
  it("detects blank frames and solid dark pillarbox bars", () => {
    const w = 24;
    const h = 24;
    const black = new Uint8Array(w * h * 3);
    expect(analyzeRgbFrameStats(black, w, h).isBlank).toBe(true);

    const bordered = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 3;
        const isBar = x < 4 || x >= w - 4;
        const v = isBar ? 11 : 220;
        bordered[idx] = v;
        bordered[idx + 1] = v;
        bordered[idx + 2] = v;
      }
    }
    const stats = analyzeRgbFrameStats(bordered, w, h);
    expect(stats.isBlank).toBe(false);
    expect(stats.leftEdgeDarkFlat).toBe(true);
    expect(stats.rightEdgeDarkFlat).toBe(true);
  });

  it("parses integrated LUFS and true peak from ebur128 stderr", () => {
    const stderr = [
      "[Parsed_ebur128_0 @ 0x1] Summary:",
      "  Integrated loudness:",
      "    I:         -14.2 LUFS",
      "  True peak:",
      "    Peak:       -1.1 dBFS",
    ].join("\n");
    expect(parseEbur128Summary(stderr)).toEqual({
      integratedLufs: -14.2,
      truePeakDbtp: -1.1,
    });
  });

  it("flags multi-word emphasis tokens, duplicate words, and tight contain margins", () => {
    const ass = [
      "[V4+ Styles]",
      "Style: Default,Inter,59,&H00FFFFFF&,&H000000FF,&H26000000&,&H59000000&,800,0,0,0,100,100,0,0,1,1,2.58,5,80,80,0,1",
    ].join("\n");
    const findings = auditCaptionsFromProps(
      {
        sourceFit: "contain",
        sourceSize: { width: 864, height: 1920 },
        width: 1080,
        height: 1920,
        captionLines: [
          {
            start: 1.5,
            words: [
              { text: "Pro plan", start: 1.6, emphasisScale: 1.35 },
              { text: "key,", start: 2.0 },
              { text: "key,", start: 2.3 },
            ],
          },
        ],
      },
      ass,
    );
    const codes = findings.map((f) => f.code);
    expect(codes).toContain("multi-word-emphasis");
    expect(codes).toContain("duplicate-word");
    expect(codes).toContain("caption-margin-outside-contain");
  });

  it("resolves non-plain scene mid timestamps and computes composite score/grade", () => {
    const stamps = resolveSceneMidTimestamps([
      { id: "title", layout: "blurred-behind", startSec: 0, endSec: 6 },
      { id: "take-0", layout: "plain", startSec: 6, endSec: 12 },
      { id: "badge", layout: "lower-third", startSec: 12, endSec: 16 },
    ]);
    expect(stamps).toEqual([
      { id: "title", sec: 3 },
      { id: "badge", sec: 14 },
    ]);
    expect(computeQaScore([])).toEqual({ score: 100, grade: "A" });
    expect(
      computeQaScore([
        { pillar: "luminance", severity: "error", code: "blank", message: "blank" },
        { pillar: "audio", severity: "warning", code: "clip", message: "clip" },
      ]),
    ).toEqual({ score: 79, grade: "C" });
  });
});

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyQaAutoPatches } from "../src/qa-patch";

describe("applyQaAutoPatches", () => {
  it("removes multi-word emphasis tokens from caption-choreography.json and writes qa-patches.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-qa-patch-"));
    try {
      writeFileSync(
        join(dir, "caption-choreography.json"),
        JSON.stringify({ emphasizedWords: { w1600: 1.35, w2000: 1.25 } }),
      );
      const summary = applyQaAutoPatches(
        dir,
        {
          captionLines: [
            {
              start: 1.5,
              words: [
                { text: "Pro plan", start: 1.6, emphasisScale: 1.35 },
                { text: "fast", start: 2.0, emphasisScale: 1.25 },
              ],
            },
          ],
        },
        ["[screen] tap-gmail-icon drift"],
      );
      expect(summary.applied).toHaveLength(1);
      expect(summary.applied[0]?.target).toBe("w1600");
      const updated = JSON.parse(readFileSync(join(dir, "caption-choreography.json"), "utf8"));
      expect(updated.emphasizedWords).toEqual({ w2000: 1.25 });
      const log = JSON.parse(readFileSync(join(dir, "qa-patches.json"), "utf8"));
      expect(log.manualSuggestions).toEqual(["[screen] tap-gmail-icon drift"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
