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
    expect(parts[0]).toContain("crop=w='iw/");
    expect(parts[0]).toContain("scale=1920:1080");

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
});
