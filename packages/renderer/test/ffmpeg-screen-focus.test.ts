import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { ResolvedRedaction, ResolvedScreenFocus } from "@ossclip/core/browser";
import { buildFfmpegFilterGraph } from "../src/ffmpeg-filtergraph";
import { appendScreenFocusFilters, clampZoomScaleToRect } from "../src/ffmpeg-screen-focus";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe("ffmpeg-screen-focus", () => {
  const spotlightZoom: ResolvedScreenFocus = {
    id: "focus-1",
    outStart: 0.5,
    outEnd: 2.2,
    rect: { x: 0.15, y: 0.25, w: 0.4, h: 0.2 },
    kind: "zoom+highlight",
    zoomScale: 1.6,
    highlightStyle: "spotlight",
    color: "#FACC15",
    easeSec: 0.35,
  };

  it("emits spotlight dim bands, accent border, and dynamic scale+crop zoom", () => {
    const parts: string[] = [];
    const out = appendScreenFocusFilters(parts, "[0:v]", [spotlightZoom], {
      width: 1280,
      height: 720,
    });
    expect(out).toBe("[vsfocus]");
    expect(parts.some((p) => p.includes("color=black@0.48:t=fill"))).toBe(true);
    expect(parts.some((p) => p.includes("color=0xFACC15@0.95"))).toBe(true);
    expect(parts.some((p) => p.includes("eval=frame,crop=w=1280:h=720"))).toBe(true);
  });

  it("places redactions BEFORE screen focus in buildFfmpegFilterGraph so zoomed regions stay redacted", () => {
    const redaction: ResolvedRedaction = {
      id: "red-1",
      outStart: 0.2,
      outEnd: 2.5,
      rect: { x: 0.2, y: 0.3, w: 0.15, h: 0.05 },
      style: "blur",
    };
    const graph = buildFfmpegFilterGraph({
      width: 1280,
      height: 720,
      sourceSize: { width: 1280, height: 720 },
      redactions: [redaction],
      screenFocus: [spotlightZoom],
    });
    const redIdx = graph.filterComplex.indexOf("[vred0]");
    const hlIdx = graph.filterComplex.indexOf("[vhl0]");
    const zoomIdx = graph.filterComplex.indexOf("[vsfocus]");
    expect(redIdx).toBeGreaterThan(-1);
    expect(hlIdx).toBeGreaterThan(redIdx);
    expect(zoomIdx).toBeGreaterThan(hlIdx);
  });

  it.skipIf(!hasFfmpeg)(
    "renders a real synthetic video with redaction + spotlight + smooth region zoom via ffmpeg",
    () => {
      const tmp = mkdtempSync(join(tmpdir(), "ossclip-focus-test-"));
      try {
        const srcMp4 = join(tmp, "src.mp4");
        const outMp4 = join(tmp, "out.mp4");
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=640x360:rate=24:duration=2.5",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=44100:cl=stereo:d=2.5",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-shortest",
          srcMp4,
        ]);

        const graph = buildFfmpegFilterGraph({
          width: 640,
          height: 360,
          sourceSize: { width: 640, height: 360 },
          redactions: [
            {
              id: "r1",
              outStart: 0.3,
              outEnd: 2.0,
              rect: { x: 0.2, y: 0.3, w: 0.2, h: 0.08 },
              style: "solid",
            },
          ],
          screenFocus: [spotlightZoom],
        });

        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-i",
          srcMp4,
          "-filter_complex",
          graph.filterComplex,
          "-map",
          graph.videoOutLabel,
          "-map",
          graph.audioOutLabel === "[0:a]" ? "0:a" : graph.audioOutLabel,
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          outMp4,
        ]);

        expect(statSync(outMp4).size).toBeGreaterThan(1000);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
  );

  it("applies default balanced cosine ease-in-out and supports web-editor easing presets", () => {
    const defaultParts: string[] = [];
    appendScreenFocusFilters(defaultParts, "[0:v]", [spotlightZoom], {
      width: 1280,
      height: 720,
    });
    const zoomFilter = defaultParts.find((p) => p.includes("eval=frame")) ?? "";
    expect(zoomFilter).toContain("0.5-0.5*cos(PI*clip((t-0.5000)/0.3500,0,1))");
    expect(zoomFilter).toContain("0.5-0.5*cos(PI*clip((2.2000-t)/0.3500,0,1))");

    const springParts: string[] = [];
    appendScreenFocusFilters(
      springParts,
      "[0:v]",
      [{ ...spotlightZoom, easing: "gentle-spring" }],
      { width: 1280, height: 720 },
    );
    const springFilter = springParts.find((p) => p.includes("eval=frame")) ?? "";
    expect(springFilter).toContain("exp(-5.2*clip((t-0.5000)/0.3500,0,1))");
  });

  it("clamps zoomScale so wide highlighted rects are never cropped by their own zoom", () => {
    expect(clampZoomScaleToRect(1.8, { w: 0.9, h: 0.12 })).toBeCloseTo(1 / 0.94, 4);
    expect(clampZoomScaleToRect(1.6, { w: 0.25, h: 0.2 })).toBe(1.6);

    const parts: string[] = [];
    appendScreenFocusFilters(
      parts,
      "[0:v]",
      [{ ...spotlightZoom, rect: { x: 0.05, y: 0.2, w: 0.9, h: 0.12 }, zoomScale: 1.8 }],
      { width: 864, height: 1920 },
    );
    const zoomFilter = parts.find((p) => p.includes("eval=frame")) ?? "";
    expect(zoomFilter).toContain("0.0638*");
  });
});
