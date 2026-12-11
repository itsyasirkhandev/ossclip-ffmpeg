import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod/v4";
import { run } from "./exec";

const DEFAULT_TARGET_CHUNK_SEC = 20;
const MIN_CHUNK_SEC = 15;
const MAX_CHUNK_SEC = 30;
const SNAP_WINDOW_SEC = 5;
const CHUNK_MANIFEST_FILENAME = "chunks-manifest.json";

export const ChunkStatusSchema = z.enum(["pending", "rendering", "ready", "stale"]);
export type ChunkStatus = z.infer<typeof ChunkStatusSchema>;

export const RenderChunkSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().nonnegative(),
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  hash: z.string().min(1),
  status: ChunkStatusSchema,
  outputPath: z.string().min(1).optional(),
});
export type RenderChunk = z.infer<typeof RenderChunkSchema>;

export const ChunkManifestSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string().min(1),
  playheadSec: z.number().nonnegative().optional(),
  chunks: z.array(RenderChunkSchema),
});
export type ChunkManifest = z.infer<typeof ChunkManifestSchema>;

export interface PlanRenderChunksOptions {
  durationSec: number;
  targetChunkSec?: number;
  preferredBoundariesSec?: readonly number[];
  hashInputForRange: (startSec: number, endSec: number) => unknown;
}

function roundSec(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

function hashChunkRange(startSec: number, endSec: number, input: unknown): string {
  const payload = canonicalJson({ startSec, endSec, input });
  return createHash("sha256").update(payload).digest("hex");
}

function findSnappedBoundary(
  cursor: number,
  idealEnd: number,
  durationSec: number,
  boundaries: readonly number[],
): number | null {
  let best: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const b of boundaries) {
    if (b <= cursor || b >= durationSec) continue;
    const dist = Math.abs(b - idealEnd);
    if (dist > SNAP_WINDOW_SEC) continue;
    const chunkLen = b - cursor;
    if (chunkLen < MIN_CHUNK_SEC || chunkLen > MAX_CHUNK_SEC) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }

  return best;
}

function chooseChunkEnd(
  cursor: number,
  durationSec: number,
  targetChunkSec: number,
  boundaries: readonly number[],
): number {
  const remaining = durationSec - cursor;
  if (remaining <= MAX_CHUNK_SEC) {
    const snapped = findSnappedBoundary(cursor, cursor + targetChunkSec, durationSec, boundaries);
    if (snapped !== null && durationSec - snapped >= MIN_CHUNK_SEC) {
      return snapped;
    }
    return durationSec;
  }

  const idealEnd = cursor + targetChunkSec;
  const snapped = findSnappedBoundary(cursor, idealEnd, durationSec, boundaries);
  let end = snapped ?? idealEnd;

  const tail = durationSec - end;
  if (tail > 0 && tail < MIN_CHUNK_SEC) {
    if (remaining <= MAX_CHUNK_SEC) {
      return durationSec;
    }
    end = cursor + remaining / 2;
  }

  return Math.min(durationSec, end);
}

export function planRenderChunks(opts: PlanRenderChunksOptions): RenderChunk[] {
  const { durationSec, hashInputForRange } = opts;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }

  const rawTarget = opts.targetChunkSec ?? DEFAULT_TARGET_CHUNK_SEC;
  const targetChunkSec = Math.min(MAX_CHUNK_SEC, Math.max(MIN_CHUNK_SEC, rawTarget));

  const boundaries = Array.from(
    new Set(
      (opts.preferredBoundariesSec ?? []).filter(
        (b) => Number.isFinite(b) && b > 0 && b < durationSec,
      ),
    ),
  ).sort((a, b) => a - b);

  const chunks: RenderChunk[] = [];
  let cursor = 0;
  let index = 0;

  while (cursor < durationSec - 1e-6) {
    const endSec = roundSec(chooseChunkEnd(cursor, durationSec, targetChunkSec, boundaries));
    const startSec = roundSec(cursor);
    if (endSec <= startSec) break;

    const input = hashInputForRange(startSec, endSec);
    const hash = hashChunkRange(startSec, endSec, input);
    chunks.push({
      id: `chunk-${String(index).padStart(4, "0")}`,
      index,
      startSec,
      endSec,
      hash,
      status: "pending",
    });

    cursor = endSec;
    index += 1;
  }

  return chunks;
}

