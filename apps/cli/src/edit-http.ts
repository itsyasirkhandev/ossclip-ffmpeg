import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";
import {
  LIBRARY_MAX_BYTES,
  createProvider,
  ensureDeliveryFile,
  extractAudioSpan,
  loadLutLibrary,
  loadSfxLibrary,
  probe,
  runWhisper,
  whisperPromptFor,
  type GenerateThumbnailImageOptions,
  type ImageFormat,
  type ModelPrice,
  type TranscribeRequest,
  type Transcript,
} from "@clipyk/core";
import { type CoverSeams } from "./cover";
import { modelImpliedLanguage, whisperModelPath } from "./setup/manifest";

export type SendFn = (code: number, body: unknown) => void;

export interface EditServer {
  url: string;
  close: () => void;
}

export interface RetranscribeConfig {
  ffmpegPath?: string;
  ffprobePath?: string;
  whisperPath?: string;
  model?: string;
  modelDir?: string;
  language?: unknown;
  dictionary?: unknown;
  whisperUrl?: string;
  whisperRemoteModel?: string;
}

export type EditLoadCfg = () => {
  youtube?: unknown;
  portrait?: unknown;
  thumbnailModel?: unknown;
  postizUrl?: string;
  audience?: unknown;
  pricing?: Record<string, ModelPrice>;
  sfxBundledPack?: unknown;
  colorGrade?: unknown;
} & RetranscribeConfig;

export interface EditServerOptions {
  port?: number;
  pageDir?: string;
  recentDir?: string;
  generateThumbnail?: (o: GenerateThumbnailImageOptions) => Promise<Uint8Array>;
  loadCfg?: EditLoadCfg;
  publishEnv?: NodeJS.ProcessEnv;
  publishFetch?: typeof fetch;
  probeVideo?: typeof probe;
  ensureDelivery?: typeof ensureDeliveryFile;
  reveal?: (path: string) => void;
  makeLlmProvider?: typeof createProvider;
  renderCover?: CoverSeams["renderCover"];
  sliceAudio?: typeof extractAudioSpan;
  runWhisper?: typeof runWhisper;
  transcribeRemote?: (wavPath: string, req: TranscribeRequest) => Promise<Transcript>;
  loadSfx?: typeof loadSfxLibrary;
  loadLuts?: typeof loadLutLibrary;
  libraryDir?: string;
  libraryFetch?: typeof fetch;
}

export function resolveEditorPageDir(): string | null {
  const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const candidates = [join(pkgRoot, "editor-dist"), join(pkgRoot, "../editor/dist")]
    .filter((dir) => existsSync(join(dir, "index.html")))
    .toSorted(
      (a, b) => statSync(join(b, "index.html")).mtimeMs - statSync(join(a, "index.html")).mtimeMs,
    );
  return candidates[0] ?? null;
}

let cachedVersion: string | undefined | null = null;
export function packageVersion(): string | undefined {
  if (cachedVersion === null) {
    try {
      cachedVersion = (
        JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
          version: string;
        }
      ).version;
    } catch {
      cachedVersion = undefined;
    }
  }
  return cachedVersion;
}

function validBiasDictionary(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  if (!raw.every((t) => typeof t === "string" && t.trim().length > 0)) return [];
  return (raw as string[]).map((t) => t.trim());
}

function resolveBiasLanguage(cfg: RetranscribeConfig): string | undefined {
  if (typeof cfg.language === "string" && cfg.language.trim().length > 0) {
    return cfg.language.trim();
  }
  return cfg.model !== undefined ? modelImpliedLanguage(cfg.model) : undefined;
}

function retranscribeBias(cfg: RetranscribeConfig): { language?: string; prompt?: string } {
  const language = resolveBiasLanguage(cfg);
  const prompt = whisperPromptFor(validBiasDictionary(cfg.dictionary));
  return {
    ...(language !== undefined ? { language } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

export function retranscribeSettings(cfg: RetranscribeConfig):
  | {
      tools: { ffmpegPath: string; ffprobePath: string };
      whisperPath: string;
      modelPath: string;
      language?: string;
      prompt?: string;
    }
  | { error: string } {
  if (!cfg.ffmpegPath || !cfg.ffprobePath || !cfg.whisperPath || !cfg.model || !cfg.modelDir) {
    return {
      error:
        "ffmpeg or whisper is not configured — run `clipyk doctor` to see what is missing, " +
        "then `clipyk setup` to install it.",
    };
  }
  return {
    tools: { ffmpegPath: cfg.ffmpegPath, ffprobePath: cfg.ffprobePath },
    whisperPath: cfg.whisperPath,
    modelPath: whisperModelPath(cfg.model, cfg.modelDir),
    ...retranscribeBias(cfg),
  };
}

export function retranscribeRemoteSettings(
  cfg: RetranscribeConfig,
):
  | { tools: { ffmpegPath: string; ffprobePath: string }; language?: string; prompt?: string }
  | { error: string } {
  if (!cfg.ffmpegPath || !cfg.ffprobePath) {
    return {
      error:
        "ffmpeg is not configured — run `clipyk doctor` to see what is missing, " +
        "then `clipyk setup` to install it. (Remote transcription still slices the span locally.)",
    };
  }
  return {
    tools: { ffmpegPath: cfg.ffmpegPath, ffprobePath: cfg.ffprobePath },
    ...retranscribeBias(cfg),
  };
}

export const isWorkdir = (dir: string): boolean => existsSync(join(dir, "render-props.json"));

const recentsPath = (dir?: string): string =>
  join(dir ?? process.env.CLIPYK_RECENTS_DIR ?? join(homedir(), ".clipyk"), "recent-projects.json");

export async function readRecentProjects(recentDir?: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(recentsPath(recentDir), "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === "string" && isWorkdir(p));
  } catch {
    return [];
  }
}

export async function recordRecentProject(dir: string, recentDir?: string): Promise<void> {
  try {
    const path = recentsPath(recentDir);
    await mkdir(dirname(path), { recursive: true });
    const existing = await readRecentProjects(recentDir);
    const next = [resolve(dir), ...existing.filter((p) => p !== resolve(dir))].slice(0, 12);
    await writeFile(path, JSON.stringify(next, null, 2));
  } catch {
    // Convenience only.
  }
}

export const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

export const IMAGE_SANDBOX_HEADERS = {
  "content-security-policy":
    "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
  "x-content-type-options": "nosniff",
} as const;

export const IMAGE_FORMAT_MIME: Record<ImageFormat, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
};

export const LIBRARY_BODY_MAX_BYTES = Math.ceil((LIBRARY_MAX_BYTES * 4) / 3) + 64 * 1024;

export const LibraryIconifySourceSchema = z.strictObject({
  iconify: z.strictObject({
    id: z.string().min(1),
    color: z.string().min(1).optional(),
    bg: z.string().min(1).optional(),
  }),
});

export const LibraryAddBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  kind: z.enum(["logo", "image", "gif"]).optional(),
  source: z.union([
    z.strictObject({ url: z.string().min(1) }),
    z.strictObject({ path: z.string().min(1) }),
    z.strictObject({ data: z.string().min(1), mimeType: z.string() }),
    z.strictObject({
      candidate: z.strictObject({ suggestion: z.string(), n: z.number().int().min(0).max(3) }),
    }),
    LibraryIconifySourceSchema,
  ]),
});

