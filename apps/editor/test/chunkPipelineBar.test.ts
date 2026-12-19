import { describe, expect, it } from "vite-plus/test";
import { chunkProgressSummary, chunkStatusColor } from "../src/chunkPipelineUtils";
import type { ChunkManifestItem, ChunkStatus, ChunkWorkerSnapshot } from "../src/feedbackApi";

function makeSnapshot(overrides: Partial<ChunkWorkerSnapshot> = {}): ChunkWorkerSnapshot {
  const manifest: ChunkManifestItem = {
    version: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
    chunks: [],
  };
  return {
    manifest,
    running: false,
    playheadSec: 0,
    readyCount: 0,
    totalCount: 0,
    activeChunkId: null,
    lastError: null,
    stitchedOutPath: null,
    ...overrides,
  };
}

describe("ChunkPipelineBar helpers", () => {
  it("maps every chunk status to its pipeline color", () => {
    const cases: Array<[ChunkStatus, string]> = [
      ["ready", "#10b981"],
      ["rendering", "#f59e0b"],
      ["stale", "#f43f5e"],
      ["pending", "#526075"],
    ];
    for (const [status, expected] of cases) {
      expect(chunkStatusColor(status)).toBe(expected);
    }
  });

  it("formats chunk progress summaries for null, empty, partial, and complete snapshots", () => {
    expect(chunkProgressSummary(null)).toBe("0/0 cached");
    expect(chunkProgressSummary(makeSnapshot({ readyCount: 0, totalCount: 0 }))).toBe("0/0 cached");
    expect(chunkProgressSummary(makeSnapshot({ readyCount: 3, totalCount: 8 }))).toBe("3/8 cached");
    expect(chunkProgressSummary(makeSnapshot({ readyCount: 5, totalCount: 5 }))).toBe("5/5 cached");
  });
});
