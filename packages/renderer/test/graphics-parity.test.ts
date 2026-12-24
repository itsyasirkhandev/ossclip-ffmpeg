import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, Path2D } from "@napi-rs/canvas";
import { parseMotionDsl } from "@clipyk/core";
import {
  applyFragmentShader,
  buildMultiFormatPipeArgs,
  createBoxMesh,
  createCylinderMesh,
  createDistributedRenderPlan,
  createMotionTimeline,
  createPlaneMesh,
  createSmoothSvgPath,
  cutPath,
  drawAudioSpectrum,
  drawLottieFrame,
  encodeFramesWithFfmpeg,
  evaluateCssKeyframes,
  evolvePath,
  fbm2D,
  getPathLength,
  getPointAtLength,
  getTangentAtLength,
  inspectMotionScene,
  interpolate,
  interpolateColors,
  interpolatePath,
  makeCircle,
  makePie,
  makePolygon,
  makeRect,
  makeStar,
  makeTriangle,
  noise2D,
  noise3D,
  parseCssKeyframes,
  parseLottieAnimation,
  projectPoint3D,
  renderMesh3D,
  renderParallelVideo,
  renderTransitionFrame,
  synthesizeSpeech,
  visualizeAudioBars,
  visualizeAudioWaveform,
  warpPath,
  type TransitionKind,
} from "../src/index";

describe("vector-math (noise, interpolation, SVG paths, procedural shapes)", () => {
  it("interpolate and interpolateColors handle clamping, easing, and hex/rgba", () => {
    expect(interpolate(0.5, [0, 1], [10, 20])).toBeCloseTo(15, 5);
    expect(interpolate(-1, [0, 1], [10, 20], { extrapolateLeft: "clamp" })).toBe(10);
    expect(interpolate(2, [0, 1], [10, 20], { extrapolateRight: "clamp" })).toBe(20);
    expect(interpolate(2, [0, 1], [10, 20], { extrapolateRight: "identity" })).toBe(2);
    expect(interpolateColors(0.5, [0, 1], ["#000000", "#ffffff"])).toBe("rgb(128, 128, 128)");
    expect(interpolateColors(0.5, [0, 1], ["rgba(0, 100, 200, 0)", "rgba(100, 200, 255, 1)"])).toBe(
      "rgba(50, 150, 228, 0.5)",
    );
  });

  it("noise2D, noise3D, and fbm2D are deterministic and bounded in [-1, 1]", () => {
    const a = noise2D("seed-a", 1.25, 2.5);
    expect(a).toBe(noise2D("seed-a", 1.25, 2.5));
    expect(a).not.toBe(noise2D("seed-b", 1.25, 2.5));
    expect(a).toBeGreaterThanOrEqual(-1);
    expect(a).toBeLessThanOrEqual(1);

    const n3 = noise3D("seed-3d", 0.4, 0.8, 1.2);
    expect(n3).toBe(noise3D("seed-3d", 0.4, 0.8, 1.2));
    expect(n3).toBeGreaterThanOrEqual(-1);
    expect(n3).toBeLessThanOrEqual(1);

    const fbm = fbm2D("seed-fbm", 0.7, 1.3, { octaves: 4 });
    expect(fbm).toBeGreaterThanOrEqual(-1);
    expect(fbm).toBeLessThanOrEqual(1);
  });

  it("SVG path length, point/tangent sampling, evolvePath, cutPath, interpolatePath, warpPath", () => {
    const line = "M 0 0 L 100 0";
    expect(getPathLength(line)).toBeCloseTo(100, 2);
    expect(getPointAtLength(line, 50).x).toBeCloseTo(50, 1);
    expect(getTangentAtLength(line, 50).x).toBeCloseTo(1, 2);
    expect(evolvePath(0.25, line).strokeDashoffset).toBeCloseTo(75, 2);
    expect(getPathLength(cutPath(line, 50))).toBeCloseTo(50, 1);

    const circle = makeCircle({ radius: 40 });
    const star = makeStar({ points: 5, innerRadius: 18, outerRadius: 40 });
    const morphed = interpolatePath(0.5, circle.path, star.path, 48);
    expect(morphed.startsWith("M ")).toBe(true);
    expect(getPathLength(morphed)).toBeGreaterThan(100);

    const warped = warpPath(line, (pt) => ({ x: pt.x, y: pt.y + Math.sin(pt.x * 0.1) * 10 }), 24);
    expect(getPathLength(warped)).toBeGreaterThan(100);

    const shapes = [
      circle,
      makeRect({ width: 80, height: 50, cornerRadius: 8 }),
      makeTriangle({ length: 60, direction: "up" }),
      makePolygon({ points: 6, radius: 35 }),
      star,
      makePie({ radius: 35, progress: 0.65 }),
    ];
    const canvas = createCanvas(200, 200);
    const ctx = canvas.getContext("2d");
    for (const s of shapes) {
      expect(s.width).toBeGreaterThan(0);
      expect(s.height).toBeGreaterThan(0);
      ctx.stroke(new Path2D(s.path));
    }
  });
});

