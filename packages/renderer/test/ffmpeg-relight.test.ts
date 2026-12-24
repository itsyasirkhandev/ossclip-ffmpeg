import { describe, expect, test } from "vite-plus/test";
import { existsSync } from "node:fs";
import {
  computeRelightCacheKey,
  ensureRelitSourceVideo,
  resolveRelightScriptPath,
} from "../src/ffmpeg-relight";

describe("ffmpeg-relight", () => {
  test("resolves bundled rvm_relight.py script", () => {
    const scriptPath = resolveRelightScriptPath();
    expect(scriptPath).not.toBeNull();
    expect(existsSync(scriptPath!)).toBe(true);
  });

  test("computeRelightCacheKey changes when preset or sliders change", () => {
    const base = computeRelightCacheKey({
      sourcePath: "/tmp/in.mp4",
      size: 12345,
      mtimeMs: 1700000000000,
      config: { preset: "studio-portrait", intensity: 1, backgroundDim: 0.85, rimStrength: 0.8 },
    });
    const diffPreset = computeRelightCacheKey({
      sourcePath: "/tmp/in.mp4",
      size: 12345,
      mtimeMs: 1700000000000,
      config: { preset: "two-tone", intensity: 1, backgroundDim: 0.85, rimStrength: 0.8 },
    });
    const diffIntensity = computeRelightCacheKey({
      sourcePath: "/tmp/in.mp4",
      size: 12345,
      mtimeMs: 1700000000000,
      config: { preset: "studio-portrait", intensity: 0.5, backgroundDim: 0.85, rimStrength: 0.8 },
    });
    expect(base).toHaveLength(12);
    expect(base).not.toBe(diffPreset);
    expect(base).not.toBe(diffIntensity);
  });

  test("ensureRelitSourceVideo returns null when disabled or intensity is zero", async () => {
    expect(
      await ensureRelitSourceVideo({
        sourcePath: "/nonexistent/input.mp4",
        relight: undefined,
        publicDir: "/tmp",
      }),
    ).toBeNull();
    expect(
      await ensureRelitSourceVideo({
        sourcePath: "/nonexistent/input.mp4",
        relight: false,
        publicDir: "/tmp",
      }),
    ).toBeNull();
    expect(
      await ensureRelitSourceVideo({
        sourcePath: "/nonexistent/input.mp4",
        relight: { preset: "golden-hour", intensity: 0 },
        publicDir: "/tmp",
      }),
    ).toBeNull();
  });
});
