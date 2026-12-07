import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChunkRenderWorker,
  type ChunkRenderFn,
  type ChunkWorkerSnapshot,
} from "./edit-chunk-worker";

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

    await waitUntil(() => worker.snapshot().activeChunkId === null && worker.snapshot().readyCount === 1);
    expect(renderedIds).toEqual(["chunk-0000"]);
    expect(worker.snapshot().running).toBe(false);

    await expect(worker.stitchAll(join(workdir, "stitched.mp4"))).rejects.toThrow(
      /not ready/,
    );
  });
});
