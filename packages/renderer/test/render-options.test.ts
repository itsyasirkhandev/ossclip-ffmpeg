import { describe, expect, it } from "vite-plus/test";
import { renderMediaOptions } from "../src/render-options";

// Only the fields renderMediaOptions passes straight through are real here;
// composition is Remotion's VideoConfig and the builder never reads into it.
const composition = { id: "Production", width: 1080, height: 1920 } as never;
const base = {
  composition,
  serveUrl: "http://localhost:3000",
  inputProps: {},
  platform: "darwin" as NodeJS.Platform,
};

/**
 * The hardware-acceleration platform matrix (§144). The whole cross-platform
 * decision asserted here, the picker/openCommand convention (§136): a Linux or
 * Windows user must never be the one who discovers the setting was wrong.
 *
 * The old test asserted `hardwareAcceleration === "if-possible"` unconditionally
 * while running on ONE platform, so it passed everywhere and proved nothing —
 * that is exactly how #7 shipped. Platforms are passed as literal strings, never
 * stubbed onto `process`; nothing in this repo stubs process.platform.
 *
 * Facts pinned below were read out of the installed @remotion/renderer, not
 * assumed (dist/get-codec-name.js, identical in 4.0.499 and 4.0.515).
 */
describe("renderMediaOptions — hardware acceleration is gated to darwin", () => {
  const optsFor = (platform: NodeJS.Platform) =>
    renderMediaOptions({
      ...base,
      platform,
      opts: { publicDir: "/pub", outPath: "/o.mp4" },
    });

  it("darwin: if-possible — h264_videotoolbox is the 2026-08-17 render-speed win", () => {
    expect(optsFor("darwin").hardwareAcceleration).toBe("if-possible");
  });

  it("win32: disable — if-possible picks h264_nvenc with no probe, and a box without nvcuda.dll loses the whole render at 100%", () => {
    expect(optsFor("win32").hardwareAcceleration).toBe("disable");
  });

  it("linux: disable — same unconditional nvenc selection as win32", () => {
    expect(optsFor("linux").hardwareAcceleration).toBe("disable");
  });

  it("no crf/encodingMaxRate/encodingBufferSize — any of them silently disables hwaccel, even on darwin", () => {
    // getCodecName drops to libx264 when one of these is set, which would undo
    // the darwin case above without changing the line that sets it.
    const o = optsFor("darwin");
    expect(o).not.toHaveProperty("crf");
    expect(o).not.toHaveProperty("encodingMaxRate");
    expect(o).not.toHaveProperty("encodingBufferSize");
  });
});
