import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { loadConfig } from "@clipyk/core";
import type { Layout, SceneCue } from "@clipyk/core/browser";
import { layoutSlots } from "@clipyk/scenes/geometry";
import {
  appendSceneAudioVolumeFilters,
  appendStageLayoutFilters,
  preparePipMasks,
} from "../src/ffmpeg-stage";

const ffmpegBin = (() => {
  try {
    return loadConfig().ffmpegPath || "ffmpeg";
  } catch {
    return "ffmpeg";
  }
})();

const hasFfmpeg = (() => {
  try {
    execFileSync(ffmpegBin, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function makeCue(
  id: string,
  layout: Layout,
  startSec: number,
  endSec: number,
  extra?: Partial<SceneCue>,
): SceneCue {
  return {
    id,
    kind: "plain",
    layout,
    startSec,
    endSec,
    ...extra,
  };
}

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("preparePipMasks", () => {
  it("generates deduplicated grayscale rounded-rect/circle PNG masks and skips cornerRadius 0", async () => {
    const publicDir = makeTempDir("clipyk-pip-masks-");
    const cues: SceneCue[] = [
      makeCue("p1", "pip-bubble", 1, 3),
      makeCue("p2", "pip-bubble", 4, 6, { pip: { x: 0.1, y: 0.2 } }),
      makeCue("p3", "pip-bubble", 6, 8, { pip: { cornerRadius: 0.25 } }),
      makeCue("p4", "pip-bubble", 8, 10, { pip: { cornerRadius: 0 } }),
    ];

    const masks = await preparePipMasks(cues, { width: 1080, height: 1920 }, publicDir);
    // p1 and p2 share the exact same 324x324r162 circle mask; p3 gets 324x324r41; p4 has radius 0 -> no mask.
    expect(masks.size).toBe(2);
    const circlePath = masks.get("324x324r162");
    const roundedPath = masks.get("324x324r41");
    expect(circlePath).toBe(join(publicDir, "frame", "pip-mask-324x324r162.png"));
    expect(roundedPath).toBe(join(publicDir, "frame", "pip-mask-324x324r41.png"));
    expect(existsSync(circlePath!)).toBe(true);
    expect(existsSync(roundedPath!)).toBe(true);

    const { data, info } = await sharp(circlePath).raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(324);
    expect(info.height).toBe(324);
    // Top-left corner (0, 0) is outside the circle -> black (0).
    expect(data[0]).toBe(0);
    // Center (162, 162) is inside the circle -> white (255).
    const centerIdx = (162 * info.width + 162) * info.channels;
    expect(data[centerIdx]).toBe(255);
  });
});

async function sampleRgb(pngPath: string, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(pngPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const idx = (y * info.width + x) * info.channels;
  return [data[idx]!, data[idx + 1]!, data[idx + 2]!];
}

describe.skipIf(!hasFfmpeg)("ffmpeg-stage real FFmpeg integration", () => {
  it("renders split-left, pip-bubble, blurred-behind, and graphic-only with pixel-verified parity", async () => {
    const workDir = makeTempDir("clipyk-stage-render-");
    const inputPath = join(workDir, "input.mp4");
    const outputPath = join(workDir, "output.mp4");
    const filterPath = join(workDir, "filter.txt");
    const stageWidth = 360;
    const stageHeight = 640;
    const themeBg = "#1428C8"; // Strong blue backdrop vs bright green source video.

    // Generate a 5-second bright green synthetic portrait video with 440Hz audio.
    execFileSync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=c=0x00FF00:s=${stageWidth}x${stageHeight}:d=5:r=30`,
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=5",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        inputPath,
      ],
      { stdio: "pipe" },
    );

    const cues: SceneCue[] = [
      makeCue("c-split", "split-left", 0.5, 1.5, { video: { volume: 0.5 } }),
      makeCue("c-pip", "pip-bubble", 1.5, 2.5),
      makeCue("c-blur", "blurred-behind", 2.5, 3.5),
      makeCue("c-graphic", "graphic-only", 3.5, 4.5, { video: { volume: 0 } }),
    ];

    const pipMaskPaths = await preparePipMasks(
      cues,
      { width: stageWidth, height: stageHeight },
      workDir,
    );
    const filterParts: string[] = [];
    const stage = appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues,
      stageWidth,
      stageHeight,
      themeBg,
      firstExtraInputIndex: 1,
      pipMaskPaths,
    });
    const audioOut = appendSceneAudioVolumeFilters(filterParts, "[0:a]", cues);
    writeFileSync(filterPath, filterParts.join(";"), "utf8");

    const extraInputArgs = stage.extraInputs.flatMap((file) => ["-framerate", "30", "-i", file]);
    execFileSync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-y",
        "-i",
        inputPath,
        ...extraInputArgs,
        "-filter_complex_script",
        filterPath,
        "-map",
        stage.videoOutLabel,
        "-map",
        audioOut,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        outputPath,
      ],
      { stdio: "pipe" },
    );

    expect(existsSync(outputPath)).toBe(true);
    expect(statSync(outputPath).size).toBeGreaterThan(1000);

    const extractFrame = (sec: number, name: string): string => {
      const framePath = join(workDir, name);
      execFileSync(
        ffmpegBin,
        ["-v", "error", "-y", "-ss", String(sec), "-i", outputPath, "-frames:v", "1", framePath],
        { stdio: "pipe" },
      );
      return framePath;
    };

    // 1. t=0.2s (full-bleed): bright green everywhere.
    const fFull = extractFrame(0.2, "full.png");
    const [fR, fG, fB] = await sampleRgb(fFull, 180, 320);
    expect(fG).toBeGreaterThan(200);
    expect(fB).toBeLessThan(60);
    expect(fR).toBeLessThan(60);

    // 2. t=1.0s (split-left in portrait): top half (y=160) is green video, bottom half (y=480) is blue themeBg.
    const fSplit = extractFrame(1.0, "split.png");
    const [, splitTopG, splitTopB] = await sampleRgb(fSplit, 180, 160);
    expect(splitTopG).toBeGreaterThan(200);
    expect(splitTopB).toBeLessThan(60);
    const [, splitBotG, splitBotB] = await sampleRgb(fSplit, 180, 480);
    expect(splitBotB).toBeGreaterThan(150);
    expect(splitBotG).toBeLessThan(80);

    // 3. t=2.0s (pip-bubble): center of PIP circle is green, top of frame & corner of PIP box are blue themeBg.
    const fPip = extractFrame(2.0, "pip.png");
    const pipRect = layoutSlots("pip-bubble", undefined, [], {
      width: stageWidth,
      height: stageHeight,
    }).video.rect;
    const pipX = Math.round(pipRect.x * stageWidth);
    const pipY = Math.round(pipRect.y * stageHeight);
    const pipW = Math.round((pipRect.w * stageWidth) / 2) * 2;
    const pipH = Math.round((pipRect.h * stageHeight) / 2) * 2;
    const [, pipCenterG, pipCenterB] = await sampleRgb(
      fPip,
      pipX + Math.floor(pipW / 2),
      pipY + Math.floor(pipH / 2),
    );
    expect(pipCenterG).toBeGreaterThan(200);
    expect(pipCenterB).toBeLessThan(60);
    // Corner of the PIP bounding box (masked out by circular alpha mask) must be blue themeBg!
    const [, pipCornerG, pipCornerB] = await sampleRgb(fPip, pipX + 2, pipY + 2);
    expect(pipCornerB).toBeGreaterThan(150);
    expect(pipCornerG).toBeLessThan(80);
    // Top of frame outside PIP must be blue themeBg.
    const [, pipTopG, pipTopB] = await sampleRgb(fPip, 180, 80);
    expect(pipTopB).toBeGreaterThan(150);
    expect(pipTopG).toBeLessThan(80);

    // 4. t=3.0s (blurred-behind): dimmed by 0.55 in YUV via lutyuv -> darker green than full-bleed while preserving chroma.
    const fBlur = extractFrame(3.0, "blur.png");
    const [blurR, blurG, blurB] = await sampleRgb(fBlur, 180, 320);
    expect(blurG).toBeGreaterThan(80);
    expect(blurG).toBeLessThan(fG - 80);
    expect(blurG - blurR).toBeGreaterThan(60);
    expect(blurG - blurB).toBeGreaterThan(60);

    // 5. t=4.0s (graphic-only): entire frame is blue themeBg.
    const fGraphic = extractFrame(4.0, "graphic.png");
    const [, graphG, graphB] = await sampleRgb(fGraphic, 180, 320);
    expect(graphB).toBeGreaterThan(150);
    expect(graphG).toBeLessThan(80);
  });
});

describe("appendStageLayoutFilters performance structure", () => {
  it("applies blurred-behind (no custom transform) and graphic-only inline without extra split/scale", () => {
    const filterParts: string[] = [];
    const cues: SceneCue[] = [
      makeCue("b1", "blurred-behind", 0.2, 4.5),
      makeCue("b2", "blurred-behind", 29.1, 42.0),
      makeCue("g1", "graphic-only", 50.0, 55.0),
    ];
    appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues,
      stageWidth: 1920,
      stageHeight: 1080,
      themeBg: "#0B0B0E",
      sourceFit: "contain",
      firstExtraInputIndex: 1,
      pipMaskPaths: new Map(),
    });
    const graph = filterParts.join(";");
    expect(graph).not.toContain("split=");
    expect(graph.match(/scale=/g)).toHaveLength(1);
    expect(graph).toContain(
      "gblur=sigma=22:enable='between(t,0.2000,4.5000)+between(t,29.1000,42.0000)'",
    );
    expect(graph).toContain(
      "lutyuv=y='16+(val-16)*0.45':u='128+(val-128)*0.45':v='128+(val-128)*0.45':enable='between(t,0.2000,4.5000)+between(t,29.1000,42.0000)'",
    );
    expect(graph).toContain(
      "drawbox=x=0:y=0:w=iw:h=ih:color=0x0b0b0e:t=fill:enable='between(t,50.0000,55.0000)'",
    );
  });

  it("deduplicates identical split-left/split-right slot scales into one split branch", () => {
    const filterParts: string[] = [];
    const cues: SceneCue[] = [
      makeCue("s1", "split-left", 15.8, 19.3),
      makeCue("s2", "split-right", 55.7, 60.5),
      makeCue("s3", "split-left", 77.7, 84.5),
    ];
    appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues,
      stageWidth: 1920,
      stageHeight: 1080,
      themeBg: "#0B0B0E",
      sourceFit: "contain",
      firstExtraInputIndex: 1,
      pipMaskPaths: new Map(),
    });
    const graph = filterParts.join(";");
    // Base full-bleed + 1 shared 960x1080 slot branch -> split=2 and 2 total scale filters (not 4).
    expect(graph).toContain("split=2");
    expect(graph.match(/scale=/g)).toHaveLength(2);
    expect(graph).toContain("overlay=x='if(between(t,55.7000,60.5000),960,0)':y=0");
  });

  it("uses blurred backdrop instead of solid pillarbox bars for mismatched contain sourceSize", () => {
    const filterParts: string[] = [];
    appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues: [],
      stageWidth: 1080,
      stageHeight: 1920,
      themeBg: "#0B0B0E",
      sourceFit: "contain",
      sourceSize: { width: 864, height: 1920 },
      firstExtraInputIndex: 1,
      pipMaskPaths: new Map(),
    });
    const graph = filterParts.join(";");
    expect(graph).toContain("split=2[vstg_bg_in][vstg_fg_in]");
    expect(graph).toContain("gblur=sigma=28");
    expect(graph).toContain("overlay=(W-w)/2:(H-h)/2[vstg_0]");
    expect(graph).not.toContain("pad=1080:1920:");
  });
});
