import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildFfmpegFilterGraph } from "../src/ffmpeg-filtergraph";
import {
  appendZoomRegionFilters,
  buildZoomRegionExpressions,
  validFfmpegZoomRegions,
} from "../src/ffmpeg-zoom-regions";

describe("ffmpeg-zoom-regions", () => {
  it("filters out invalid or 1.0x regions", () => {
    const valid = validFfmpegZoomRegions([
      {
        id: "z1",
        startSec: 1,
        endSec: 3,
        x: 0.2,
        y: 0.8,
        scale: 1.8,
        speed: "mellow",
        easing: "balanced",
      },
      {
        id: "z2",
        startSec: 4,
        endSec: 5,
        x: 0.5,
        y: 0.5,
        scale: 1.0,
        speed: "quick",
        easing: "smooth",
      },
      {
        id: "z3",
        startSec: 6,
        endSec: 6,
        x: 0.5,
        y: 0.5,
        scale: 2.0,
        speed: "rapid",
        easing: "dynamic",
      },
    ]);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.id).toBe("z1");
  });

  it("builds FFmpeg expressions for all 5 easings", () => {
    const easings = ["smooth", "balanced", "dynamic", "gentle-spring", "bouncy-spring"] as const;
    for (const easing of easings) {
      const expr = buildZoomRegionExpressions([
        { id: "z", startSec: 1, endSec: 4, x: 0.25, y: 0.75, scale: 1.6, speed: "quick", easing },
      ]);
      expect(expr.scaleExpr).toContain("between(t,1,4)");
      expect(expr.originXExpr).toContain("0.25");
      expect(expr.originYExpr).toContain("0.75");
    }
  });

  it("wires zoomRegions and scene transitions into buildFfmpegFilterGraph", () => {
    const parts: string[] = [];
    const out = appendZoomRegionFilters(
      parts,
      "[vbase]",
      [
        {
          id: "z1",
          startSec: 1,
          endSec: 4,
          x: 0.3,
          y: 0.7,
          scale: 1.5,
          speed: "mellow",
          easing: "balanced",
        },
      ],
      1920,
      1080,
    );
    expect(out).toBe("[vzoomreg]");
    expect(parts[0]).toContain("eval=frame:flags=lanczos");
    expect(parts[0]).toContain("crop=w=1920:h=1080");

    const graph = buildFfmpegFilterGraph({
      width: 1920,
      height: 1080,
      fps: 30,
      zoomRegions: [
        {
          id: "z1",
          startSec: 1,
          endSec: 4,
          x: 0.3,
          y: 0.7,
          scale: 1.5,
          speed: "mellow",
          easing: "gentle-spring",
        },
      ],
      sceneGraphics: [
        {
          id: "s1",
          filePath: "/tmp/s1.png",
          startSec: 1,
          endSec: 4,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 100,
          y: 100,
          w: 400,
          h: 200,
          transition: "slide",
          textAnimation: "typewriter",
        },
      ],
    });
    expect(graph.filterComplex).toContain("[vzoomreg]");
    expect(graph.filterComplex).toContain("geq=r='r(X,Y)'");
    expect(graph.filterComplex).toContain("overlay=x='100+round(48*pow");
  });

  const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
  it.skipIf(!hasFfmpeg)("actually zooms pixels in FFmpeg when rendering a ZoomRegion", () => {
    const tmp = mkdtempSync(join(tmpdir(), "zr-pixel-test-"));
    try {
      const src = join(tmp, "src.mp4");
      const out = join(tmp, "out.mp4");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=640x360:r=30:d=2",
        "-vf",
        "drawbox=x=240:y=135:w=160:h=90:color=red:t=fill",
        "-pix_fmt",
        "yuv420p",
        src,
      ]);
      const parts: string[] = [];
      const lbl = appendZoomRegionFilters(
        parts,
        "[0:v]",
        [
          {
            id: "z1",
            startSec: 0.2,
            endSec: 1.8,
            x: 0.5,
            y: 0.5,
            scale: 2.0,
            speed: "rapid",
            easing: "balanced",
          },
        ],
        640,
        360,
      );
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-i",
        src,
        "-filter_complex",
        parts.join(";"),
        "-map",
        lbl,
        "-pix_fmt",
        "yuv420p",
        out,
      ]);
      const px = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-ss",
        "1.0",
        "-i",
        out,
        "-vf",
        "crop=w=2:h=2:x=200:y=120",
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ]);
      expect(px[0]).toBeGreaterThan(200);
      expect(px[2]).toBeLessThan(40);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("wires punch, zoomPlan, staticCamera, and framingTimeline into buildFfmpegFilterGraph", () => {
    const graphWithEdlZoom = buildFfmpegFilterGraph({
      width: 1920,
      height: 1080,
      fps: 30,
      spans: [
        { srcIn: 0, srcOut: 2, outIn: 0, outOut: 2 },
        { srcIn: 3, srcOut: 5, outIn: 2, outOut: 4 },
      ],
      edlZoom: {
        spans: [
          { srcIn: 0, srcOut: 2, outIn: 0, outOut: 2 },
          { srcIn: 3, srcOut: 5, outIn: 2, outOut: 4 },
        ],
        punch: { scale: 1.07, allowed: [true, true] },
        zoomPlan: [{ startSec: 0, endSec: 2, from: 1, to: 1.05 }],
        staticCamera: false,
      },
      framingTimeline: [
        {
          startSec: 0,
          endSec: 2,
          window: { x: 100, y: 0, w: 608, h: 1080 },
          subject: "face",
          bias: { x: 0.5, y: 0.5 },
        },
        {
          startSec: 3,
          endSec: 5,
          window: { x: 400, y: 0, w: 608, h: 1080 },
          subject: "face",
          bias: { x: 0.5, y: 0.5 },
        },
      ],
    });
    expect(graphWithEdlZoom.filterComplex).toContain("[vzoomreg]");
    expect(graphWithEdlZoom.filterComplex).toContain("0.07*between(t,2,4)");
    expect(graphWithEdlZoom.filterComplex).toContain(
      "crop=w=608:h=1080:x='if(between(t,0,2),100,if(between(t,2,4),400,100))'",
    );

    const staticGraph = buildFfmpegFilterGraph({
      width: 1920,
      height: 1080,
      fps: 30,
      spans: [
        { srcIn: 0, srcOut: 2, outIn: 0, outOut: 2 },
        { srcIn: 3, srcOut: 5, outIn: 2, outOut: 4 },
      ],
      edlZoom: {
        spans: [
          { srcIn: 0, srcOut: 2, outIn: 0, outOut: 2 },
          { srcIn: 3, srcOut: 5, outIn: 2, outOut: 4 },
        ],
        punch: { scale: 1.07 },
        zoomPlan: [{ startSec: 0, endSec: 2, from: 1, to: 1.05 }],
        staticCamera: true,
      },
    });
    expect(staticGraph.filterComplex).not.toContain("[vzoomreg]");
  });
});
