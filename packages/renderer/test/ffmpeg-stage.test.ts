import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@ossclip/core";
import type { Layout, SceneCue } from "@ossclip/core/browser";
import { layoutSlots } from "@ossclip/scenes/geometry";
import {
  appendSceneAudioVolumeFilters,
  appendStageLayoutFilters,
  needsStageLayoutGraph,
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

describe("needsStageLayoutGraph", () => {
  it("returns false for undefined, empty, plain full-bleed, and plain lower-third cues", () => {
    expect(needsStageLayoutGraph(undefined)).toBe(false);
    expect(needsStageLayoutGraph([])).toBe(false);
    expect(
      needsStageLayoutGraph([
        makeCue("c1", "full-bleed", 0, 3),
        makeCue("c2", "lower-third", 3, 6),
        makeCue("c3", "full-bleed", 6, 9, { video: { scale: 1, dx: 0, dy: 0, volume: 0.5 } }),
      ]),
    ).toBe(false);
  });

  it("returns false for zero-duration or inverted non-default cues", () => {
    expect(needsStageLayoutGraph([makeCue("bad", "split-left", 2, 2)])).toBe(false);
    expect(needsStageLayoutGraph([makeCue("bad2", "pip-bubble", 5, 3)])).toBe(false);
  });

  it.each<Layout>([
    "split-left",
    "split-right",
    "video-top",
    "pip-bubble",
    "graphic-only",
    "blurred-behind",
  ])("returns true for %s layout", (layout) => {
    expect(needsStageLayoutGraph([makeCue("c1", layout, 1, 3)])).toBe(true);
  });

  it("returns true for full-bleed or lower-third with custom video scale/dx/dy", () => {
    expect(needsStageLayoutGraph([makeCue("c1", "full-bleed", 0, 2, { video: { scale: 1.25 } })])).toBe(true);
    expect(needsStageLayoutGraph([makeCue("c2", "lower-third", 0, 2, { video: { dx: 40 } })])).toBe(true);
    expect(needsStageLayoutGraph([makeCue("c3", "full-bleed", 0, 2, { video: { dy: -20 } })])).toBe(true);
  });
});

describe("preparePipMasks", () => {
  it("generates deduplicated grayscale rounded-rect/circle PNG masks and skips cornerRadius 0", async () => {
    const publicDir = makeTempDir("ossclip-pip-masks-");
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

    const { data, info } = await sharp(circlePath!).raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(324);
    expect(info.height).toBe(324);
    // Top-left corner (0, 0) is outside the circle -> black (0).
    expect(data[0]).toBe(0);
    // Center (162, 162) is inside the circle -> white (255).
    const centerIdx = (162 * info.width + 162) * info.channels;
    expect(data[centerIdx]).toBe(255);
  });
});

describe("appendStageLayoutFilters", () => {
  it("builds filtergraphs for all 8 layouts without leaking unused split branches", () => {
    const cues: SceneCue[] = [
      makeCue("c-full", "full-bleed", 0, 1),
      makeCue("c-lower", "lower-third", 1, 2),
      makeCue("c-full-zoom", "full-bleed", 2, 3, { video: { scale: 1.5, dx: 20, dy: -10 } }),
      makeCue("c-lower-out", "lower-third", 3, 4, { video: { scale: 0.75, dx: -30, dy: 15 } }),
      makeCue("c-split-l", "split-left", 4, 5),
      makeCue("c-split-r", "split-right", 5, 6),
      makeCue("c-vtop", "video-top", 6, 7),
      makeCue("c-pip", "pip-bubble", 7, 8),
      makeCue("c-graphic", "graphic-only", 8, 9),
      makeCue("c-blur", "blurred-behind", 9, 10),
    ];

    const filterParts: string[] = [];
    const pipMaskPaths = new Map([["324x324r162", "/tmp/pip-mask-324x324r162.png"]]);
    const res = appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues,
      stageWidth: 1080,
      stageHeight: 1920,
      themeBg: "#0B0B0E",
      firstExtraInputIndex: 2,
      pipMaskPaths,
    });

    const graph = filterParts.join(";");
    // 7 non-graphic-only active segments + 1 base = split=8.
    expect(graph).toContain("[0:v]split=8[vstg_base][vstg_in0][vstg_in1][vstg_in2][vstg_in3][vstg_in4][vstg_in5][vstg_in6]");
    // graphic-only uses drawbox directly with themeBg hex.
    expect(graph).toContain("drawbox=x=0:y=0:w=iw:h=ih:color=0x0b0b0e:t=fill:enable='between(t,8.0000,9.0000)'");
    // blurred-behind applies gblur=sigma=11 + black@0.55.
    expect(graph).toContain("gblur=sigma=11,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.55:t=fill");
    // pip-bubble uses format=rgba and alphamerge with input index 2.
    expect(graph).toContain(",format=rgba[vstg_pipraw");
    expect(graph).toContain("[2:v]alphamerge");
    expect(res.extraInputs).toEqual(["/tmp/pip-mask-324x324r162.png"]);
    expect(res.videoOutLabel).toBe("[vstg_s7]");
  });

  it("does not emit split when only graphic-only cues are active", () => {
    const filterParts: string[] = [];
    const res = appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues: [makeCue("g1", "graphic-only", 1, 3)],
      stageWidth: 1080,
      stageHeight: 1920,
      themeBg: "#112233",
      firstExtraInputIndex: 1,
      pipMaskPaths: new Map(),
    });
    const graph = filterParts.join(";");
    expect(graph).not.toContain("split=");
    expect(graph).toContain("drawbox=x=0:y=0:w=iw:h=ih:color=0x112233:t=fill:enable='between(t,1.0000,3.0000)'");
    expect(res.extraInputs).toEqual([]);
    expect(res.videoOutLabel).toBe("[vstg_s0]");
  });

  it("splits shared PIP mask input when multiple pip-bubble cues reuse the same mask", () => {
    const filterParts: string[] = [];
    const res = appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues: [
        makeCue("p1", "pip-bubble", 1, 2),
        makeCue("p2", "pip-bubble", 3, 4, { pip: { x: 0.05, y: 0.1 } }),
      ],
      stageWidth: 1080,
      stageHeight: 1920,
      themeBg: "#0B0B0E",
      firstExtraInputIndex: 1,
      pipMaskPaths: new Map([["324x324r162", "/tmp/pip-mask-324x324r162.png"]]),
    });
    const graph = filterParts.join(";");
    expect(res.extraInputs).toEqual(["/tmp/pip-mask-324x324r162.png"]);
    expect(graph).toContain("[1:v]split=2[vstg_m0_0][vstg_m0_1]");
    expect(graph).toContain("[vstg_pipraw0][vstg_m0_0]alphamerge[vstg_b0]");
    expect(graph).toContain("[vstg_pipraw1][vstg_m0_1]alphamerge[vstg_b1]");
  });

  it("uses landscape split-left and split-right coordinates matching layoutSlots", () => {
    const filterParts: string[] = [];
    appendStageLayoutFilters({
      filterParts,
      inputLabel: "[0:v]",
      cues: [
        makeCue("sl", "split-left", 0, 2),
        makeCue("sr", "split-right", 2, 4),
      ],
      stageWidth: 1920,
      stageHeight: 1080,
      themeBg: "#0B0B0E",
      sourceFit: "contain",
      firstExtraInputIndex: 1,
      pipMaskPaths: new Map(),
    });
    const graph = filterParts.join(";");
    expect(graph).toContain("force_original_aspect_ratio=decrease");
    expect(graph).toContain("overlay=x=0:y=0:enable='between(t,0.0000,2.0000)'");
    expect(graph).toContain("overlay=x=960:y=0:enable='between(t,2.0000,4.0000)'");
  });
});

