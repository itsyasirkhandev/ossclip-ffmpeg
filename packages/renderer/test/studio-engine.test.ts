import { describe, expect, it } from "vite-plus/test";
import { createCanvas } from "@napi-rs/canvas";
import {
  SPRING_PRESETS,
  evaluateCamera2D,
  renderFrameWithMotionBlur,
  solveSpring,
  springValue,
} from "../src/motion-engine";
import {
  classifyFormantMouths,
  computeFftBandsFromPcm,
  fftRadix2,
  rasterizeMouthCues,
} from "../src/audio-intelligence";
import { buildPostProcessFilterGraph } from "../src/post-process";
import { partitionFrameRanges } from "../src/parallel-render";
import {
  CLIPYK_FONTS,
  drawTextWithEmojis,
  parseRichTextRuns,
  registerClipykFonts,
} from "../src/typography-emoji";
import { makeCancelSignal } from "../src/render-options";

describe("motion-engine", () => {
  it("underdamped spring overshoots 1.0 and settles near 1.0", () => {
    expect(solveSpring(0, SPRING_PRESETS.bouncy)).toBe(0);
    let peak = 0;
    for (let t = 0; t <= 1.2; t += 0.01) {
      peak = Math.max(peak, solveSpring(t, SPRING_PRESETS.bouncy));
    }
    expect(peak).toBeGreaterThan(1.08);
    expect(Math.abs(solveSpring(2.0, SPRING_PRESETS.bouncy) - 1)).toBeLessThan(0.01);
  });

  it("springValue respects delaySec and range", () => {
    expect(springValue(0.2, { from: 10, to: 110, delaySec: 0.5 })).toBe(10);
    const settled = springValue(3.0, { from: 10, to: 110, delaySec: 0.5 });
    expect(Math.abs(settled - 110)).toBeLessThan(0.2);
  });

  it("evaluateCamera2D interpolates keyframes with organic handheld shake", () => {
    const kfs = [
      { timeSec: 0, x: 0, y: 0, zoom: 1.0 },
      { timeSec: 1, x: 100, y: -40, zoom: 1.25, spring: SPRING_PRESETS.snappy },
    ];
    const before = evaluateCamera2D(0.5, kfs);
    expect(before.x).toBe(0);
    expect(before.zoom).toBe(1.0);

    const after = evaluateCamera2D(2.5, kfs);
    expect(Math.abs(after.x - 100)).toBeLessThan(0.5);
    expect(Math.abs(after.zoom - 1.25)).toBeLessThan(0.01);

    const shaken = evaluateCamera2D(1.33, kfs, { amplitudePx: 12, frequencyHz: 2.0 });
    const unshaken = evaluateCamera2D(1.33, kfs);
    expect(shaken.x).not.toBe(unshaken.x);
  });

  it("renderFrameWithMotionBlur blends moving shapes across sub-frames", () => {
    const w = 64;
    const h = 32;
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext("2d");

    const draw = (c: typeof ctx, t: number) => {
      c.fillStyle = "#000000";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#ffffff";
      c.fillRect(Math.floor(t * 180), 8, 8, 16);
    };

    const sharp = renderFrameWithMotionBlur(ctx, w, h, 0.1, draw, { samples: 1, fps: 30 });
    const blurred = renderFrameWithMotionBlur(ctx, w, h, 0.1, draw, {
      samples: 4,
      shutterAngleDeg: 180,
      fps: 30,
    });

    const countLit = (buf: Uint8Array) => {
      let n = 0;
      for (let i = 0; i < buf.length; i += 4) {
        if ((buf[i] ?? 0) > 10) n++;
      }
      return n;
    };
    expect(countLit(blurred)).toBeGreaterThan(countLit(sharp));
  });
});

