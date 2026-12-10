import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  FeedbackBoxSchema,
  FeedbackStatusSchema,
  OverrideDocSchema,
  addFeedbackComment,
  applyFeedbackWithProvider,
  createTieredProvider,
  defaultProviderName,
  deleteFeedbackComment,
  emptyOverrideDoc,
  loadChunkManifest,
  loadFeedbackFile,
  renderAnnotatedFrame,
  resolveFeedbackComment,
  saveChunkManifest,
  saveFeedbackFile,
  updateFeedbackComment,
  type ChunkManifest,
  type FeedbackComment,
  type FeedbackRenderPropsContext,
  type FeedbackStatus,
  type LlmProvider,
} from "@ossclip/core";
import { recordedOutPath } from "./cover";
import {
  ChunkRenderWorker,
  createProductionChunkRenderer,
  type ChunkWorkerSnapshot,
} from "./edit-chunk-worker";
import { binOnPath } from "./llm-detect";
import { type EditContext } from "./edit-context";
import { isInside, readJsonBody, zodMessage, type SendFn } from "./edit-http";

const FEEDBACK_BODY_MAX_BYTES = 1024 * 1024;

const CreateFeedbackBodySchema = z.object({
  chunkId: z.string().trim().min(1),
  timestampSec: z.number().nonnegative(),
  endTimestampSec: z.number().nonnegative().optional(),
  frame: z.number().int().nonnegative().optional(),
  box: FeedbackBoxSchema,
  note: z.string().trim().min(1),
  videoPath: z.string().trim().min(1).optional(),
});

const UpdateFeedbackBodySchema = z
  .object({
    status: FeedbackStatusSchema.optional(),
    note: z.string().trim().min(1).optional(),
  })
  .refine((v) => v.status !== undefined || v.note !== undefined, {
    message: "at least one of status or note must be provided",
  });

const ChunkPriorityBodySchema = z.object({
  playheadSec: z.number().nonnegative(),
});

const ChunkInvalidateBodySchema = z.object({
  chunkId: z.string().trim().min(1),
});

const RenderPropsChunkInfoSchema = z.object({
  videoFileName: z.string().min(1).optional(),
  outputDurationSec: z.number().positive().optional(),
  durationSec: z.number().positive().optional(),
  spans: z
    .array(
      z.object({
        outputEnd: z.number().nonnegative().optional(),
        end: z.number().nonnegative().optional(),
      }),
    )
    .optional(),
  sceneCues: z.array(z.object({ endSec: z.number().nonnegative().optional() })).optional(),
});

type CreateFeedbackBody = z.infer<typeof CreateFeedbackBodySchema>;
type RenderPropsChunkInfo = z.infer<typeof RenderPropsChunkInfoSchema>;

const chunkWorkers = new Map<string, ChunkRenderWorker>();

function createJsonSender(res: ServerResponse): SendFn {
  return (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
}

function requireWorkdir(ctx: EditContext, send: SendFn): string | null {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return null;
  }
  return ctx.workdir;
}

async function parseJsonRequestBody<T>(
  req: IncomingMessage,
  send: SendFn,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const rawBody = await readJsonBody(req, FEEDBACK_BODY_MAX_BYTES);
  if (!rawBody.ok) {
    send(400, { error: rawBody.error });
    return null;
  }
  const parsed = schema.safeParse(rawBody.value);
  if (!parsed.success) {
    send(400, { error: zodMessage(parsed.error) });
    return null;
  }
  return parsed.data;
}

function resolveFfmpegBin(ctx: EditContext): string {
  try {
    return ctx.publishTools().ffmpegPath;
  } catch {
    const cfgPath = ctx.opts.loadCfg?.().ffmpegPath;
    return typeof cfgPath === "string" && cfgPath.trim().length > 0 ? cfgPath : "ffmpeg";
  }
}

function resolveRequestedVideo(workdir: string, requestedVideoPath?: string): string | null {
  if (requestedVideoPath === undefined) return null;
  const candidate = resolve(workdir, requestedVideoPath);
  return isInside(workdir, candidate) && existsSync(candidate) ? candidate : null;
}

async function resolveRecordedVideo(ctx: EditContext): Promise<string | null> {
  const cmd = await ctx.readCommandRecord();
  const recorded = cmd === null ? null : recordedOutPath(cmd);
  return recorded !== null && existsSync(recorded) ? recorded : null;
}