describe("scene3d-shaders (3D perspective meshes, pixel shaders, 12 transitions)", () => {
  it("projectPoint3D and renderMesh3D rasterize lit 3D geometry onto Skia canvas", () => {
    const cam = {
      position: { x: 0, y: 2.2, z: -5.5 },
      target: { x: 0, y: 0, z: 0 },
      fovDeg: 50,
      width: 320,
      height: 180,
    };
    const center = projectPoint3D({ x: 0, y: 0, z: 0 }, cam);
    expect(center.visible).toBe(true);
    expect(center.x).toBeCloseTo(160, 1);

    const canvas = createCanvas(320, 180);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0b1020";
    ctx.fillRect(0, 0, 320, 180);
    renderMesh3D(ctx, createPlaneMesh(6, 6, "#1e293b"), cam, {
      transform: { position: { x: 0, y: -1.1, z: 0 }, rotation: { x: Math.PI / 2, y: 0, z: 0 } },
      cullBackfaces: false,
    });
    renderMesh3D(ctx, createBoxMesh(1.6, 1.6, 1.6, "#3b82f6", "#93c5fd"), cam, {
      transform: { rotation: { x: 0.35, y: 0.65, z: 0 } },
    });
    renderMesh3D(ctx, createCylinderMesh(0.55, 1.4, 16, "#22d3ee"), cam, {
      transform: { position: { x: 2.0, y: 0, z: 0.5 } },
    });

    const data = ctx.getImageData(0, 0, 320, 180).data;
    let litPixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i + 2] ?? 0) > 80) litPixels += 1;
    }
    expect(litPixels).toBeGreaterThan(2000);
  });

  it("applyFragmentShader and all 12 renderTransitionFrame kinds produce valid pixels", () => {
    const w = 64;
    const h = 36;
    const a = new Uint8Array(w * h * 4);
    const b = new Uint8Array(w * h * 4);
    for (let i = 0; i < a.length; i += 4) {
      a[i] = 220;
      a[i + 1] = 40;
      a[i + 2] = 40;
      a[i + 3] = 255;
      b[i] = 40;
      b[i + 1] = 120;
      b[i + 2] = 240;
      b[i + 3] = 255;
    }

    const shaded = applyFragmentShader(a, w, h, 0.5, (u, v, _t, r, g, bl, al, out, off) => {
      out[off] = Math.round(r * u);
      out[off + 1] = Math.round(g + 100 * v);
      out[off + 2] = bl;
      out[off + 3] = al;
    });
    expect(shaded[0]).toBe(0);
    expect(shaded[(w - 1) * 4]).toBe(220);

    const transitions: readonly TransitionKind[] = [
      "crossfade",
      "dissolve",
      "wipe-left",
      "wipe-right",
      "wipe-up",
      "zoom-blur",
      "crosswarp",
      "ripple",
      "film-burn",
      "flash-white",
      "book-flip",
      "blur-slide",
    ];
    const scratch = new Uint8Array(a.length);
    for (const kind of transitions) {
      const mid = renderTransitionFrame(a, b, w, h, 0.5, kind, scratch);
      expect(mid.length).toBe(a.length);
      expect(mid[3]).toBe(255);
    }
  });
});

