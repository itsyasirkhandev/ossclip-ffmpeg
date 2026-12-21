import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { z } from "zod/v4";
import {
  PORTRAIT_MIME_TYPES,
  THUMBNAIL_APPROVED_BASENAME,
  ThumbnailConceptSchema,
  approvedOverlayText,
  buildThumbnailPrompt,
  generateThumbnailImage,
  portraitMimeType,
  thumbnailImageCacheName,
  type ThumbnailConcept,
} from "@clipyk/core";
import { SIDE_IMAGE_SUBDIR } from "./paths";
import { PORTRAIT_OVERRIDE_BASENAME, portraitExtensionForMime } from "./portrait-override";
import {
  atomicWriteBytes,
  atomicWriteJson,
  parseRequestJson,
  requireWorkdir,
  sendNoStoreImage,
  type SendFn,
} from "./edit-http";
import { type EditContext } from "./edit-context";

const PORTRAIT_MAX_BYTES = 15 * 1024 * 1024;
const FRAME_BACKGROUND_MAX_BYTES = 15 * 1024 * 1024;
const FRAME_BG_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

async function readFallbackThumbnailConcept(workdir: string): Promise<ThumbnailConcept | null> {
  const names = (await readdir(workdir)).filter(
    (n) =>
      n.startsWith("thumbnail-concept-") &&
      n.endsWith(".json") &&
      n !== THUMBNAIL_APPROVED_BASENAME,
  );
  const byNewest = names
    .map((n) => join(workdir, n))
    .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const cache of byNewest) {
    try {
      const parsed = ThumbnailConceptSchema.safeParse(JSON.parse(await readFile(cache, "utf8")));
      if (parsed.success) return parsed.data;
    } catch {
      // skip corrupt cache
    }
  }
  return null;
}

async function resolveCurrentThumbnailConcept(ctx: EditContext): Promise<{
  approvedSkip: boolean;
  concept: ThumbnailConcept | null;
}> {
  const approved = await ctx.readApprovedConcept();
  const approvedSkip = approved !== null && "skip" in approved;
  const approvedConcept = approved !== null && !("skip" in approved) ? approved : null;
  const concept = approvedConcept ?? (await readFallbackThumbnailConcept(ctx.workdir!));
  return { approvedSkip, concept };
}

async function handleGetThumbnail(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const [{ approvedSkip, concept }, image] = await Promise.all([
    resolveCurrentThumbnailConcept(ctx),
    ctx.currentThumbnailImage(),
  ]);
  const { state } = await ctx.computeThumbnailState({
    approvedSkip,
    hasConcept: concept !== null,
    hasImage: image !== null,
  });
  const portraitInfo =
    state.portraitPath && state.portraitSource
      ? { path: state.portraitPath, source: state.portraitSource }
      : undefined;
  send(200, {
    status: state.status,
    ...(state.reason !== undefined ? { reason: state.reason } : {}),
    concept,
    imageUrl:
      image !== null ? `/api/thumbnail/image?ts=${Math.round(statSync(image).mtimeMs)}` : null,
    model: state.model,
    portrait: ctx.portraitResponse(portraitInfo),
  });
}

async function handleGetThumbnailImage(
  ctx: EditContext,
  res: ServerResponse,
  send: SendFn,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const image = await ctx.currentThumbnailImage();
  if (image === null) {
    send(404, { error: "no thumbnail image" });
    return;
  }
  await sendNoStoreImage(res, image, "image/png");
}

async function handleGetPortraitImage(
  ctx: EditContext,
  res: ServerResponse,
  send: SendFn,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const resolved = await ctx.resolveServerPortrait();
  if (resolved === undefined || !existsSync(resolved.path)) {
    send(404, { error: "no portrait resolved for this project" });
    return;
  }
  await sendNoStoreImage(
    res,
    resolved.path,
    portraitMimeType(resolved.path) ?? "application/octet-stream",
  );
}