export function diffChunkManifest(
  prev: ChunkManifest | null,
  next: RenderChunk[],
): RenderChunk[] {
  if (prev === null) {
    return next.map((chunk) => ({
      id: chunk.id,
      index: chunk.index,
      startSec: chunk.startSec,
      endSec: chunk.endSec,
      hash: chunk.hash,
      status: "pending",
    }));
  }

  const prevReadyByHash = new Map<string, RenderChunk>();
  const prevById = new Map<string, RenderChunk>();

  for (const chunk of prev.chunks) {
    prevById.set(chunk.id, chunk);
    if (chunk.status === "ready" && !prevReadyByHash.has(chunk.hash)) {
      prevReadyByHash.set(chunk.hash, chunk);
    }
  }

  return next.map((chunk) => {
    const readyMatch = prevReadyByHash.get(chunk.hash);
    if (readyMatch !== undefined) {
      return {
        ...chunk,
        status: "ready",
        ...(readyMatch.outputPath !== undefined ? { outputPath: readyMatch.outputPath } : {}),
      };
    }

    const prevSlot = prevById.get(chunk.id);
    if (prevSlot !== undefined) {
      if (prevSlot.hash !== chunk.hash) {
        return {
          ...chunk,
          status: "stale",
          ...(prevSlot.outputPath !== undefined ? { outputPath: prevSlot.outputPath } : {}),
        };
      }
      return {
        ...chunk,
        status: prevSlot.status,
        ...(prevSlot.outputPath !== undefined ? { outputPath: prevSlot.outputPath } : {}),
      };
    }

    return {
      id: chunk.id,
      index: chunk.index,
      startSec: chunk.startSec,
      endSec: chunk.endSec,
      hash: chunk.hash,
      status: "pending",
    };
  });
}

export function prioritizeChunksForPlayhead(
  chunks: readonly RenderChunk[],
  playheadSec: number,
): RenderChunk[] {
  const nonReady = chunks
    .filter((chunk) => chunk.status !== "ready")
    .sort((a, b) => a.startSec - b.startSec || a.index - b.index);

  const clampedPlayhead = Number.isFinite(playheadSec) ? Math.max(0, playheadSec) : 0;

  const containing: RenderChunk[] = [];
  const after: RenderChunk[] = [];
  const before: RenderChunk[] = [];

  for (const chunk of nonReady) {
    if (chunk.startSec <= clampedPlayhead && clampedPlayhead < chunk.endSec) {
      containing.push(chunk);
    } else if (chunk.startSec >= clampedPlayhead) {
      after.push(chunk);
    } else {
      before.push(chunk);
    }
  }

  return [...containing, ...after, ...before];
}

export function formatConcatList(chunkPaths: readonly string[]): string {
  return (
    chunkPaths
      .map((filePath) => {
        const abs = resolve(filePath);
        const escaped = abs.replaceAll("'", "'\\''");
        return `file '${escaped}'`;
      })
      .join("\n") + "\n"
  );
}

export async function stitchChunksWithFfmpeg(
  ffmpegPath: string,
  chunkPaths: readonly string[],
  outPath: string,
  workDir: string,
): Promise<void> {
  if (chunkPaths.length === 0) {
    throw new Error("stitchChunksWithFfmpeg requires at least one chunk path");
  }

  await mkdir(workDir, { recursive: true });
  await mkdir(dirname(outPath), { recursive: true });

  const listPath = join(workDir, "concat-list.txt");
  await writeFile(listPath, formatConcatList(chunkPaths), "utf8");

  await run(ffmpegPath, [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outPath,
  ]);
}

export async function loadChunkManifest(workDir: string): Promise<ChunkManifest | null> {
  const manifestPath = join(workDir, CHUNK_MANIFEST_FILENAME);
  let raw: string;
  try {
    raw = await readFile(manifestPath, "utf8");
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") {
      return null;
    }
    throw err;
  }
  const parsed: unknown = JSON.parse(raw);
  return ChunkManifestSchema.parse(parsed);
}

export async function saveChunkManifest(
  workDir: string,
  manifest: ChunkManifest,
): Promise<void> {
  const validated = ChunkManifestSchema.parse(manifest);
  await mkdir(workDir, { recursive: true });
  const manifestPath = join(workDir, CHUNK_MANIFEST_FILENAME);
  const tmpPath = `${manifestPath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  await rename(tmpPath, manifestPath);
}
