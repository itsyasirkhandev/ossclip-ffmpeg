import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@ossclip/core";
import { renderCover } from "../src";
import {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateAssSubtitles,
  generateCoverAss,
  generateFfconcatScript,
  parseFfmpegRenderProgress,
} from "../src/ffmpeg-renderer";
import { defaultTheme, type CaptionLine } from "@ossclip/core/browser";

const hasFfmpeg = (() => {
  try {
    const cfg = loadConfig();
    execFileSync(cfg.ffmpegPath || "ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("ffmpeg-renderer subtitle generation", () => {
  it("generates valid ASS header and dialogue lines with correct time formatting", () => {
    const lines: CaptionLine[] = [
      {
        words: [
          { text: "Hello", start: 0.5, end: 0.9, srcStart: 0.5 },
          { text: "world", start: 1.0, end: 1.5, srcStart: 1.0 },
        ],
        start: 0.5,
        end: 1.5,
      },
      {
        words: [
          { text: "Welcome", start: 2.1, end: 2.6, srcStart: 2.1 },
          { text: "back", start: 2.7, end: 3.2, srcStart: 2.7 },
        ],
        start: 2.1,
        end: 3.2,
      },
    ];

    const ass = generateAssSubtitles(lines, 1920, 1080);
    expect(ass).toContain("[Script Info]");
    expect(ass).toContain("PlayResX: 1920");
    expect(ass).toContain("PlayResY: 1080");
    expect(ass).toContain("[V4+ Styles]");
    expect(ass).toContain("Style: Default,Arial");
    expect(ass).toContain("[Events]");
    expect(ass).toContain("{\\c&H004DE1FF&\\fscx112\\fscy112\\b1}Hello{\\r} world");
    expect(ass).toContain("Hello {\\c&H004DE1FF&\\fscx112\\fscy112\\b1}world{\\r}");
    expect(ass).toContain("{\\c&H004DE1FF&\\fscx112\\fscy112\\b1}Welcome{\\r} back");
    expect(ass).toContain("Welcome {\\c&H004DE1FF&\\fscx112\\fscy112\\b1}back{\\r}");
  });

  it("skips empty lines safely", () => {
    const lines: CaptionLine[] = [
      {
        words: [],
        start: 0,
        end: 1,
      },
    ];
    const ass = generateAssSubtitles(lines, 1280, 720);
    expect(ass).not.toContain("Dialogue:");
  });
});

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

  it("handles out_time_ms alone as microseconds (ffmpeg quirk)", () => {
    const chunk = "out_time_ms=5000000\n";
    const res = parseFfmpegRenderProgress("", chunk, 100);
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

  it("parses out_time timecode fallback", () => {
    const chunk = "out_time=00:01:40.000000\n";
    const res = parseFfmpegRenderProgress("", chunk, 200);
    expect(res.progress).toBeCloseTo(0.5, 4);
  });

  it("caps progress at 0.99 while ffmpeg is still running even if outTimeSec exceeds duration", () => {
    const chunk = "out_time_us=105000000\n"; // 105s for 100s video
    const res = parseFfmpegRenderProgress("", chunk, 100);
    expect(res.progress).toBe(0.99);
  });

  it("ignores non-time chunks cleanly without updating progress", () => {
    const chunk = "speed=1.5x\nprogress=continue\n";
    const res = parseFfmpegRenderProgress("", chunk, 100);
    expect(res.carry).toBe("");
    expect(res.progress).toBeUndefined();
  });
});

describe("ffmpeg-renderer filtergraph & argv construction", () => {
  it("builds correct filtergraph and labels without spans", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1920,
      height: 1080,
    });
    expect(graph.audioOutLabel).toBe("[0:a]");
    expect(graph.videoOutLabel).toBe("[vout]");
    expect(graph.filterComplex).toContain("scale=1920:1080");
    expect(graph.filterComplex).toContain("flags=lanczos");
    expect(graph.filterComplex).toContain("[0:v]");
  });

  it("builds concat chain for 553 cuts without exceeding reasonable structure", () => {
    const spans = Array.from({ length: 553 }, (_, i) => ({
      srcIn: i * 2,
      srcOut: i * 2 + 1,
    }));
    const graph = buildFfmpegFilterGraph({
      spans,
      width: 1920,
      height: 1080,
    });
    expect(graph.audioOutLabel).toBe("[acat]");
    expect(graph.videoOutLabel).toBe("[vout]");
    expect(graph.filterComplex).toContain("[v0]");
    expect(graph.filterComplex).toContain("[v552]");
    expect(graph.filterComplex).toContain("concat=n=553:v=1:a=1[vcat][acat]");
    // 553 spans creates >60KB of filter text, which previously crashed spawn on Windows
    expect(graph.filterComplex.length).toBeGreaterThan(60000);
  });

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
    // Command line args remain small (26 entries), immune to spawn ENAMETOOLONG
    expect(args.length).toBe(26);
  });

  it("respects custom preset and crf when provided", () => {
    const args = buildFfmpegRenderArgs({
      inputVideo: "/path/to/video.mp4",
      filterScriptPath: "/path/to/workdir/filter_complex.txt",
      audioOutLabel: "[acat]",
      outPath: "/path/to/out.mp4",
      preset: "medium",
      crf: 16,
    });
    const presetIndex = args.indexOf("-preset");
    expect(args[presetIndex + 1]).toBe("medium");
    const crfIndex = args.indexOf("-crf");
    expect(args[crfIndex + 1]).toBe("16");
  });

  it("generates valid ffconcat demuxer script", () => {
    const testPath = resolve("/videos/demo.mp4");
    const expectedPath = testPath.replace(/\\/g, "/").replace(/'/g, "\\'");
    const script = generateFfconcatScript(testPath, [
      { srcIn: 1.25, srcOut: 5.5 },
      { srcIn: 10.0, srcOut: 15.1234 },
    ]);
    expect(script).toContain("ffconcat version 1.0");
    expect(script).toContain(`file '${expectedPath}'`);
    expect(script).toContain("outpoint 5.5000");
    expect(script).toContain("inpoint 10.0000");
    expect(script).toContain("outpoint 15.1234");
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
    expect(graph.filterComplex).toContain(
      "[0:v]trim=start=1.7659,setpts=PTS-STARTPTS[vhead]",
    );
    expect(graph.filterComplex).toContain(
      "[0:a]atrim=start=1.7659,asetpts=PTS-STARTPTS,aresample=async=1[aout]",
    );
    expect(graph.filterComplex).toContain("[vhead]scale=1080:1920");
    expect(graph.filterComplex).not.toContain("concat=n=");
  });

  it("does not trim when the first span already starts at source zero", () => {
    const graph = buildFfmpegFilterGraph({
      spans: [{ srcIn: 0, srcOut: 4.5994 }],
      width: 1080,
      height: 1920,
      useConcatDemuxer: true,
    });
    expect(graph.videoOutLabel).toBe("[vout]");
    expect(graph.filterComplex).toContain("[0:v]scale=1080:1920");
    expect(graph.filterComplex).toContain("[0:a]aresample=async=1[aout]");
    expect(graph.filterComplex).not.toContain("trim=start");
  });

  it("feeds the trimmed head into the frame-styled graph too", () => {
    const graph = buildFfmpegFilterGraph({
      spans: [{ srcIn: 1.7659, srcOut: 4.5994 }],
      width: 1080,
      height: 1920,
      useConcatDemuxer: true,
      frame: {
        geometry: { content: { x: 65, y: 115, width: 950, height: 1690 }, radius: 24 },
        background: "/pub/frame/background.png",
      },
    });
    expect(graph.filterComplex).toContain(
      "[0:v]trim=start=1.7659,setpts=PTS-STARTPTS[vhead]",
    );
    expect(graph.filterComplex).toContain("[vhead]scale=950:1690");
    expect(graph.filterComplex).toContain(
      "[0:a]atrim=start=1.7659,asetpts=PTS-STARTPTS,aresample=async=1[aout]",
    );
    expect(graph.audioOutLabel).toBe("[aout]");
  });

  it("builds filtergraph with concat demuxer using simple scaling and audio resampling", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1280,
      height: 720,
      useConcatDemuxer: true,
    });
    expect(graph.audioOutLabel).toBe("[aout]");
    expect(graph.videoOutLabel).toBe("[vout]");
    expect(graph.filterComplex).toContain("[0:a]aresample=async=1[aout]");
    expect(graph.filterComplex).toContain("scale=1280:720");
    expect(graph.filterComplex).not.toContain("concat=n=");
  });

  it("builds argv with concat demuxer input when concatScriptPath is given", () => {
    const args = buildFfmpegRenderArgs({
      inputVideo: "/path/to/video.mp4",
      concatScriptPath: "/path/to/workdir/concat_list.txt",
      filterScriptPath: "/path/to/workdir/filter_complex.txt",
      audioOutLabel: "[aout]",
      outPath: "/path/to/out.mp4",
    });
    expect(args).toContain("-f");
    const fIndex = args.indexOf("-f");
    expect(args[fIndex + 1]).toBe("concat");
    expect(args).toContain("-safe");
    expect(args).toContain("0");
    const iIndex = args.indexOf("-i");
    expect(args[iIndex + 1]).toContain("concat_list.txt");
  });
});

