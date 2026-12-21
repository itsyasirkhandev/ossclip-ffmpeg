#!/usr/bin/env tsx
/**
 * Pixel-kernel benchmark — the "before" numbers for the WASM SIMD work.
 *
 * Reports three layers and refuses to publish a number when they disagree:
 *   L1  kernel only, buffer already in RAM
 *   L2  kernel + readFile + allocation (the per-frame cost SIMD cannot touch)
 *   L3  the whole stage, decomposed into ffmpeg / readFile / kernel — measured
 *       two independent ways, which must agree within CONSISTENCY_TOLERANCE
 *
 * Run: pnpm bench:pixels [--json] [--quick]
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { run } from "../packages/core/src/exec";
import { COVER_CROP_VF, laplacianVariance, pickCoverFrame } from "../packages/core/src/cover";
import { createFaceDetector, measureFaceInWindows, rotateGray } from "../packages/core/src/face";
import { bandScores, scanSourceText } from "../packages/core/src/source-text";

const execFileAsync = promisify(execFile);

const FFMPEG = process.env.CLIPYK_FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.CLIPYK_FFPROBE ?? "ffprobe";

const ROOT = new URL("..", import.meta.url).pathname;
const FIXTURES = join(ROOT, "fixtures");
const CACHE = join(FIXTURES, "work", "bench");

const COVER_W = 360;
const COVER_H = 640;
const TEXT_W = 240;
const FACE_W = 360;
const CONSISTENCY_TOLERANCE = 0.1;

const args = new Set(process.argv.slice(2));
const asJson = args.has("--json");
const quick = args.has("--quick");
const say = (s = "") => process.stderr.write(`${s}\n`);

interface Timing {
  meanMs: number;
  p50Ms: number;
  minMs: number;
  iters: number;
}

const DEFAULT_TIMING_BOUNDS = quick ? { minIters: 5, minMs: 100 } : { minIters: 30, minMs: 400 };

function resolveTimingBounds(opts: { minIters?: number; minMs?: number }): {
  minIters: number;
  minMs: number;
} {
  return {
    minIters: opts.minIters ?? DEFAULT_TIMING_BOUNDS.minIters,
    minMs: opts.minMs ?? DEFAULT_TIMING_BOUNDS.minMs,
  };
}

function runTimedSamples(fn: () => void, minIters: number, deadline: bigint): number[] {
  const samples: number[] = [];
  for (let i = 0; i <= 100_000; i++) {
    if (i >= minIters && process.hrtime.bigint() >= deadline) break;
    const t0 = process.hrtime.bigint();
    fn();
    samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return samples;
}

function summarizeSamples(samples: number[]): Timing {
  samples.sort((a, b) => a - b);
  return {
    meanMs: samples.reduce((s, v) => s + v, 0) / samples.length,
    p50Ms: samples[Math.floor(samples.length / 2)] ?? 0,
    minMs: samples[0] ?? 0,
    iters: samples.length,
  };
}

function timeIt(fn: () => void, opts: { minIters?: number; minMs?: number } = {}): Timing {
  const { minIters, minMs } = resolveTimingBounds(opts);
  const warmup = Math.max(3, Math.min(50, minIters));
  for (let i = 0; i < warmup; i++) fn();
  const deadline = process.hrtime.bigint() + BigInt(Math.round(minMs * 1e6));
  return summarizeSamples(runTimedSamples(fn, minIters, deadline));
}

async function timeAsync(fn: () => Promise<void>): Promise<number> {
  const t0 = process.hrtime.bigint();
  await fn();
  return Number(process.hrtime.bigint() - t0) / 1e6;
}

async function timeInFreshDir(name: string, fn: (dir: string) => Promise<void>): Promise<number> {
  const dir = join(CACHE, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  return timeAsync(() => fn(dir));
}

interface Frame {
  id: string;
  kind: "real" | "synthetic";
  note: string;
  w: number;
  h: number;
  pixels: Uint8Array;
  path?: string;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
}

const SYNTH_NOTES: Record<string, string> = {
  noise: "uniform random — NEAR-WORST case for bandScores (edge predicate fires on most pixels)",
  zeros: "all 0 — no edges at all",
  ones: "all 255 — no edges, but every pixel 'extreme'",
  flat: "constant 128 — no edges, no extremes",
  stripes8: "hard vertical stripes, period 8 — dense short runs, text-like structure",
  stripes64: "hard vertical stripes, period 64 — few wide runs, colour-bar-like",
  gradient: "soft horizontal gradient — NEAR-BEST case, almost no edges",
};

function synth(
  kindId: string,
  w: number,
  h: number,
  fill: (x: number, y: number, rnd: () => number) => number,
): Frame {
  const rnd = lcg(0x5eed);
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) px[y * w + x] = fill(x, y, rnd) & 0xff;
  }
  return { id: kindId, kind: "synthetic", note: SYNTH_NOTES[kindId] ?? "", w, h, pixels: px };
}

function syntheticFrames(w: number, h: number, suffix: string): Frame[] {
  const mk = (id: string, fill: Parameters<typeof synth>[3]) => {
    const f = synth(id, w, h, fill);
    f.id = `${id}@${suffix}`;
    f.note = SYNTH_NOTES[id] ?? "";
    return f;
  };
  return [
    mk("noise", (_x, _y, rnd) => rnd()),
    mk("zeros", () => 0),
    mk("ones", () => 255),
    mk("flat", () => 128),
    mk("stripes8", (x) => (Math.floor(x / 8) % 2 ? 255 : 0)),
    mk("stripes64", (x) => (Math.floor(x / 64) % 2 ? 255 : 0)),
    mk("gradient", (x) => Math.floor((x / Math.max(1, w - 1)) * 255)),
  ];
}

function frameArgv(videoPath: string, tSec: number, vf: string, outPath: string): string[] {
  return [
    "-v",
    "error",
    "-ss",
    tSec.toFixed(3),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-vf",
    vf,
    "-pix_fmt",
    "gray",
    "-f",
    "rawvideo",
    "-y",
    outPath,
  ];
}

async function ensureCachedFrame(
  videoPath: string,
  tSec: number,
  vf: string,
  outPath: string,
): Promise<void> {
  if (!existsSync(outPath)) {
    await run(FFMPEG, frameArgv(videoPath, tSec, vf, outPath));
  }
}

async function realFrame(
  id: string,
  videoPath: string,
  tSec: number,
  vf: string,
  w: number,
  fixedH: number | null,
  note: string,
): Promise<Frame | null> {
  if (!existsSync(videoPath)) return null;
  const path = join(CACHE, `${id}.gray`);
  await ensureCachedFrame(videoPath, tSec, vf, path);
  const pixels = new Uint8Array(await readFile(path));
  const h = fixedH ?? Math.floor(pixels.length / w);
  if (h < 3) return null;
  return { id, kind: "real", note, w, h, pixels, path };
}

async function probeDuration(videoPath: string): Promise<number> {
  const { stdout } = await execFileAsync(FFPROBE, [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    videoPath,
  ]);
  return Number(stdout.trim());
}

function fmt(n: number, digits = 3): string {
  return n.toFixed(digits);
}

function table(rows: string[][], headers: string[]): string {
  const all = [headers, ...rows];
  const widths = headers.map((_, c) => Math.max(...all.map((r) => (r[c] ?? "").length)));
  const line = (r: string[]) => r.map((cell, c) => (cell ?? "").padEnd(widths[c] ?? 0)).join("  ");
  return [line(headers), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n");
}

interface DecomposedTiming {
  ffmpegMs: number;
  readMs: number;
  kernelMs: number;
  otherMs: number;
  totalMs: number;
}

interface Report {
  meta: { node: string; platform: string; arch: string; ffmpeg: string; quick: boolean };
  l1: Array<
    { kernel: string; frame: string; kind: string; w: number; h: number; note: string } & Timing & {
        nsPerPixel: number;
        mbPerSec: number;
      }
  >;
  l2: Array<{ kernel: string; frame: string; kernelMs: number; readMs: number; totalMs: number }>;
  l3: Array<{
    stage: string;
    samples: number;
    decomposed: DecomposedTiming;
    wallClockMs: number;
    discrepancy: number;
    withinTolerance: boolean;
    kernelSharePct: number;
  }>;
  notes: string[];
}

async function gatherFrames(
  fixture: string,
  landscape: string,
  reel: string,
): Promise<{
  coverFrames: Frame[];
  textFrames: Frame[];
  faceFrames: Frame[];
}> {
  const nonNull = (list: Array<Frame | null>) => list.filter((f): f is Frame => f !== null);
  const coverFrames = nonNull(
    await Promise.all([
      realFrame(
        "cover-fixture",
        fixture,
        1.5,
        COVER_CROP_VF,
        COVER_W,
        COVER_H,
        "testsrc2 colour bars, cover centre-crop",
      ),
      realFrame(
        "cover-landscape",
        landscape,
        1.5,
        COVER_CROP_VF,
        COVER_W,
        COVER_H,
        "16:9 source, cover centre-crop",
      ),
      realFrame(
        "cover-reel",
        reel,
        1.5,
        COVER_CROP_VF,
        COVER_W,
        COVER_H,
        "burned-in title, cover centre-crop",
      ),
    ]),
  );
  const textFrames = nonNull(
    await Promise.all([
      realFrame(
        "text-fixture",
        fixture,
        1.5,
        `scale=${TEXT_W}:-2`,
        TEXT_W,
        null,
        "testsrc2 colour bars — the historical false positive",
      ),
      realFrame(
        "text-landscape",
        landscape,
        1.5,
        `scale=${TEXT_W}:-2`,
        TEXT_W,
        null,
        "16:9 source",
      ),
      realFrame(
        "text-reel",
        reel,
        1.5,
        `scale=${TEXT_W}:-2`,
        TEXT_W,
        null,
        "burned-in title — the input the detector exists for",
      ),
    ]),
  );
  const faceFrames = nonNull([
    await realFrame(
      "face-fixture",
      fixture,
      1.5,
      `scale=${FACE_W}:-2`,
      FACE_W,
      null,
      "testsrc2 — no face, so the cascade early-exits hard",
    ),
  ]);
  return { coverFrames, textFrames, faceFrames };
}

function recordL1(report: Report, l1rows: string[][], kernel: string, f: Frame, t: Timing): void {
  const bytes = f.w * f.h;
  const nsPerPixel = (t.p50Ms * 1e6) / bytes;
  const mbPerSec = bytes / 1e6 / (t.p50Ms / 1e3);
  report.l1.push({
    kernel,
    frame: f.id,
    kind: f.kind,
    w: f.w,
    h: f.h,
    note: f.note,
    ...t,
    nsPerPixel,
    mbPerSec,
  });
  l1rows.push([
    kernel,
    f.id,
    f.kind,
    `${f.w}x${f.h}`,
    fmt(t.p50Ms),
    fmt(t.meanMs),
    fmt(nsPerPixel, 2),
    fmt(mbPerSec, 0),
    String(t.iters),
  ]);
}

function runL1Benchmarks(
  report: Report,
  coverFrames: Frame[],
  textFrames: Frame[],
  faceFrames: Frame[],
  detectFace: Awaited<ReturnType<typeof createFaceDetector>>,
): string[][] {
  const rows: string[][] = [];
  const allCover = [...coverFrames, ...syntheticFrames(COVER_W, COVER_H, "360x640")];
  const allText = [...textFrames, ...syntheticFrames(TEXT_W, 426, "240x426")];
  for (const f of allCover) {
    recordL1(
      report,
      rows,
      "laplacianVariance",
      f,
      timeIt(() => void laplacianVariance(f.pixels, f.w, f.h)),
    );
  }
  for (const f of allText) {
    recordL1(
      report,
      rows,
      "bandScores",
      f,
      timeIt(() => void bandScores(f.pixels, f.w, f.h)),
    );
  }
  for (const f of faceFrames) {
    recordL1(
      report,
      rows,
      "faceDetect(sweep)",
      f,
      timeIt(() => void detectFace(f.pixels, f.w, f.h), { minIters: 5, minMs: 800 }),
    );
    recordL1(
      report,
      rows,
      "rotateGray(20deg)",
      f,
      timeIt(() => void rotateGray(f.pixels, f.w, f.h, 20)),
    );
  }
  return rows;
}

async function runL2One(
  report: Report,
  rows: string[][],
  kernel: string,
  f: Frame,
  kernelFn: (px: Uint8Array) => void,
): Promise<void> {
  if (!f.path) return;
  const path = f.path;
  const kernelMs = timeIt(() => kernelFn(f.pixels)).p50Ms;
  const readMs =
    (await timeAsync(async () => {
      for (let i = 0; i < 20; i++) {
        const buf = new Uint8Array(await readFile(path));
        if (buf.byteLength === -1) break;
      }
    })) / 20;
  report.l2.push({ kernel, frame: f.id, kernelMs, readMs, totalMs: kernelMs + readMs });
  rows.push([kernel, f.id, fmt(kernelMs), fmt(readMs), fmt(kernelMs + readMs)]);
}

async function runL2Benchmarks(
  report: Report,
  coverFrames: Frame[],
  textFrames: Frame[],
): Promise<string[][]> {
  const rows: string[][] = [];
  for (const f of coverFrames)
    await runL2One(
      report,
      rows,
      "laplacianVariance",
      f,
      (px) => void laplacianVariance(px, f.w, f.h),
    );
  for (const f of textFrames)
    await runL2One(report, rows, "bandScores", f, (px) => void bandScores(px, f.w, f.h));
  return rows;
}

async function measureSampleFrame(
  videoPath: string,
  t: number,
  idx: number,
  vf: string,
  w: number,
  fixedH: number | null,
  kernel: (px: Uint8Array, w: number, h: number) => void,
): Promise<{ ffmpegMs: number; readMs: number; kernelMs: number }> {
  const framePath = join(CACHE, `decompose-${idx}.gray`);
  const ffmpegMs = await timeAsync(() =>
    run(FFMPEG, frameArgv(videoPath, t, vf, framePath)).then(() => {}),
  );
  let pixels = new Uint8Array(0);
  const readMs = await timeAsync(async () => {
    pixels = new Uint8Array(await readFile(framePath));
  });
  await unlink(framePath).catch(() => {});
  const h = fixedH ?? Math.floor(pixels.length / w);
  if (h < 3) return { ffmpegMs, readMs, kernelMs: 0 };
  const k0 = process.hrtime.bigint();
  kernel(pixels, w, h);
  return { ffmpegMs, readMs, kernelMs: Number(process.hrtime.bigint() - k0) / 1e6 };
}

async function decomposeSampleLoop(
  videoPath: string,
  times: number[],
  vf: string,
  w: number,
  fixedH: number | null,
  kernel: (px: Uint8Array, w: number, h: number) => void,
): Promise<DecomposedTiming> {
  let ffmpegMs = 0;
  let readMs = 0;
  let kernelMs = 0;
  const t0 = process.hrtime.bigint();
  for (const [i, t] of times.entries()) {
    const step = await measureSampleFrame(videoPath, t, i, vf, w, fixedH, kernel);
    ffmpegMs += step.ffmpegMs;
    readMs += step.readMs;
    kernelMs += step.kernelMs;
  }
  const totalMs = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ffmpegMs, readMs, kernelMs, otherMs: totalMs - ffmpegMs - readMs - kernelMs, totalMs };
}

function recordL3(
  report: Report,
  rows: string[][],
  stage: string,
  samples: number,
  decomposed: DecomposedTiming,
  wallClockMs: number,
): void {
  const discrepancy =
    Math.abs(decomposed.totalMs - wallClockMs) / Math.max(decomposed.totalMs, wallClockMs);
  const kernelSharePct = (decomposed.kernelMs / wallClockMs) * 100;
  report.l3.push({
    stage,
    samples,
    decomposed,
    wallClockMs,
    discrepancy,
    withinTolerance: discrepancy <= CONSISTENCY_TOLERANCE,
    kernelSharePct,
  });
  rows.push([
    stage,
    String(samples),
    fmt(decomposed.ffmpegMs, 0),
    fmt(decomposed.readMs, 1),
    fmt(decomposed.kernelMs, 1),
    fmt(decomposed.otherMs, 1),
    fmt(decomposed.totalMs, 0),
    fmt(wallClockMs, 0),
    `${fmt(discrepancy * 100, 1)}%`,
    `${fmt(kernelSharePct, 3)}%`,
  ]);
}

async function runL3Benchmarks(
  report: Report,
  fixture: string,
  duration: number,
  detectFace: Awaited<ReturnType<typeof createFaceDetector>>,
): Promise<string[][]> {
  const rows: string[][] = [];
  const l3samples = quick ? 4 : 12;

  const coverWindow = Math.max(1, duration * 0.2);
  const coverTimes = Array.from(
    { length: l3samples },
    (_, i) => (coverWindow * (i + 0.5)) / l3samples,
  );
  const coverDecomp = await decomposeSampleLoop(
    fixture,
    coverTimes,
    COVER_CROP_VF,
    COVER_W,
    COVER_H,
    (px, w, h) => void laplacianVariance(px, w, h),
  );
  const coverWall = await timeInFreshDir("cover-run", (dir) =>
    pickCoverFrame({ ffmpegPath: FFMPEG }, fixture, duration, {
      samples: l3samples,
      cacheDir: dir,
    }).then(() => {}),
  );
  recordL3(report, rows, "pickCoverFrame", l3samples, coverDecomp, coverWall);

  const scanSamples = Math.min(40, Math.max(12, Math.round(duration / 1.5)));
  const scanTimes = Array.from(
    { length: scanSamples },
    (_, i) => (duration / scanSamples) * (i + 0.5),
  );
  const scanDecomp = await decomposeSampleLoop(
    fixture,
    scanTimes,
    `scale=${TEXT_W}:-2`,
    TEXT_W,
    null,
    (px, w, h) => void bandScores(px, w, h),
  );
  const scanWall = await timeInFreshDir("scan-run", (dir) =>
    scanSourceText({ ffmpegPath: FFMPEG }, fixture, duration, { cacheDir: dir }).then(() => {}),
  );
  recordL3(report, rows, "scanSourceText (DEAD in prod)", scanSamples, scanDecomp, scanWall);

  const faceSamples = quick ? 3 : 12;
  const faceTimes = Array.from(
    { length: faceSamples },
    (_, i) => (duration * (i + 1)) / (faceSamples + 1),
  );
  const faceDecomp = await decomposeSampleLoop(
    fixture,
    faceTimes,
    `scale=${FACE_W}:-2`,
    FACE_W,
    null,
    (px, w, h) => void detectFace(px, w, h),
  );
  const faceWall = await timeInFreshDir("face-run", (dir) =>
    measureFaceInWindows(
      { ffmpegPath: FFMPEG },
      fixture,
      [{ startSec: 0, endSec: duration, cropVf: "" }],
      {
        samplesPerWindow: faceSamples,
        workDir: dir,
      },
    ).then(() => {}),
  );
  recordL3(report, rows, "measureFaceInWindows", faceSamples, faceDecomp, faceWall);

  return rows;
}

function printAttributionGate(l3: Report["l3"], notes: string[]): void {
  const failed = l3.filter((r) => !r.withinTolerance);
  say();
  if (failed.length === 0) {
    say(
      `Attribution gate PASSED for all ${l3.length} stages (<= ${CONSISTENCY_TOLERANCE * 100}%).`,
    );
    return;
  }
  say(`!! ATTRIBUTION GATE FAILED for ${failed.length} stage(s):`);
  for (const r of failed) {
    say(
      `   ${r.stage}: decomposed ${fmt(r.decomposed.totalMs, 0)}ms vs wall ${fmt(r.wallClockMs, 0)}ms ` +
        `(${fmt(r.discrepancy * 100, 1)}% > ${CONSISTENCY_TOLERANCE * 100}%)`,
    );
  }
  say("   Do NOT publish these stages' kernel-share figures until this is resolved.");
  notes.push(`Attribution gate failed for: ${failed.map((r) => r.stage).join(", ")}`);
}

function printReport(
  report: Report,
  l1rows: string[][],
  l2rows: string[][],
  l3rows: string[][],
): void {
  say();
  say("=== L1  kernel only (buffer already in RAM) ===");
  say(
    table(l1rows, ["kernel", "frame", "kind", "size", "p50 ms", "mean ms", "ns/px", "MB/s", "n"]),
  );
  say();
  say("  SYNTHETIC ROWS ARE BOUNDS, NOT MEASUREMENTS. bandScores' cost is");
  say("  dominated by a data-dependent branch, so uniform noise is near its");
  say("  WORST case and a gradient near its best. Only the 'real' rows describe");
  say("  footage.");
  say();
  say("=== L2  kernel + readFile + allocation (per-frame JS cost) ===");
  say(table(l2rows, ["kernel", "frame", "kernel ms", "read ms", "total ms"]));
  say();
  say("=== L3  whole stage, decomposed vs wall clock ===");
  say(
    table(l3rows, [
      "stage",
      "n",
      "ffmpeg",
      "read",
      "kernel",
      "other",
      "sum",
      "wall",
      "delta",
      "kernel share",
    ]),
  );
  printAttributionGate(report.l3, report.notes);
  say();
  say("=== headline ===");
  for (const r of report.l3)
    say(`  ${r.stage}: kernel is ${fmt(r.kernelSharePct, 3)}% of that stage's wall clock`);
  say();
  say("  SECOND DENOMINATOR: `clipyk produce` wall clock is dominated by whisper");
  say("  transcription and the Remotion render, both measured in minutes. Against");
  say("  that, every figure above is smaller again. Two denominators, both stated —");
  say("  one denominator is how benchmarks lie.");
  for (const n of report.notes) {
    say();
    say(`  NOTE: ${n}`);
  }
  say();
}

async function createReport(reelPath: string): Promise<Report> {
  const notes: string[] = [];
  if (!existsSync(reelPath)) {
    notes.push(
      "fixtures/edited-reel.mp4 is ABSENT (this ffmpeg has no drawtext filter). " +
        "bandScores was therefore never measured on real burned-in text — its numbers " +
        "here are bounds from colour bars and synthetic frames only.",
    );
  }
  const ffmpegLine = (await execFileAsync(FFMPEG, ["-version"])).stdout.split("\n")[0] ?? "unknown";
  return {
    meta: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      ffmpeg: ffmpegLine,
      quick,
    },
    l1: [],
    l2: [],
    l3: [],
    notes,
  };
}

async function main(): Promise<void> {
  await mkdir(CACHE, { recursive: true });
  const fixture = join(FIXTURES, "fixture.mp4");
  const landscape = join(FIXTURES, "landscape.mp4");
  const reel = join(FIXTURES, "edited-reel.mp4");
  if (!existsSync(fixture)) {
    say("fixtures/fixture.mp4 is missing. Run `pnpm fixture` first.");
    process.exit(1);
  }
  const report = await createReport(reel);
  const { coverFrames, textFrames, faceFrames } = await gatherFrames(fixture, landscape, reel);
  const detectFace = await createFaceDetector();
  const l1rows = runL1Benchmarks(report, coverFrames, textFrames, faceFrames, detectFace);
  const l2rows = await runL2Benchmarks(report, coverFrames, textFrames);
  const l3rows = await runL3Benchmarks(report, fixture, await probeDuration(fixture), detectFace);
  printReport(report, l1rows, l2rows, l3rows);
  if (asJson) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(CACHE, "last-run.json"), JSON.stringify(report, null, 2));
}

main().catch((err) => {
  say(String(err?.stack ?? err));
  process.exit(1);
});
