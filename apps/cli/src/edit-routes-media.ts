import { existsSync, readFileSync } from "node:fs";
import { copyFile, rename, unlink } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { basename, dirname, extname, join } from "node:path";
import { z } from "zod/v4";
import {
  LIBRARY_MAX_BYTES,
  LibraryAddError,
  OverrideDocSchema,
  ProductionOverlaysSchema,
  ProductionSfxSchema,
  addLibraryEntry,
  addUserSfxSound,
  deleteUserSfxSound,
  updateUserSfxSound,
  imageSize,
  loadConfig,
  loadLutLibrary,
  type TimeMap,
  matchLibrary,
  overlayRematchSplit,
  overlayStagedFile,
  resolveColorGrade,
  sniffImageFormat,
  type Word,
} from "@clipyk/core";
import { NO_SUCH_LOGO_CANDIDATE } from "./logo-candidate-file";
import { snapshotEntry, stageOverlayFiles } from "./overlays";
import {
  IMAGE_FORMAT_MIME,
  IMAGE_SANDBOX_HEADERS,
  LIBRARY_BODY_MAX_BYTES,
  LibraryAddBodySchema,
  LibraryIconifySourceSchema,
  MIME,
  isInside,
  isJsonRequest,
  looksLikeHtml,
  readJsonBody,
  readProductionJson,
  requireWorkdir,
  sendFile,
  zodMessage,
  type SendFn,
} from "./edit-http";
import { type EditContext } from "./edit-context";
import {
  handleIconifySearch,
  handleIconifySvg,
  handleLibraryDelete,
  handleLibraryUpdate,
} from "./edit-routes-library-manage";

const CandidateIndexSchema = z.string().regex(/^[0-3]$/);
const LibraryPreviewBodySchema = z.object({
  source: z.union([
    z.strictObject({ url: z.string().min(1) }),
    z.strictObject({ path: z.string().min(1) }),
    z.strictObject({ data: z.string().min(1), mimeType: z.string() }),
    LibraryIconifySourceSchema,
  ]),
});

async function readValidatedJson<T>(
  req: IncomingMessage,
  send: SendFn,
  schema: z.ZodType<T>,
  maxBytes: number,
  overLimitMsg?: string,
): Promise<T | null> {
  if (!isJsonRequest(req)) {
    send(415, { error: "expected content-type: application/json" });
    return null;
  }
  const body = await readJsonBody(req, maxBytes, overLimitMsg);
  if (!body.ok) {
    send(400, { error: body.error });
    return null;
  }
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    send(400, { error: zodMessage(parsed.error) });
    return null;
  }
  return parsed.data;
}

function sendLibraryError(ctx: EditContext, send: SendFn, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  send(err instanceof LibraryAddError ? 400 : 500, { error: ctx.scrubLibraryPath(message) });
}

async function sendProductionPlan<K extends "sfx" | "overlays", T>(
  ctx: EditContext,
  send: SendFn,
  key: K,
  schema: z.ZodType<T>,
): Promise<void> {
  const workdir = requireWorkdir(ctx.workdir, send);
  if (!workdir) return;
  const production = await readProductionJson(workdir);
  if (!production) {
    send(200, { [key]: null, words: null });
    return;
  }
  const parsed = schema.safeParse(production[key]);
  const words =
    ctx.repairedWords(production)?.map(({ text, start, end }) => ({ text, start, end })) ?? null;
  send(200, { [key]: parsed.success ? parsed.data : null, words });
}

async function readWorkdirValidatedJson<T>(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
  schema: z.ZodType<T>,
  maxBytes: number,
): Promise<{ workdir: string; data: T } | null> {
  const workdir = requireWorkdir(ctx.workdir, send);
  if (!workdir) return null;
  const data = await readValidatedJson(req, send, schema, maxBytes);
  return data === null ? null : { workdir, data };
}

async function handleGetSfxPlan(ctx: EditContext, send: SendFn): Promise<void> {
  await sendProductionPlan(ctx, send, "sfx", ProductionSfxSchema);
}

const SfxAddBodySchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  whenToUse: z.string().min(1).max(200),
  tags: z.array(z.string()).optional(),
  gain: z.number().min(0).max(2).optional(),
  data: z.string().min(1),
  ext: z.string().optional(),
});

const SfxUpdateBodySchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  whenToUse: z.string().min(1).max(200).optional(),
  tags: z.array(z.string()).optional(),
  gain: z.number().min(0).max(2).optional(),
});

