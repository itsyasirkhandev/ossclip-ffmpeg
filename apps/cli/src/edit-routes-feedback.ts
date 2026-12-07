import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  FeedbackBoxSchema,
  FeedbackStatusSchema,
  addFeedbackComment,
  deleteFeedbackComment,
  loadChunkManifest,
  loadFeedbackFile,
  prioritizeChunksForPlayhead,
  renderAnnotatedFrame,
  resolveFeedbackComment,
  saveChunkManifest,
  updateFeedbackComment,
  type ChunkManifest,
  type FeedbackComment,
  type FeedbackStatus,
} from "@ossclip/core";
import { recordedOutPath } from "./cover";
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

type CreateFeedbackBody = z.infer<typeof CreateFeedbackBodySchema>;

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

  send(201, {
    ok: true,
    comment,
    ...(snapshotError !== undefined ? { snapshotError } : {}),
  });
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

async function handleGetChunks(workdir: string, send: SendFn): Promise<void> {
  const manifest: ChunkManifest = (await loadChunkManifest(workdir)) ?? {
    version: 1,
    updatedAt: new Date().toISOString(),
    chunks: [],
  };
  send(200, manifest);
}

async function handlePostChunksPriority(
  workdir: string,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await parseJsonRequestBody(req, send, ChunkPriorityBodySchema);
  if (data === null) return;

  const existing = await loadChunkManifest(workdir);
  const updated: ChunkManifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    playheadSec: data.playheadSec,
    chunks: existing?.chunks ?? [],
  };
  await saveChunkManifest(workdir, updated);

  const queue = prioritizeChunksForPlayhead(updated.chunks, data.playheadSec);
  send(200, {
    ok: true,
    playheadSec: data.playheadSec,
    prioritizedChunkIds: queue.map((c) => c.id),
    queue,
  });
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
  ["POST /api/feedback", (ctx, workdir, req, _url, send) => handlePostFeedback(ctx, workdir, req, send)],
  ["GET /api/chunks", (_ctx, workdir, _req, _url, send) => handleGetChunks(workdir, send)],
  ["POST /api/chunks/priority", (_ctx, workdir, req, _url, send) => handlePostChunksPriority(workdir, req, send)],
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
    };

export type FeedbackCommandResult =
  | { ok: true; action: "list"; comments: FeedbackComment[] }
  | { ok: true; action: "resolve"; comment: FeedbackComment }
  | { ok: false; action: "resolve"; error: string };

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
  return runFeedbackResolveCommand(dir, opts, write);
}