describe("generateCoverAss (native cover banner)", () => {
  it("generates valid ASS script with styled banner box for short headline", () => {
    const ass = generateCoverAss({
      frameFileName: "frame.png",
      text: "hello world",
      theme: defaultTheme,
      frame: { width: 1080, height: 1920 },
    });

    expect(ass).toContain("[Script Info]");
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("WrapStyle: 2");
    expect(ass).toContain("Style: Banner,");
    expect(ass).toContain(",3,"); // BorderStyle: 3 (opaque box)
    expect(ass).toContain("HELLO WORLD");
    expect(ass).toContain("\\pos(486,");
  });

  it("splits headlines with more than 4 words across two lines", () => {
    const ass = generateCoverAss({
      frameFileName: "frame.png",
      text: "how to build apps with ai",
      theme: defaultTheme,
      frame: { width: 1080, height: 1920 },
    });

    expect(ass).toContain("HOW TO BUILD\\NAPPS WITH AI");
  });

  it("shifts position to avoid speaker's face when face is detected", () => {
    const noFace = generateCoverAss({
      frameFileName: "frame.png",
      text: "test headline",
      theme: defaultTheme,
      frame: { width: 1080, height: 1920 },
    });

    const withFace = generateCoverAss({
      frameFileName: "frame.png",
      text: "test headline",
      theme: defaultTheme,
      face: { centerYFrac: 0.36, sizeFrac: 0.38 },
      frame: { width: 1080, height: 1920 },
    });

    const getPos = (str: string) => {
      const match = str.match(/\\pos\((\d+),(\d+)\)/);
      return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
    };

    const posNoFace = getPos(noFace)!;
    const posWithFace = getPos(withFace)!;

    expect(posNoFace).not.toBeNull();
    expect(posWithFace).not.toBeNull();
    expect(posWithFace.y).not.toBe(posNoFace.y);
  });

  it("includes byline dialogue and style when byline is provided", () => {
    const ass = generateCoverAss({
      frameFileName: "frame.png",
      text: "test headline",
      theme: defaultTheme,
      byline: "@ahsanayaz",
      frame: { width: 1080, height: 1920 },
    });

    expect(ass).toContain("Style: Byline,");
    expect(ass).toContain("@AHSANAYAZ");
  });

  it.skipIf(!hasFfmpeg)("renders a cover JPEG with banner overlay via FFmpeg without Remotion", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-cover-test-"));
    try {
      const framePath = join(dir, "frame.png");
      const outPath = join(dir, "out.cover.jpg");
      const cfg = loadConfig();
      const ffmpeg = cfg.ffmpegPath || "ffmpeg";
      execFileSync(ffmpeg, [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=blue:s=360x640:d=1",
        "-frames:v", "1", framePath,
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
  });

  it.skipIf(!hasFfmpeg)("renders a clean cover JPEG when text is empty", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-cover-empty-"));
    try {
      const framePath = join(dir, "frame.png");
      const outPath = join(dir, "out.cover.jpg");
      const cfg = loadConfig();
      const ffmpeg = cfg.ffmpegPath || "ffmpeg";
      execFileSync(ffmpeg, [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=green:s=360x640:d=1",
        "-frames:v", "1", framePath,
      ]);

      await renderCover(
        {
          frameFileName: "frame.png",
          text: "",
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
  });
});