async function resolveVideoForSnapshot(
  ctx: EditContext,
  workdir: string,
  requestedVideoPath?: string,
): Promise<string | null> {
  const requested = resolveRequestedVideo(workdir, requestedVideoPath);
  if (requested !== null) return requested;
  if (ctx.lastRenderOut !== null && existsSync(ctx.lastRenderOut)) return ctx.lastRenderOut;
  return (await resolveRecordedVideo(ctx)) ?? ctx.newestWorkdirFile((name) => name.endsWith(".mp4"));
}

async function readRenderPropsInfo(workdir: string): Promise<RenderPropsChunkInfo | null> {
  const propsFile = join(workdir, "render-props.json");
  if (!existsSync(propsFile)) return null;
  try {
    const parsed = RenderPropsChunkInfoSchema.safeParse(
      JSON.parse(await readFile(propsFile, "utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function maxSpanEnd(spans: RenderPropsChunkInfo["spans"]): number {
  if (spans === undefined) return 0;
  return spans.reduce((max, s) => Math.max(max, s.outputEnd ?? s.end ?? 0), 0);
}

function maxCueEnd(cues: RenderPropsChunkInfo["sceneCues"]): number {
  if (cues === undefined) return 0;
  return cues.reduce((max, c) => Math.max(max, c.endSec ?? 0), 0);
}

async function resolveDurationSec(workdir: string, info: RenderPropsChunkInfo): Promise<number> {
  if (info.outputDurationSec !== undefined) return info.outputDurationSec;
  if (info.durationSec !== undefined) return info.durationSec;

  const fromProps = Math.max(maxSpanEnd(info.spans), maxCueEnd(info.sceneCues));
  if (fromProps > 0) return fromProps;

  const existing = await loadChunkManifest(workdir);
  if (existing === null) return 0;
  return existing.chunks.reduce((max, c) => Math.max(max, c.endSec), 0);
}

async function resolveChunkWorker(
  ctx: EditContext,
  workdir: string,
): Promise<ChunkRenderWorker | null> {
  const key = resolve(workdir);
  const cached = chunkWorkers.get(key);
  if (cached !== undefined) return cached;

  const propsInfo = await readRenderPropsInfo(key);
  if (propsInfo === null) return null;

  const sourceVideoPath = await resolveVideoForSnapshot(ctx, key, propsInfo.videoFileName);
  if (sourceVideoPath === null) return null;

  const durationSec = await resolveDurationSec(key, propsInfo);
  const worker = new ChunkRenderWorker({
    workdir: key,
    ffmpegPath: resolveFfmpegBin(ctx),
    sourceVideoPath,
    durationSec,
    renderChunk: createProductionChunkRenderer(key),
  });
  chunkWorkers.set(key, worker);
  return worker;
}

function snapshotFromManifest(manifest: ChunkManifest | null): ChunkWorkerSnapshot {
  const chunks = manifest?.chunks ?? [];
  return {
    manifest,
    running: false,
    playheadSec: manifest?.playheadSec ?? 0,
    readyCount: chunks.filter((c) => c.status === "ready").length,
    totalCount: chunks.length,
    activeChunkId: null,
    lastError: null,
    stitchedOutPath: null,
  };
}

async function requireChunkWorker(
  ctx: EditContext,
  workdir: string,
  send: SendFn,
): Promise<ChunkRenderWorker | null> {
  const worker = await resolveChunkWorker(ctx, workdir);
  if (worker === null) {
    send(409, { error: "chunk worker unavailable: missing render-props.json or video source" });
    return null;
  }
  return worker;
}

async function captureFeedbackSnapshot(
  ctx: EditContext,
  workdir: string,
  id: string,
  data: CreateFeedbackBody,
): Promise<{ snapshotPath?: string; snapshotError?: string }> {
  const videoPath = await resolveVideoForSnapshot(ctx, workdir, data.videoPath);
  if (videoPath === null) return {};
  const outPngPath = join(workdir, "feedback", `${id}.png`);
  try {
    const snapshotPath = await renderAnnotatedFrame(
      resolveFfmpegBin(ctx),
      videoPath,
      data.timestampSec,
      data.box,
      outPngPath,
    );
    return { snapshotPath };
  } catch (err) {
    return { snapshotError: err instanceof Error ? err.message : String(err) };
  }
}

async function handleGetFeedback(workdir: string, url: URL, send: SendFn): Promise<void> {
  const doc = await loadFeedbackFile(workdir);
  const statusParam = url.searchParams.get("status");
  if (statusParam === null) return send(200, doc);

  const parsedStatus = FeedbackStatusSchema.safeParse(statusParam);
  if (!parsedStatus.success) {
    return send(400, { error: `invalid status filter: ${statusParam}` });
  }
  send(200, {
    version: doc.version,
    comments: doc.comments.filter((c) => c.status === parsedStatus.data),
  });
}

async function handlePostFeedback(
  ctx: EditContext,
  workdir: string,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await parseJsonRequestBody(req, send, CreateFeedbackBodySchema);
  if (data === null) return;

  const id = `fb_${randomUUID().slice(0, 8)}`;
  const { snapshotPath, snapshotError } = await captureFeedbackSnapshot(ctx, workdir, id, data);

  const comment = await addFeedbackComment(workdir, {
    id,
    chunkId: data.chunkId,
    timestampSec: data.timestampSec,
    ...(data.endTimestampSec !== undefined ? { endTimestampSec: data.endTimestampSec } : {}),
    frame: data.frame ?? Math.round(data.timestampSec * 30),
    box: data.box,
    note: data.note,
    ...(snapshotPath !== undefined ? { snapshotPath } : {}),
  });

  const existingWorker = chunkWorkers.get(resolve(workdir));
  if (existingWorker !== undefined) {
    await existingWorker.invalidateChunk(data.chunkId);
  }

  send(201, {
    ok: true,
    comment,
    ...(snapshotError !== undefined ? { snapshotError } : {}),
  });
}


async function loadApplyContext(workdir: string): Promise<{
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: ReturnType<typeof emptyOverrideDoc>;
}> {
  let renderProps: FeedbackRenderPropsContext = {};
  const propsPath = join(workdir, "render-props.json");
  if (existsSync(propsPath)) {
    try {
      renderProps = JSON.parse(await readFile(propsPath, "utf8")) as FeedbackRenderPropsContext;
    } catch {
      // ignore malformed render-props.json
    }
  }
  let overrideDoc = emptyOverrideDoc();
  const overridesPath = join(workdir, "overrides.json");
  if (existsSync(overridesPath)) {
    const parsed = OverrideDocSchema.safeParse(JSON.parse(await readFile(overridesPath, "utf8")));
    if (parsed.success) overrideDoc = parsed.data;
  }
  return { renderProps, overrideDoc };
}

async function applyOpenFeedback(
  workdir: string,
  opts: { provider?: LlmProvider } = {},
): Promise<{
  ok: true;
  appliedCount: number;
  resolvedIds: string[];
  summary: string;
  provider: string;
}> {
  const dir = resolve(workdir);
  const doc = await loadFeedbackFile(dir);
  const openComments = doc.comments.filter((c) => c.status === "open");
  if (openComments.length === 0) {
    return { ok: true, appliedCount: 0, resolvedIds: [], summary: "No open feedback notes.", provider: "none" };
  }

  const { renderProps, overrideDoc } = await loadApplyContext(dir);
  const provider =
    opts.provider ?? createTieredProvider(defaultProviderName(process.env, (bin) => binOnPath(bin)));

  const { plan, updatedDoc, resolvedIds } = await applyFeedbackWithProvider({
    provider,
    comments: openComments,
    workdir: dir,
    renderProps,
    overrideDoc,
  });

  await writeFile(join(dir, "overrides.json"), `${JSON.stringify(updatedDoc, null, 2)}\n`, "utf8");
  const resolvedSet = new Set(resolvedIds);
  if (resolvedSet.size > 0) {
    await saveFeedbackFile(dir, {
      version: 1,
      comments: doc.comments.map((c) =>
        resolvedSet.has(c.id) ? { ...c, status: "resolved" as const } : c,
      ),
    });
  }

  const existingWorker = chunkWorkers.get(dir);
  if (existingWorker !== undefined) {
    if (plan.captionTheme !== undefined || plan.themePatch !== undefined) {
      await existingWorker.invalidateAllChunks();
    } else {
      const ranges = [
        ...openComments
          .filter((c) => resolvedSet.has(c.id))
          .map((c) => ({ startSec: c.timestampSec, endSec: c.endTimestampSec })),
        ...plan.zoomRegionsToAdd.map((z) => ({ startSec: z.startSec, endSec: z.endSec })),
      ];
      await existingWorker.invalidateChunksForRanges(ranges);
    }
  }

  return {
    ok: true,
    appliedCount: resolvedIds.length,
    resolvedIds,
    summary: plan.summary,
    provider: provider.name,
  };
}

async function handlePostFeedbackApply(workdir: string, send: SendFn): Promise<void> {
  try {
    const result = await applyOpenFeedback(workdir);
    send(200, result);
  } catch (err) {
    send(500, { error: err instanceof Error ? err.message : String(err) });
  }
}

async function handlePatchFeedback(
  workdir: string,
  id: string,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await parseJsonRequestBody(req, send, UpdateFeedbackBodySchema);
  if (data === null) return;

  const updated = await updateFeedbackComment(workdir, id, data);
  if (updated === null) return send(404, { error: `feedback comment not found: ${id}` });
  send(200, { ok: true, comment: updated });
}

async function handleDeleteFeedback(workdir: string, id: string, send: SendFn): Promise<void> {
  const removed = await deleteFeedbackComment(workdir, id);
  if (!removed) return send(404, { error: `feedback comment not found: ${id}` });
  send(200, { ok: true, id });
}

async function handleGetChunks(ctx: EditContext, workdir: string, send: SendFn): Promise<void> {
  const worker = await resolveChunkWorker(ctx, workdir);
  if (worker !== null) {
    await worker.ensureManifest();
    return send(200, worker.snapshot());
  }
  const manifest = await loadChunkManifest(workdir);
  send(200, snapshotFromManifest(manifest));
}

async function handlePostChunksStart(
  ctx: EditContext,
  workdir: string,
  send: SendFn,
): Promise<void> {
  const worker = await requireChunkWorker(ctx, workdir, send);
  if (worker === null) return;
  send(200, await worker.start());
}

async function handlePostChunksStop(
  ctx: EditContext,
  workdir: string,
  send: SendFn,
): Promise<void> {
  const worker = await requireChunkWorker(ctx, workdir, send);
  if (worker === null) return;
  worker.stop();
  send(200, worker.snapshot());
}

async function handlePostChunksPriority(
  ctx: EditContext,
  workdir: string,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await parseJsonRequestBody(req, send, ChunkPriorityBodySchema);
  if (data === null) return;

  const worker = await resolveChunkWorker(ctx, workdir);
  if (worker !== null) {
    return send(200, await worker.setPlayhead(data.playheadSec));
  }

  const existing = await loadChunkManifest(workdir);
  const updated: ChunkManifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    playheadSec: data.playheadSec,
    chunks: existing?.chunks ?? [],
  };
  await saveChunkManifest(workdir, updated);
  send(200, snapshotFromManifest(updated));
}

async function handlePostChunksInvalidate(
  ctx: EditContext,
  workdir: string,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await parseJsonRequestBody(req, send, ChunkInvalidateBodySchema);
  if (data === null) return;

  const worker = await requireChunkWorker(ctx, workdir, send);
  if (worker === null) return;
  send(200, await worker.invalidateChunk(data.chunkId));
}

async function handlePostChunksStitch(
  ctx: EditContext,
  workdir: string,
  send: SendFn,
): Promise<void> {
  const worker = await requireChunkWorker(ctx, workdir, send);
  if (worker === null) return;

  try {
    const outPath = await worker.stitchAll(join(workdir, "stitched.mp4"));
    send(200, { outPath, snapshot: worker.snapshot() });
  } catch (err) {
    send(409, {
      error: err instanceof Error ? err.message : String(err),
      snapshot: worker.snapshot(),
    });
  }
}

type ExactRouteHandler = (
  ctx: EditContext,
  workdir: string,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
) => Promise<void>;

const EXACT_ROUTES = new Map<string, ExactRouteHandler>([
  ["GET /api/feedback", (_ctx, workdir, _req, url, send) => handleGetFeedback(workdir, url, send)],
  [
    "POST /api/feedback",
    (ctx, workdir, req, _url, send) => handlePostFeedback(ctx, workdir, req, send),
  ],
  [
    "POST /api/feedback/apply",
    (_ctx, workdir, _req, _url, send) => handlePostFeedbackApply(workdir, send),
  ],
  ["GET /api/chunks", (ctx, workdir, _req, _url, send) => handleGetChunks(ctx, workdir, send)],
  [
    "POST /api/chunks/start",
    (ctx, workdir, _req, _url, send) => handlePostChunksStart(ctx, workdir, send),
  ],
  [
    "POST /api/chunks/stop",
    (ctx, workdir, _req, _url, send) => handlePostChunksStop(ctx, workdir, send),
  ],
  [
    "POST /api/chunks/priority",
    (ctx, workdir, req, _url, send) => handlePostChunksPriority(ctx, workdir, req, send),
  ],
  [
    "POST /api/chunks/invalidate",
    (ctx, workdir, req, _url, send) => handlePostChunksInvalidate(ctx, workdir, req, send),
  ],
  [
    "POST /api/chunks/stitch",
    (ctx, workdir, _req, _url, send) => handlePostChunksStitch(ctx, workdir, send),
  ],
]);

async function handleFeedbackItemRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  ctx: EditContext,
  send: SendFn,
): Promise<boolean> {
  const match = /^\/api\/feedback\/([^/]+)$/.exec(pathname);
  const rawId = match?.[1];
  if (rawId === undefined || (method !== "PATCH" && method !== "DELETE")) return false;

  const workdir = requireWorkdir(ctx, send);
  if (workdir === null) return true;

  const id = decodeURIComponent(rawId);
  if (method === "PATCH") {
    await handlePatchFeedback(workdir, id, req, send);
  } else {
    await handleDeleteFeedback(workdir, id, send);
  }
  return true;
}

export async function handleFeedbackAndChunkRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: EditContext,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const method = req.method ?? "GET";
  const send = createJsonSender(res);

  const exactHandler = EXACT_ROUTES.get(`${method} ${url.pathname}`);
  if (exactHandler !== undefined) {
    const workdir = requireWorkdir(ctx, send);
    if (workdir !== null) await exactHandler(ctx, workdir, req, url, send);
    return true;
  }
  return handleFeedbackItemRoute(method, url.pathname, req, ctx, send);
}

export type FeedbackCommandOptions =
  | {
      action: "list";
      json?: boolean;
      status?: FeedbackStatus;
      write?: (line: string) => void;
    }
  | {
      action: "resolve";
      id: string;
      json?: boolean;
      write?: (line: string) => void;
    }
  | {
      action: "apply";
      json?: boolean;
      provider?: LlmProvider;
      write?: (line: string) => void;
    };

export type FeedbackCommandResult =
  | { ok: true; action: "list"; comments: FeedbackComment[] }
  | { ok: true; action: "resolve"; comment: FeedbackComment }
  | { ok: false; action: "resolve"; error: string }
  | { ok: true; action: "apply"; appliedCount: number; resolvedIds: string[]; summary: string; provider: string };

function defaultWrite(line: string): void {
  process.stdout.write(`${line}\n`);
}

function formatCommentLine(comment: FeedbackComment): string {
  const timeRange =
    comment.endTimestampSec !== undefined
      ? `${comment.timestampSec.toFixed(2)}s-${comment.endTimestampSec.toFixed(2)}s`
      : `${comment.timestampSec.toFixed(2)}s`;
  const box = `box(${comment.box.x.toFixed(2)},${comment.box.y.toFixed(2)},${comment.box.w.toFixed(2)},${comment.box.h.toFixed(2)})`;
  return `[${comment.status}] ${comment.id} @ ${timeRange} f${comment.frame} ${comment.chunkId} ${box}: ${comment.note}`;
}

async function runFeedbackListCommand(
  dir: string,
  opts: Extract<FeedbackCommandOptions, { action: "list" }>,
  write: (line: string) => void,
): Promise<Extract<FeedbackCommandResult, { action: "list" }>> {
  const doc = await loadFeedbackFile(dir);
  const comments =
    opts.status !== undefined
      ? doc.comments.filter((c) => c.status === opts.status)
      : doc.comments;

  if (opts.json === true) {
    write(JSON.stringify(comments, null, 2));
  } else if (comments.length === 0) {
    write("No feedback comments.");
  } else {
    for (const comment of comments) {
      write(formatCommentLine(comment));
    }
  }
  return { ok: true, action: "list", comments };
}

async function runFeedbackResolveCommand(
  dir: string,
  opts: Extract<FeedbackCommandOptions, { action: "resolve" }>,
  write: (line: string) => void,
): Promise<Extract<FeedbackCommandResult, { action: "resolve" }>> {
  const resolved = await resolveFeedbackComment(dir, opts.id);
  if (resolved === null) {
    const error = `feedback comment not found: ${opts.id}`;
    write(opts.json === true ? JSON.stringify({ ok: false, error }) : error);
    return { ok: false, action: "resolve", error };
  }

  write(
    opts.json === true
      ? JSON.stringify({ ok: true, comment: resolved }, null, 2)
      : `Resolved ${resolved.id}: ${resolved.note}`,
  );
  return { ok: true, action: "resolve", comment: resolved };
}

export async function runFeedbackCommand(
  workdir: string,
  opts: FeedbackCommandOptions,
): Promise<FeedbackCommandResult> {
  const dir = resolve(workdir);
  const write = opts.write ?? defaultWrite;
  if (opts.action === "list") {
    return runFeedbackListCommand(dir, opts, write);
  }
  if (opts.action === "apply") {
    const result = await applyOpenFeedback(dir, { provider: opts.provider });
    write(
      opts.json === true
        ? JSON.stringify(result, null, 2)
        : `Applied ${result.appliedCount} note(s) via ${result.provider}: ${result.summary}`,
    );
    return { action: "apply", ...result };
  }
  return runFeedbackResolveCommand(dir, opts, write);
}