describe("audio-intelligence", () => {
  it("fftRadix2 isolates synthetic 120 Hz bass vs 4000 Hz treble sine waves", () => {
    const sr = 16000;
    const n = 4096;
    const bassPcm = new Float32Array(n);
    const treblePcm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      bassPcm[i] = Math.sin((2 * Math.PI * 120 * i) / sr);
      treblePcm[i] = Math.sin((2 * Math.PI * 4000 * i) / sr);
    }

    const re = new Float64Array(1024);
    const im = new Float64Array(1024);
    for (let i = 0; i < 1024; i++) re[i] = bassPcm[i]!;
    fftRadix2(re, im);
    expect(Math.hypot(re[8]!, im[8]!)).toBeGreaterThan(100);

    const bassBands = computeFftBandsFromPcm(bassPcm, sr, 30);
    const trebleBands = computeFftBandsFromPcm(treblePcm, sr, 30);
    expect(bassBands[2]!.bass).toBeGreaterThan(bassBands[2]!.treble);
    expect(trebleBands[2]!.treble).toBeGreaterThan(trebleBands[2]!.bass);
  });

  it("classifyFormantMouths and rasterizeMouthCues emit valid Preston Blair shapes", () => {
    const bands = [
      { rms: 0.02, subBass: 0, bass: 0, mid: 0, treble: 0, beat: 0, isBeat: false },
      { rms: 0.85, subBass: 0.2, bass: 0.3, mid: 0.8, treble: 0.2, beat: 0.6, isBeat: false },
      { rms: 0.45, subBass: 0.1, bass: 0.1, mid: 0.2, treble: 0.7, beat: 0.2, isBeat: false },
    ];
    const { frameMouths, mouthCues } = classifyFormantMouths(bands, 30);
    expect(frameMouths[0]).toBe("X");
    expect(frameMouths[1]).toBe("D");
    expect(frameMouths[2]).toBe("B");
    expect(mouthCues.length).toBe(3);

    const raster = rasterizeMouthCues(mouthCues, 3, 30);
    expect(raster).toEqual(["X", "D", "B"]);
  });
});

describe("post-process, parallel-render, typography-emoji, cancelSignal", () => {
  it("buildPostProcessFilterGraph composes bloom, grade, grain, and vignette", () => {
    expect(buildPostProcessFilterGraph({})).toBeNull();
    const graph = buildPostProcessFilterGraph({
      bloomOpacity: 0.2,
      grainStrength: 5,
      vignetteAngle: 0.42,
      gradePreset: "twilight",
    });
    expect(graph).not.toBeNull();
    expect(graph!).toContain("gblur");
    expect(graph!).toContain("blend=all_mode=screen");
    expect(graph!).toContain("noise=alls=5");
    expect(graph!).toContain("vignette=angle=0.420");
  });

  it("partitionFrameRanges covers [0, totalFrames) contiguously without gaps", () => {
    const ranges = partitionFrameRanges(100, 3);
    expect(ranges).toEqual([
      { startFrame: 0, endFrame: 34 },
      { startFrame: 34, endFrame: 67 },
      { startFrame: 67, endFrame: 100 },
    ]);
  });

  it("parseRichTextRuns and drawTextWithEmojis handle inline emojis cleanly", () => {
    registerClipykFonts();
    const runs = parseRichTextRuns("Friendship hu to aisi 😭🔥");
    expect(runs).toEqual([
      { kind: "text", text: "Friendship hu to aisi " },
      { kind: "emoji", emoji: "😭" },
      { kind: "emoji", emoji: "🔥" },
    ]);

    const canvas = createCanvas(400, 80);
    const ctx = canvas.getContext("2d");
    const width = drawTextWithEmojis(ctx, "Hello 😭", 200, 40, {
      font: `700 32px ${CLIPYK_FONTS.sans}`,
      color: "#ffffff",
      emojiSize: 32,
      align: "center",
    });
    expect(width).toBeGreaterThan(60);
  });

  it("native makeCancelSignal invokes registered and late listeners once", () => {
    const sig = makeCancelSignal();
    let count = 0;
    sig.cancelSignal(() => {
      count++;
    });
    sig.cancel();
    sig.cancel();
    expect(count).toBe(1);
    sig.cancelSignal(() => {
      count++;
    });
    expect(count).toBe(2);
  });
});
