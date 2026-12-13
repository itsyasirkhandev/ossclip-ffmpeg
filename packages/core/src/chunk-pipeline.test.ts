import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  ChunkManifestSchema,
  diffChunkManifest,
  formatConcatList,
  loadChunkManifest,
  planRenderChunks,
  prioritizeChunksForPlayhead,
  saveChunkManifest,
  type ChunkManifest,
  type RenderChunk,
} from "./chunk-pipeline";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ossclip-chunk-pipeline-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("planRenderChunks", () => {
  it("partitions a timeline into 15-30s chunks and snaps to preferred boundaries within +-5s", () => {
    const chunks = planRenderChunks({
      durationSec: 65,
      targetChunkSec: 20,
      preferredBoundariesSec: [18.5, 42.0, 52.0],
      hashInputForRange: (startSec, endSec) => ({ startSec, endSec, preset: "default" }),
    });

    expect(chunks.map((c) => [c.startSec, c.endSec])).toEqual([
      [0, 18.5],
      [18.5, 42],
      [42, 65],
    ]);

    for (const chunk of chunks) {
      const len = chunk.endSec - chunk.startSec;
      expect(len).toBeGreaterThanOrEqual(15);
      expect(len).toBeLessThanOrEqual(30);
      expect(chunk.status).toBe("pending");
      expect(chunk.hash).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("ignores preferred boundaries outside the +-5s snap window", () => {
    const chunks = planRenderChunks({
      durationSec: 60,
      targetChunkSec: 20,
      preferredBoundariesSec: [12, 27],
      hashInputForRange: (startSec, endSec) => ({ startSec, endSec }),
    });

    expect(chunks.map((c) => [c.startSec, c.endSec])).toEqual([
      [0, 20],
      [20, 40],
      [40, 60],
    ]);
  });

  it("computes deterministic SHA-256 hashes independent of object key order", () => {
    const a = planRenderChunks({
      durationSec: 40,
      targetChunkSec: 20,
      hashInputForRange: () => ({ b: 2, a: 1, nested: { y: true, x: "hi" } }),
    });
    const b = planRenderChunks({
      durationSec: 40,
      targetChunkSec: 20,
      hashInputForRange: () => ({ nested: { x: "hi", y: true }, a: 1, b: 2 }),
    });

    expect(a.map((c) => c.hash)).toEqual(b.map((c) => c.hash));
  });

  it("returns an empty array for non-positive durations", () => {
    expect(
      planRenderChunks({
        durationSec: 0,
        hashInputForRange: () => ({}),
      }),
    ).toEqual([]);
  });
});

describe("diffChunkManifest", () => {
  it("marks all chunks pending when no previous manifest exists", () => {
    const next = planRenderChunks({
      durationSec: 40,
      targetChunkSec: 20,
      hashInputForRange: (startSec, endSec) => ({ startSec, endSec }),
    });

    const diffed = diffChunkManifest(null, next);
    expect(diffed.every((c) => c.status === "pending" && c.outputPath === undefined)).toBe(true);
  });

  it("invalidates only the changed chunk as stale while preserving ready unchanged chunks and marking new chunks pending", () => {
    const initial = planRenderChunks({
      durationSec: 60,
      targetChunkSec: 20,
      hashInputForRange: (startSec, endSec) => ({ startSec, endSec, caption: "v1" }),
    });

    const prevManifest: ChunkManifest = {
      version: 1,
      updatedAt: "2026-12-07T00:00:00.000Z",
      chunks: initial.map((c) => ({
        ...c,
        status: "ready",
        outputPath: `/tmp/chunks/${c.id}.mp4`,
      })),
    };

    const edited = planRenderChunks({
      durationSec: 80,
      targetChunkSec: 20,
      hashInputForRange: (startSec, endSec) => ({
        startSec,
        endSec,
        caption: startSec === 20 ? "v2-edited" : "v1",
      }),
    });

    const diffed = diffChunkManifest(prevManifest, edited);
    expect(diffed).toHaveLength(4);

    expect(diffed[0]?.status).toBe("ready");
    expect(diffed[0]?.outputPath).toBe("/tmp/chunks/chunk-0000.mp4");

    expect(diffed[1]?.status).toBe("stale");
    expect(diffed[1]?.outputPath).toBe("/tmp/chunks/chunk-0001.mp4");

    expect(diffed[2]?.status).toBe("ready");
    expect(diffed[2]?.outputPath).toBe("/tmp/chunks/chunk-0002.mp4");

    expect(diffed[3]?.status).toBe("pending");
    expect(diffed[3]?.outputPath).toBeUndefined();
  });
});

describe("prioritizeChunksForPlayhead", () => {
  const sampleChunks: RenderChunk[] = [
    { id: "chunk-0000", index: 0, startSec: 0, endSec: 20, hash: "h0", status: "pending" },
    {
      id: "chunk-0001",
      index: 1,
      startSec: 20,
      endSec: 40,
      hash: "h1",
      status: "ready",
      outputPath: "/a.mp4",
    },
    { id: "chunk-0002", index: 2, startSec: 40, endSec: 60, hash: "h2", status: "stale" },
    { id: "chunk-0003", index: 3, startSec: 60, endSec: 80, hash: "h3", status: "pending" },
    { id: "chunk-0004", index: 4, startSec: 80, endSec: 100, hash: "h4", status: "rendering" },
  ];

  it("orders playhead chunk first, then forward chunks, wrapping to earlier chunks last, excluding ready chunks", () => {
    const ordered = prioritizeChunksForPlayhead(sampleChunks, 45);
    expect(ordered.map((c) => c.id)).toEqual([
      "chunk-0002",
      "chunk-0003",
      "chunk-0004",
      "chunk-0000",
    ]);
  });

  it("updates speculative priority when the playhead moves to a later chunk", () => {
    const ordered = prioritizeChunksForPlayhead(sampleChunks, 82);
    expect(ordered.map((c) => c.id)).toEqual([
      "chunk-0004",
      "chunk-0000",
      "chunk-0002",
      "chunk-0003",
    ]);
  });

  it("treats exact chunk boundaries as belonging to the starting chunk", () => {
    const ordered = prioritizeChunksForPlayhead(sampleChunks, 60);
    expect(ordered.map((c) => c.id)).toEqual([
      "chunk-0003",
      "chunk-0004",
      "chunk-0000",
      "chunk-0002",
    ]);
  });
});

describe("formatConcatList and manifest persistence", () => {
  it("formats FFmpeg concat demuxer entries and escapes single quotes", () => {
    const p1 = "/tmp/work/chunk 0.mp4";
    const p2 = "/tmp/work/it's-chunk-1.mp4";
    const formatted = formatConcatList([p1, p2]);

    expect(formatted).toBe(
      `file '${resolve(p1)}'\nfile '${resolve(p2).replaceAll("'", "'\\''")}'\n`,
    );
  });

  it("saves and reloads a validated ChunkManifest", async () => {
    const dir = await makeTempDir();
    expect(await loadChunkManifest(dir)).toBeNull();

    const manifest = ChunkManifestSchema.parse({
      version: 1,
      updatedAt: "2026-12-07T00:00:00.000Z",
      playheadSec: 25,
      chunks: [
        {
          id: "chunk-0000",
          index: 0,
          startSec: 0,
          endSec: 20,
          hash: "abc",
          status: "ready",
          outputPath: "/tmp/c0.mp4",
        },
      ],
    });

    await saveChunkManifest(dir, manifest);
    const loaded = await loadChunkManifest(dir);
    expect(loaded).toEqual(manifest);
  });
});
