import { describe, expect, it } from "vite-plus/test";
import { defaultTheme, type SceneCue } from "@ossclip/core/browser";
import { buildFfmpegFilterGraph } from "../src/ffmpeg-renderer";
import { renderSceneGraphicSvg } from "../src/ffmpeg-scene-svg";

describe("FFmpeg scene entrance, transition, and TechBadge logo parity", () => {
  it("applies pop scale and fade filters when entrance='pop' even if transition='none'", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      fps: 30,
      sceneGraphics: [
        {
          id: "g-pop",
          filePath: "/tmp/g-pop.png",
          startSec: 1,
          endSec: 4,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 100,
          y: 200,
          w: 400,
          h: 200,
          entrance: "pop",
          transition: "none",
        },
      ],
    });
    expect(graph.filterComplex).toContain("fade=t=in:st=0:d=0.300:alpha=1");
    expect(graph.filterComplex).toContain(
      "scale=w='trunc((iw*(0.88+0.12*(1-pow(max(0,1-t/0.300),2))))/2)*2'",
    );
    expect(graph.filterComplex).toContain(
      "overlay=x='100+(400-w)/2':y='200+(200-h)/2+round(18*pow(",
    );
  });

  it("applies slide-up and slide-left entrance offsets in overlay position", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      fps: 30,
      sceneGraphics: [
        {
          id: "g-up",
          filePath: "/tmp/g-up.png",
          startSec: 1,
          endSec: 3,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 80,
          y: 120,
          w: 300,
          h: 150,
          entrance: "slide-up",
          transition: "none",
        },
        {
          id: "g-left",
          filePath: "/tmp/g-left.png",
          startSec: 4,
          endSec: 6,
          enterSec: 0.3,
          exitSec: 0.3,
          x: 80,
          y: 120,
          w: 300,
          h: 150,
          entrance: "slide-left",
          transition: "none",
        },
      ],
    });
    expect(graph.filterComplex).toContain("y='120+round(28*pow(");
    expect(graph.filterComplex).toContain("x='80+round(36*pow(");
  });

  it("embeds resolved TechBadge logo data URI in SVG output", () => {
    const cue: SceneCue = {
      id: "tb-1",
      kind: "graphic",
      startSec: 1,
      endSec: 3,
      layout: "lower-third",
      component: "TechBadge",
      props: {
        title: "Convex",
        subtitle: "Realtime DB",
        icon: "cloud",
        logoUrl: "/api/library/file?id=convex",
      },
    };
    const svg = renderSceneGraphicSvg(
      cue,
      defaultTheme,
      { width: 1080, height: 1920 },
      "data:image/png;base64,AAAA",
    );
    expect(svg).toContain('<image href="data:image/png;base64,AAAA"');
  });
});
