import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { loadConfig } from "@ossclip/core";
import { defaultTheme } from "@ossclip/core/browser";
import { renderCover } from "../src";
import {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateFfconcatScript,
  parseFfmpegRenderProgress,
} from "../src/ffmpeg-renderer";

const hasFfmpeg = (() => {
  try {
    const cfg = loadConfig();
    execFileSync(cfg.ffmpegPath || "ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("ffmpeg-renderer progress parsing", () => {
  it("parses out_time_us and out_time_ms without 1000x overshoot", () => {
    // ffmpeg outputs out_time_ms in microseconds despite the name (R27 §125 / handoffs).
    // 5_000_000 us = 5 seconds. For a 100s video, this is 5% (0.05), NOT 99%.
    const chunk =
      "frame=120\n" +
      "fps=48.2\n" +
      "out_time_us=5000000\n" +
      "out_time_ms=5000000\n" +
      "out_time=00:00:05.000000\n" +
      "speed=1.53x\n" +
      "progress=continue\n";

    const res = parseFfmpegRenderProgress("", chunk, 100);
    expect(res.carry).toBe("");
    expect(res.progress).toBeCloseTo(0.05, 4);
  });

  it("handles line split across chunk boundaries", () => {
    const part1 = "frame=10\nout_time_us=2000";
    const step1 = parseFfmpegRenderProgress("", part1, 100);
    expect(step1.carry).toBe("out_time_us=2000");
    expect(step1.progress).toBeUndefined();

    const part2 = "000\nout_time_ms=2000000\n";
    const step2 = parseFfmpegRenderProgress(step1.carry, part2, 100);
    expect(step2.carry).toBe("");
    expect(step2.progress).toBeCloseTo(0.02, 4);
  });
});

describe("ffmpeg-renderer filtergraph & argv construction", () => {
  it("builds argv using -filter_complex_script to avoid Windows 32KB command line limits", () => {
    const args = buildFfmpegRenderArgs({
      inputVideo: "/path/to/video.mp4",
      filterScriptPath: "/path/to/workdir/filter_complex.txt",
      audioOutLabel: "[acat]",
      outPath: "/path/to/out.mp4",
    });

    expect(args).toContain("-filter_complex_script");
    expect(args).not.toContain("-filter_complex");
    const scriptIndex = args.indexOf("-filter_complex_script");
    expect(args[scriptIndex + 1]).toContain("filter_complex.txt");
    expect(args).toContain("-map");
    expect(args).toContain("[vout]");
    expect(args).toContain("[acat]");
    expect(args).toContain("-preset");
    const presetIndex = args.indexOf("-preset");
    expect(args[presetIndex + 1]).toBe("veryfast");
    expect(args).toContain("-crf");
    const crfIndex = args.indexOf("-crf");
    expect(args[crfIndex + 1]).toBe("20");
    expect(args).toContain("-pix_fmt");
    const pixFmtIndex = args.indexOf("-pix_fmt");
    expect(args[pixFmtIndex + 1]).toBe("yuv420p");
  });

  it("omits inpoint on the first entry only, because the demuxer ignores it there", () => {
    // §157: a first-entry inpoint documents a cut that never happens, which is
    // how the fixture render came out 1.9s long with every caption early.
    const script = generateFfconcatScript("C:\\videos\\demo.mp4", [
      { srcIn: 1.7659, srcOut: 4.5994 },
      { srcIn: 5.0127, srcOut: 9.0839 },
    ]);
    const lines = script.split("\n");
    expect(lines[0]).toBe("ffconcat version 1.0");
    expect(lines[1]).toMatch(/^file /);
    expect(lines[2]).toBe("outpoint 4.5994");
    expect(lines[3]).toMatch(/^file /);
    expect(lines[4]).toBe("inpoint 5.0127");
    expect(lines[5]).toBe("outpoint 9.0839");
    expect(script.match(/inpoint/g)).toHaveLength(1);
  });

  it("trims the first span's head off the concat stream", () => {
    // §157: the demuxer reads entry one from source zero, so the filter stage
    // has to drop the first cut itself.
    const graph = buildFfmpegFilterGraph({
      spans: [
        { srcIn: 1.7659, srcOut: 4.5994 },
        { srcIn: 5.0127, srcOut: 9.0839 },
      ],
      width: 1080,
      height: 1920,
      useConcatDemuxer: true,
    });
    expect(graph.videoOutLabel).toBe("[vout]");
    expect(graph.audioOutLabel).toBe("[aout]");
    expect(graph.filterComplex).toContain("[0:v]trim=start=1.7659,setpts=PTS-STARTPTS[vhead]");
    expect(graph.filterComplex).toContain(
      "[0:a]atrim=start=1.7659,asetpts=PTS-STARTPTS,aresample=async=1[aout]",
    );
    expect(graph.filterComplex).toContain("[vhead]scale=1080:1920");
    expect(graph.filterComplex).not.toContain("concat=n=");
  });
  it("decodes static graphics/overlays/cover once before looping without an over-video scrim", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1920,
      height: 1080,
      fps: 30,
      sceneGraphics: [
        {
          id: "g1",
          filePath: "/pub/scenes/g1.png",
          startSec: 10,
          endSec: 15,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 96,
          y: 756,
          w: 1190,
          h: 194,
        },
      ],
      overlays: [
        {
          filePath: "/pub/logo.png",
          atSec: 4,
          endSec: 6,
          look: "overlay",
          x: 100,
          y: 100,
          w: 200,
          h: 200,
        },
        {
          filePath: "/pub/anim.gif",
          atSec: 7,
          endSec: 9,
          look: "overlay",
          x: 100,
          y: 100,
          w: 200,
          h: 200,
        },
      ],
      coverInVideo: {
        filePath: "/pub/cover.png",
        durationSec: 0.4,
        fadeStartSec: 0.2,
        fadeDurSec: 0.2,
      },
    });

    expect(graph.sceneGraphicInputs.every((i) => !i.loop)).toBe(true);
    expect(graph.filterComplex).toContain("loop=loop=-1:size=1:start=0,setpts=N/(30*TB)");
    expect(graph.filterComplex).not.toContain("gblur=sigma=7");
    expect(graph.filterComplex).not.toContain("alphamerge");
    expect(graph.sceneGraphicInputs).toHaveLength(1);

    const args = buildFfmpegRenderArgs({
      inputVideo: "/pub/video.mp4",
      filterScriptPath: "/pub/filter_complex.txt",
      audioOutLabel: graph.audioOutLabel,
      outPath: "/pub/out.mp4",
      sceneGraphicInputs: graph.sceneGraphicInputs,
      overlayInputs: graph.overlayInputs,
      coverInput: graph.coverInput,
      fps: 30,
    });
    expect(args).not.toContain("-loop");
    expect(args).toContain("-ignore_loop");
  });
});

describe("generateCoverAss (native cover banner)", () => {
  it.skipIf(!hasFfmpeg)(
    "renders a cover JPEG with banner overlay via FFmpeg without Remotion",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "ossclip-cover-test-"));
      try {
        const framePath = join(dir, "frame.png");
        const outPath = join(dir, "out.cover.jpg");
        const cfg = loadConfig();
        const ffmpeg = cfg.ffmpegPath || "ffmpeg";
        execFileSync(ffmpeg, [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=blue:s=360x640:d=1",
          "-frames:v",
          "1",
          framePath,
        ]);

        await renderCover(
          {
            frameFileName: "frame.png",
            text: "TEST COVER",
            theme: defaultTheme,
            frame: { width: 360, height: 640 },
          },
          { publicDir: dir, outPath },
        );

        expect(existsSync(outPath)).toBe(true);
        expect(statSync(outPath).size).toBeGreaterThan(1000);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
