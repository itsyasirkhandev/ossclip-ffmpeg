import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  ChunkRenderWorker,
  type ChunkRenderFn,
  type ChunkWorkerSnapshot,
  applyOverridesToChunkProps,
  resolveFastExportOutPath,
} from "./edit-chunk-worker";
import { FrameStyleSchema, emptyOverrideDoc } from "@ossclip/core";

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function createDeferred(): Deferred {
  let resolveFn: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const poll = (): Promise<void> => {
    if (predicate()) return Promise.resolve();
    if (Date.now() >= deadline) {
      return Promise.reject(new Error("timed out waiting for condition"));
    }
    return new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    }).then(poll);
  };
  return poll();
}

function findChunk(snap: ChunkWorkerSnapshot, id: string) {
  return snap.manifest?.chunks.find((c) => c.id === id);
}

async function makeTempWorkdir(): Promise<{ workdir: string; sourceVideoPath: string }> {
  const workdir = await mkdtemp(join(tmpdir(), "ossclip-chunk-worker-"));
  const sourceVideoPath = join(workdir, "source.mp4");
  await writeFile(sourceVideoPath, "fake-video-bytes");
  return { workdir, sourceVideoPath };
}

describe("ChunkRenderWorker", () => {
  it("plans chunks and eagerly renders ahead of playheadSec", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    const renderOrder: string[] = [];

    const mockRender: ChunkRenderFn = async ({ chunk, outPath }) => {
      renderOrder.push(chunk.id);
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, `rendered:${chunk.id}:${chunk.hash}`);
    };

    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 100,
      renderChunk: mockRender,
    });

    const manifest = await worker.ensureManifest();
    expect(manifest.chunks.map((c) => c.id)).toEqual([
      "chunk-0000",
      "chunk-0001",
      "chunk-0002",
      "chunk-0003",
      "chunk-0004",
    ]);

    await worker.setPlayhead(45);
    await worker.start();
    await waitUntil(() => !worker.snapshot().running && worker.snapshot().readyCount === 5);

    expect(renderOrder).toEqual([
      "chunk-0002",
      "chunk-0003",
      "chunk-0004",
      "chunk-0000",
      "chunk-0001",
    ]);

    const snap = worker.snapshot();
    expect(snap.readyCount).toBe(5);
    expect(snap.totalCount).toBe(5);
    expect(snap.activeChunkId).toBeNull();
    expect(snap.lastError).toBeNull();
  });

  it("re-prioritizes chunks ahead of a new playhead mid-run", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    const firstChunkStarted = createDeferred();
    const releaseFirstChunk = createDeferred();
    const renderOrder: string[] = [];

    const mockRender: ChunkRenderFn = async ({ chunk, outPath }) => {
      renderOrder.push(chunk.id);
      if (chunk.id === "chunk-0000") {
        firstChunkStarted.resolve();
        await releaseFirstChunk.promise;
      }
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, `rendered:${chunk.id}`);
    };

    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 100,
      renderChunk: mockRender,
    });

    await worker.start();
    await firstChunkStarted.promise;

    await worker.setPlayhead(65);
    releaseFirstChunk.resolve();

    await waitUntil(() => !worker.snapshot().running && worker.snapshot().readyCount === 5);

    expect(renderOrder).toEqual([
      "chunk-0000",
      "chunk-0003",
      "chunk-0004",
      "chunk-0001",
      "chunk-0002",
    ]);
  });

  it("discards stale output on mid-render invalidation and re-renders only that chunk", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    const chunk1Started = createDeferred();
    const releaseChunk1 = createDeferred();
    const attempts: Array<{ id: string; hash: string; outPath: string }> = [];

    const mockRender: ChunkRenderFn = async ({ chunk, outPath }) => {
      attempts.push({ id: chunk.id, hash: chunk.hash, outPath });
      if (chunk.id === "chunk-0001" && attempts.filter((a) => a.id === "chunk-0001").length === 1) {
        chunk1Started.resolve();
        await releaseChunk1.promise;
      }
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, `rendered:${chunk.id}:${chunk.hash}`);
    };

    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 60,
      renderChunk: mockRender,
    });

    await worker.start();
    await chunk1Started.promise;

    const before = findChunk(worker.snapshot(), "chunk-0001");
    const after = findChunk(await worker.invalidateChunk("chunk-0001"), "chunk-0001");
    expect(after?.status).toBe("stale");
    expect(after?.hash).not.toBe(before?.hash);

    releaseChunk1.resolve();
    await waitUntil(() => !worker.snapshot().running && worker.snapshot().readyCount === 3);

    const chunk1Attempts = attempts.filter((a) => a.id === "chunk-0001");
    expect(attempts.filter((a) => a.id === "chunk-0000")).toHaveLength(1);
    expect(chunk1Attempts).toHaveLength(2);
    expect(attempts.filter((a) => a.id === "chunk-0002")).toHaveLength(1);

    const finalChunk1 = findChunk(worker.snapshot(), "chunk-0001");
    expect(finalChunk1?.status).toBe("ready");
    expect(finalChunk1?.hash).toBe(after?.hash);
    expect(finalChunk1?.outputPath).toBe(chunk1Attempts[1]?.outPath);
    expect(finalChunk1?.outputPath).not.toBe(chunk1Attempts[0]?.outPath);
  });

  it("stops scheduling new chunks when stop() is called and rejects stitchAll until ready", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    const chunk0Started = createDeferred();
    const releaseChunk0 = createDeferred();
    const renderedIds: string[] = [];

    const mockRender: ChunkRenderFn = async ({ chunk, outPath }) => {
      renderedIds.push(chunk.id);
      if (chunk.id === "chunk-0000") {
        chunk0Started.resolve();
        await releaseChunk0.promise;
      }
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, "ok");
    };

    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 60,
      renderChunk: mockRender,
    });

    await worker.start();
    await chunk0Started.promise;
    worker.stop();
    releaseChunk0.resolve();

    await waitUntil(
      () => worker.snapshot().activeChunkId === null && worker.snapshot().readyCount === 1,
    );
    expect(renderedIds).toEqual(["chunk-0000"]);
    expect(worker.snapshot().running).toBe(false);

    await expect(worker.stitchAll(join(workdir, "stitched.mp4"))).rejects.toThrow(/not ready/);
  });

  it("invalidates only chunks overlapping edited time ranges", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    const mockRender: ChunkRenderFn = async ({ outPath }) => {
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, "chunk-bytes");
    };
    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 60,
      renderChunk: mockRender,
    });

    await worker.start();
    await waitUntil(() => !worker.snapshot().running && worker.snapshot().readyCount === 3);

    const after = await worker.invalidateChunksForRanges([{ startSec: 25, endSec: 30 }]);
    expect(findChunk(after, "chunk-0000")?.status).toBe("ready");
    expect(findChunk(after, "chunk-0001")?.status).toBe("stale");
    expect(findChunk(after, "chunk-0002")?.status).toBe("ready");
  });

  it("applies overrides to chunk render props", () => {
    const base = {
      videoFileName: "clip.mp4",
      outputDurationSec: 20,
      settings: { width: 1080, height: 1920, fps: 30 },
      theme: {
        accent: "#FFE14D",
        accent2: "#FF5E5E",
        fg: "#FFFFFF",
        bg: "#0B0B0E",
        fontDisplay: "Inter",
        fontBody: "Inter",
      },
      captionTheme: "default",
      sceneCues: [],
      captions: [],
      spans: [],
    } as any;
    const doc = {
      ...emptyOverrideDoc(),
      captionTheme: "founder" as const,
      theme: { accent: "#22C55E" },
    };
    const merged = applyOverridesToChunkProps(base, doc);
    expect(merged.captionTheme).toBe("founder");
    expect(merged.theme.accent).toBe("#22C55E");
    expect(merged.theme.fg).toBe("#FFFFFF");
  });

  it("applies colorGrade presets, frameStyle, caption layers, redactions, and baseSceneCues", () => {
    const base = {
      videoFileName: "clip.mp4",
      outputDurationSec: 20,
      settings: { width: 1080, height: 1920, fps: 30 },
      baseTheme: {
        accent: "#FFE14D",
        accent2: "#FF5E5E",
        fg: "#FFFFFF",
        bg: "#0B0B0E",
        fontDisplay: "Inter",
        fontBody: "Inter",
      },
      theme: {
        accent: "#000000",
        accent2: "#FF5E5E",
        fg: "#FFFFFF",
        bg: "#0B0B0E",
        fontDisplay: "Inter",
        fontBody: "Inter",
      },
      baseCaptionTheme: "default" as const,
      captionTheme: "punch" as const,
      baseSceneCues: [
        {
          id: "scene-1",
          kind: "TitleCard" as const,
          startSec: 1,
          endSec: 4,
          layout: "full-bleed" as const,
          props: { title: "Hello", keyword: "subscribe" },
        },
      ],
      sceneCues: [],
      baseCaptionLines: [
        {
          start: 0.5,
          end: 2.0,
          text: "hello world",
          words: [
            { text: "hello", start: 0.5, end: 1.0, srcStart: 0.5 },
            { text: "world", start: 1.0, end: 2.0, srcStart: 1.0 },
          ],
        },
      ],
      captionLines: [],
      spans: [{ srcIn: 0, srcOut: 20, outIn: 0, outOut: 20 }],
    } as any;

    const doc = {
      ...emptyOverrideDoc(),
      colorGrade: { preset: "filmic" as const, intensity: 0.8 },
      frameStyle: FrameStyleSchema.parse({
        background: { type: "color", color: "#112233" },
        padding: 16,
        radius: 16,
        borderWidth: 2,
        borderColor: "#ffffff",
      }),
      captions: { w500: { text: "hi", was: "hello" } },
      captionWordsHidden: { w1000: { was: "world" } },
      redactions: [
        {
          id: "redact-1",
          srcStart: 2,
          srcEnd: 5,
          rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
          style: "blur" as const,
        },
      ],
    };

    const merged = applyOverridesToChunkProps(base, doc);
    expect(merged.theme.accent).toBe("#FFE14D");
    expect(merged.captionTheme).toBe("default");
    expect(merged.colorGrade).toBeDefined();
    expect(merged.frameStyle).toEqual(doc.frameStyle);
    expect(merged.captionLines[0]?.words.map((w) => w.text)).toEqual(["hi"]);
    expect(merged.redactions).toHaveLength(1);
    expect(merged.redactions?.[0]?.outStart).toBe(2);
    expect(merged.ctaKeyword).toBe("subscribe");
    expect(merged.sceneCues.some((c) => c.id === "scene-1")).toBe(true);
    expect(merged.sceneCues.some((c) => c.kind === "plain")).toBe(true);
  });

  it("marks cached chunks stale when getHashExtra changes across worker restarts", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    let revision = "rev-1";
    const mockRender: ChunkRenderFn = async ({ outPath }) => {
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, `bytes:${revision}`);
    };

    const worker1 = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 40,
      renderChunk: mockRender,
      getHashExtra: () => ({ revision }),
    });
    await worker1.start();
    await waitUntil(() => !worker1.snapshot().running && worker1.snapshot().readyCount === 2);

    revision = "rev-2";
    const worker2 = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 40,
      renderChunk: mockRender,
      getHashExtra: () => ({ revision }),
    });
    const manifest2 = await worker2.ensureManifest();
    expect(manifest2.chunks.every((c) => c.status === "stale")).toBe(true);
  });

  it("clears ctaKeyword when CTA scene is hidden and filters hiddenRedactions", () => {
    const base = {
      videoFileName: "clip.mp4",
      outputDurationSec: 20,
      settings: { width: 1080, height: 1920, fps: 30 },
      theme: {
        accent: "#FFE14D",
        accent2: "#FF5E5E",
        fg: "#FFFFFF",
        bg: "#0B0B0E",
        fontDisplay: "Inter",
        fontBody: "Inter",
      },
      ctaKeyword: "subscribe",
      ctaWindow: { startSec: 1, endSec: 4 },
      baseSceneCues: [
        {
          id: "scene-1",
          kind: "TitleCard" as const,
          startSec: 1,
          endSec: 4,
          layout: "full-bleed" as const,
          props: { title: "Hello", keyword: "subscribe" },
        },
      ],
      sceneCues: [],
      captionLines: [],
      redactions: [
        {
          id: "redact-auto",
          outStart: 1,
          outEnd: 3,
          rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 },
          style: "blur" as const,
        },
      ],
      spans: [{ srcIn: 0, srcOut: 20, outIn: 0, outOut: 20 }],
    } as any;

    const doc = {
      ...emptyOverrideDoc(),
      scenes: { "scene-1": { hidden: true, props: {}, elements: {} } },
      hiddenRedactions: ["redact-auto"],
    };

    const merged = applyOverridesToChunkProps(base, doc);
    expect(merged.ctaKeyword).toBeUndefined();
    expect(merged.ctaWindow).toBeUndefined();
    expect(merged.redactions).toEqual([]);
  });

  it("re-evaluates getHashExtra on an already-initialized worker", async () => {
    const { workdir, sourceVideoPath } = await makeTempWorkdir();
    let revision = "v1";
    const worker = new ChunkRenderWorker({
      workdir,
      ffmpegPath: "ffmpeg",
      sourceVideoPath,
      durationSec: 20,
      renderChunk: async ({ outPath }) => {
        await mkdir(dirname(outPath), { recursive: true });
        await writeFile(outPath, revision);
      },
      getHashExtra: () => ({ revision }),
    });
    await worker.start();
    await waitUntil(() => !worker.snapshot().running && worker.snapshot().readyCount === 1);

    revision = "v2";
    const updated = await worker.ensureManifest();
    expect(updated.chunks[0]?.status).toBe("stale");
  });

  it("resolves fast export output path in the terminal working directory as <name>.fast-export.mp4", () => {
    expect(
      resolveFastExportOutPath({
        workdir: "/proj/.ossclip/clip-123",
        lastRenderOut: null,
        cmd: { cwd: "/proj", args: ["clip.mp4"] },
        recordedOut: "/proj/clip.ossclip.mp4",
      }),
    ).toBe("/proj/clip.fast-export.mp4");

    // Idempotent when lastRenderOut already points to a fast-export file
    expect(
      resolveFastExportOutPath({
        workdir: "/proj/.ossclip/clip-123",
        lastRenderOut: "/proj/clip.fast-export.mp4",
        cmd: { cwd: "/proj", args: ["clip.mp4"] },
        recordedOut: "/proj/clip.ossclip.mp4",
      }),
    ).toBe("/proj/clip.fast-export.mp4");

    // Falls back to cmd.cwd when no recordedOut exists
    expect(
      resolveFastExportOutPath({
        workdir: "/proj/.ossclip/clip-123",
        lastRenderOut: null,
        cmd: { cwd: "/proj", args: ["produce", "demo.mp4"] },
        recordedOut: null,
      }),
    ).toBe("/proj/demo.fast-export.mp4");

    // Falls back to workdir/stitched.mp4 when no command record exists
    expect(
      resolveFastExportOutPath({
        workdir: "/proj/.ossclip/clip-123",
        lastRenderOut: null,
        cmd: null,
        recordedOut: null,
      }),
    ).toBe("/proj/.ossclip/clip-123/stitched.mp4");
  });

  it("applies overrideDoc.sfx edits and additions and stages SFX assets into workdir", async () => {
    const workdir = await mkdtemp(join(tmpdir(), "ossclip-chunk-sfx-"));
    const sfxFile = join(workdir, "source-ding.mp3");
    await writeFile(sfxFile, "fake-mp3-data");
    const doc = emptyOverrideDoc();
    doc.sfx = {
      edits: {
        "pop@0": { muted: true },
      },
      added: [
        {
          id: "added-ding",
          soundId: "ding",
          word: 1,
          gain: 0.9,
        },
      ],
    };
    const effective = applyOverridesToChunkProps(
      {
        videoFileName: "source.mp4",
        spans: [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }],
        captionLines: [],
        sceneCues: [],
        theme: { accent: "#A855F7" } as never,
        settings: { width: 1080, height: 1920, fps: 30 },
        outputDurationSec: 10,
        sfxCues: [{ soundFile: "sfx/pop.mp3", atSec: 0.2, gain: 0.8 }],
      },
      doc,
      {
        workdir,
        transcript: {
          language: "en",
          words: [
            { text: "hello", start: 0.2, end: 0.5 },
            { text: "world", start: 2.0, end: 2.4 },
          ],
        },
        baseSfxPlacements: [{ soundId: "pop", word: 0 }],
        sfxSounds: [
          {
            id: "ding",
            kind: "sound",
            file: "source-ding.mp3",
            whenToUse: "confirmation",
            tags: [],
            gain: 1.0,
            durationSec: 0.6,
            packName: "test",
            absPath: sfxFile,
          },
          {
            id: "pop",
            kind: "sound",
            file: "source-ding.mp3",
            whenToUse: "pop",
            tags: [],
            gain: 1.0,
            durationSec: 0.3,
            packName: "test",
            absPath: sfxFile,
          },
        ],
      },
    );
    expect(effective.sfxCues).toHaveLength(1);
    expect(effective.sfxCues?.[0]?.soundFile).toBe("sfx/ding.mp3");
    expect(effective.sfxCues?.[0]?.atSec).toBeCloseTo(2.0, 2);
    expect(existsSync(join(workdir, "sfx", "ding.mp3"))).toBe(true);
  });

  it("merges overrideDoc.screenFocus and respects hiddenScreenFocus", () => {
    const doc = emptyOverrideDoc();
    doc.hiddenScreenFocus = ["auto-focus-1"];
    doc.screenFocus = [
      {
        id: "manual-focus-2",
        srcStart: 3.0,
        srcEnd: 5.0,
        rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.1 },
        kind: "zoom+highlight",
        zoomScale: 1.5,
        highlightStyle: "box",
        color: "#A855F7",
        easeSec: 0.3,
        easing: "smooth",
        source: "manual",
      },
    ];
    const effective = applyOverridesToChunkProps(
      {
        videoFileName: "source.mp4",
        spans: [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }],
        captionLines: [],
        sceneCues: [],
        theme: { accent: "#A855F7" } as never,
        settings: { width: 1080, height: 1920, fps: 30 },
        outputDurationSec: 10,
        screenFocus: [
          {
            id: "auto-focus-1",
            outStart: 1.0,
            outEnd: 2.5,
            rect: { x: 0.2, y: 0.3, w: 0.4, h: 0.1 },
            kind: "zoom",
            zoomScale: 1.4,
            highlightStyle: "box",
            color: "#A855F7",
            easeSec: 0.3,
            easing: "smooth",
          },
        ],
      },
      doc,
    );
    expect(effective.screenFocus).toHaveLength(1);
    expect(effective.screenFocus?.[0]?.id).toBe("manual-focus-2");
    expect(effective.screenFocus?.[0]?.outStart).toBeCloseTo(3.0, 2);
  });
});