describe("appendSceneAudioVolumeFilters", () => {
  it("returns audioInLabel unchanged when no cue overrides volume", () => {
    const filterParts: string[] = [];
    expect(appendSceneAudioVolumeFilters(filterParts, "[0:a]", undefined)).toBe("[0:a]");
    expect(appendSceneAudioVolumeFilters(filterParts, "[0:a]", [])).toBe("[0:a]");
    expect(
      appendSceneAudioVolumeFilters(filterParts, "[acat]", [
        makeCue("c1", "full-bleed", 0, 2),
        makeCue("c2", "split-left", 2, 4, { video: { volume: 1 } }),
        makeCue("c3", "full-bleed", 4, 4, { video: { volume: 0.2 } }),
      ]),
    ).toBe("[acat]");
    expect(filterParts).toEqual([]);
  });

  it("chains volume filters with timeline enable windows for custom cue volumes", () => {
    const filterParts: string[] = [];
    const out = appendSceneAudioVolumeFilters(filterParts, "[acat]", [
      makeCue("c1", "full-bleed", 0.5, 2.0, { video: { volume: 0 } }),
      makeCue("c2", "full-bleed", 2.0, 3.0, { video: { volume: 1 } }),
      makeCue("c3", "split-left", 3.5, 5.25, { video: { volume: 1.5 } }),
    ]);
    expect(out).toBe("[ascenevol]");
    expect(filterParts).toEqual([
      "[acat]volume=0.000:enable='between(t,0.5000,2.0000)',volume=1.500:enable='between(t,3.5000,5.2500)'[ascenevol]",
    ]);
  });
});

