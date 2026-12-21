import { readFile, rename, writeFile } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod/v4";
import { LibraryAddError, removeLibraryEntry, updateLibraryEntry } from "@clipyk/core";
import { fetchIconifySvg, isValidHexColor, parseIconifyId, searchIconify } from "./iconify";
import { restyleSvgBytes } from "./svg-style";
import { IMAGE_SANDBOX_HEADERS, type SendFn } from "./edit-http";
import { type EditContext } from "./edit-context";

const LibraryUpdateBodySchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  kind: z.enum(["logo", "image", "gif"]),
  look: z.enum(["overlay", "card"]).nullable().optional(),
  sound: z.string().trim().min(1).nullable().optional(),
  bg: z.string().trim().min(1).nullable().optional(),
  color: z.string().trim().min(1).optional(),
});

export type ReadValidatedJsonFn = <T>(
  req: IncomingMessage,
  send: SendFn,
  schema: z.ZodType<T>,
  maxBytes: number,
  overLimitMsg?: string,
) => Promise<T | null>;

function sendLibraryItemError(ctx: EditContext, send: SendFn, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  const status = err instanceof LibraryAddError ? (message.startsWith("no ") ? 404 : 400) : 500;
  send(status, { error: ctx.scrubLibraryPath(message) });
}

export async function handleIconifySearch(ctx: EditContext, url: URL, send: SendFn): Promise<void> {
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q === "") {
    send(200, { icons: [], total: 0 });
    return;
  }
  const scope: "logos" | "all" = url.searchParams.get("scope") === "all" ? "all" : "logos";
  const rawLimit = Number(url.searchParams.get("limit") ?? "36");
  const limit = Number.isFinite(rawLimit) ? rawLimit : 36;
  try {
    send(200, await searchIconify(q, { scope, limit, fetch: ctx.opts.libraryFetch }));
  } catch (err) {
    send(502, { error: err instanceof Error ? err.message : String(err) });
  }
}

function parseOptionalHexParam(
  url: URL,
  param: string,
  errorMessage: string,
): { ok: true; value?: string } | { ok: false; error: string } {
  const raw = (url.searchParams.get(param) ?? "").trim();
  if (raw === "") return { ok: true };
  if (!isValidHexColor(raw)) return { ok: false, error: errorMessage };
  return { ok: true, value: raw };
}

function parseIconifySvgParams(
  url: URL,
): { ok: true; id: string; color?: string; bg?: string } | { ok: false; error: string } {
  const id = (url.searchParams.get("id") ?? "").trim();
  if (!parseIconifyId(id)) return { ok: false, error: "invalid Iconify icon id" };
  const color = parseOptionalHexParam(url, "color", "invalid hex color");
  if (!color.ok) return color;
  const bg = parseOptionalHexParam(url, "bg", "invalid background hex color");
  if (!bg.ok) return bg;
  return {
    ok: true,
    id,
    ...(color.value ? { color: color.value } : {}),
    ...(bg.value ? { bg: bg.value } : {}),
  };
}

export async function handleIconifySvg(
  ctx: EditContext,
  res: ServerResponse,
  url: URL,
  send: SendFn,
): Promise<void> {
  const parsed = parseIconifySvgParams(url);
  if (!parsed.ok) {
    send(400, { error: parsed.error });
    return;
  }
  try {
    const bytes = await fetchIconifySvg(parsed.id, {
      ...(parsed.color ? { color: parsed.color } : {}),
      ...(parsed.bg ? { bg: parsed.bg } : {}),
      fetch: ctx.opts.libraryFetch,
    });
    res.writeHead(200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Content-Length": bytes.byteLength,
      "Cache-Control": "public, max-age=3600",
      ...IMAGE_SANDBOX_HEADERS,
    });
    res.end(Buffer.from(bytes));
  } catch (err) {
    send(502, { error: err instanceof Error ? err.message : String(err) });
  }
}

async function applySvgFileRestyle(
  absPath: string,
  bg: string | null | undefined,
  color: string | undefined,
): Promise<void> {
  if (bg === undefined && color === undefined) return;
  const raw = await readFile(absPath);
  const styled = restyleSvgBytes(raw, {
    ...(bg !== undefined ? { bg } : {}),
    ...(color !== undefined ? { color } : {}),
  });
  const tmp = `${absPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, styled);
  await rename(tmp, absPath);
}

export async function handleLibraryUpdate(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
  readValidatedJson: ReadValidatedJsonFn,
): Promise<void> {
  const data = await readValidatedJson(req, send, LibraryUpdateBodySchema, 64 * 1024);
  if (data === null) return;
  try {
    const updated = await updateLibraryEntry(data.id, data, ctx.libraryDir());
    if (updated.format === "svg") {
      await applySvgFileRestyle(updated.absPath, data.bg, data.color);
    }
    send(200, { entry: ctx.libraryEntryMeta(updated) });
  } catch (err) {
    sendLibraryItemError(ctx, send, err);
  }
}

export async function handleLibraryDelete(ctx: EditContext, url: URL, send: SendFn): Promise<void> {
  const id = (url.searchParams.get("id") ?? "").trim();
  if (id === "") {
    send(400, { error: "missing library item id" });
    return;
  }
  try {
    await removeLibraryEntry(id, ctx.libraryDir());
    send(200, { ok: true, id });
  } catch (err) {
    sendLibraryItemError(ctx, send, err);
  }
}