function formatSfxSoundMeta(sound: ReturnType<EditContext["sfxLibrary"]>["sounds"][number]) {
  return {
    id: sound.id,
    whenToUse: sound.whenToUse,
    tags: sound.tags,
    gain: sound.gain,
    ...(sound.durationSec !== undefined ? { durationSec: sound.durationSec } : {}),
    packName: sound.packName,
  };
}

async function handlePostSfxLibrary(req: IncomingMessage, send: SendFn): Promise<void> {
  const data = await readValidatedJson(
    req,
    send,
    SfxAddBodySchema,
    8 * 1024 * 1024,
    "audio file too large",
  );
  if (data === null) return;
  try {
    const audioBytes = Buffer.from(data.data, "base64");
    const sound = addUserSfxSound({
      id: data.id,
      whenToUse: data.whenToUse,
      tags: data.tags,
      gain: data.gain,
      audioBytes,
      ext: data.ext,
    });
    send(201, { sound: formatSfxSoundMeta(sound) });
  } catch (err) {
    send(400, { error: err instanceof Error ? err.message : String(err) });
  }
}

async function handlePatchSfxLibrary(req: IncomingMessage, send: SendFn): Promise<void> {
  const data = await readValidatedJson(req, send, SfxUpdateBodySchema, 64 * 1024);
  if (data === null) return;
  try {
    const sound = updateUserSfxSound({
      id: data.id,
      whenToUse: data.whenToUse,
      tags: data.tags,
      gain: data.gain,
    });
    if (!sound) {
      send(404, { error: `no sound "${data.id}" in the library` });
      return;
    }
    send(200, { sound: formatSfxSoundMeta(sound) });
  } catch (err) {
    send(400, { error: err instanceof Error ? err.message : String(err) });
  }
}

function handleDeleteSfxLibrary(url: URL, send: SendFn): void {
  const id = url.searchParams.get("id") ?? "";
  if (!id) {
    send(400, { error: "missing id" });
    return;
  }
  const removed = deleteUserSfxSound({ id });
  if (!removed) {
    send(404, { error: `no sound "${id}" in the library` });
    return;
  }
  send(200, { ok: true });
}

function handleGetSfxLibrary(ctx: EditContext, send: SendFn): void {
  const library = ctx.sfxLibrary();
  send(200, {
    sounds: library.sounds.map((s) => ({
      id: s.id,
      whenToUse: s.whenToUse,
      tags: s.tags,
      gain: s.gain,
      ...(s.durationSec !== undefined ? { durationSec: s.durationSec } : {}),
      packName: s.packName,
    })),
    issues: library.issues,
  });
}

function handleGetLuts(ctx: EditContext, send: SendFn): void {
  const library = (ctx.opts.loadLuts ?? loadLutLibrary)();
  const configGrade = resolveColorGrade(
    (ctx.opts.loadCfg ?? loadConfig)().colorGrade,
    "config",
  ).grade;
  send(200, {
    items: library.items.map((l) => ({ id: l.id, title: l.title, file: basename(l.path) })),
    issues: library.issues,
    configGrade: configGrade ?? null,
  });
}

function handleGetSfxAudio(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): void {
  const id = url.searchParams.get("id") ?? "";
  const sound = ctx.sfxLibrary().sounds.find((s) => s.id === id);
  if (sound === undefined || !existsSync(sound.absPath)) {
    send(404, { error: `no sound "${id}" in the library` });
    return;
  }
  sendFile(
    req,
    res,
    sound.absPath,
    MIME[extname(sound.absPath).toLowerCase()] ?? "application/octet-stream",
    false,
  );
}

function handleGetLibraryFile(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): void {
  const id = url.searchParams.get("id") ?? "";
  const entry = ctx.overlayLibrary().find((e) => e.id === id);
  if (entry === undefined || !existsSync(entry.absPath)) {
    send(404, { error: `no "${id}" in the library` });
    return;
  }
  sendFile(
    req,
    res,
    entry.absPath,
    MIME[`.${entry.format}`] ?? "application/octet-stream",
    false,
    IMAGE_SANDBOX_HEADERS,
  );
}

