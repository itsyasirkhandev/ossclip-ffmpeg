import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