describe("animation-runtimes (GSAP-like timeline, CSS @keyframes, browserless Lottie)", () => {
  it("createMotionTimeline evaluates .to, .fromTo, .staggerTo, and labels deterministically", () => {
    const tl = createMotionTimeline()
      .addLabel("intro", 0)
      .fromTo(
        "title",
        { y: 40, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.5, ease: "linear" },
        "intro",
      )
      .staggerTo(["c1", "c2", "c3"], { scale: 1, duration: 0.4, ease: "linear" }, 0.1, "+=0");

    expect(tl.duration()).toBeCloseTo(1.1, 4);
    const s0 = tl.evaluate(0.25, { c1: { scale: 0 }, c2: { scale: 0 }, c3: { scale: 0 } });
    expect(s0["title"]?.["y"]).toBeCloseTo(20, 2);
    expect(s0["title"]?.["opacity"]).toBeCloseTo(0.5, 2);
    const sEnd = tl.evaluate(1.2, { c1: { scale: 0 }, c2: { scale: 0 }, c3: { scale: 0 } });
    expect(sEnd["c3"]?.["scale"]).toBeCloseTo(1, 3);
  });

  it("parseCssKeyframes and evaluateCssKeyframes interpolate numeric and color stops", () => {
    const kf = parseCssKeyframes(`
      @keyframes pulse {
        from { opacity: 0; color: #000000; }
        50% { opacity: 1; color: #ffffff; }
        to { opacity: 0.5; color: #000000; }
      }
    `);
    const at25 = evaluateCssKeyframes(kf, 0.25);
    expect(at25["opacity"]).toBeCloseTo(0.5, 3);
    expect(at25["color"]).toBe("rgb(128, 128, 128)");
  });

  it("parseLottieAnimation and drawLottieFrame rasterize animated Lottie shapes onto Skia", () => {
    const anim = parseLottieAnimation({
      v: "5.7.0",
      fr: 30,
      ip: 0,
      op: 60,
      w: 200,
      h: 200,
      layers: [
        {
          ty: 4,
          ind: 1,
          ip: 0,
          op: 60,
          ks: {
            o: { a: 0, k: 100 },
            r: {
              a: 1,
              k: [
                { t: 0, s: [0], e: [90] },
                { t: 60, s: [90] },
              ],
            },
            p: { a: 0, k: [100, 100] },
            a: { a: 0, k: [0, 0] },
            s: { a: 0, k: [100, 100] },
          },
          shapes: [
            {
              ty: "gr",
              it: [
                { ty: "rc", p: { a: 0, k: [0, 0] }, s: { a: 0, k: [80, 80] }, r: { a: 0, k: 12 } },
                { ty: "fl", c: { a: 0, k: [0.22, 0.74, 0.97] }, o: { a: 0, k: 100 } },
              ],
            },
          ],
        },
      ],
    });
    expect(anim.durationSec).toBeCloseTo(2, 3);
    const canvas = createCanvas(200, 200);
    const ctx = canvas.getContext("2d");
    drawLottieFrame(ctx, anim, 1.0);
    const pixels = ctx.getImageData(0, 0, 200, 200).data;
    let nonZero = 0;
    for (let i = 3; i < pixels.length; i += 4) if ((pixels[i] ?? 0) > 0) nonZero += 1;
    expect(nonZero).toBeGreaterThan(4000);
  });
});

