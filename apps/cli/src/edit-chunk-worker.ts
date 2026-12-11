import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  OverrideDocSchema,
  diffChunkManifest,
  loadChunkManifest,
  planRenderChunks,
  prioritizeChunksForPlayhead,
  run,
  saveChunkManifest,
  stitchChunksWithFfmpeg,
  type ChunkManifest,
  type RenderChunk,
  type Transcript,
} from "@ossclip/core";
import { renderProductionFfmpeg } from "@ossclip/renderer";
import { applyOverridesToChunkProps, type ChunkRawProps } from "./edit-chunk-props";

export { applyOverridesToChunkProps };

export interface ChunkWorkerSnapshot {
  manifest: ChunkManifest | null;
  running: boolean;
  playheadSec: number;
  readyCount: number;
  totalCount: number;
  activeChunkId: string | null;
  lastError: string | null;
  stitchedOutPath: string | null;
}

export type ChunkRenderFn = (args: {
  chunk: RenderChunk;
  sourceVideoPath: string;
  outPath: string;
  ffmpegPath: string;
}) => Promise<void>;

export const defaultRenderChunkWithFfmpeg: ChunkRenderFn = async ({
  chunk,
  sourceVideoPath,
  outPath,
  ffmpegPath,
}) => {
  await mkdir(dirname(outPath), { recursive: true });
  const dur = Math.max(0.05, chunk.endSec - chunk.startSec);
  await run(ffmpegPath, [
    "-y",
    "-ss",
    String(chunk.startSec),
    "-i",
    sourceVideoPath,
    "-t",
    String(dur),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
    outPath,
  ]);
};

async function readOptionalTranscript(workdir: string): Promise<Transcript | null> {
  const transcriptPath = join(workdir, "transcript.json");
  if (!existsSync(transcriptPath)) return null;
  try {
    return JSON.parse(await readFile(transcriptPath, "utf8")) as Transcript;
  } catch {
    return null;
  }
}

export function createProductionChunkRenderer(workdir: string): ChunkRenderFn {
  return async ({ chunk, sourceVideoPath, outPath, ffmpegPath }) => {
    const propsPath = join(workdir, "render-props.json");
    if (!existsSync(propsPath)) {
      await defaultRenderChunkWithFfmpeg({ chunk, sourceVideoPath, outPath, ffmpegPath });
      return;
    }
    const rawProps = JSON.parse(await readFile(propsPath, "utf8")) as ChunkRawProps;
    const overridesPath = join(workdir, "overrides.json");
    let effectiveProps = rawProps;
    if (existsSync(overridesPath)) {
      const parsed = OverrideDocSchema.safeParse(JSON.parse(await readFile(overridesPath, "utf8")));
      if (parsed.success) {
        const transcript = await readOptionalTranscript(workdir);
        effectiveProps = applyOverridesToChunkProps(rawProps, parsed.data, { workdir, transcript });
      }
    }
    await mkdir(dirname(outPath), { recursive: true });
    await renderProductionFfmpeg(effectiveProps, {
      publicDir: workdir,
      outPath,
      ffmpegPath,
      chunkWindow: { startSec: chunk.startSec, endSec: chunk.endSec },
    });
  };
}

