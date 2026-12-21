import { describe, expect, it } from "vite-plus/test";
import { selectNativeVideoEncoder } from "../src/ffmpeg-encoder";
import { buildFfmpegFilterGraph } from "../src/ffmpeg-filtergraph";
import { buildFfmpegRenderArgs } from "../src/ffmpeg-render-args";
import { buildFfmpegRawPipeArgs } from "../src/isometric-diagram-render";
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
});