describe("audio-tts (waveform, spectrum, synthetic TTS) & animation-inspector", () => {
  it("visualizeAudioWaveform, createSmoothSvgPath, drawAudioSpectrum, and synthesizeSpeech", async () => {
    const pcm = new Float32Array(2400);
    for (let i = 0; i < pcm.length; i += 1) {
      pcm[i] = Math.sin((2 * Math.PI * 220 * i) / 2400) * (0.3 + 0.7 * (i / pcm.length));
    }
    const wave = visualizeAudioWaveform(pcm, 2400, { numberOfSamples: 32 });
    expect(wave.length).toBe(32);
    expect(createSmoothSvgPath(wave, 320, 80, "center").startsWith("M ")).toBe(true);

    const bands = {
      rms: 0.6,
      subBass: 0.8,
      bass: 0.75,
      mid: 0.55,
      treble: 0.4,
      beat: 0.9,
      isBeat: true,
    };
    expect(visualizeAudioBars(bands, 16).length).toBe(16);
    const canvas = createCanvas(320, 120);
    const ctx = canvas.getContext("2d");
    drawAudioSpectrum(ctx, bands, { x: 10, y: 10, width: 300, height: 100, style: "mirror" });
    const specPixels = ctx.getImageData(0, 0, 320, 120).data;
    let lit = 0;
    for (let i = 3; i < specPixels.length; i += 4) if ((specPixels[i] ?? 0) > 0) lit += 1;
    expect(lit).toBeGreaterThan(1000);

    const dir = mkdtempSync(join(tmpdir(), "clipyk-tts-"));
    try {
      const outWav = join(dir, "narration.wav");
      const res = await synthesizeSpeech({
        text: "Clipyk renders fast local graphics",
        outputPath: outWav,
        provider: "synthetic",
      });
      expect(res.providerUsed).toBe("synthetic");
      expect(existsSync(outWav)).toBe(true);
      expect(statSync(outWav).size).toBeGreaterThan(4000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("inspectMotionScene detects dead zones, offscreen elements, collisions, and generates Gantt", () => {
    const parsed = parseMotionDsl(`
canvas 1280x720 fps=30 duration=4 bg=#0b1020
text "Headline" x=640 y=360 size=64 fill=#ffffff
  opacity 0:0 0.1:1
text "Overlap" x=640 y=360 size=64 fill=#38bdf8
rect x=2500 y=360 w=100 h=100 fill=#ef4444
`);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const report = inspectMotionScene(parsed.scene);
    expect(report.elements.length).toBe(3);
    expect(report.asciiGantt).toContain("Element");
    expect(report.flags.some((f) => f.kind === "dead-zone")).toBe(true);
    expect(report.flags.some((f) => f.kind === "offscreen")).toBe(true);
    expect(report.flags.some((f) => f.kind === "collision")).toBe(true);
    expect(report.flags.some((f) => f.kind === "paced-fast")).toBe(true);
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe("multi-format FFmpeg pipe encoder & distributed render plan", () => {
  it("buildMultiFormatPipeArgs covers H.265, AV1, 4:4:4, ProRes, WebM VP9 alpha, GIF, HLS", () => {
    const base = { width: 320, height: 180, fps: 30 };
    const h265 = buildMultiFormatPipeArgs({
      ...base,
      outPath: "o.mp4",
      format: "mp4",
      codec: "h265",
      chroma444: true,
    });
    expect(h265).toContain("libx265");
    expect(h265).toContain("yuv444p");
    expect(
      buildMultiFormatPipeArgs({ ...base, outPath: "o.mp4", format: "mp4", codec: "av1" }),
    ).toContain("libsvtav1");

    const vp9 = buildMultiFormatPipeArgs({
      ...base,
      outPath: "o.webm",
      format: "webm",
      alpha: true,
    });
    expect(vp9).toContain("libvpx-vp9");
    expect(vp9).toContain("yuva420p");

    const prores = buildMultiFormatPipeArgs({
      ...base,
      outPath: "o.mov",
      format: "mov",
      codec: "prores",
      alpha: true,
    });
    expect(prores).toContain("prores_ks");
    expect(prores).toContain("yuva444p10le");
    expect(
      buildMultiFormatPipeArgs({ ...base, outPath: "/tmp/master.m3u8", format: "hls" }),
    ).toContain("hls");
  });

  it.skipIf(!hasFfmpeg)(
    "encodeFramesWithFfmpeg renders WebM VP9 alpha, GIF, PNG sequence, HLS",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "clipyk-multiformat-"));
      const canvas = createCanvas(128, 72);
      const ctx = canvas.getContext("2d");
      const draw = (idx: number) => {
        ctx.clearRect(0, 0, 128, 72);
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(10 + idx * 12, 16, 40, 40);
        return canvas;
      };
      const base = { width: 128, height: 72, fps: 10, totalFrames: 5 };
      try {
        const gifRes = await encodeFramesWithFfmpeg(
          { ...base, outputPath: join(dir, "out.gif"), format: "gif" },
          draw,
        );
        expect(statSync(gifRes.outputPath).size).toBeGreaterThan(200);

        const webmRes = await encodeFramesWithFfmpeg(
          { ...base, outputPath: join(dir, "out.webm"), format: "webm", alpha: true },
          draw,
        );
        expect(statSync(webmRes.outputPath).size).toBeGreaterThan(200);

        const seqRes = await encodeFramesWithFfmpeg(
          { ...base, totalFrames: 4, outputPath: join(dir, "frames"), format: "png-sequence" },
          draw,
        );
        expect(readdirSync(seqRes.outputPath).filter((f) => f.endsWith(".png")).length).toBe(4);

        const hlsRes = await encodeFramesWithFfmpeg(
          {
            ...base,
            totalFrames: 6,
            outputPath: join(dir, "hls", "master.m3u8"),
            format: "hls",
            hlsSegmentDurationSec: 2,
          },
          draw,
        );
        expect(existsSync(hlsRes.outputPath)).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!hasFfmpeg)(
    "createDistributedRenderPlan and renderParallelVideo custom dispatchChunk",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "clipyk-dist-"));
      try {
        const plan = createDistributedRenderPlan({
          totalFrames: 12,
          width: 128,
          height: 72,
          fps: 12,
          chunks: 3,
          segmentDir: dir,
        });
        expect(plan.chunks.length).toBe(3);
        const outMp4 = join(dir, "assembled.mp4");
        const summary = await renderParallelVideo({
          workerScriptPath: "",
          totalFrames: 12,
          width: 128,
          height: 72,
          fps: 12,
          workers: 2,
          outputPath: outMp4,
          dispatchChunk: async (payload) => {
            const c = createCanvas(payload.width, payload.height);
            const ctx = c.getContext("2d");
            const res = await encodeFramesWithFfmpeg(
              {
                width: payload.width,
                height: payload.height,
                fps: payload.fps,
                totalFrames: payload.endFrame - payload.startFrame,
                outputPath: payload.segmentPath,
              },
              (i) => {
                ctx.fillStyle = "#0f172a";
                ctx.fillRect(0, 0, payload.width, payload.height);
                ctx.fillStyle = "#38bdf8";
                ctx.fillRect(8 + (payload.startFrame + i) * 6, 20, 24, 24);
                return c;
              },
            );
            return {
              workerIndex: payload.workerIndex,
              segmentPath: payload.segmentPath,
              framesRendered: res.renderedFrames,
              elapsedMs: res.elapsedMs,
            };
          },
        });
        expect(summary.workersUsed).toBe(2);
        expect(statSync(outMp4).size).toBeGreaterThan(500);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
