import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultTheme,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type Layout,
  type SceneCue,
} from "@ossclip/core/browser";
import { captionAnchorForLine } from "@ossclip/scenes";
import { safeAreaFor } from "@ossclip/scenes/geometry";
import {
  generateAssSubtitles,
  resolveCaptionFontsDir,
} from "../src/ffmpeg-subtitles";

function makeLine(
  words: Array<{ text: string; start: number; end: number }>,
  start = words[0]?.start ?? 0,
  end = words[words.length - 1]?.end ?? 0,
): CaptionLine {
  return {
    start,
    end,
    words: words.map((w) => ({ ...w, srcStart: w.start })),
  };
}

function makeCue(
  layout: Layout,
  startSec: number,
  endSec: number,
  extra: Partial<SceneCue> = {},
): SceneCue {
  return {
    id: `cue-${layout}-${startSec}`,
    layout,
    startSec,
    endSec,
    ...extra,
  };
}

function dialogueLinesOf(ass: string): string[] {
  return ass
    .split("\n")
    .filter((line) => line.startsWith("Dialogue: "));
}

describe("ffmpeg-subtitles 1:1 CaptionTrack parity", () => {
  it("positions captions at the exact layout-aware anchor for every layout in portrait and landscape", () => {
    const layouts: Layout[] = [
      "full-bleed",
      "lower-third",
      "split-left",
      "split-right",
      "video-top",
      "pip-bubble",
      "graphic-only",
      "blurred-behind",
    ];
    const frames = [
      { width: 1080, height: 1920 },
      { width: 1920, height: 1080 },
    ];

    for (const frame of frames) {
      for (const layout of layouts) {
        const line = makeLine([{ text: "Word", start: 1.0, end: 1.5 }]);
        const cues = [makeCue(layout, 0, 5)];
        const expected = captionAnchorForLine(cues, [], line, frame, 0.76);
        const ass = generateAssSubtitles([line], frame.width, frame.height, defaultTheme, { cues });
        const safe = safeAreaFor(frame);
        const expectedX = Math.round(((safe.left + (1 - safe.right)) / 2) * frame.width);
        const expectedY = Math.round(expected.anchor * frame.height);

        expect(ass).toContain(`{\\an5\\pos(${expectedX},${expectedY})}`);
      }
    }
  });

  it("subtracts hideDuring intervals by splitting, trimming, and dropping dialogue events", () => {
    const lines: CaptionLine[] = [
      // Fully covered by [0.5, 2.0] -> dropped
      makeLine([{ text: "Hidden", start: 0.8, end: 1.5 }]),
      // Split in the middle by [4.0, 5.0] -> [3.0, 4.0] and [5.0, 6.0]
      makeLine([{ text: "Split", start: 3.0, end: 6.0 }]),
      // Start trimmed by [7.0, 7.5] and end trimmed by [8.5, 9.0] -> [7.5, 8.5]
      makeLine([{ text: "Trimmed", start: 7.2, end: 8.8 }]),
    ];

    const ass = generateAssSubtitles(lines, 1080, 1920, defaultTheme, {
      hideDuring: [
        { start: 0.5, end: 2.0 },
        { start: 4.0, end: 5.0 },
        { start: 7.0, end: 7.5 },
        { start: 8.5, end: 9.0 },
      ],
    });
    const dialogues = dialogueLinesOf(ass);

    expect(ass).not.toContain("Hidden");
    expect(dialogues).toHaveLength(3);
    expect(dialogues[0]).toContain("0:00:03.00,0:00:04.00");
    expect(dialogues[0]).toContain("Split");
    expect(dialogues[1]).toContain("0:00:05.00,0:00:06.00");
    expect(dialogues[1]).toContain("Split");
    expect(dialogues[2]).toContain("0:00:07.50,0:00:08.50");
    expect(dialogues[2]).toContain("Trimmed");
  });

  it("emits Style: Rtl with Noto Nastaliq Urdu for RTL lines and keeps LTR lines on Default", () => {
    const rtlLine = makeLine([
      { text: "سلام", start: 0.5, end: 1.0 },
      { text: "دنیا", start: 1.1, end: 1.6 },
    ]);
    const ltrLine = makeLine([{ text: "Hello", start: 2.0, end: 2.5 }]);

    const mixedAss = generateAssSubtitles([rtlLine, ltrLine], 1080, 1920, defaultTheme, {});
    expect(mixedAss).toContain(`Style: Rtl,${NASTALIQ_FONT_NAME},64,`);
    expect(mixedAss).toContain("Dialogue: 0,0:00:00.50,0:00:01.00,Rtl,");
    expect(mixedAss).toContain("Dialogue: 0,0:00:02.00,0:00:02.50,Default,");

    const ltrOnlyAss = generateAssSubtitles([ltrLine], 1080, 1920, defaultTheme, {});
    expect(ltrOnlyAss).not.toContain("Style: Rtl,");
  });

  it("resolves caption fonts directory from publicDir first and falls back to bundled @ossclip/core fonts", () => {
    const ltrLines = [makeLine([{ text: "Hello", start: 0, end: 1 }])];
    const rtlLines = [makeLine([{ text: "سلام", start: 0, end: 1 }])];

    const tempPublic = mkdtempSync(join(tmpdir(), "ossclip-fonts-test-"));
    try {
      // LTR captions do not need Nastaliq
      expect(resolveCaptionFontsDir(tempPublic, ltrLines)).toBeUndefined();

      // Without a copy in publicDir/fonts, falls back to bundled @ossclip/core/assets/fonts
      const bundledDir = resolveCaptionFontsDir(tempPublic, rtlLines);
      expect(bundledDir).toBeDefined();
      expect(basename(bundledDir!)).toBe("fonts");
      expect(bundledDir).not.toBe(join(tempPublic, "fonts"));

      // When publicDir/fonts/NotoNastaliqUrdu-Bold.ttf exists, prefers publicDir/fonts
      const stagedPath = join(tempPublic, NASTALIQ_FONT_REL);
      mkdirSync(join(tempPublic, "fonts"), { recursive: true });
      writeFileSync(stagedPath, "stub-ttf");
      expect(resolveCaptionFontsDir(tempPublic, rtlLines)).toBe(join(tempPublic, "fonts"));
    } finally {
      rmSync(tempPublic, { recursive: true, force: true });
    }
  });
});
