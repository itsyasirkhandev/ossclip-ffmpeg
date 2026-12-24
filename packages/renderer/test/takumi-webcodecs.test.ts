import { createCanvas } from "@napi-rs/canvas";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  drawTakumiToCanvas,
  measureTakumiNode,
  renderTakumiPng,
  renderTakumiRgba,
  renderTakumiSvg,
} from "../src/takumi-scene";
import { createInProcessMp4Encoder, encodeFramesWithWebCodecs } from "../src/webcodecs-encoder";

describe("takumi-scene (Rust JSX/HTML+Tailwind renderer)", () => {
  const sampleHtml =
    '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#0F172A;color:#38BDF8;font-size:28px;font-weight:700;">Clipyk Takumi</div>';

  it("renders HTML/CSS directly to raw RGBA, PNG, and SVG without a browser", async () => {
    const rgba = await renderTakumiRgba(sampleHtml, { width: 240, height: 120 });
    expect(rgba.byteLength).toBe(240 * 120 * 4);
    expect(rgba.some((b, idx) => idx % 4 === 3 && b > 0)).toBe(true);

    const png = await renderTakumiPng(sampleHtml, { width: 240, height: 120 });
    // PNG magic signature: 0x89 0x50 0x4E 0x47
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);

    const svg = await renderTakumiSvg(sampleHtml, { width: 240, height: 120 });
    expect(svg).toContain("<svg");
  });

  it("measures node layout in Rust and composites RGBA onto @napi-rs/canvas", async () => {
    const measured = await measureTakumiNode(sampleHtml, { width: 240, height: 120 });
    expect(measured.width).toBe(240);
    expect(measured.height).toBe(120);

    const canvas = createCanvas(320, 180);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, 320, 180);

    await drawTakumiToCanvas(ctx, sampleHtml, { width: 240, height: 120, x: 40, y: 30 });
    const data = canvas.data();
    // Center pixel at (160, 90) should be non-black after compositing #0F172A/#38BDF8 card
    const offset = (90 * 320 + 160) * 4;
    const sumRgb = data[offset]! + data[offset + 1]! + data[offset + 2]!;
    expect(sumRgb).toBeGreaterThan(10);
  });
});

describe("webcodecs-encoder (in-process @napi-rs/webcodecs MP4)", () => {
  it("encodes @napi-rs/canvas frames into a valid MP4 buffer with zero subprocesses", async () => {
    const encoder = createInProcessMp4Encoder({
      width: 160,
      height: 160,
      fps: 30,
      bitrate: 800_000,
    });
    const canvas = createCanvas(160, 160);
    const ctx = canvas.getContext("2d");

    for (let f = 0; f < 10; f++) {
      ctx.fillStyle = f % 2 === 0 ? "#1D4ED8" : "#7C3AED";
      ctx.fillRect(0, 0, 160, 160);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(20 + f * 8, 60, 40, 40);
      encoder.encodeCanvas(canvas, f);
    }

    const mp4 = await encoder.finish();
    expect(encoder.chunkCount).toBe(10);
    expect(mp4.byteLength).toBeGreaterThan(1000);
    // ISO Base Media File Format header contains "ftyp" at byte offset 4..8
    const header = Buffer.from(mp4.subarray(4, 8)).toString("ascii");
    expect(header).toBe("ftyp");
  });

  it("supports event-driven queue backpressure, realtime latencyMode, and synchronous render callbacks", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-webcodecs-bp-test-"));
    const outPath = path.join(tmpDir, "sync-bp.mp4");
    try {
      const canvas = createCanvas(160, 120);
      const ctx = canvas.getContext("2d");

      const encoder = createInProcessMp4Encoder({
        width: 160,
        height: 120,
        fps: 30,
        bitrate: 600_000,
        maxQueueSize: 4,
        latencyMode: "realtime",
      });
      for (let f = 0; f < 12; f++) {
        await encoder.waitForQueue();
        expect(encoder.encodeQueueSize).toBeLessThan(4);
        ctx.fillStyle = `hsl(${f * 25}, 70%, 35%)`;
        ctx.fillRect(0, 0, 160, 120);
        encoder.encodeCanvas(canvas, f);
      }
      const mp4 = await encoder.finish();
      expect(encoder.chunkCount).toBe(12);
      expect(Buffer.from(mp4.subarray(4, 8)).toString("ascii")).toBe("ftyp");

      const res = await encodeFramesWithWebCodecs(
        {
          width: 160,
          height: 120,
          fps: 30,
          totalFrames: 10,
          outputPath: outPath,
          maxQueueSize: 4,
          latencyMode: "quality",
        },
        (f) => {
          ctx.fillStyle = f % 2 === 0 ? "#0F172A" : "#1E293B";
          ctx.fillRect(0, 0, 160, 120);
          return canvas;
        },
      );
      expect(res.frames).toBe(10);
      expect(res.chunks).toBe(10);
      expect(res.bytes).toBeGreaterThan(1000);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("encodes raw Takumi RGBA frames directly to an MP4 file via encodeFramesWithWebCodecs", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipyk-webcodecs-test-"));
    const outPath = path.join(tmpDir, "takumi-out.mp4");
    try {
      const result = await encodeFramesWithWebCodecs(
        { width: 160, height: 120, fps: 15, totalFrames: 6, outputPath: outPath, bitrate: 600_000 },
        async (f) => {
          const hue = 180 + f * 20;
          return renderTakumiRgba(
            `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:hsl(${hue},70%,25%);color:#fff;font-size:20px;">F${f}</div>`,
            { width: 160, height: 120 },
          );
        },
      );

      expect(result.frames).toBe(6);
      expect(result.chunks).toBe(6);
      expect(result.bytes).toBeGreaterThan(1000);
      expect(fs.existsSync(outPath)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
