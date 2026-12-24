import { parseMotionDsl } from "@clipyk/core";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveFfmpegBin } from "../src/ffmpeg-bin";
import { selectNativeVideoEncoder } from "../src/ffmpeg-encoder";

const hasFfmpeg = spawnSync(resolveFfmpegBin(), ["-version"], { stdio: "ignore" }).status === 0;
import { buildFfmpegFilterGraph } from "../src/ffmpeg-filtergraph";
import { buildFfmpegRawPipeArgs, encodeFramesWithFfmpeg } from "../src/ffmpeg-pipe-encoder";
import { buildFfmpegRenderArgs } from "../src/ffmpeg-render-args";
import { computeMotionFrameSchedule, renderMotionVideo } from "../src/motion-canvas";
import { computeSceneFrameSchedule } from "../src/yoga-canvas-scenes";

describe("native render speed optimizations", () => {
  it("selects h264_videotoolbox only on darwin when probed and unpinned", () => {
    expect(
      selectNativeVideoEncoder({ platform: "darwin", env: {}, probeVideoToolbox: () => true }),
    ).toBe("h264_videotoolbox");
    expect(
      selectNativeVideoEncoder({ platform: "darwin", env: {}, probeVideoToolbox: () => false }),
    ).toBe("libx264");
    expect(
      selectNativeVideoEncoder({
        platform: "darwin",
        env: { CLIPYK_FFMPEG_HWACCEL: "0" },
        probeVideoToolbox: () => true,
      }),
    ).toBe("libx264");
    expect(
      selectNativeVideoEncoder({
        platform: "darwin",
        preset: "medium",
        env: {},
        probeVideoToolbox: () => true,
      }),
    ).toBe("libx264");
    expect(
      selectNativeVideoEncoder({
        platform: "darwin",
        env: { CLIPYK_FFMPEG_CRF: "18" },
        probeVideoToolbox: () => true,
      }),
    ).toBe("libx264");
    // Off darwin (Windows/Linux), always libx264 (§144).
    expect(
      selectNativeVideoEncoder({ platform: "win32", env: {}, probeVideoToolbox: () => true }),
    ).toBe("libx264");
    expect(
      selectNativeVideoEncoder({ platform: "linux", env: {}, probeVideoToolbox: () => true }),
    ).toBe("libx264");
  });

  it("emits constant-quality VideoToolbox flags when videoEncoder is h264_videotoolbox", () => {
    const vtArgs = buildFfmpegRenderArgs({
      inputVideo: "in.mp4",
      filterScriptPath: "fc.txt",
      audioOutLabel: "[0:a]",
      outPath: "out.mp4",
      videoEncoder: "h264_videotoolbox",
    });
    expect(vtArgs).toContain("h264_videotoolbox");
    expect(vtArgs).toContain("-q:v");
    expect(vtArgs).toContain("65");
    expect(vtArgs).toContain("-allow_sw");
    expect(vtArgs).not.toContain("libx264");

    const x264Args = buildFfmpegRenderArgs({
      inputVideo: "in.mp4",
      filterScriptPath: "fc.txt",
      audioOutLabel: "[0:a]",
      outPath: "out.mp4",
    });
    expect(x264Args).toContain("libx264");
    expect(x264Args).not.toContain("h264_videotoolbox");
  });

  it("pipes only animated Yoga frames and holds the settled tail in YUV420p via tpad", () => {
    const sched = computeSceneFrameSchedule(3.0, 30);
    expect(sched.totalFrames).toBe(90);
    expect(sched.animatedFrames).toBe(34);
    expect(sched.holdTailFrames).toBe(56);

    const holdArgs = buildFfmpegRawPipeArgs(864, 1036, 30, "out.mp4", "ultrafast", 14, 56);
    expect(holdArgs).toContain("-vf");
    expect(holdArgs).toContain("format=yuv420p,tpad=stop_mode=clone:stop=56");

    const noHoldArgs = buildFfmpegRawPipeArgs(864, 1036, 30, "out.mp4", "ultrafast", 14, 0);
    expect(noHoldArgs).not.toContain("-vf");
    expect(noHoldArgs).not.toContain("-threads");

    const threadedArgs = buildFfmpegRawPipeArgs(
      864,
      1036,
      30,
      "out.mp4",
      "veryfast",
      18,
      0,
      false,
      2,
    );
    const threadIdx = threadedArgs.indexOf("-threads");
    expect(threadIdx).toBeGreaterThan(-1);
    expect(threadedArgs[threadIdx + 1]).toBe("2");
  });

  it("gates wipe/typewriter geq filter with enable=lt(t,wipeSec) so settled frames skip geq", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      fps: 30,
      sceneGraphics: [
        {
          id: "w1",
          filePath: "/tmp/w1.png",
          startSec: 1.0,
          endSec: 5.0,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 0,
          y: 0,
          w: 1080,
          h: 400,
          transition: "wipe",
        },
      ],
    });
    expect(graph.filterComplex).toContain(":enable='lt(t,0.300)'");
  });

  it.skipIf(!hasFfmpeg)(
    "encodeFramesWithFfmpeg deduplicates consecutive frames via frameKey and holds tail frames",
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-ffpipe-test-"));
      const outPath = path.join(tmpDir, "dedup.mp4");
      try {
        const bufA = new Uint8Array(64 * 64 * 4).fill(40);
        const bufB = new Uint8Array(64 * 64 * 4).fill(200);
        const result = await encodeFramesWithFfmpeg(
          {
            width: 64,
            height: 64,
            fps: 15,
            totalFrames: 12,
            holdTailFrames: 4,
            outputPath: outPath,
            preset: "ultrafast",
            threads: 1,
            frameKey: (f) => (f < 4 ? "A" : "B"),
          },
          (f) => (f < 4 ? bufA : bufB),
        );
        expect(result.frames).toBe(12);
        // 8 active frames with only 2 distinct keys -> 2 actual renders
        expect(result.renderedFrames).toBe(2);
        const bytes = fs.readFileSync(outPath);
        expect(bytes.byteLength).toBeGreaterThan(500);
        expect(Buffer.from(bytes.subarray(4, 8)).toString("ascii")).toBe("ftyp");
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );

  it("computeMotionFrameSchedule holds settled tail frames for .motion scenes and skips tpad when full-duration", () => {
    const settled = parseMotionDsl(`
canvas 320x180 fps=30 duration=3 bg=#0b1020
rect x=160 y=90 w=200 h=80 fill=#38bdf8
  opacity 0:0 0.5:1 outcubic
repeat n=3 cols=3 dx=20 dy=0 dt=0.1
  circle x=60 y=60 r=10 fill=#ffffff
    scale 0:0 0.8:1
`);
    expect(settled.ok).toBe(true);
    if (!settled.ok) return;
    // Last animation settles at max(0.5, 0.8 + 2 * 0.1) = 1.0s -> frame 30 + 1 safety frame = 32 active frames
    const sched = computeMotionFrameSchedule(settled.scene);
    expect(sched.totalFrames).toBe(90);
    expect(sched.activeFrames).toBeLessThan(40);
    expect(sched.holdTailFrames).toBe(sched.totalFrames - sched.activeFrames);

    const continuous = parseMotionDsl(`
canvas 320x180 fps=30 duration=2 bg=#0b1020
rect x=160 y=90 w=100 h=40 fill=#38bdf8
  opacity 0:0 2:1
`);
    expect(continuous.ok).toBe(true);
    if (!continuous.ok) return;
    const continuousSched = computeMotionFrameSchedule(continuous.scene);
    expect(continuousSched.holdTailFrames).toBe(0);
    expect(continuousSched.activeFrames).toBe(60);
  });

  it.skipIf(!hasFfmpeg)(
    "renderMotionVideo alpha MOV produces valid ProRes 4444 output with tuned fast flags",
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-motion-alpha-test-"));
      const outPath = path.join(tmpDir, "overlay.mov");
      try {
        const parsed = parseMotionDsl(`
canvas 160x120 fps=15 duration=1 bg=transparent
rect x=80 y=60 w=100 h=40 radius=8 fill=#38bdf8
  opacity 0:0 0.4:1 outcubic
`);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        await renderMotionVideo(parsed.scene, outPath, { alpha: true });
        const data = fs.readFileSync(outPath);
        expect(data.byteLength).toBeGreaterThan(2000);
        // ProRes 4444 QuickTime FourCC ("ap4h") appears in the moov/stsd atom
        expect(data.includes(Buffer.from("ap4h", "ascii"))).toBe(true);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );
});