async function handleGetLogoCandidateFile(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const n = CandidateIndexSchema.safeParse(url.searchParams.get("n") ?? "");
  const file = n.success
    ? await ctx.logoCandidateFile(url.searchParams.get("suggestion") ?? "", Number(n.data))
    : null;
  if (file === null || !ctx.isCandidateFile(file)) {
    send(404, { error: NO_SUCH_LOGO_CANDIDATE });
    return;
  }
  sendFile(
    req,
    res,
    file,
    MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
    false,
    IMAGE_SANDBOX_HEADERS,
  );
}

const mb = (n: number): string => (n / (1024 * 1024)).toFixed(1);

function buildLibraryPreviewResponse(
  bytes: Uint8Array,
  fromUrl: boolean,
): { ok: false; error: string } | { ok: true; payload: Record<string, unknown> } {
  if (bytes.byteLength > LIBRARY_MAX_BYTES) {
    return {
      ok: false,
      error: `file is ${mb(bytes.byteLength)} MB; the limit is ${mb(LIBRARY_MAX_BYTES)} MB`,
    };
  }
  const format = sniffImageFormat(bytes);
  if (format === null) {
    return {
      ok: false,
      error:
        fromUrl && looksLikeHtml(bytes)
          ? "that URL returned a web page, not an image"
          : "file is not a supported image (png, jpg, webp, svg or gif)",
    };
  }
  const size = imageSize(bytes);
  return {
    ok: true,
    payload: {
      format,
      mimeType: IMAGE_FORMAT_MIME[format],
      bytes: bytes.byteLength,
      ...(size !== null ? { width: size.width, height: size.height } : {}),
      data: Buffer.from(bytes).toString("base64"),
    },
  };
}

async function handleLibraryPreview(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await readValidatedJson(
    req,
    send,
    LibraryPreviewBodySchema,
    LIBRARY_BODY_MAX_BYTES,
    `file is over the ${(LIBRARY_MAX_BYTES / (1024 * 1024)).toFixed(1)} MB limit`,
  );
  if (data === null) return;
  try {
    const resolved = await ctx.librarySourceBytes(data.source);
    if (!resolved.ok) {
      send(400, { error: resolved.error });
      return;
    }
    const preview = buildLibraryPreviewResponse(resolved.bytes, "url" in data.source);
    if (!preview.ok) {
      send(400, { error: preview.error });
      return;
    }
    send(200, preview.payload);
  } catch (err) {
    sendLibraryError(ctx, send, err);
  }
}

async function handleLibraryAdd(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const data = await readValidatedJson(
    req,
    send,
    LibraryAddBodySchema,
    LIBRARY_BODY_MAX_BYTES,
    `file is over the ${(LIBRARY_MAX_BYTES / (1024 * 1024)).toFixed(1)} MB limit`,
  );
  if (data === null) return;
  const { name, aliases, kind, source } = data;
  try {
    const resolved = await ctx.librarySourceBytes(source);
    if (!resolved.ok) {
      send(400, { error: resolved.error });
      return;
    }
    const existing = await ctx.libraryEntryWithBytes(resolved.bytes);
    if (existing !== undefined) {
      send(200, { entry: ctx.libraryEntryMeta(existing) });
      return;
    }
    const entry = await addLibraryEntry(
      resolved.bytes,
      {
        name,
        ...(aliases !== undefined ? { aliases } : {}),
        ...(kind !== undefined ? { kind } : {}),
      },
      ctx.libraryDir(),
    );
    send(201, { entry: ctx.libraryEntryMeta(entry) });
  } catch (err) {
    sendLibraryError(ctx, send, err);
  }
}

async function handleGetOverlaysPlan(ctx: EditContext, send: SendFn): Promise<void> {
  await sendProductionPlan(ctx, send, "overlays", ProductionOverlaysSchema);
}

async function handleOverlaysStage(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const parsed = await readWorkdirValidatedJson(
    ctx,
    req,
    send,
    z.object({ entryId: z.string().min(1) }),
    64 * 1024,
  );
  if (parsed === null) return;
  const { workdir, data } = parsed;
  const library = ctx.overlayLibrary();
  const entry = library.find((e) => e.id === data.entryId);
  if (entry === undefined) {
    send(404, { error: `no "${data.entryId}" in the library` });
    return;
  }
  const snapshot = snapshotEntry(entry);
  const workCopy = join(workdir, ...overlayStagedFile(snapshot).split("/"));
  if (existsSync(workCopy)) {
    const tmp = `${workCopy}.${process.pid}.${Date.now()}.tmp`;
    try {
      await copyFile(entry.absPath, tmp);
      await rename(tmp, workCopy);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      const message = err instanceof Error ? err.message : String(err);
      send(500, { error: ctx.scrubLibraryPath(`could not copy "${entry.id}": ${message}`) });
      return;
    }
  }
  const staged = stageOverlayFiles([snapshot], library, workdir, workdir);
  if (staged.issues.length > 0) {
    send(400, { error: ctx.scrubLibraryPath(staged.issues.join("; ")) });
    return;
  }
  send(200, { entry: snapshot });
}

