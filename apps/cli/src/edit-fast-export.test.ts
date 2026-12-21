import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { OverrideDocSchema, bakeCube } from "@clipyk/core";
import { applyOverridesToChunkProps, type ChunkRawProps } from "./edit-chunk-props";
import { ChunkRenderWorker } from "./edit-chunk-worker";
import {
  extractAudioEnhanceFlag,
  needsCutsReplan,
  resolveFastExportAudioEnhance,
  runFastExport,
  syncCutsAndCleanupIfNeeded,
} from "./edit-fast-export";
import type { RecordedCommand } from "./cover";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

function makeBaseRawProps(): ChunkRawProps {
  return {
    videoFileName: "video.mp4",
    spans: [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }],
    captionLines: [],
    sceneCues: [],
    theme: {
      bg: "#0B0B0E",
      fg: "#FFFFFF",
      accent: "#FFE14D",
      muted: "#9A9AA3",
      success: "#5FBF77",
      cardBg: "#15151B",
      cardBorder: "#2A2A33",
      danger: "#FF5C5C",
      radiusPx: 24,
      fontDisplay: "Inter",
      fontMono: "SF Mono",
    },
    settings: { width: 1080, height: 1920, fps: 30 },
    outputDurationSec: 10,
  };
}

describe("applyOverridesToChunkProps .cube LUT support", () => {
  it("bakes a .cube LUT into workdir and sets colorGradeLutFile", async () => {
    const workdir = await makeTempDir("clipyk-lut-work-");
    const lutsDir = await makeTempDir("clipyk-luts-");
    const cubeText = bakeCube({ intensity: 1, size: 5 });
    await writeFile(join(lutsDir, "cinema.cube"), cubeText, "utf8");

    const doc = OverrideDocSchema.parse({
      colorGrade: { lut: "cinema.cube", intensity: 0.75, contrast: 1.1 },
    });
    const out = applyOverridesToChunkProps(makeBaseRawProps(), doc, { workdir, lutsDir });

    expect(out.colorGrade).toBeUndefined();
    expect(out.colorGradeLutFile).toMatch(/^chunk-grade-[a-f0-9]+\.cube$/);
    expect(existsSync(join(workdir, out.colorGradeLutFile!))).toBe(true);
  });

  it("clears colorGradeLutFile when colorGrade is disabled or switched to preset", async () => {
    const raw: ChunkRawProps = {
      ...makeBaseRawProps(),
      colorGradeLutFile: "chunk-grade-old.cube",
    };

    const disabled = applyOverridesToChunkProps(
      raw,
      OverrideDocSchema.parse({ colorGrade: false }),
    );
    expect(disabled.colorGrade).toBeUndefined();
    expect(disabled.colorGradeLutFile).toBeUndefined();

    const preset = applyOverridesToChunkProps(
      raw,
      OverrideDocSchema.parse({ colorGrade: { preset: "punchy" } }),
    );
    expect(preset.colorGrade).toBeDefined();
    expect(preset.colorGradeLutFile).toBeUndefined();
  });
});

describe("resolveFastExportAudioEnhance", () => {
  it("extracts --audio-enhance from CLI args in both forms", () => {
    expect(extractAudioEnhanceFlag(["produce", "v.mp4", "--audio-enhance", "studio"])).toBe(
      "studio",
    );
    expect(extractAudioEnhanceFlag(["produce", "v.mp4", "--audio-enhance=clean"])).toBe("clean");
    expect(extractAudioEnhanceFlag(["produce", "v.mp4"])).toBeUndefined();
  });

  it("prefers CLI flag over production.json and config", async () => {
    const workdir = await makeTempDir("clipyk-enhance-");
    await writeFile(join(workdir, "production.json"), JSON.stringify({ audioEnhance: "clean" }));

    const fromFlag = await resolveFastExportAudioEnhance(
      workdir,
      { args: ["produce", "v.mp4", "--audio-enhance", "studio"] },
      "off",
    );
    expect(fromFlag).toBe("studio");

    const fromProd = await resolveFastExportAudioEnhance(
      workdir,
      { args: ["produce", "v.mp4"] },
      "off",
    );
    expect(fromProd).toBe("clean");

    await rm(join(workdir, "production.json"));
    const fromConfig = await resolveFastExportAudioEnhance(workdir, null, "studio");
    expect(fromConfig).toBe("studio");
  });
});

