import { createCanvas } from "@napi-rs/canvas";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { AudioFrameBands } from "../src/audio-intelligence";
import { MESH_GRADIENT_PRESETS, drawMeshGradient } from "../src/mesh-gradient";
import { SPRING_PRESETS } from "../src/motion-engine";
import {
  applyPostProcessPass,
  buildPostProcessFilterGraph,
  runCheckedProcess,
} from "../src/post-process";
import {
  drawRichKineticText,
  layoutRichKineticLines,
  measureRichKineticForYoga,
  prepareRichKineticText,
  type RichKineticRun,
} from "../src/pretext-kinetic";
import {
  activeCueIds,
  createTimeline,
  evaluateCue,
  evaluateStagger,
} from "../src/timeline-orchestrator";

describe("pretext-kinetic (Pretext + Yoga rich inline typography)", () => {
  it("wraps mixed text and atomic pill badges without splitting pills mid-word", () => {
    const runs: RichKineticRun[] = [
      {
        kind: "text",
        text: "Build studio videos with ",
        font: "700 36px sans-serif",
        color: "#fff",
      },
      {
        kind: "pill",
        text: "PRETEXT + YOGA",
        font: "800 30px sans-serif",
        color: "#090D16",
        background: "#38BDF8",
        paddingX: 18,
      },
      {
        kind: "text",
        text: " and kinetic per-line spring motion.",
        font: "700 36px sans-serif",
        color: "#fff",
      },
    ];

    const prepared = prepareRichKineticText(runs);
    const layout = layoutRichKineticLines(prepared, 460, 56, "center");

    expect(layout.lineCount).toBeGreaterThanOrEqual(2);
    const pillFrags = layout.lines
      .flatMap((line) => line.fragments)
      .filter((frag) => frag.run.kind === "pill");
    expect(pillFrags).toHaveLength(1);
    expect(pillFrags[0]!.text).toBe("PRETEXT + YOGA");

    const yogaMeasure = measureRichKineticForYoga(prepared, 56);
    const measured = yogaMeasure(460);
    expect(measured.width).toBeGreaterThan(0);
    expect(measured.width).toBeLessThanOrEqual(465);
    expect(measured.height).toBe(layout.lineCount * 56);
  });

  it("renders rich inline kinetic text and inline boxes onto Skia canvas", () => {
    let boxDrawn = false;
    const runs: RichKineticRun[] = [
      { kind: "text", text: "Live ", font: "700 32px sans-serif", color: "#FFFFFF" },
      {
        kind: "box",
        width: 24,
        height: 24,
        draw: (ctx, x, y) => {
          boxDrawn = true;
          ctx.fillStyle = "#22C55E";
          ctx.fillRect(x, y, 24, 24);
        },
      },
      {
        kind: "pill",
        text: "STUDIO",
        font: "800 26px sans-serif",
        color: "#FFFFFF",
        background: "#7C3AED",
        borderColor: "#C4B5FD",
      },
    ];

    const prepared = prepareRichKineticText(runs);
    const layout = layoutRichKineticLines(prepared, 400, 48, "left");
    const canvas = createCanvas(440, 120);
    const ctx = canvas.getContext("2d");
    drawRichKineticText(ctx, layout, 20, 20, 1.0, { staggerBy: "fragment" });

    expect(boxDrawn).toBe(true);
    const pixels = canvas.data();
    const nonZeroAlpha = pixels.some((val, idx) => idx % 4 === 3 && val > 0);
    expect(nonZeroAlpha).toBe(true);
  });
});