async function mapWordsToKeptSpans(
  ctx: EditContext,
  workdir: string,
  words: Word[],
): Promise<{
  timed: Word[];
  kept: ((i: number) => boolean) | undefined;
  keptMap: TimeMap | undefined;
}> {
  const keptMap = (await ctx.heardMap(workdir)) ?? undefined;
  const mapped = keptMap ? words.map((w) => keptMap.mapWord(w)) : undefined;
  const timed = mapped
    ? words.map((w, i) => (mapped[i] ? { ...w, start: mapped[i].start, end: mapped[i].end } : w))
    : words;
  return { timed, kept: mapped ? (i: number) => mapped[i] !== null : undefined, keptMap };
}

const OverlaysMatchBodySchema = z.object({
  overlays: OverrideDocSchema.shape.overlays,
  includeRemoved: z.boolean().optional(),
});

async function handleOverlaysMatch(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const parsed = await readWorkdirValidatedJson(
    ctx,
    req,
    send,
    OverlaysMatchBodySchema,
    4 * 1024 * 1024,
  );
  if (parsed === null) return;
  const { workdir, data } = parsed;
  const production = (await readProductionJson(workdir)) ?? {};
  const words = ctx.repairedWords(production);
  if (words === null) {
    send(400, { error: "this project has no transcript to match against — re-run produce" });
    return;
  }
  const planParse = ProductionOverlaysSchema.safeParse(production.overlays);
  const plan = planParse.success ? planParse.data : undefined;
  const { timed, kept, keptMap } = await mapWordsToKeptSpans(ctx, workdir, words);
  const includeRemoved = data.includeRemoved === true;
  const guards = overlayRematchSplit(plan, data.overlays, words, keptMap, { includeRemoved });
  const library = ctx.overlayLibrary();
  const matched = matchLibrary(timed, library, {
    kept,
    skipEntryIds: guards.skipEntryIds,
    occupiedStarts: guards.occupiedStarts,
  });
  const allMatched = matchLibrary(timed, library, { kept, minGapSec: 0 }).placements;
  const skippedPlaced = allMatched.filter((p) => guards.placedEntryIds.has(p.entryId)).length;
  const skippedRemoved = includeRemoved
    ? 0
    : allMatched.filter(
        (p) => !guards.placedEntryIds.has(p.entryId) && guards.removedEntryIds.has(p.entryId),
      ).length;
  const used = new Set(matched.placements.map((p) => p.entryId));
  const entries = library.filter((e) => used.has(e.id)).map(snapshotEntry);
  const staged = stageOverlayFiles(entries, library, workdir, workdir);
  const stagedIds = new Set(
    entries.filter((e) => staged.staged.has(overlayStagedFile(e))).map((e) => e.id),
  );
  const dropped = [
    ...matched.dropped.map((d) => ({
      entryId: d.entryId,
      word: d.word,
      reason: "too close to another overlay",
    })),
    ...matched.placements
      .filter((p) => !stagedIds.has(p.entryId))
      .map((p) => ({
        entryId: p.entryId,
        word: p.word,
        reason: ctx.scrubLibraryPath(
          staged.issues.find((i) =>
            i.startsWith(`"${entries.find((e) => e.id === p.entryId)?.name ?? p.entryId}":`),
          ) ?? "its file could not be staged",
        ),
      })),
  ];
  send(200, {
    placements: matched.placements.filter((p) => stagedIds.has(p.entryId)),
    entries: entries.filter((e) => stagedIds.has(e.id)),
    restoredIds: includeRemoved ? guards.restorablePlanIds : [],
    skipped: skippedPlaced + skippedRemoved,
    skippedPlaced,
    skippedRemoved,
    dropped,
  });
}

function readLegacySourcePath(workdir: string): string | null {
  const prodFile = join(workdir, "production.json");
  if (!existsSync(prodFile)) return null;
  try {
    const prod = JSON.parse(readFileSync(prodFile, "utf8")) as { source?: { path?: string } };
    return prod.source?.path ?? null;
  } catch {
    return null;
  }
}