async function clearOtherPortraitOverrides(workdir: string, keepExt?: string): Promise<void> {
  for (const ext of Object.keys(PORTRAIT_MIME_TYPES)) {
    if (ext === keepExt) continue;
    const path = join(workdir, `${PORTRAIT_OVERRIDE_BASENAME}.${ext}`);
    if (existsSync(path)) await unlink(path);
  }
}

const PortraitBodySchema = z.object({ data: z.string().min(1), mimeType: z.string() });
const FrameBackgroundBodySchema = z.object({ name: z.string().min(1), data: z.string().min(1) });

async function readWorkdirRequestJson<T>(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
  schema: z.ZodType<T>,
  errorMessage: string,
): Promise<{ workdir: string; body: T } | null> {
  const workdir = requireWorkdir(ctx.workdir, send);
  if (!workdir) return null;
  const body = await parseRequestJson(req, send, schema, errorMessage);
  return body === null ? null : { workdir, body };
}

async function handlePostPortrait(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const input = await readWorkdirRequestJson(
    ctx,
    req,
    send,
    PortraitBodySchema,
    "expected { data: base64, mimeType }",
  );
  if (input === null) return;
  const { workdir, body } = input;
  const ext = portraitExtensionForMime(body.mimeType);
  if (ext === undefined) {
    const accepted = [...new Set(Object.values(PORTRAIT_MIME_TYPES))].join(", ");
    send(400, {
      error: `unsupported portrait mimeType "${body.mimeType}" — accepted: ${accepted}`,
    });
    return;
  }
  const bytes = Buffer.from(body.data, "base64");
  if (bytes.length === 0) {
    send(400, { error: "portrait data decoded to zero bytes" });
    return;
  }
  if (bytes.length > PORTRAIT_MAX_BYTES) {
    send(400, {
      error: `portrait too large (${(bytes.length / (1024 * 1024)).toFixed(1)}MB) — the override is capped at 15MB`,
    });
    return;
  }
  await clearOtherPortraitOverrides(workdir, ext);
  const dest = join(workdir, `${PORTRAIT_OVERRIDE_BASENAME}.${ext}`);
  await atomicWriteBytes(dest, bytes);
  send(200, { ok: true, portrait: ctx.portraitResponse({ path: dest, source: "override" }) });
}

async function handleDeletePortrait(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  await clearOtherPortraitOverrides(ctx.workdir);
  send(200, { ok: true, portrait: ctx.portraitResponse(await ctx.resolveServerPortrait()) });
}

