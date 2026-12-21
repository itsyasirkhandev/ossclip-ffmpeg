import { existsSync, statSync } from "node:fs";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod/v4";
import { CoverStyleIdSchema, SegmentSchema, readCoverProvenance, type Segment } from "@clipyk/core";
import { CoverAtSecondsSchema, CoverFromSchema, regenerateCover } from "./cover";
import { readProductionJson, readRequestJson, sendNoStoreImage, type SendFn } from "./edit-http";
import { type EditContext } from "./edit-context";

const CoverBodySchema = z.object({
  text: z.string().optional(),
  atSec: CoverAtSecondsSchema.optional(),
  from: CoverFromSchema.optional(),
  style: CoverStyleIdSchema.optional(),
});

async function readCoverCutlist(workdir: string): Promise<Segment[]> {
  const production = await readProductionJson(workdir);
  if (!production || !Array.isArray(production.cutlist)) return [];
  return production.cutlist.flatMap((s) => {
    const p = SegmentSchema.safeParse(s);
    return p.success ? [p.data] : [];
  });
}

async function handleGetCover(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const provenance = await readCoverProvenance(ctx.workdir);
  const image = await ctx.currentCoverImage(provenance);
  const outPath = provenance?.out ?? (await ctx.recordedArtifactPath(".cover.jpg"));
  const cutlist = await readCoverCutlist(ctx.workdir);
  send(200, {
    status: outPath === null ? "unavailable" : "ready",
    ...(outPath === null
      ? { reason: "no-destination" as const }
      : image === null
        ? { reason: "never-rendered" as const }
        : {}),
    provenance,
    outPath,
    imageUrl: ctx.coverImageUrl(image),
    cutlist,
  });
}

async function handleGetCoverImage(
  ctx: EditContext,
  res: ServerResponse,
  send: SendFn,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const image = await ctx.currentCoverImage(await readCoverProvenance(ctx.workdir));
  if (image === null) {
    send(404, { error: "no cover image" });
    return;
  }
  await sendNoStoreImage(res, image, "image/jpeg");
}

async function handleGetCoverPreviewImage(
  ctx: EditContext,
  res: ServerResponse,
  send: SendFn,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const image = ctx.coverPreviewPath();
  if (!existsSync(image)) {
    send(404, { error: "no preview image" });
    return;
  }
  await sendNoStoreImage(res, image, "image/jpeg");
}

async function handleCoverRender(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
  preview: boolean,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  if (ctx.coverBusy) {
    send(409, { error: "a cover regeneration is already running" });
    return;
  }
  const parsed = CoverBodySchema.safeParse(await readRequestJson(req));
  if (!parsed.success) {
    send(400, { error: parsed.error.message });
    return;
  }
  ctx.coverBusy = true;
  try {
    const notes: string[] = [];
    const provenance = await regenerateCover(
      ctx.workdir,
      {
        text: parsed.data.text,
        atSec: parsed.data.atSec,
        from: parsed.data.from,
        style: parsed.data.style,
        ...(preview ? { outPath: ctx.coverPreviewPath() } : {}),
      },
      { renderCover: ctx.opts.renderCover, log: (line) => notes.push(line) },
    );
    if (preview) {
      send(200, {
        ok: true,
        notes,
        previewImageUrl: `/api/cover/preview-image?ts=${Math.round(statSync(ctx.coverPreviewPath()).mtimeMs)}`,
      });
      return;
    }
    const image = await ctx.currentCoverImage(provenance);
    send(200, {
      ok: true,
      provenance,
      notes,
      outPath: provenance.out,
      imageUrl: ctx.coverImageUrl(image),
    });
  } catch (err) {
    send(200, { ok: false, error: err instanceof Error ? err.message : String(err) });
  } finally {
    ctx.coverBusy = false;
  }
}

type CoverHandler = (
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  send: SendFn,
) => Promise<void> | void;

const COVER_ROUTES: Record<string, CoverHandler> = {
  "GET /api/cover": (ctx, _req, _res, send) => handleGetCover(ctx, send),
  "GET /api/cover/image": (ctx, _req, res, send) => handleGetCoverImage(ctx, res, send),
  "POST /api/cover/regenerate": (ctx, req, _res, send) => handleCoverRender(ctx, req, send, false),
  "GET /api/cover/preview-image": (ctx, _req, res, send) =>
    handleGetCoverPreviewImage(ctx, res, send),
  "POST /api/cover/preview": (ctx, req, _res, send) => handleCoverRender(ctx, req, send, true),
};

export async function handleCoverRoute(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = COVER_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (!handler) return false;
  await handler(ctx, req, res, send);
  return true;
}
