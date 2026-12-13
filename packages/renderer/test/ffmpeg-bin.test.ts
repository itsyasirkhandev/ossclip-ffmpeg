import { afterEach, describe, expect, it } from "vite-plus/test";
import { resolveFfmpegBin } from "../src/ffmpeg-bin";

describe("resolveFfmpegBin", () => {
  const originalEnv = process.env.OSSCLIP_FFMPEG;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.OSSCLIP_FFMPEG;
    } else {
      process.env.OSSCLIP_FFMPEG = originalEnv;
    }
  });

  it("prefers explicit ffmpeg path over OSSCLIP_FFMPEG", () => {
    process.env.OSSCLIP_FFMPEG = "/env/ffmpeg";
    expect(resolveFfmpegBin("/explicit/ffmpeg.exe")).toBe("/explicit/ffmpeg.exe");
  });

  it("falls back to OSSCLIP_FFMPEG when no explicit path is passed", () => {
    process.env.OSSCLIP_FFMPEG = "/env/ffmpeg.exe";
    expect(resolveFfmpegBin()).toBe("/env/ffmpeg.exe");
  });
});