function clampPlayhead(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function nextRevisionHash(prevHash: string): string {
  return createHash("sha256").update(`${prevHash}:${randomUUID()}`).digest("hex");
}

function normalizeLoadedChunks(chunks: RenderChunk[]): RenderChunk[] {
  return chunks.map((chunk) =>
    chunk.status === "rendering" ? { ...chunk, status: "pending" } : chunk,
  );
}

function collectReadyPaths(chunks: readonly RenderChunk[]): string[] {
  const ordered = [...chunks].sort((a, b) => a.index - b.index);
  const paths: string[] = [];
  let notReadyCount = 0;

  for (const chunk of ordered) {
    if (chunk.status === "ready" && chunk.outputPath !== undefined) {
      paths.push(chunk.outputPath);
    } else {
      notReadyCount += 1;
    }
  }

  if (notReadyCount > 0) {
    throw new Error(`cannot stitch: ${notReadyCount} chunk(s) not ready`);
  }
  return paths;
}

export class ChunkRenderWorker {
  private readonly workdir: string;
  private readonly ffmpegPath: string;
  private readonly sourceVideoPath: string;
  private durationSec: number;
  private readonly renderChunk: ChunkRenderFn;
  private readonly getHashExtra?: () => Promise<unknown> | unknown;

  private manifest: ChunkManifest | null = null;
  private lastHashExtraKey: string | undefined = undefined;
  private running = false;
  private playheadSec = 0;
  private activeChunkId: string | null = null;
  private lastError: string | null = null;
  private stitchedOutPath: string | null = null;
  private loopPromise: Promise<void> | null = null;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(opts: {
    workdir: string;
    ffmpegPath: string;
    sourceVideoPath: string;
    durationSec: number;
    renderChunk?: ChunkRenderFn;
    getHashExtra?: () => Promise<unknown> | unknown;
  }) {
    this.workdir = opts.workdir;
    this.ffmpegPath = opts.ffmpegPath;
    this.sourceVideoPath = opts.sourceVideoPath;
    this.durationSec = opts.durationSec;
    this.renderChunk = opts.renderChunk ?? defaultRenderChunkWithFfmpeg;
    this.getHashExtra = opts.getHashExtra;
  }

  async ensureManifest(): Promise<ChunkManifest> {
    const hashExtra = this.getHashExtra ? await this.getHashExtra() : undefined;
    const hashExtraKey = hashExtra === undefined ? undefined : JSON.stringify(hashExtra);
    if (this.manifest !== null && hashExtraKey === this.lastHashExtraKey) {
      return this.manifest;
    }

    const existing = this.manifest ?? (await loadChunkManifest(this.workdir));
    if (existing?.playheadSec !== undefined && this.playheadSec === 0) {
      this.playheadSec = clampPlayhead(existing.playheadSec);
    }

    const planned = planRenderChunks({
      durationSec: this.durationSec,
      hashInputForRange: (startSec, endSec) => ({
        sourceVideoPath: this.sourceVideoPath,
        startSec,
        endSec,
        ...(hashExtra !== undefined ? { hashExtra } : {}),
      }),
    });

    const diffed = normalizeLoadedChunks(diffChunkManifest(existing, planned));
    const manifest: ChunkManifest = {
      version: 1,
      updatedAt: new Date().toISOString(),
      playheadSec: this.playheadSec,
      chunks: diffed,
    };

    this.manifest = manifest;
    this.lastHashExtraKey = hashExtraKey;
    await this.persistManifest();
    return manifest;
  }

  async start(): Promise<ChunkWorkerSnapshot> {
    await this.ensureManifest();
    this.lastError = null;
    if (!this.running) {
      this.running = true;
      if (this.loopPromise === null) {
        this.loopPromise = this.pumpNext();
      }
    }
    return this.snapshot();
  }

  stop(): void {
    this.running = false;
  }

  async setPlayhead(playheadSec: number): Promise<ChunkWorkerSnapshot> {
    const manifest = await this.ensureManifest();
    this.playheadSec = clampPlayhead(playheadSec);
    manifest.playheadSec = this.playheadSec;
    manifest.updatedAt = new Date().toISOString();
    await this.persistManifest();
    return this.snapshot();
  }

  async invalidateChunk(chunkId: string): Promise<ChunkWorkerSnapshot> {
    const manifest = await this.ensureManifest();
    const index = manifest.chunks.findIndex((c) => c.id === chunkId);
    if (index === -1) return this.snapshot();

    const target = manifest.chunks[index];
    if (target === undefined) return this.snapshot();

    manifest.chunks[index] = {
      id: target.id,
      index: target.index,
      startSec: target.startSec,
      endSec: target.endSec,
      hash: nextRevisionHash(target.hash),
      status: "stale",
    };
    manifest.updatedAt = new Date().toISOString();
    this.stitchedOutPath = null;
    await this.persistManifest();
    return this.snapshot();
  }

  async invalidateChunksForRanges(
    ranges: readonly { startSec: number; endSec?: number }[],
  ): Promise<ChunkWorkerSnapshot> {
    const manifest = await this.ensureManifest();
    let changed = false;
    for (let i = 0; i < manifest.chunks.length; i++) {
      const target = manifest.chunks[i];
      if (target === undefined) continue;
      const overlaps = ranges.some((r) => {
        const rEnd = r.endSec ?? r.startSec + 0.1;
        return target.endSec >= r.startSec && target.startSec <= rEnd;
      });
      if (!overlaps) continue;
      manifest.chunks[i] = {
        id: target.id,
        index: target.index,
        startSec: target.startSec,
        endSec: target.endSec,
        hash: nextRevisionHash(target.hash),
        status: "stale",
      };
      changed = true;
    }
    if (changed) {
      manifest.updatedAt = new Date().toISOString();
      this.stitchedOutPath = null;
      await this.persistManifest();
    }
    return this.snapshot();
  }

  async invalidateAllChunks(): Promise<ChunkWorkerSnapshot> {
    const manifest = await this.ensureManifest();
    manifest.chunks = manifest.chunks.map((target) => ({
      id: target.id,
      index: target.index,
      startSec: target.startSec,
      endSec: target.endSec,
      hash: nextRevisionHash(target.hash),
      status: "stale",
    }));
    manifest.updatedAt = new Date().toISOString();
    this.stitchedOutPath = null;
    await this.persistManifest();
    return this.snapshot();
  }

  getFfmpegPath(): string {
    return this.ffmpegPath;
  }

  updateDuration(durationSec: number): void {
    if (durationSec > 0 && Math.abs(durationSec - this.durationSec) > 1e-6) {
      this.durationSec = durationSec;
      this.lastHashExtraKey = undefined;
    }
  }

  setStitchedOutPath(outPath: string): void {
    this.stitchedOutPath = outPath;
  }

  async ensureAllReady(): Promise<ChunkWorkerSnapshot> {
    const manifest = await this.ensureManifest();
    const allReady =
      manifest.chunks.length > 0 &&
      manifest.chunks.every((c) => c.status === "ready" && c.outputPath !== undefined);
    if (!allReady) {
      await this.start();
      if (this.loopPromise !== null) {
        await this.loopPromise;
      }
      if (this.lastError !== null) {
        throw new Error(this.lastError);
      }
    }
    return this.snapshot();
  }

  async stitchAll(outPath: string): Promise<string> {
    const manifest = await this.ensureManifest();
    if (manifest.chunks.length === 0) {
      throw new Error("cannot stitch: no chunks planned");
    }
    const chunkPaths = collectReadyPaths(manifest.chunks);
    await stitchChunksWithFfmpeg(
      this.ffmpegPath,
      chunkPaths,
      outPath,
      join(this.workdir, "chunks"),
    );
    this.stitchedOutPath = outPath;
    return outPath;
  }

  snapshot(): ChunkWorkerSnapshot {
    const chunks = this.manifest?.chunks ?? [];
    let readyCount = 0;
    for (const chunk of chunks) {
      if (chunk.status === "ready") readyCount += 1;
    }
    return {
      manifest:
        this.manifest !== null
          ? {
              ...this.manifest,
              chunks: this.manifest.chunks.map((c) => ({ ...c })),
            }
          : null,
      running: this.running,
      playheadSec: this.playheadSec,
      readyCount,
      totalCount: chunks.length,
      activeChunkId: this.activeChunkId,
      lastError: this.lastError,
      stitchedOutPath: this.stitchedOutPath,
    };
  }

  private persistManifest(): Promise<void> {
    if (this.manifest === null) return Promise.resolve();
    const copy: ChunkManifest = {
      ...this.manifest,
      chunks: this.manifest.chunks.map((c) => ({ ...c })),
    };
    this.persistChain = this.persistChain
      .catch(() => undefined)
      .then(() => saveChunkManifest(this.workdir, copy));
    return this.persistChain;
  }

  private pickNextChunk(): RenderChunk | null {
    if (this.manifest === null) return null;
    const queue = prioritizeChunksForPlayhead(this.manifest.chunks, this.playheadSec);
    return queue[0] ?? null;
  }

  private pumpNext(): Promise<void> {
    if (!this.running || this.manifest === null) {
      this.loopPromise = null;
      return Promise.resolve();
    }
    const next = this.pickNextChunk();
    if (next === null) {
      this.running = false;
      this.activeChunkId = null;
      this.loopPromise = null;
      return Promise.resolve();
    }
    return this.renderSingleChunk(next).then(() => this.pumpNext());
  }

  private async renderSingleChunk(chunk: RenderChunk): Promise<void> {
    const expectedHash = chunk.hash;
    const outPath = join(
      this.workdir,
      "chunks",
      `${chunk.id}-${expectedHash.slice(0, 12)}.mp4`,
    );

    this.markChunkStatus(chunk.id, expectedHash, "rendering");
    this.activeChunkId = chunk.id;
    await this.persistManifest();

    try {
      await this.renderChunk({
        chunk: { ...chunk },
        sourceVideoPath: this.sourceVideoPath,
        outPath,
        ffmpegPath: this.ffmpegPath,
      });
      await this.finalizeRenderedChunk(chunk.id, expectedHash, outPath);
    } catch (err) {
      this.activeChunkId = null;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.running = false;
      this.markChunkStatus(chunk.id, expectedHash, "stale");
      await this.persistManifest();
    }
  }

  private async finalizeRenderedChunk(
    chunkId: string,
    expectedHash: string,
    outPath: string,
  ): Promise<void> {
    this.activeChunkId = null;
    if (!this.isChunkMatchingHash(chunkId, expectedHash)) {
      await rm(outPath, { force: true }).catch(() => undefined);
      return;
    }
    this.markChunkStatus(chunkId, expectedHash, "ready", outPath);
    await this.persistManifest();
  }

  private isChunkMatchingHash(chunkId: string, expectedHash: string): boolean {
    if (this.manifest === null) return false;
    const current = this.manifest.chunks.find((c) => c.id === chunkId);
    return current !== undefined && current.hash === expectedHash && current.status !== "stale";
  }

  private markChunkStatus(
    chunkId: string,
    expectedHash: string,
    status: RenderChunk["status"],
    outputPath?: string,
  ): void {
    if (this.manifest === null) return;
    const index = this.manifest.chunks.findIndex((c) => c.id === chunkId);
    if (index === -1) return;
    const current = this.manifest.chunks[index];
    if (current === undefined || current.hash !== expectedHash) return;

    this.manifest.chunks[index] = {
      id: current.id,
      index: current.index,
      startSec: current.startSec,
      endSec: current.endSec,
      hash: current.hash,
      status,
      ...(outputPath !== undefined ? { outputPath } : {}),
    };
    this.manifest.updatedAt = new Date().toISOString();
  }
}

async function hashFileOrMissing(filePath: string): Promise<string> {
  if (!existsSync(filePath)) return "missing";
  try {
    const content = await readFile(filePath);
    return createHash("sha256").update(content).digest("hex");
  } catch {
    return "unreadable";
  }
}

export async function readChunkHashExtra(workdir: string): Promise<{ props: string; overrides: string }> {
  const [props, overrides] = await Promise.all([
    hashFileOrMissing(join(workdir, "render-props.json")),
    hashFileOrMissing(join(workdir, "overrides.json")),
  ]);
  return { props, overrides };
}

export function resolveFastExportOutPath(args: {
  workdir: string;
  lastRenderOut: string | null;
  cmd: { cwd: string; args: readonly string[] } | null;
  recordedOut: string | null;
}): string {
  const baseOut = args.lastRenderOut ?? args.recordedOut;
  if (baseOut !== null) {
    const dir = dirname(baseOut);
    const name = basename(baseOut);
    const stem = name.endsWith(".fast-export.mp4")
      ? name.slice(0, -".fast-export.mp4".length)
      : name.endsWith(".ossclip.mp4")
        ? name.slice(0, -".ossclip.mp4".length)
        : name.replace(/\.[^.]+$/, "");
    return join(dir, `${stem || "video"}.fast-export.mp4`);
  }
  if (args.cmd !== null) {
    const inputArg = args.cmd.args.find((a) => !a.startsWith("-") && a !== "produce");
    const stem = inputArg ? basename(inputArg).replace(/\.[^.]+$/, "") : "video";
    return join(args.cmd.cwd, `${stem || "video"}.fast-export.mp4`);
  }
  return join(args.workdir, "stitched.mp4");
}