function tryResolveLegacyMediaFile(workdir: string, relName: string): string | null {
  const sourcePath = readLegacySourcePath(workdir);
  if (!sourcePath) return null;
  if (basename(sourcePath) === relName && existsSync(sourcePath)) return sourcePath;
  const sourceDirFile = join(dirname(sourcePath), relName);
  return isInside(dirname(sourcePath), sourceDirFile) && existsSync(sourceDirFile)
    ? sourceDirFile
    : null;
}

function handleGetMedia(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): void {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const relName = decodeURIComponent(url.pathname.slice("/media/".length));
  const file = join(ctx.workdir, relName);
  if (isInside(ctx.workdir, file) && existsSync(file)) {
    const type = MIME[extname(file)] ?? "application/octet-stream";
    sendFile(req, res, file, type, true, type === "image/svg+xml" ? IMAGE_SANDBOX_HEADERS : {});
    return;
  }
  const legacy = tryResolveLegacyMediaFile(ctx.workdir, relName);
  if (legacy !== null) {
    sendFile(req, res, legacy, MIME[extname(legacy)] ?? "application/octet-stream", true);
    return;
  }
  send(404, { error: "not found" });
}

type MediaHandler = (
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
) => Promise<void> | void;

const MEDIA_ROUTES: Record<string, MediaHandler> = {
  "GET /api/sfx/plan": (ctx, _req, _res, _url, send) => handleGetSfxPlan(ctx, send),
  "GET /api/sfx/library": (ctx, _req, _res, _url, send) => handleGetSfxLibrary(ctx, send),
  "POST /api/sfx/library": (_ctx, req, _res, _url, send) => handlePostSfxLibrary(req, send),
  "PATCH /api/sfx/library": (_ctx, req, _res, _url, send) => handlePatchSfxLibrary(req, send),
  "DELETE /api/sfx/library": (_ctx, _req, _res, url, send) => handleDeleteSfxLibrary(url, send),
  "GET /api/luts": (ctx, _req, _res, _url, send) => handleGetLuts(ctx, send),
  "GET /api/sfx/audio": (ctx, req, res, url, send) => handleGetSfxAudio(ctx, req, res, url, send),
  "GET /api/library": (ctx, _req, _res, _url, send) =>
    send(200, { entries: ctx.overlayLibrary().map(ctx.libraryEntryMeta) }),
  "GET /api/library/file": (ctx, req, res, url, send) =>
    handleGetLibraryFile(ctx, req, res, url, send),
  "GET /api/logo-candidates/file": (ctx, req, res, url, send) =>
    handleGetLogoCandidateFile(ctx, req, res, url, send),
  "POST /api/library/preview": (ctx, req, _res, _url, send) => handleLibraryPreview(ctx, req, send),
  "POST /api/library": (ctx, req, _res, _url, send) => handleLibraryAdd(ctx, req, send),
  "GET /api/iconify/search": (ctx, _req, _res, url, send) => handleIconifySearch(ctx, url, send),
  "GET /api/iconify/svg": (ctx, _req, res, url, send) => handleIconifySvg(ctx, res, url, send),
  "PATCH /api/library/item": (ctx, req, _res, _url, send) =>
    handleLibraryUpdate(ctx, req, send, readValidatedJson),
  "DELETE /api/library/item": (ctx, _req, _res, url, send) => handleLibraryDelete(ctx, url, send),
  "GET /api/overlays/plan": (ctx, _req, _res, _url, send) => handleGetOverlaysPlan(ctx, send),
  "POST /api/overlays/stage": (ctx, req, _res, _url, send) => handleOverlaysStage(ctx, req, send),
  "POST /api/overlays/match": (ctx, req, _res, _url, send) => handleOverlaysMatch(ctx, req, send),
};

export async function handleMediaAndStaticRoute(
  ctx: EditContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = MEDIA_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (handler) {
    await handler(ctx, req, res, url, send);
    return true;
  }
  if (url.pathname.startsWith("/media/")) {
    handleGetMedia(ctx, req, res, url, send);
    return true;
  }
  const pageDir = ctx.opts.pageDir;
  if (pageDir) {
    const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const file = join(pageDir, rel);
    if (isInside(pageDir, file) && existsSync(file)) {
      sendFile(req, res, file, MIME[extname(file)] ?? "text/plain", false);
      return true;
    }
  }
  return false;
}