describe("syncCutsAndCleanupIfNeeded", () => {
  const sampleCmd: RecordedCommand = {
    cwd: "/tmp",
    execPath: process.execPath,
    execArgv: [],
    script: "/tmp/cli.js",
    args: ["produce", "clip.mp4"],
    out: "/tmp/clip.clipyk.mp4",
  };

  it("skips replanning when overrides have no cuts or cleanup changes", async () => {
    const workdir = await makeTempDir("clipyk-nocuts-");
    await writeFile(join(workdir, "render-props.json"), JSON.stringify(makeBaseRawProps()));
    await writeFile(join(workdir, "overrides.json"), JSON.stringify(OverrideDocSchema.parse({})));

    const spawnSpy = vi
      .fn<(dir: string, cmd: RecordedCommand) => Promise<void>>()
      .mockResolvedValue(undefined);
    const ran = await syncCutsAndCleanupIfNeeded(workdir, sampleCmd, spawnSpy);

    expect(ran).toBe(false);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("re-plans when cuts are newer than render-props.json, then caches the sync hash", async () => {
    const workdir = await makeTempDir("clipyk-cuts-");
    const propsPath = join(workdir, "render-props.json");
    const overridesPath = join(workdir, "overrides.json");
    await writeFile(propsPath, JSON.stringify(makeBaseRawProps()));
    await utimes(propsPath, new Date(1000), new Date(1000));

    await writeFile(
      overridesPath,
      JSON.stringify(
        OverrideDocSchema.parse({
          cuts: [{ startSec: 1, endSec: 2, src: { startSec: 1, endSec: 2 } }],
        }),
      ),
    );
    await utimes(overridesPath, new Date(5000), new Date(5000));

    const spawnSpy = vi
      .fn<(dir: string, cmd: RecordedCommand) => Promise<void>>()
      .mockImplementation(async (dir) => {
        await writeFile(
          join(dir, "render-props.json"),
          JSON.stringify({ ...makeBaseRawProps(), outputDurationSec: 9 }),
        );
      });

    const first = await syncCutsAndCleanupIfNeeded(workdir, sampleCmd, spawnSpy);
    expect(first).toBe(true);
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    const second = await syncCutsAndCleanupIfNeeded(workdir, sampleCmd, spawnSpy);
    expect(second).toBe(false);
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    // Reverting cuts triggers another sync because cutsHash changed
    await writeFile(overridesPath, JSON.stringify(OverrideDocSchema.parse({})));
    const checkAfterRevert = await needsCutsReplan(workdir);
    expect(checkAfterRevert.needed).toBe(true);
  });
});

describe("runFastExport", () => {
  it("runs cut replanning, renders pending chunks, stitches raw, and applies loudnorm mastering", async () => {
    const workdir = await makeTempDir("clipyk-fast-export-");
    const outDir = await makeTempDir("clipyk-fast-export-out-");
    const sourceVideoPath = join(workdir, "video.mp4");
    await writeFile(sourceVideoPath, "src");

    const propsPath = join(workdir, "render-props.json");
    const overridesPath = join(workdir, "overrides.json");
    await writeFile(propsPath, JSON.stringify(makeBaseRawProps()));
    await utimes(propsPath, new Date(1000), new Date(1000));
    await writeFile(
      overridesPath,
      JSON.stringify(
        OverrideDocSchema.parse({
          cuts: [{ startSec: 0, endSec: 2, src: { startSec: 0, endSec: 2 } }],
        }),
      ),
    );
    await utimes(overridesPath, new Date(5000), new Date(5000));

    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 10,
      renderChunk: async ({ outPath }) => {
        await mkdir(join(workdir, "chunks"), { recursive: true });
        await writeFile(outPath, "chunk");
      },
    });
    const stitchSpy = vi.spyOn(worker, "stitchAll").mockImplementation(async (rawPath: string) => {
      await writeFile(rawPath, "raw-stitched");
      return rawPath;
    });

    const spawnNoRender = vi
      .fn<(dir: string, cmd: RecordedCommand) => Promise<void>>()
      .mockImplementation(async (dir) => {
        await writeFile(
          join(dir, "render-props.json"),
          JSON.stringify({ ...makeBaseRawProps(), outputDurationSec: 8 }),
        );
      });
    const loudnormSpy = vi
      .fn<(_tools: unknown, src: string, out: string) => Promise<void>>()
      .mockImplementation(async (_tools, src, out) => {
        const content = await readFile(src, "utf8");
        await writeFile(out, `${content}+loudnorm`);
      });

    const cmd: RecordedCommand = {
      cwd: outDir,
      execPath: process.execPath,
      execArgv: [],
      script: "/tmp/cli.js",
      args: ["produce", "clip.mp4", "--audio-enhance", "studio"],
      out: join(outDir, "clip.clipyk.mp4"),
    };

    const finalOut = await runFastExport({
      workdir,
      worker,
      cmd,
      lastRenderOut: null,
      spawnNoRender,
      runLoudnorm: loudnormSpy,
      configAudioEnhance: "off",
    });

    expect(finalOut).toBe(join(outDir, "clip.fast-export.mp4"));
    expect(spawnNoRender).toHaveBeenCalledTimes(1);
    expect(stitchSpy).toHaveBeenCalledWith(join(workdir, "stitched.raw.mp4"));
    expect(loudnormSpy).toHaveBeenCalledWith(
      { ffmpegPath: "ffmpeg", ffprobePath: "ffmpeg" },
      join(workdir, "stitched.raw.mp4"),
      join(outDir, "clip.fast-export.mp4"),
      { enhance: "studio" },
    );
    expect(existsSync(join(workdir, "stitched.raw.mp4"))).toBe(false);
    expect(await readFile(finalOut, "utf8")).toBe("raw-stitched+loudnorm");
    expect(worker.snapshot().stitchedOutPath).toBe(finalOut);
  });
});
