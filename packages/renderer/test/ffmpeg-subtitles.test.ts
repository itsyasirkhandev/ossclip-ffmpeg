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
import { safeAreaFor, type OccupiedRegion } from "@ossclip/scenes/geometry";
import {
  generateAssSubtitles,
  resolveCaptionFontsDir,
  type AssSubtitleOptions,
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
  it("computes portrait and landscape safe-area margins, posX, font size, stroke, and shadow", () => {
    const line = makeLine([{ text: "Hello", start: 0.5, end: 1.0 }]);

    const portraitAss = generateAssSubtitles([line], 1080, 1920, defaultTheme, {});
    const portraitSafe = safeAreaFor({ width: 1080, height: 1920 });
    const portraitMarginL = Math.round(portraitSafe.left * 1080);
    const portraitMarginR = Math.round(portraitSafe.right * 1080);
    const portraitPosX = Math.round(((portraitSafe.left + (1 - portraitSafe.right)) / 2) * 1080);

    expect(portraitAss).toContain(
      `Style: Default,Inter,64,&H00FFFFFF&,&H000000FF,&H26000000&,&H73000000&,-1,0,0,0,100,100,0,0,1,5,4,5,${portraitMarginL},${portraitMarginR},0,1`,
    );
    expect(portraitAss).toContain(`{\\an5\\pos(${portraitPosX},${Math.round(0.76 * 1920)})}`);

    const landscapeAss = generateAssSubtitles([line], 1920, 1080, defaultTheme, {});
    const landscapeSafe = safeAreaFor({ width: 1920, height: 1080 });
    const landscapeMarginL = Math.round(landscapeSafe.left * 1920);
    const landscapeMarginR = Math.round(landscapeSafe.right * 1920);
    const landscapePosX = Math.round(
      ((landscapeSafe.left + (1 - landscapeSafe.right)) / 2) * 1920,
    );

    expect(landscapeAss).toContain(
      `Style: Default,Inter,44,&H00FFFFFF&,&H000000FF,&H26000000&,&H73000000&,-1,0,0,0,100,100,0,0,1,3.44,2.75,5,${landscapeMarginL},${landscapeMarginR},0,1`,
    );
    expect(landscapeAss).toContain(`{\\an5\\pos(${landscapePosX},${Math.round(0.76 * 1080)})}`);
  });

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

  it("avoids sourceTextRegions and custom graphicRect identically to captionAnchorForLine", () => {
    const frame = { width: 1080, height: 1920 };
    const line = makeLine([{ text: "Avoid", start: 2.0, end: 3.0 }]);
    const sourceTextRegions: OccupiedRegion[] = [{ y: 0.65, h: 0.14, startSec: 0, endSec: 5 }];
    const cues = [
      makeCue("lower-third", 0, 5, {
        graphicRect: { x: 0.05, y: 0.42, w: 0.8, h: 0.2 },
      }),
    ];

    const expected = captionAnchorForLine(cues, sourceTextRegions, line, frame, 0.76);
    const ass = generateAssSubtitles([line], frame.width, frame.height, defaultTheme, {
      cues,
      sourceTextRegions,
    });
    expect(ass).toContain(`\\pos(475,${Math.round(expected.anchor * frame.height)})`);
  });

  it("honors captionY, captionScale, verticalAnchor, and fontSizePx overrides", () => {
    const line = makeLine([
      { text: "Big", start: 1.0, end: 1.4 },
      { text: "text", start: 1.5, end: 2.0 },
    ]);
    const cues = [makeCue("full-bleed", 0, 5, { captionY: 0.32, captionScale: 1.25 })];

    const ass = generateAssSubtitles([line], 1080, 1920, defaultTheme, {
      cues,
      fontSizePx: 64,
    });

    const expectedY = Math.round(0.32 * 1920);
    expect(ass).toContain(`{\\an5\\pos(475,${expectedY})\\fs80\\bord6.25\\shad5}`);
    // Subsequent words keep the scaled font size after resetting the active word tag.
    expect(ass).toContain("Big{\\r}{\\fs80\\bord6.25\\shad5} text");

    const customAnchorAss = generateAssSubtitles([line], 1080, 1920, defaultTheme, {
      verticalAnchor: 0.55,
      fontSizePx: 50,
    });
    expect(customAnchorAss).toContain("Style: Default,Inter,50,");
    expect(customAnchorAss).toContain(`{\\an5\\pos(475,${Math.round(0.55 * 1920)})}`);
  });

  it("applies word pop animation tag and minimum hold duration without overlapping dialogues", () => {
    const multiLine = makeLine([
      { text: "Fast", start: 1.0, end: 1.05 }, // held -> 1.12
      { text: "pop", start: 1.5, end: 1.9 },
    ]);
    const ass = generateAssSubtitles([multiLine], 1080, 1920, defaultTheme, {});
    const dialogues = dialogueLinesOf(ass);

    expect(dialogues).toHaveLength(3);
    // Word 0 active during [1.00, 1.12]
    expect(dialogues[0]).toContain("0:00:01.00,0:00:01.12");
    expect(dialogues[0]).toContain(
      "{\\c&H004DE1FF&\\b1\\fscx100\\fscy100\\t(0,133,0.6,\\fscx108\\fscy108)}Fast{\\r} pop",
    );
    // Neutral gap [1.12, 1.50]
    expect(dialogues[1]).toContain("0:00:01.12,0:00:01.50");
    expect(dialogues[1]).toContain("Fast pop");
    expect(dialogues[1]).not.toContain("\\t(0,133");
    // Word 1 active during [1.50, 1.90]
    expect(dialogues[2]).toContain("0:00:01.50,0:00:01.90");
    expect(dialogues[2]).toContain(
      "Fast {\\c&H004DE1FF&\\b1\\fscx100\\fscy100\\t(0,133,0.6,\\fscx108\\fscy108)}pop{\\r}",
    );

    const singleLine = makeLine([{ text: "Solo", start: 2.0, end: 2.04 }], 2.0, 2.04);
    const singleAss = generateAssSubtitles([singleLine], 1080, 1920, defaultTheme, {});
    expect(singleAss).toContain("0:00:02.00,0:00:02.12");
    expect(singleAss).toContain(
      "{\\c&H004DE1FF&\\b1\\fscx100\\fscy100\\t(0,133,0.6,\\fscx108\\fscy108)}Solo{\\r}",
    );
  });

  it("applies CTA keyword quoting only inside ctaWindow (including +/-0.4s pad)", () => {
    const lines: CaptionLine[] = [
      makeLine([
        { text: "We", start: 1.0, end: 1.2 },
        { text: "build", start: 1.3, end: 1.5 },
        { text: "agents.", start: 1.6, end: 1.9 }, // outside window
      ]),
      makeLine([
        { text: "Comment", start: 9.4, end: 9.6 },
        { text: "agents.", start: 9.7, end: 10.1 }, // inside padded window [9.6, 12.4]
      ]),
      makeLine([
        { text: "More", start: 12.0, end: 12.2 },
        { text: "agents!", start: 12.3, end: 12.6 }, // inside trailing pad <= 12.4
      ]),
    ];

    const opts: AssSubtitleOptions = {
      ctaKeyword: "agents",
      ctaWindow: { startSec: 10.0, endSec: 12.0 },
    };
    const ass = generateAssSubtitles(lines, 1080, 1920, defaultTheme, opts);

    // Line 1 is outside ctaWindow -> plain "agents."
    expect(ass).toContain("We build agents.");
    // Line 2 is inside padded ctaWindow -> quoted & uppercased with punctuation preserved outside
    expect(ass).toContain('Comment {\\c&H004DE1FF&\\b1\\fscx100\\fscy100\\t(0,133,0.6,\\fscx108\\fscy108)}"AGENTS".{\\r}');
    // Line 3 is within +0.4s trailing pad -> quoted & uppercased
    expect(ass).toContain('"AGENTS"!');

    // Without ctaWindow, no word is decorated even when ctaKeyword is set.
    const noWindowAss = generateAssSubtitles(lines, 1080, 1920, defaultTheme, {
      ctaKeyword: "agents",
    });
    expect(noWindowAss).not.toContain('"AGENTS"');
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

  it("parses #rgb, #rrggbb, rgb(), rgba(), and named 'white' colors into ASS &HAABBGGRR&", () => {
    const line = makeLine([{ text: "Color", start: 0.5, end: 1.0 }]);

    const shortHexAss = generateAssSubtitles(
      [line],
      1080,
      1920,
      { ...defaultTheme, accent: "#f0a", fg: "white" },
      {},
    );
    expect(shortHexAss).toContain("Style: Default,Inter,64,&H00FFFFFF&,");
    expect(shortHexAss).toContain("\\c&H00AA00FF&");

    const rgbAss = generateAssSubtitles(
      [line],
      1080,
      1920,
      { ...defaultTheme, accent: "rgb(10, 20, 30)", fg: "rgba(255, 128, 0, 0.5)" },
      {},
    );
    expect(rgbAss).toContain("Style: Default,Inter,64,&H800080FF&,");
    expect(rgbAss).toContain("\\c&H001E140A&");

    const fallbackAss = generateAssSubtitles(
      [line],
      1080,
      1920,
      { ...defaultTheme, accent: "not-a-color", fg: "not-a-color" },
      {},
    );
    expect(fallbackAss).toContain("Style: Default,Inter,64,&H00FFFFFF&,");
    expect(fallbackAss).toContain("\\c&H004DE1FF&");
  });

  it("preserves legacy output format when options argument is omitted", () => {
    const line = makeLine([
      { text: "Hello", start: 0.5, end: 0.9 },
      { text: "world", start: 1.0, end: 1.5 },
    ]);
    const legacyAss = generateAssSubtitles([line], 1920, 1080);
    expect(legacyAss).toContain("Style: Default,Arial");
    expect(legacyAss).toContain("{\\c&H004DE1FF&\\fscx112\\fscy112\\b1}Hello{\\r} world");
  });
});
