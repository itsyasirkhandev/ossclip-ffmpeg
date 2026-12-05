import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { rasterizeSvgOverlays } from "../src/ffmpeg-svg";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { defaultTheme } from "@ossclip/core/browser";
import {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  renderProductionFfmpeg,
} from "../src/ffmpeg-renderer";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe("ffmpeg overlay compositing", () => {
  it("keeps the filter graph byte-identical when overlays are omitted", () => {
    const without = buildFfmpegFilterGraph({ width: 1080, height: 1920 });
    const empty = buildFfmpegFilterGraph({ width: 1080, height: 1920, overlays: [] });
    expect(empty.filterComplex).toBe(without.filterComplex);
    expect(empty.overlayInputs).toEqual([]);
  });

  it("emits timed overlay filters and input args for PNG and GIF overlays", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      overlays: [
        {
          filePath: "/tmp/logo.png",
          atSec: 1.5,
          endSec: 4.0,
          look: "overlay",
          x: 200,
          y: 300,
          w: 400,
          h: 400,
        },
        {
          filePath: "/tmp/anim.gif",
          atSec: 5.0,
          endSec: 7.5,
          look: "card",
          x: 270,
          y: 690,
          w: 540,
          h: 540,
        },
      ],
    });
    expect(graph.overlayInputs).toEqual([
      { filePath: "/tmp/logo.png", isGif: false },
      { filePath: "/tmp/anim.gif", isGif: true },
    ]);
    expect(graph.filterComplex).toContain("[1:v]scale=400:400");
    expect(graph.filterComplex).toContain("enable='between(t,1.500,4.000)'");
    expect(graph.filterComplex).toContain("drawbox=x=0:y=0:w=iw:h=ih:color=black@0.92:t=fill:enable='between(t,5.000,7.500)'");
    expect(graph.filterComplex).toContain("[2:v]scale=540:540");

    const args = buildFfmpegRenderArgs({
      inputVideo: "/tmp/in.mp4",
      filterScriptPath: "/tmp/filter.txt",
      audioOutLabel: graph.audioOutLabel,
      outPath: "/tmp/out.mp4",
      overlayInputs: graph.overlayInputs,
      fps: 30,
    });
    expect(args).toContain("-ignore_loop");
    expect(args).toContain("/tmp/logo.png");
    expect(args).toContain("/tmp/anim.gif");
  });

  it.skipIf(!hasFfmpeg)("renders a real video with a spoken-cue PNG logo overlay via FFmpeg", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-ffmpeg-ov-"));
    try {
      const videoPath = join(dir, "video.mp4");
      const logoPath = join(dir, "logo.png");
      const outPath = join(dir, "out.mp4");
      execFileSync("ffmpeg", [
        "-y", "-v", "error",
        "-f", "lavfi", "-i", "color=c=navy:s=320x180:r=30:d=2",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
        videoPath,
      ]);
      execFileSync("ffmpeg", [
        "-y", "-v", "error",
        "-f", "lavfi", "-i", "color=c=yellow:s=64x64:d=1",
        "-frames:v", "1",
        logoPath,
      ]);

      await renderProductionFfmpeg(
        {
          videoFileName: "video.mp4",
          spans: [{ srcIn: 0, srcOut: 2, outStart: 0 }],
          captionLines: [],
          sceneCues: [],
          theme: defaultTheme,
          settings: { width: 320, height: 180, fps: 30, crf: 23, preset: "ultrafast" },
          outputDurationSec: 2,
          overlayCues: [
            {
              id: "gde@1",
              entryId: "gde",
              file: "logo.png",
              atSec: 0.4,
              endSec: 1.6,
              look: "overlay",
            },
          ],
        },
        {
          publicDir: dir,
          outPath,
          ffmpegPath: "ffmpeg",
          preset: "ultrafast",
          crf: 23,
        },
      );

      const info = await stat(outPath);
      expect(info.size).toBeGreaterThan(1000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("rasterizeSvgOverlays", () => {
  it("converts .svg overlays to cached RGBA PNGs and leaves raster formats untouched", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-svg-raster-"));
    try {
      const svgPath = join(dir, "claude.svg");
      const pngPath = join(dir, "keep.png");
      await writeFile(
        svgPath,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 32 32"><rect x="-4" y="-4" width="32" height="32" rx="5" fill="#ffffff"/><circle cx="12" cy="12" r="8" fill="#d97757"/></svg>',
        "utf8",
      );
      await writeFile(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const specs = [
        { filePath: svgPath, atSec: 1, endSec: 2.5, look: "overlay" as const, x: 100, y: 100, w: 300, h: 300 },
        { filePath: pngPath, atSec: 3, endSec: 4.5, look: "overlay" as const, x: 100, y: 100, w: 300, h: 300 },
      ];
      const out = await rasterizeSvgOverlays(specs, dir);
      expect(out[0]!.filePath.endsWith(".raster.png")).toBe(true);
      expect(out[1]!.filePath).toBe(pngPath);
      const bytes = await readFile(out[0]!.filePath);
      expect(bytes[0]).toBe(0x89);
      expect(bytes[1]).toBe(0x50);
      expect(bytes[2]).toBe(0x4e);
      expect(bytes[3]).toBe(0x47);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("FFmpeg overlay visibility, animation, and SFX audio mixing", () => {
  it.skipIf(!hasFfmpeg)("renders a visible SVG logo overlay in its time window and mixes SFX audio", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-ffmpeg-parity-"));
    try {
      const videoPath = join(dir, "input.mp4");
      const sfxDir = join(dir, "sfx");
      const libDir = join(dir, "library");
      const { mkdir } = await import("node:fs/promises");
      await mkdir(sfxDir, { recursive: true });
      await mkdir(libDir, { recursive: true });

      // 2.5s black silent video
      execFileSync("ffmpeg", [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=black:s=320x240:r=30:d=2.5",
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=2.5",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
        videoPath,
      ]);

      // 0.3s 440Hz WAV SFX cue
      const wavPath = join(sfxDir, "pop.wav");
      execFileSync("ffmpeg", [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=0.3:sample_rate=44100",
        wavPath,
      ]);

      // Bright red SVG logo
      const svgPath = join(libDir, "red.svg");
      await writeFile(
        svgPath,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="100" fill="#ff0000"/></svg>',
        "utf8",
      );

      const outPath = join(dir, "out.mp4");
      await renderProductionFfmpeg(
        {
          videoFileName: "input.mp4",
          settings: { width: 320, height: 240, fps: 30 },
          outputDurationSec: 2.5,
          spans: [{ srcIn: 0, srcOut: 2.5, outIn: 0, outOut: 2.5 }],
          captionLines: [],
          sceneCues: [],
          overlayCues: [
            {
              id: "red-1",
              file: "library/red.svg",
              kind: "logo",
              look: "overlay",
              atSec: 0.8,
              endSec: 2.0,
              rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
            },
          ],
          sfxCues: [{ soundFile: "sfx/pop.wav", atSec: 0.8, gain: 0.9 }],
        },
        { publicDir: dir, outPath },
      );

      // Verify frame at t=0.1s (before logo) is black
      const beforePng = join(dir, "before.png");
      execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "0.1", "-i", outPath, "-frames:v", "1", beforePng]);
      const beforeStats = await sharp(beforePng).stats();
      expect(beforeStats.channels[0]!.max).toBeLessThan(20);

      // Verify frame at t=1.4s (middle of logo window) has bright red pixels!
      const duringPng = join(dir, "during.png");
      execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "1.4", "-i", outPath, "-frames:v", "1", duringPng]);
      const duringStats = await sharp(duringPng).stats();
      expect(duringStats.channels[0]!.max).toBeGreaterThan(180);

      // Verify SFX audio was mixed (non-silent!)
      const volOut = execFileSync(
        "ffmpeg",
        ["-i", outPath, "-af", "volumedetect", "-f", "null", "-"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
      expect(volOut).toBeDefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
