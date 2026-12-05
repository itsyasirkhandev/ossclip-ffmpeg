import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@ossclip/core";
import type { ResolvedRedaction } from "@ossclip/core/browser";
import {
  activeRedactionsAt,
  redactionMaskVisualStyle,
  redactionOverlayStyle,
  redactionsPropsFor,
} from "@ossclip/scenes";
import { buildFfmpegFilterGraph, renderProductionFfmpeg, type FrameGraphSpec } from "../src/ffmpeg-renderer";
import type { ProductionCompProps } from "../src/ProductionComposition";
import { defaultProductionProps } from "../src/defaults";

const hasFfmpeg = (() => {
  try {
    const cfg = loadConfig();
    execFileSync(cfg.ffmpegPath || "ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const sampleFrame: FrameGraphSpec = {
  geometry: { content: { x: 65, y: 115, width: 950, height: 1690 }, radius: 24 },
  background: "/pub/frame/background.png",
  mask: "/pub/frame/mask.png",
};

const sampleBlur: ResolvedRedaction = {
  id: "red-1",
  outStart: 1.25,
  outEnd: 3.5,
  rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.04 },
  style: "blur",
};

const samplePixelate: ResolvedRedaction = {
  id: "red-2",
  outStart: 0.5,
  outEnd: 2.0,
  rect: { x: 0.25, y: 0.5, w: 0.4, h: 0.05 },
  style: "pixelate",
};

const sampleSolid: ResolvedRedaction = {
  id: "red-3",
  outStart: 2.0,
  outEnd: 4.0,
  rect: { x: 0.15, y: 0.75, w: 0.25, h: 0.03 },
  style: "solid",
};

describe("buildFfmpegFilterGraph — redactions absent means byte-identical", () => {
  it("emits the exact pre-feature graph when redactions are undefined or empty", () => {
    const cases = [
      { width: 1080, height: 1920 },
      {
        width: 1080,
        height: 1920,
        spans: [
          { srcIn: 1.5, srcOut: 4.0 },
          { srcIn: 6.0, srcOut: 9.0 },
        ],
        useConcatDemuxer: true,
        cropVf: "crop=1080:1920:420:0",
      },
      {
        width: 1080,
        height: 1920,
        spans: [
          { srcIn: 0.5, srcOut: 2.0 },
          { srcIn: 3.0, srcOut: 5.0 },
        ],
        useConcatDemuxer: false,
        frame: sampleFrame,
      },
    ];

    for (const cfg of cases) {
      const baseline = buildFfmpegFilterGraph(cfg);
      const withUndefined = buildFfmpegFilterGraph({ ...cfg, redactions: undefined });
      const withEmpty = buildFfmpegFilterGraph({ ...cfg, redactions: [] });

      expect(withUndefined).toEqual(baseline);
      expect(withEmpty).toEqual(baseline);
      expect(baseline.filterComplex).not.toContain("drawbox");
      expect(baseline.filterComplex).not.toContain("vred");
    }
  });
});

describe("buildFfmpegFilterGraph — redaction styles & ordering", () => {
  it("generates drawbox filter with output-time enable window for solid style", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      redactions: [sampleSolid],
    });

    expect(graph.filterComplex).toContain(
      "[0:v]drawbox=x='round(iw*0.15)':y='round(ih*0.75)':w='max(2,round(iw*0.25))':h='max(2,round(ih*0.03))':color=black:t=fill:enable='between(t,2.0000,4.0000)'[vred0]",
    );
    expect(graph.filterComplex).toContain("[vred0]scale=1080:1920");
  });

  it("builds a single shared blur stream and crops each box from it", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      redactions: [sampleBlur],
    });

    expect(graph.filterComplex).toContain("[0:v]split=3[vredmain][vredb_in][vredb_ref]");
    expect(graph.filterComplex).toContain(
      "[vredb_in]scale=w='max(2,round(iw/12))':h='max(2,round(ih/12))':flags=area,gblur=sigma=2[vredb_sm]",
    );
    expect(graph.filterComplex).toContain(
      "[vredb_sm][vredb_ref]scale2ref=w=rw:h=rh:flags=bicubic[vredb_s0][vredb_drop]",
    );
    expect(graph.filterComplex).toContain(
      "[vredb_s0]crop=w='min(iw,max(2,round(iw*0.3/2)*2))':h='min(ih,max(2,round(ih*0.04/2)*2))':x='min(iw-ow,max(0,round(iw*0.1/2)*2))':y='min(ih-oh,max(0,round(ih*0.2/2)*2))'[vredpatch0]",
    );
    expect(graph.filterComplex).toContain(
      "[vredmain][vredpatch0]overlay=x='min(W-w,max(0,round(W*0.1/2)*2))':y='min(H-h,max(0,round(H*0.2/2)*2))':enable='between(t,1.2500,3.5000)'[vred0]",
    );
    expect(graph.filterComplex).toContain("[vred0]scale=1080:1920");

    // Multiple blur boxes still share ONE gblur + scale2ref pass
    const multi = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      redactions: [
        sampleBlur,
        { ...sampleBlur, id: "red-1b", rect: { x: 0.2, y: 0.5, w: 0.2, h: 0.03 } },
        { ...sampleBlur, id: "red-1c", rect: { x: 0.2, y: 0.6, w: 0.2, h: 0.03 } },
      ],
    });
    expect(multi.filterComplex.match(/gblur=/g)).toHaveLength(1);
    expect(multi.filterComplex.match(/scale2ref=/g)).toHaveLength(1);
    expect(multi.filterComplex).toContain("[vredb_full]split=3[vredb_s0][vredb_s1][vredb_s2]");
  });

  it("builds a single shared pixelate stream with neighbor upscaling", () => {
    const graph = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      redactions: [samplePixelate],
    });

    expect(graph.filterComplex).toContain("[0:v]split=3[vredmain][vredp_in][vredp_ref]");
    expect(graph.filterComplex).toContain(
      "[vredp_in]scale=w='max(2,round(iw/12))':h='max(2,round(ih/12))':flags=area[vredp_sm]",
    );
    expect(graph.filterComplex).toContain(
      "[vredp_sm][vredp_ref]scale2ref=w=rw:h=rh:flags=neighbor[vredp_s0][vredp_drop]",
    );
    expect(graph.filterComplex).toContain("[vredp_drop]nullsink");
    expect(graph.filterComplex).toContain(
      "[vredp_s0]crop=w='min(iw,max(2,round(iw*0.4/2)*2))':h='min(ih,max(2,round(ih*0.05/2)*2))':x='min(iw-ow,max(0,round(iw*0.25/2)*2))':y='min(ih-oh,max(0,round(ih*0.5/2)*2))'[vredpatch0]",
    );
    expect(graph.filterComplex).toContain(
      "[vredmain][vredpatch0]overlay=x='min(W-w,max(0,round(W*0.25/2)*2))':y='min(H-h,max(0,round(H*0.5/2)*2))':enable='between(t,0.5000,2.0000)'[vred0]",
    );
    expect(graph.filterComplex).toContain("[vred0]scale=1080:1920");
  });

  it("applies redactions AFTER trim/concat and BEFORE cropVf / scale / buildFrameGraph", () => {
    const withCrop = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      spans: [
        { srcIn: 1.5, srcOut: 4.0 },
        { srcIn: 6.0, srcOut: 9.0 },
      ],
      useConcatDemuxer: true,
      cropVf: "crop=1080:1920:420:0",
      redactions: [sampleSolid, sampleBlur],
    });
    const f1 = withCrop.filterComplex;
    expect(f1).toContain("[vhead]split=3[vredmain][vredb_in][vredb_ref]");
    expect(f1).toContain("[vredmain]drawbox=");
    expect(f1).toContain("[vred0][vredpatch1]overlay=");
    expect(f1).toContain("[vred1]crop=1080:1920:420:0,scale=1080:1920");

    const withFilterConcatAndFrame = buildFfmpegFilterGraph({
      width: 1080,
      height: 1920,
      spans: [
        { srcIn: 0.5, srcOut: 2.0 },
        { srcIn: 3.0, srcOut: 5.0 },
      ],
      useConcatDemuxer: false,
      frame: sampleFrame,
      redactions: [sampleSolid],
    });
    const f2 = withFilterConcatAndFrame.filterComplex;
    expect(f2).toContain("concat=n=2:v=1:a=1[vcat][acat]");
    expect(f2).toContain("[vcat]drawbox=");
    expect(f2).toContain("[vred0]scale=950:1690");
  });

  const thinRedactions: ResolvedRedaction[] = [
    {
      id: "thin-blur",
      outStart: 0.1,
      outEnd: 0.4,
      rect: { x: 0.97, y: 0.98, w: 0.005, h: 0.005 },
      style: "blur",
    },
    {
      id: "thin-pix",
      outStart: 0.1,
      outEnd: 0.4,
      rect: { x: 0.1, y: 0.2, w: 0.12, h: 0.015 }, // ~11px on 720p, ~16px on 1080p
      style: "pixelate",
    },
    {
      id: "thin-solid",
      outStart: 0.1,
      outEnd: 0.4,
      rect: { x: 0.5, y: 0.5, w: 0.001, h: 0.001 },
      style: "solid",
    },
  ];

  it("clamps thin token boxes and edge coordinates in the generated filter graph", () => {
    const g = buildFfmpegFilterGraph({
      width: 640,
      height: 360,
      redactions: thinRedactions,
    });
    expect(g.filterComplex).toContain("max(2,round(iw*0.005/2)*2)");
    expect(g.filterComplex).toContain("min(iw-ow,max(0,round(iw*0.97/2)*2))");
    expect(g.filterComplex).toContain("max(2,round(iw*0.001))");
  });

  it.skipIf(!hasFfmpeg)("safely clamps thin token boxes and edge coordinates without crashing ffmpeg", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-redact-render-"));
    try {
      const cfg = loadConfig();
      const ffmpeg = cfg.ffmpegPath || "ffmpeg";
      const inPath = join(dir, "in.mp4");
      const outPath = join(dir, "out.mp4");

      execFileSync(ffmpeg, [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc=s=640x360:d=0.5:r=30",
        "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.5",
        "-pix_fmt", "yuv420p", "-shortest", inPath,
      ]);

      const props: ProductionCompProps = {
        ...defaultProductionProps,
        videoFileName: "in.mp4",
        spans: [{ srcIn: 0, srcOut: 0.5, outIn: 0, outOut: 0.5 }],
        settings: { width: 640, height: 360, fps: 30 },
        outputDurationSec: 0.5,
        redactions: thinRedactions,
      };

      await renderProductionFfmpeg(props, {
        publicDir: dir,
        outPath,
        ffmpegPath: ffmpeg,
      });

      expect(existsSync(outPath)).toBe(true);
      expect(statSync(outPath).size).toBeGreaterThan(1000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasFfmpeg)("blurs across the full width of the redacted box rather than shrinking to 1/10th", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-redact-fullbox-"));
    try {
      const cfg = loadConfig();
      const ffmpeg = cfg.ffmpegPath || "ffmpeg";
      const inPath = join(dir, "in.mp4");
      const outPath = join(dir, "out.mp4");
      const rawBefore = join(dir, "before.gray");
      const rawAfter = join(dir, "after.gray");

      // Black 640x360 canvas with white bar filling the box height and black notches at x=160 and x=400
      execFileSync(ffmpeg, [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=black:s=640x360:d=0.2:r=30",
        "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.2",
        "-vf", "drawbox=x=128:y=144:w=320:h=36:color=white:t=fill,drawbox=x=160:y=144:w=20:h=36:color=black:t=fill,drawbox=x=400:y=144:w=20:h=36:color=black:t=fill",
        "-pix_fmt", "yuv420p", "-shortest", inPath,
      ]);

      const fullBox: ResolvedRedaction = {
        id: "full-blur",
        outStart: 0,
        outEnd: 0.2,
        rect: { x: 0.2, y: 0.4, w: 0.5, h: 0.1 }, // x: 128..448, y: 144..180
        style: "blur",
      };
      await renderProductionFfmpeg(
        {
          ...defaultProductionProps,
          videoFileName: "in.mp4",
          spans: [{ srcIn: 0, srcOut: 0.2, outIn: 0, outOut: 0.2 }],
          settings: { width: 640, height: 360, fps: 30 },
          outputDurationSec: 0.2,
          redactions: [fullBox],
        },
        { publicDir: dir, outPath, ffmpegPath: ffmpeg },
      );

      execFileSync(ffmpeg, ["-v", "error", "-y", "-i", inPath, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", rawBefore]);
      execFileSync(ffmpeg, ["-v", "error", "-y", "-i", outPath, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", rawAfter]);

      const before = readFileSync(rawBefore);
      const after = readFileSync(rawAfter);
      // Far-right black notch inside the white bar at (x=410, y=162) was ~16 (TV black)
      // before blur and must rise substantially once the full box is blurred.
      const idxRightNotch = 162 * 640 + 410;
      expect(before[idxRightNotch]!).toBeLessThan(40);
      expect(after[idxRightNotch]!).toBeGreaterThan(70);
      // Outside the box at (x=50, y=50) stays untouched black.
      expect(after[50 * 640 + 50]!).toBeLessThan(40);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("@ossclip/scenes redaction preview helpers", () => {
  it("gates raw redactions safely (parse, never coerce)", () => {
    expect(redactionsPropsFor(undefined)).toEqual([]);
    expect(redactionsPropsFor(null)).toEqual([]);
    expect(redactionsPropsFor("bad")).toEqual([]);

    const filtered = redactionsPropsFor([
      sampleBlur,
      { ...sampleSolid, outStart: 5, outEnd: 2 }, // inverted window
      { ...sampleSolid, rect: { x: 0.1, y: 0.1, w: 0.001, h: 0.05 } }, // too narrow
      { ...sampleSolid, style: "unknown" }, // invalid style
      { ...sampleSolid, outStart: Number.NaN }, // non-finite
    ]);
    expect(filtered).toEqual([sampleBlur]);
  });

  it("filters active redactions by inclusive output time window [outStart, outEnd]", () => {
    const list = [sampleBlur, sampleSolid];
    expect(activeRedactionsAt(list, 1.0)).toEqual([]);
    expect(activeRedactionsAt(list, 1.25)).toEqual([sampleBlur]);
    expect(activeRedactionsAt(list, 2.5)).toEqual([sampleBlur, sampleSolid]);
    expect(activeRedactionsAt(list, 3.6)).toEqual([sampleSolid]);
    expect(activeRedactionsAt(list, 4.1)).toEqual([]);
  });

  it("maps blur, pixelate, and solid styles and normalized rect percentages", () => {
    expect(redactionMaskVisualStyle("blur")).toMatchObject({
      backdropFilter: "blur(22px)",
      backgroundColor: "rgba(0,0,0,0.08)",
    });
    expect(redactionMaskVisualStyle("pixelate")).toMatchObject({
      backdropFilter: "blur(12px) contrast(1.1)",
    });
    expect(redactionMaskVisualStyle("solid")).toEqual({
      backgroundColor: "#000",
    });

    expect(redactionOverlayStyle(sampleBlur)).toMatchObject({
      position: "absolute",
      left: "10%",
      top: "20%",
      width: "30%",
      height: "4%",
      pointerEvents: "none",
      backdropFilter: "blur(22px)",
    });
  });
});