function sanitizeBackgroundStem(name: string): string {
  return (
    name
      .replace(/\.[^.]*$/, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "background"
  );
}

async function handleFrameBackground(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const input = await readWorkdirRequestJson(
    ctx,
    req,
    send,
    FrameBackgroundBodySchema,
    "expected { name, data: <data URL> }",
  );
  if (input === null) return;
  const { workdir, body } = input;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(body.data);
  if (m === null) {
    send(400, { error: "expected a base64 data URL of image/jpeg, image/png or image/webp" });
    return;
  }
  const bytes = Buffer.from(m[2]!.replace(/\s+/g, ""), "base64");
  if (bytes.length === 0) {
    send(400, { error: "background image decoded to zero bytes" });
    return;
  }
  if (bytes.length > FRAME_BACKGROUND_MAX_BYTES) {
    send(400, {
      error: `background image too large (${(bytes.length / (1024 * 1024)).toFixed(1)}MB) — the cap is ${FRAME_BACKGROUND_MAX_BYTES / (1024 * 1024)}MB`,
    });
    return;
  }
  const ext = FRAME_BG_EXT[m[1]!] ?? "webp";
  const stem = sanitizeBackgroundStem(body.name);
  const dest = join(workdir, SIDE_IMAGE_SUBDIR, `background-${stem}.${ext}`);
  await mkdir(dirname(dest), { recursive: true });
  await atomicWriteBytes(dest, bytes);
  send(200, { file: `${SIDE_IMAGE_SUBDIR}/background-${stem}.${ext}` });
}

async function runThumbnailGenerate(
  ctx: EditContext,
  concept: ThumbnailConcept,
  model: string,
  apiKey: string,
  portraitPath: string,
  mimeType: string,
  send: SendFn,
): Promise<void> {
  const portraitBytes = await readFile(portraitPath);
  let bytes: Uint8Array;
  try {
    bytes = await (ctx.opts.generateThumbnail ?? generateThumbnailImage)({
      apiKey,
      model,
      prompt: buildThumbnailPrompt(concept, true),
      portrait: { data: portraitBytes.toString("base64"), mimeType },
    });
  } catch (err) {
    send(200, { ok: false, error: err instanceof Error ? err.message : String(err) });
    return;
  }
  const cache = join(
    ctx.workdir!,
    thumbnailImageCacheName(
      model,
      concept,
      createHash("sha256").update(portraitBytes).digest("hex"),
    ),
  );
  await writeFile(cache, bytes);
  const dest = await ctx.thumbnailDestPath();
  if (dest !== null) await copyFile(cache, dest);
  send(200, { ok: true, imageUrl: `/api/thumbnail/image?ts=${Date.now()}` });
}

async function handleRegenerateThumbnail(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  if (!requireWorkdir(ctx.workdir, send)) return;
  if (ctx.thumbnailBusy) {
    send(409, { error: "a thumbnail generation is already running" });
    return;
  }
  const body = await parseRequestJson(req, send, z.object({ concept: ThumbnailConceptSchema }));
  if (body === null) return;
  const concept: ThumbnailConcept = {
    ...body.concept,
    overlayText: approvedOverlayText(body.concept.overlayText),
  };
  const { state, key } = await ctx.computeThumbnailState({
    approvedSkip: false,
    hasConcept: true,
    hasImage: true,
  });
  if (state.status === "unavailable") {
    send(412, {
      error:
        `thumbnail unavailable (${state.reason}) — it needs a produce run with ` +
        "--youtube, a portrait photo and GEMINI_API_KEY in the environment",
    });
    return;
  }
  const portraitPath = state.portraitPath!;
  const mimeType = portraitMimeType(portraitPath);
  if (mimeType === undefined) {
    send(412, {
      error: `unsupported portrait format "${portraitPath}" — use png, jpg, jpeg or webp`,
    });
    return;
  }
  await atomicWriteJson(ctx.approvedConceptPath(), concept);
  ctx.thumbnailBusy = true;
  try {
    await runThumbnailGenerate(ctx, concept, state.model, key!, portraitPath, mimeType, send);
  } finally {
    ctx.thumbnailBusy = false;
  }
}

type ThumbnailHandler = (
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  send: SendFn,
) => Promise<void> | void;

const THUMBNAIL_ROUTES: Record<string, ThumbnailHandler> = {
  "GET /api/thumbnail": (ctx, _req, _res, send) => handleGetThumbnail(ctx, send),
  "GET /api/thumbnail/image": (ctx, _req, res, send) => handleGetThumbnailImage(ctx, res, send),
  "GET /api/thumbnail/portrait-image": (ctx, _req, res, send) =>
    handleGetPortraitImage(ctx, res, send),
  "POST /api/thumbnail/portrait": (ctx, req, _res, send) => handlePostPortrait(ctx, req, send),
  "DELETE /api/thumbnail/portrait": (ctx, _req, _res, send) => handleDeletePortrait(ctx, send),
  "POST /api/frame-background": (ctx, req, _res, send) => handleFrameBackground(ctx, req, send),
  "POST /api/thumbnail/regenerate": (ctx, req, _res, send) =>
    handleRegenerateThumbnail(ctx, req, send),
};

export async function handleThumbnailRoute(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = THUMBNAIL_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (!handler) return false;
  await handler(ctx, req, res, send);
  return true;
}