async function sampleRgb(pngPath: string, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(pngPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const idx = (y * info.width + x) * info.channels;
  return [data[idx]!, data[idx + 1]!, data[idx + 2]!];
}

describe.skipIf(!hasFfmpeg)("ffmpeg-stage real FFmpeg integration", () => {
  it("renders split-left, pip-bubble, blurred-behind, and graphic-only with pixel-verified parity", async () => {
    const workDir = makeTempDir("ossclip-stage-render-");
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
        "-v", "error", "-y",
        "-f", "lavfi", "-i", `color=c=0x00FF00:s=${stageWidth}x${stageHeight}:d=5:r=30`,
        "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-shortest",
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

    const pipMaskPaths = await preparePipMasks(cues, { width: stageWidth, height: stageHeight }, workDir);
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
        "-v", "error", "-y",
        "-i", inputPath,
        ...extraInputArgs,
        "-filter_complex_script", filterPath,
        "-map", stage.videoOutLabel,
        "-map", audioOut,
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac",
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
    const pipRect = layoutSlots("pip-bubble", undefined, [], { width: stageWidth, height: stageHeight }).video.rect;
    const pipX = Math.round(pipRect.x * stageWidth);
    const pipY = Math.round(pipRect.y * stageHeight);
    const pipW = Math.round((pipRect.w * stageWidth) / 2) * 2;
    const pipH = Math.round((pipRect.h * stageHeight) / 2) * 2;
    const [, pipCenterG, pipCenterB] = await sampleRgb(fPip, pipX + Math.floor(pipW / 2), pipY + Math.floor(pipH / 2));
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

    // 4. t=3.0s (blurred-behind): dimmed by black@0.55 in YUV -> significantly darker green than full-bleed.
    const fBlur = extractFrame(3.0, "blur.png");
    const [, blurG, blurB] = await sampleRgb(fBlur, 180, 320);
    expect(blurG).toBeGreaterThan(40);
    expect(blurG).toBeLessThan(fG - 80);
    expect(blurB).toBeLessThan(blurG);

    // 5. t=4.0s (graphic-only): entire frame is blue themeBg.
    const fGraphic = extractFrame(4.0, "graphic.png");
    const [, graphG, graphB] = await sampleRgb(fGraphic, 180, 320);
    expect(graphB).toBeGreaterThan(150);
    expect(graphG).toBeLessThan(80);
  });
});
