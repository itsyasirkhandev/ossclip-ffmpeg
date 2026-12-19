import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import sharp from "sharp";
import { GRADE_PRESETS, gradeToSvgFilterSpec } from "@ossclip/core";
import { defaultFrameStyle, defaultTheme, type SceneCue } from "@ossclip/core/browser";
import { renderProductionFfmpeg, buildFfmpegFilterGraph } from "../src/ffmpeg-renderer";
import { defaultProductionProps } from "../src/defaults";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

function extractFramePng(videoPath: string, atSec: number, outPng: string): void {
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-ss",
    atSec.toFixed(3),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    outPng,
  ]);
}

async function sampleRegionRgb(
  pngPath: string,
  left: number,
  top: number,
  width: number,
  height: number,
): Promise<{ r: number; g: number; b: number }> {
  const cropped = await sharp(pngPath).extract({ left, top, width, height }).png().toBuffer();
  const stats = await sharp(cropped).stats();
  return {
    r: stats.channels[0]!.mean,
    g: stats.channels[1]!.mean,
    b: stats.channels[2]!.mean,
  };
}

describe("FFmpeg full web-preview parity (end-to-end)", () => {
  it("wires colorGrade, redactions, frameStyle, stageLayout, sceneGraphics, captions+fontsdir, overlays, watermark, coverInVideo, and SFX in exact ProductionComposition order", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      assPath: "/pub/subtitles.ass",
      assFontsDir: "/pub/fonts",
      colorGradeLutPath: "/pub/color-grade.cube",
      redactions: [
        {
          id: "r1",
          outStart: 0.5,
          outEnd: 1.5,
          rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
          style: "blur",
        },
      ],
      frame: {
        geometry: { content: { x: 54, y: 96, width: 972, height: 1728 }, radius: 16 },
        background: "/pub/frame/background.png",
        mask: "/pub/frame/mask.png",
        shadow: "/pub/frame/shadow.png",
        border: "/pub/frame/border.png",
      },
      sceneGraphics: [
        {
          id: "g1",
          filePath: "/pub/scenes/g1.png",
          startSec: 0.5,
          endSec: 2.0,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 43,
          y: 1075,
          w: 864,
          h: 422,
        },
      ],
      overlays: [
        {
          filePath: "/pub/logo.png",
          atSec: 1.0,
          endSec: 2.0,
          look: "overlay",
          x: 100,
          y: 100,
          w: 200,
          h: 200,
        },
      ],
      watermark: { filePath: "/pub/frame/watermark.png", x: 30, y: 1850 },
      coverInVideo: {
        filePath: "/pub/cover.png",
        durationSec: 0.4,
        fadeStartSec: 0.2,
        fadeDurSec: 0.2,
      },
      sfx: [{ filePath: "/pub/sfx/pop.wav", atSec: 0.5, gain: 0.8 }],
    });

    const f = graph.filterComplex;
    // Verify exact ProductionComposition layering order
    expect(f).toContain("lut3d=");
    expect(f).toContain("fontsdir=");
    expect(f).not.toContain("gblur=sigma=7");
    expect(f.indexOf("vred0")).toBeLessThan(f.indexOf("lut3d="));
    expect(f.indexOf("lut3d=")).toBeLessThan(f.indexOf("[bordered]"));
    expect(f.indexOf("[bordered]")).toBeLessThan(f.indexOf("[vsg0]"));
    expect(f.indexOf("[vsg0]")).toBeLessThan(f.indexOf("ass=filename='"));
    expect(f.indexOf("ass=filename='")).toBeLessThan(f.indexOf("[ovimg0]"));
    expect(f.indexOf("[ovimg0]")).toBeLessThan(f.indexOf("[vwm]"));
    expect(f.indexOf("[vwm]")).toBeLessThan(f.indexOf("[vcov]"));
    expect(graph.watermarkInput).toBe("/pub/frame/watermark.png");
    expect(graph.coverInput).toBe("/pub/cover.png");
    expect(graph.sceneGraphicInputs).toHaveLength(1); // graphic PNG only (no scrim mask)
    expect(graph.sfxInputs).toEqual(["/pub/sfx/pop.wav"]);
  });

  it.skipIf(!hasFfmpeg)(
    "renders a full multi-feature production (frameStyle, colorGrade, stage layouts, AI graphics, captions, solid redaction, watermark, coverInVideo, SVG overlay, SFX) via FFmpeg",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "ossclip-full-parity-"));
      try {
        const videoPath = join(dir, "input.mp4");
        const coverPath = join(dir, "cover.png");
        const sfxDir = join(dir, "sfx");
        const libDir = join(dir, "library");
        await mkdir(sfxDir, { recursive: true });
        await mkdir(libDir, { recursive: true });

        // 4.0s solid green video (easy to distinguish from dark themeBg, blue gradient frame, red cover, white graphics)
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x10B030:s=320x180:r=30:d=4.0",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=44100:cl=stereo:d=4.0",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-shortest",
          videoPath,
        ]);

        // Bright red cover image for coverInVideo (t=0..0.4s)
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=0xE02020:s=320x180:d=1",
          "-frames:v",
          "1",
          coverPath,
        ]);

        // SFX audio cue
        const wavPath = join(sfxDir, "pop.wav");
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=520:duration=0.25:sample_rate=44100",
          wavPath,
        ]);

        // SVG library overlay
        const svgPath = join(libDir, "badge.svg");
        await writeFile(
          svgPath,
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#FFD400"/></svg>',
          "utf8",
        );

        const sceneCues: SceneCue[] = [
          {
            id: "cue-lower-third",
            kind: "graphic",
            startSec: 0.6,
            endSec: 1.4,
            layout: "lower-third",
            component: "TitleCard",
            props: { title: "PARITY LIVE", eyebrow: "FFMPEG" },
          },
          {
            id: "cue-split",
            kind: "graphic",
            startSec: 1.5,
            endSec: 2.3,
            layout: "split-left",
            component: "StatCard",
            props: { label: "MATCH", value: "100%", inverted: true },
          },
          {
            id: "cue-pip",
            kind: "graphic",
            startSec: 2.4,
            endSec: 3.1,
            layout: "pip-bubble",
            component: "BulletList",
            props: { title: "FEATURES", items: ["CAPTIONS", "GRAPHICS"] },
          },
          {
            id: "cue-graphic-only",
            kind: "graphic",
            startSec: 3.2,
            endSec: 3.9,
            layout: "graphic-only",
            component: "RuleCard",
            props: { kicker: "RULE 01", text: "ONE TO ONE" },
          },
        ];

        const frameStyle = {
          ...defaultFrameStyle(),
          background: { type: "color" as const, color: "#1A237E" },
          padding: 8,
          radius: 12,
          borderWidth: 2,
          borderColor: "rgba(255,255,255,0.6)",
          shadowBlur: 16,
          shadowOffsetX: 0,
          shadowOffsetY: 6,
          shadowColor: "#FF00AA",
          shadowOpacity: 0.7,
        };

        const outPath = join(dir, "full-parity.mp4");
        await renderProductionFfmpeg(
          {
            ...defaultProductionProps,
            videoFileName: "input.mp4",
            spans: [{ srcIn: 0, srcOut: 4.0, outIn: 0, outOut: 4.0 }],
            settings: { width: 480, height: 270, fps: 30 },
            outputDurationSec: 4.0,
            theme: defaultTheme,
            frameStyle,
            colorGrade: gradeToSvgFilterSpec({
              params: GRADE_PRESETS["teal-orange"],
              intensity: 0.5,
            }),
            sceneCues,
            captionLines: [
              {
                start: 0.6,
                end: 1.4,
                words: [
                  { text: "Comment", start: 0.6, end: 0.95, srcStart: 0.6 },
                  { text: "parity", start: 1.0, end: 1.4, srcStart: 1.0 },
                ],
              },
            ],
            ctaKeyword: "parity",
            ctaWindow: { startSec: 0.6, endSec: 1.4 },
            redactions: [
              {
                id: "solid-1",
                outStart: 0.6,
                outEnd: 1.4,
                rect: { x: 0.05, y: 0.05, w: 0.25, h: 0.25 },
                style: "solid",
              },
            ],
            overlayCues: [
              {
                id: "ov-1",
                file: "library/badge.svg",
                kind: "logo",
                look: "overlay",
                atSec: 1.6,
                endSec: 2.2,
                rect: { x: 0.05, y: 0.05, w: 0.15, h: 0.2 },
              },
            ],
            sfxCues: [{ soundFile: "sfx/pop.wav", atSec: 1.0, gain: 0.8 }],
            watermark: true,
            coverInVideo: { fileName: "cover.png", durationSec: 0.4 },
          },
          { publicDir: dir, outPath, ffmpegPath: "ffmpeg", preset: "ultrafast", crf: 23 },
        );

        expect(existsSync(outPath)).toBe(true);
        expect(statSync(outPath).size).toBeGreaterThan(5000);

        // 1. At t=0.1s: coverInVideo (red) covers the full frame
        const coverPng = join(dir, "t_cover.png");
        extractFramePng(outPath, 0.1, coverPng);
        const coverCenter = await sampleRegionRgb(coverPng, 200, 100, 80, 60);
        expect(coverCenter.r).toBeGreaterThan(170);
        expect(coverCenter.g).toBeLessThan(80);

        // 2. At t=1.0s: outer frameStyle border padding (top-left corner) shows blue background (#1A237E)
        const framedPng = join(dir, "t_framed.png");
        extractFramePng(outPath, 1.0, framedPng);
        const outerBg = await sampleRegionRgb(framedPng, 4, 4, 16, 12);
        expect(outerBg.b).toBeGreaterThan(outerBg.g + 35);
        expect(outerBg.b).toBeGreaterThan(60);

        // 3. At t=3.55s: graphic-only layout hides green video behind dark themeBg + bright white RuleCard
        const graphicOnlyPng = join(dir, "t_graphic_only.png");
        extractFramePng(outPath, 3.55, graphicOnlyPng);
        const stageCenter = await sampleRegionRgb(graphicOnlyPng, 160, 80, 160, 90);
        // RuleCard uses dark theme.cardBg with bright theme.fg text, so center is neutral dark-gray, NOT green video!
        expect(stageCenter.r).toBeGreaterThan(20);
        expect(stageCenter.g).toBeLessThan(100);
        expect(Math.abs(stageCenter.r - stageCenter.g)).toBeLessThan(35);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