describe("timeline-orchestrator (declarative cues & stagger waves)", () => {
  it("resolves markers, relative after chains, and audio beat snapping", () => {
    const bands: AudioFrameBands[] = Array.from({ length: 90 }, (_, i) => ({
      rms: i === 32 ? 0.9 : 0.2,
      subBass: i === 32 ? 0.9 : 0.1,
      bass: i === 32 ? 0.95 : 0.1,
      mid: 0.2,
      treble: 0.2,
      beat: i === 32 ? 0.9 : 0.05,
      isBeat: i === 32, // beat at 32 / 30 = 1.0667s
    }));

    const tl = createTimeline({
      markers: { hook: 1.0 },
      audioBands: bands,
      fps: 30,
      cues: [
        { id: "intro", startSec: 0, durationSec: 0.8, spring: SPRING_PRESETS.snappy },
        { id: "title", atMarker: "hook", durationSec: 1.0, snapToBeat: true, maxSnapSec: 0.15 },
        { id: "cta", after: "title", offsetSec: 0.1, durationSec: 0.5 },
      ],
    });

    const titleCue = tl.cues.get("title")!;
    expect(titleCue.startSec).toBeCloseTo(32 / 30, 4);

    const ctaCue = tl.cues.get("cta")!;
    expect(ctaCue.startSec).toBeCloseTo(titleCue.endSec + 0.1, 4);

    expect(activeCueIds(tl, 0.4)).toEqual(["intro"]);
    const evalIntro = evaluateCue(tl, "intro", 0.9);
    expect(evalIntro.completed).toBe(true);
    expect(evalIntro.progress).toBeGreaterThan(0.9);
  });

  it("supports forward, reverse, center, and edges stagger orders", () => {
    const fwd = [0, 1, 2, 3].map(
      (i) => evaluateStagger(0, i, 4, 0.1, { order: "forward", stepSec: 0.1 }).delaySec,
    );
    const rev = [0, 1, 2, 3].map(
      (i) => evaluateStagger(0, i, 4, 0.1, { order: "reverse", stepSec: 0.1 }).delaySec,
    );
    const ctr = [0, 1, 2, 3].map(
      (i) => evaluateStagger(0, i, 4, 0.1, { order: "center", stepSec: 0.1 }).delaySec,
    );
    const edg = [0, 1, 2, 3].map(
      (i) => evaluateStagger(0, i, 4, 0.1, { order: "edges", stepSec: 0.1 }).delaySec,
    );

    expect(fwd).toEqual([0, 0.1, 0.2, 0.30000000000000004]);
    expect(rev[0]).toBeGreaterThan(rev[3]!);
    expect(ctr[1]).toBeLessThan(ctr[0]!);
    expect(edg[0]).toBeLessThan(edg[1]!);
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe("mesh-gradient & chromatic aberration post-process", () => {
  it("renders animated Skia mesh gradients that evolve smoothly over time", () => {
    const c1 = createCanvas(160, 160);
    const c2 = createCanvas(160, 160);

    drawMeshGradient(c1.getContext("2d"), 160, 160, 0.0, {
      preset: "midnight-aurora",
      beatEnergy: 0,
    });
    drawMeshGradient(c2.getContext("2d"), 160, 160, 2.5, {
      preset: "midnight-aurora",
      beatEnergy: 0.85,
    });

    const d1 = c1.data();
    const d2 = c2.data();
    let diffBytes = 0;
    for (let i = 0; i < d1.length; i++) {
      if (Math.abs(d1[i]! - d2[i]!) > 2) diffBytes++;
    }
    expect(Object.keys(MESH_GRADIENT_PRESETS)).toHaveLength(4);
    expect(diffBytes).toBeGreaterThan(1000);
  });

  it("wires rgbashift chromatic aberration into post-process filtergraph", () => {
    const graph = buildPostProcessFilterGraph({
      bloomOpacity: 0.18,
      chromaticAberrationPx: 3,
      chromaticAberrationVerticalPx: 1,
      gradePreset: "twilight",
      grainStrength: 4,
      vignetteAngle: 0.35,
    });
    expect(graph).toContain("rgbashift=rh=3:bh=-3:rv=1:bv=-1:edge=smear");
  });

  it.skipIf(!hasFfmpeg)("runs chromatic aberration post-process cleanly in FFmpeg", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-chroma-test-"));
    const inMp4 = path.join(tmpDir, "in.mp4");
    const outMp4 = path.join(tmpDir, "out.mp4");
    try {
      await runCheckedProcess(
        "ffmpeg",
        [
          "-y",
          "-hide_banner",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=160x160:r=15:d=0.4",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          inMp4,
        ],
        "synth-test-video",
      );
      await applyPostProcessPass(inMp4, outMp4, {
        bloomOpacity: 0.16,
        chromaticAberrationPx: 3,
        grainStrength: 3,
        vignetteAngle: 0.35,
        preset: "ultrafast",
      });
      expect(fs.existsSync(outMp4)).toBe(true);
      expect(fs.statSync(outMp4).size).toBeGreaterThan(1000);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