export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString();
}

export function requireWorkdir(workdir: string | null, send: SendFn): string | null {
  if (!workdir) {
    send(409, { error: "no workdir open" });
    return null;
  }
  return workdir;
}

export async function readRequestJson(req: IncomingMessage, defaultEmpty = true): Promise<unknown> {
  const raw = await readRawBody(req);
  return JSON.parse(defaultEmpty ? raw || "{}" : raw);
}

export async function parseRequestJson<T>(
  req: IncomingMessage,
  send: SendFn,
  schema: z.ZodType<T>,
  errorMessage?: string,
): Promise<T | null> {
  const parsed = schema.safeParse(await readRequestJson(req));
  if (!parsed.success) {
    send(400, { error: errorMessage ?? parsed.error.message });
    return null;
  }
  return parsed.data;
}

export async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
  tooLarge = `request body is over the ${(maxBytes / (1024 * 1024)).toFixed(1)} MB limit`,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total <= maxBytes) chunks.push(c as Buffer);
  }
  if (total > maxBytes) return { ok: false, error: tooLarge };
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString() || "{}") };
  } catch {
    return { ok: false, error: "request body is not valid JSON" };
  }
}

export function isJsonRequest(req: IncomingMessage): boolean {
  return (
    (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() === "application/json"
  );
}

export const zodMessage = (e: z.ZodError): string =>
  e.issues
    .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");

export function looksLikeHtml(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 512))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith("<!doctype html") ||
    head.startsWith("<html") ||
    head.startsWith("<head") ||
    head.startsWith("<body")
  );
}

function isValidRangeBounds(start: number, end: number, size: number): boolean {
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < size;
}

function parseRange(
  rangeHeader: string | undefined,
  size: number,
): { start: number; end: number } | undefined {
  if (!rangeHeader) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!match) return undefined;
  const start = match[1] ? Number.parseInt(match[1], 10) : 0;
  const end = match[2] ? Number.parseInt(match[2], 10) : size - 1;
  return isValidRangeBounds(start, end, size) ? { start, end } : undefined;
}

export function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: string,
  contentType: string,
  supportsRange: boolean,
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  const stat = statSync(file);
  const range = supportsRange ? parseRange(req.headers.range, stat.size) : undefined;
  const stream = range
    ? createReadStream(file, { start: range.start, end: range.end })
    : createReadStream(file);

  let headersSent = false;
  stream.once("open", () => {
    headersSent = true;
    if (range) {
      res.writeHead(206, {
        ...extraHeaders,
        "content-type": contentType,
        "content-range": `bytes ${range.start}-${range.end}/${stat.size}`,
        "accept-ranges": "bytes",
        "content-length": String(range.end - range.start + 1),
      });
    } else {
      res.writeHead(200, {
        ...extraHeaders,
        "content-type": contentType,
        ...(supportsRange ? { "accept-ranges": "bytes" } : {}),
        "content-length": String(stat.size),
      });
    }
  });
  stream.on("error", (err) => {
    if (!headersSent && !res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

export async function sendNoStoreImage(
  res: ServerResponse,
  filePath: string,
  contentType: string,
): Promise<void> {
  const bytes = await readFile(filePath);
  res.writeHead(200, {
    "content-type": contentType,
    "cache-control": "no-store",
    "content-length": String(bytes.length),
  });
  res.end(bytes);
}

export async function atomicWriteBytes(dest: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${dest}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, dest);
}

export async function atomicWriteJson(dest: string, value: unknown): Promise<void> {
  await atomicWriteBytes(dest, JSON.stringify(value, null, 2));
}

export async function readProductionJson(workdir: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(join(workdir, "production.json"), "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}
