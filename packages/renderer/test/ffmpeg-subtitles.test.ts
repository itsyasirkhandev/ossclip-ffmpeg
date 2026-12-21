import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  defaultTheme,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type CaptionThemeId,
  type FaceCrop,
  type Layout,
  type SceneCue,
} from "@clipyk/core/browser";
import { captionAnchorForLine, pillTextColorFor, resolveCaptionThemeSpec } from "@clipyk/scenes";
import { readSfntLibassScale } from "../src/ffmpeg-ass-font-metrics";
import { buildActiveWordPillDrawing } from "../src/ffmpeg-subtitles-themes";
import { safeAreaFor } from "@clipyk/scenes/geometry";
import { ProductionComposition, type ProductionCompProps } from "../src/ProductionComposition";
import { defaultProductionProps } from "../src/defaults";
import {
  generateAssSubtitles,
  generateCoverAss,
  resolveCaptionFontsDir,
} from "../src/ffmpeg-subtitles";

function makeLine(
  words: Array<{ text: string; start: number; end: number; emphasisScale?: number }>,
  start = words[0]?.start ?? 0,
  end = words[words.length - 1]?.end ?? 0,
  extra: Partial<CaptionLine> = {},
): CaptionLine {
  return {
    start,
    end,
    words: words.map((w) => ({ ...w, srcStart: w.start })),
    ...extra,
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
  return ass.split("\n").filter((line) => line.startsWith("Dialogue: "));
}

function styleLineOf(ass: string, name: string): string {
  const found = ass.split("\n").find((line) => line.startsWith(`Style: ${name},`));
  expect(found).toBeDefined();
  return found!;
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

  it("resolves caption fonts directory from publicDir first and falls back to bundled @clipyk/core fonts", () => {
    const ltrLines = [makeLine([{ text: "Hello", start: 0, end: 1 }])];
    const rtlLines = [makeLine([{ text: "سلام", start: 0, end: 1 }])];

    const tempPublic = mkdtempSync(join(tmpdir(), "clipyk-fonts-test-"));
    try {
      // LTR captions do not need Nastaliq
      expect(resolveCaptionFontsDir(tempPublic, ltrLines)).toBeUndefined();

      // Without a copy in publicDir/fonts, falls back to bundled @clipyk/core/assets/fonts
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

describe("ffmpeg-subtitles caption themes, emphasisScale, and choreography", () => {
  const threeWordLine = makeLine(
    [
      { text: "Build", start: 1.0, end: 1.4 },
      { text: "fast", start: 1.4, end: 1.8, emphasisScale: 1.25 },
      { text: "now", start: 1.8, end: 2.2 },
    ],
    0.8,
    2.2,
  );

  it("renders default theme with full-line reveal, bold outline/shadow, and 8% pop", () => {
    const ass = generateAssSubtitles([threeWordLine], 1080, 1920, defaultTheme, {
      captionTheme: "default",
    });
    const style = styleLineOf(ass, "Default");
    const fields = style.split(",");
    expect(fields[2]).toBe("64"); // Fontsize
    expect(fields[7]).toBe("-1"); // Bold
    expect(fields[15]).toBe("1"); // BorderStyle
    expect(Number(fields[16])).toBeGreaterThan(0); // Outline
    expect(Number(fields[17])).toBeGreaterThan(0); // Shadow

    const dialogues = dialogueLinesOf(ass);
    // Pre-speech neutral full line + 3 active word windows
    expect(dialogues).toHaveLength(4);
    expect(dialogues[0]).toContain("Build");
    expect(dialogues[0]).toContain("fast");
    expect(dialogues[0]).toContain("now");
    expect(dialogues[1]).toContain("\\fscx108\\fscy108");
    expect(ass).not.toContain("\\p1");
  });

  it("renders boxed theme with BorderStyle=3 translucent dark box and zero text shadow", () => {
    const ass = generateAssSubtitles([threeWordLine], 1080, 1920, defaultTheme, {
      captionTheme: "boxed",
    });
    const style = styleLineOf(ass, "Default");
    const fields = style.split(",");
    expect(fields[2]).toBe("61"); // Math.round(64 * 0.95)
    expect(fields[5]).toBe("&H240C0A0A&"); // rgba(10,10,12,0.86)
    expect(fields[6]).toBe("&H240C0A0A&");
    expect(fields[15]).toBe("3"); // BorderStyle=3 opaque box
    expect(Number(fields[16])).toBeGreaterThan(0); // Box padding
    expect(fields[17]).toBe("0"); // Shadow=0

    const dialogues = dialogueLinesOf(ass);
    expect(dialogues).toHaveLength(4);
    expect(dialogues[1]).toContain("\\1a&H14&"); // inactiveOpacity 0.92
    expect(dialogues[1]).toContain("\\fscx104\\fscy104"); // 4% pop
  });

  it("renders minimal theme with word-build timing, 0.84x scale, weight 700, no stroke, soft shadow, and dimmed inactive words", () => {
    const ass = generateAssSubtitles([threeWordLine], 1080, 1920, defaultTheme, {
      captionTheme: "minimal",
    });
    const style = styleLineOf(ass, "Default");
    const fields = style.split(",");
    expect(fields[2]).toBe("54"); // Math.round(64 * 0.84)
    expect(fields[7]).toBe("700"); // weight 700
    expect(fields[15]).toBe("1");
    expect(fields[16]).toBe("0"); // no stroke
    expect(Number(fields[17])).toBeGreaterThan(0); // soft shadow

    const dialogues = dialogueLinesOf(ass);
    // Word-build: no pre-speech event at 0.8..1.0, each word appears from its spoken start
    expect(dialogues).toHaveLength(3);
    expect(dialogues[0]).toContain("0:00:01.00,0:00:01.40");
    expect(dialogues[0]).toContain("Build");
    expect(dialogues[0]).not.toContain("fast");
    expect(dialogues[0]).not.toContain("now");

    expect(dialogues[1]).toContain("0:00:01.40,0:00:01.80");
    expect(dialogues[1]).toContain("{\\alpha&H66&}Build{\\r}");
    expect(dialogues[1]).toContain("fast");
    expect(dialogues[1]).not.toContain("now");

    expect(dialogues[2]).toContain("0:00:01.80,0:00:02.20");
    expect(dialogues[2]).toContain("Build");
    expect(dialogues[2]).toContain("fast");
    expect(dialogues[2]).toContain("now");
  });

  it("renders founder theme with thin stroke, dimmed inactive words, \\p1 accent pill, and auto-contrast ink", () => {
    const lightAccentTheme = { ...defaultTheme, accent: "#FFE14D" };
    const darkAccentTheme = { ...defaultTheme, accent: "#1E3A8A" };
    expect(pillTextColorFor(lightAccentTheme.accent)).toBe("#0A0A0C");
    expect(pillTextColorFor(darkAccentTheme.accent)).toBe("#FFFFFF");

    const lightAss = generateAssSubtitles([threeWordLine], 1080, 1920, lightAccentTheme, {
      captionTheme: "founder",
    });
    const style = styleLineOf(lightAss, "Default");
    const fields = style.split(",");
    expect(fields[2]).toBe("59"); // Math.round(64 * 0.92)
    expect(fields[7]).toBe("800");
    expect(Number(fields[16])).toBe(1); // thin stroke (2px * 0.5)

    const dialogues = dialogueLinesOf(lightAss);
    // 1 pre-speech full line + 3 * (Layer 0 pill + Layer 1 text) = 7 events
    expect(dialogues).toHaveLength(7);
    const pillEvents = dialogues.filter((d) => d.includes("\\p1"));
    const textLayerEvents = dialogues.filter((d) => d.startsWith("Dialogue: 1,"));
    expect(pillEvents).toHaveLength(3);
    expect(textLayerEvents).toHaveLength(3);
    expect(pillEvents[0]).toContain("\\1c&H004DE1FF&");
    expect(textLayerEvents[0]).toContain("\\c&H000C0A0A&"); // auto-contrast dark ink on yellow
    expect(textLayerEvents[0]).toContain("\\bord0\\shad0"); // clearStroke inside pill
    expect(textLayerEvents[0]).toContain("\\alpha&H26&"); // inactiveOpacity 0.85

    const darkAss = generateAssSubtitles([threeWordLine], 1080, 1920, darkAccentTheme, {
      captionTheme: "founder",
    });
    const firstDarkTextEvent = dialogueLinesOf(darkAss).find((d) => d.startsWith("Dialogue: 1,"));
    expect(firstDarkTextEvent).toContain("\\c&H00FFFFFF&"); // auto-contrast white ink on navy
  });

  it("renders punch theme with word-build, uppercase LTR, RTL guard, 14% pop, and tilted \\frz1.5 pill only on emphasized words", () => {
    const ass = generateAssSubtitles([threeWordLine], 1080, 1920, defaultTheme, {
      captionTheme: "punch",
    });
    const style = styleLineOf(ass, "Default");
    const fields = style.split(",");
    expect(fields[2]).toBe("69"); // Math.round(64 * 1.08)
    expect(fields[7]).toBe("900");
    expect(Number(fields[16])).toBe(6); // heavy stroke (12px * 0.5)
    expect(Number(fields[17])).toBeGreaterThanOrEqual(6); // hard offset shadow

    const dialogues = dialogueLinesOf(ass);
    // Word 0 (non-emph): 1 event (layer 0), Word 1 (emph 1.25): pill layer 0 + text layer 1, Word 2 (non-emph): 1 event
    expect(dialogues).toHaveLength(4);
    expect(dialogues[0]).toContain("BUILD");
    expect(dialogues[0]).toContain("\\fscx100\\fscy100\\t(0,133,0.6,\\fscx114\\fscy114)");
    expect(dialogues[0]).not.toContain("\\frz");

    // Word 1 has emphasisScale 1.25 >= 1.15 -> gets tilted accent pill + white text + 14% pop on 125%
    expect(dialogues[1]).toContain("\\p1");
    expect(dialogues[1]).toContain("\\frz1.5");
    expect(dialogues[2]).toContain("FAST");
    expect(dialogues[2]).toContain("\\c&H00FFFFFF&");
    expect(dialogues[2]).toContain("\\frz1.5");
    expect(dialogues[2]).toContain("\\fscx125\\fscy125\\t(0,133,0.6,\\fscx143\\fscy143)");

    // Word 2 is non-emphasized -> no pill, but word 1 keeps its inactive emphasisScale
    expect(dialogues[3]).toContain("NOW");
    expect(dialogues[3]).toContain("{\\fscx125\\fscy125}FAST{\\r}");
    expect(dialogues[3]).not.toContain("\\frz");

    // RTL guard: Urdu text is never uppercased and never tilted
    const rtlLine = makeLine([{ text: "سلام", start: 0.5, end: 1.0, emphasisScale: 1.3 }]);
    const rtlAss = generateAssSubtitles([rtlLine], 1080, 1920, defaultTheme, {
      captionTheme: "punch",
    });
    expect(rtlAss).toContain("سلام");
    expect(rtlAss).not.toContain("\\frz");
  });

  it("scales emphasisScale words via \\fscx/\\fscy in both active and inactive states", () => {
    const line = makeLine([
      { text: "Normal", start: 0.0, end: 0.5 },
      { text: "Huge", start: 0.5, end: 1.0, emphasisScale: 1.3 },
    ]);
    const ass = generateAssSubtitles([line], 1080, 1920, defaultTheme, {
      captionTheme: "default",
    });
    const dialogues = dialogueLinesOf(ass);
    // When "Normal" is active, "Huge" is inactive with 130% scale
    expect(dialogues[0]).toContain("{\\fscx130\\fscy130}Huge{\\r}");
    // When "Huge" is active, it pops from 130% to round(1.3 * 1.08 * 100) = 140%
    expect(dialogues[1]).toContain("\\fscx130\\fscy130\\t(0,133,0.6,\\fscx140\\fscy140)");
  });

  it("places choreographed hook and impact lines using face and watermark safe-zone anchor", () => {
    const frame = { width: 1080, height: 1920 };
    const face: FaceCrop = { centerXFrac: 0.5, centerYFrac: 0.48, sizeFrac: 0.22, subject: "face" };
    const hookLine = makeLine([{ text: "Stop scrolling", start: 0.2, end: 1.2 }], 0.2, 1.2, {
      role: "hook",
    });

    const expectedNoWm = captionAnchorForLine([], [], hookLine, frame, 0.76, face, false);
    const expectedWithWm = captionAnchorForLine([], [], hookLine, frame, 0.76, face, true);
    expect(expectedNoWm.anchor).not.toBeCloseTo(0.76, 2);
    expect(expectedWithWm.anchor).not.toBeCloseTo(expectedNoWm.anchor, 3);

    const assNoWm = generateAssSubtitles([hookLine], frame.width, frame.height, defaultTheme, {
      face,
      watermark: false,
    });
    const assWithWm = generateAssSubtitles([hookLine], frame.width, frame.height, defaultTheme, {
      face,
      watermark: true,
    });

    expect(assNoWm).toContain(`,${Math.round(expectedNoWm.anchor * frame.height)})}`);
    expect(assWithWm).toContain(`,${Math.round(expectedWithWm.anchor * frame.height)})}`);
  });

  it("accepts captionTheme, baseCaptionTheme, and captionChoreography on ProductionCompProps", () => {
    const themes: CaptionThemeId[] = ["default", "founder", "punch", "boxed", "minimal", "creator"];
    for (const captionTheme of themes) {
      const props: ProductionCompProps = {
        ...defaultProductionProps,
        captionTheme,
        baseCaptionTheme: "default",
        watermark: true,
        face: { centerXFrac: 0.5, centerYFrac: 0.45, sizeFrac: 0.2, subject: "face" },
      };
      expect(props.captionTheme).toBe(captionTheme);
      expect(typeof ProductionComposition).toBe("function");
    }
  });
});

describe("creator caption theme and pill cover ASS parity", () => {
  it("renders creator theme with zero outline, word-build fade-in, and emphasis-only accent glow", () => {
    const line: CaptionLine = {
      start: 0,
      end: 1.5,
      words: [
        { text: "you", start: 0, end: 0.3, srcStart: 0 },
        { text: "get", start: 0.3, end: 0.6, srcStart: 0.3 },
        { text: "weird", start: 0.6, end: 1.0, srcStart: 0.6, emphasisScale: 1.25 },
      ],
    };
    const ass = generateAssSubtitles(
      [line],
      1080,
      1920,
      { ...defaultTheme, accent: "#E066FF" },
      {
        captionTheme: "creator",
      },
    );
    const style = styleLineOf(ass, "Default");
    const fields = style.split(",");
    expect(Number(fields[16])).toBe(0); // zero black stroke
    const dialogues = dialogueLinesOf(ass);
    // 3 shadow lines (layer 0) + 3 crisp white base lines (layer 1) + 2 gradient clip lines (layers 2 & 3)
    expect(dialogues).toHaveLength(11);
    const layer1 = dialogues.filter((d) => d.startsWith("Dialogue: 1,"));
    expect(layer1).toHaveLength(3);
    // Normal active word stays crisp white (no accent \c) and blurs/fades in to blur0
    expect(layer1[0]).toContain("\\blur6\\alpha&HAA&\\t(0,120,\\blur0\\alpha&H00&)");
    expect(layer1[0]).not.toContain("\\c&H00FF66E0&");
    // Emphasized word gets 2-stop vertical accent gradient via clipped layers 2 & 3
    const grad = dialogues.filter((d) => /^Dialogue: [2-6],/.test(d));
    expect(grad).toHaveLength(5);
    expect(grad[0]).toContain("\\clip(");
    expect(grad[0]).toContain("\\c&H00FF66E0&");
  });

  it("generates pill cover ASS with white top line, red #EF231A capsule vector, and uppercase pill text", () => {
    const ass = generateCoverAss({
      frameFileName: "cover-frame.png",
      text: "Sketchy Ads WORK?",
      theme: defaultTheme,
      style: "pill",
      frame: { width: 1080, height: 1920 },
    });
    expect(ass).toContain("Style: PillTop,");
    expect(ass).toContain("Style: PillText,");
    expect(ass).toContain("\\1c&H1A23EF&");
    expect(ass).toContain("Sketchy Ads");
    expect(ass).toContain("WORK?");
  });

  it("renders inline Facebook vector logo in creator theme", () => {
    const line: CaptionLine = {
      start: 0,
      end: 1.0,
      words: [
        { text: "look", start: 0, end: 0.4, srcStart: 0 },
        { text: "at", start: 0.4, end: 0.6, srcStart: 0.4 },
        { text: "Facebook", start: 0.6, end: 1.0, srcStart: 0.6 },
      ],
    };
    const ass = generateAssSubtitles([line], 1080, 1920, defaultTheme, {
      captionTheme: "creator",
    });
    expect(ass).toContain("\\p1");
    expect(ass).toContain("{\\alpha&HFF&\\fscx155}O{\\r} ");
    expect(ass).toContain("Facebook");
  });

  it("falls back to 1 for missing font files in readSfntLibassScale", () => {
    expect(readSfntLibassScale("/nonexistent/path/font.ttf")).toBe(1);
  });

  it("positions active-word pills using exact measured widths when provided", () => {
    const words = [
      { text: "iii", start: 0, end: 0.3, srcStart: 0 },
      { text: "WWW", start: 0.3, end: 0.6, srcStart: 0.3 },
    ];
    const spec = resolveCaptionThemeSpec("founder", defaultTheme, "ltr", 64);
    const widths: Record<string, number> = { iii: 36, WWW: 120 };
    const drawing = buildActiveWordPillDrawing({
      words,
      formattedWords: ["iii", "WWW"],
      activeIndex: 0,
      spec,
      direction: "ltr",
      fontSizePx: 64,
      availableWidthPx: 900,
      posX: 500,
      posY: 1400,
      measurer: {
        emScale: 0.8,
        spaceWidthPx: 12,
        measureWordPx: (t) => widths[t] ?? 50,
      },
    });
    expect(drawing).not.toBeNull();
    // Total row = 36 + 12 + 120 = 168; word 0 center = 500 - 84 + 18 = 434.
    expect(drawing).toContain("\\pos(434,1400)");
    // Pill width = round(36 + 2 * 64 * 0.8 * 0.22) = round(36 + 22.528) = 59, radius = round(51.2 * 0.22) = 11.
    expect(drawing).toContain("l 48 0 ");
    expect(drawing).toContain("l 59 55 ");
  });

  it("clamps caption margins inside the fitted video box when sourceFit is contain", () => {
    const line: CaptionLine = {
      start: 0,
      end: 1.5,
      words: [
        { text: "One", start: 0, end: 0.5, srcStart: 0 },
        { text: "two", start: 0.5, end: 1.0, srcStart: 0.5 },
        { text: "three", start: 1.0, end: 1.5, srcStart: 1.0 },
      ],
    };
    const containAss = generateAssSubtitles([line], 1080, 1920, defaultTheme, {
      captionTheme: "founder",
      sourceFit: "contain",
      sourceSize: { width: 864, height: 1920 },
    });
    const coverAss = generateAssSubtitles([line], 1080, 1920, defaultTheme, {
      captionTheme: "founder",
      sourceFit: "cover",
      sourceSize: { width: 864, height: 1920 },
    });
    const containFields = styleLineOf(containAss, "Default").split(",");
    const coverFields = styleLineOf(coverAss, "Default").split(",");
    const containMarginL = Number(containFields[19]);
    const containMarginR = Number(containFields[20]);
    const coverMarginL = Number(coverFields[19]);
    // 864x1920 inside 1080x1920 leaves 108px on each side (10%): sidePad = 0.1 + 0.03 = 0.13 -> round(1080 * 0.13) = 140.
    expect(containMarginL).toBeGreaterThanOrEqual(140);
    expect(containMarginR).toBeGreaterThanOrEqual(containMarginL);
    expect(containMarginL).toBeGreaterThan(coverMarginL);
  });

  it("wraps active-word pills across multiple rows using default and measured widths", () => {
    const words = [
      { text: "superlongwordone", start: 0, end: 0.3, srcStart: 0 },
      { text: "superlongwordtwo", start: 0.3, end: 0.6, srcStart: 0.3 },
      { text: "end", start: 0.6, end: 0.9, srcStart: 0.6 },
    ];
    const spec = resolveCaptionThemeSpec("founder", defaultTheme, "ltr", 64);
    const wrapped = buildActiveWordPillDrawing({
      words,
      formattedWords: words.map((w) => w.text),
      activeIndex: 2,
      spec,
      direction: "ltr",
      fontSizePx: 64,
      availableWidthPx: 400,
      posX: 540,
      posY: 1400,
    });
    expect(wrapped).not.toBeNull();
    expect(wrapped).toContain("\\p1");
  });
});
