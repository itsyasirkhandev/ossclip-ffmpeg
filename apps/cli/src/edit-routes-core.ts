import { existsSync, readFileSync } from "node:fs";
import { readFile, readdir, unlink } from "node:fs/promises";
import { type IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  OverrideDocSchema,
  RedactionSchema,
  SegmentSchema,
  TranscriptSchema,
  alignRestamp,
  createOpenAiCompatibleProvider,
  emptyOverrideDoc,
  extractAudioSpan,
  loadConfig,
  runWhisper,
  spliceTranscript,
  wordsInSpan,
  type Segment,
  type TranscribeRequest,
  type Transcript,
} from "@clipyk/core";
import { EDIT_HEALTH_PATH, editHealthBody } from "./edit-health";
import { recordedOutPath } from "./cover";
import { resolveWhisperBackend } from "./whisper-backend";
import {
  atomicWriteJson,
  isWorkdir,
  packageVersion,
  readRawBody,
  readRecentProjects,
  readRequestJson,
  retranscribeRemoteSettings,
  retranscribeSettings,
  type RetranscribeConfig,
  type SendFn,
} from "./edit-http";
import { type EditContext } from "./edit-context";

async function readAutoRedactions(
  workdir: string,
): Promise<Array<z.infer<typeof RedactionSchema>>> {
  try {
    const prodPath = join(workdir, "production.json");
    if (!existsSync(prodPath)) return [];
    const prodJson = JSON.parse(await readFile(prodPath, "utf8")) as { redactions?: unknown };
    const parsed = z.array(RedactionSchema).safeParse(prodJson?.redactions);
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function readDefaultOutPath(commandPath: string): string | undefined {
  try {
    if (!existsSync(commandPath)) return undefined;
    const cmd = JSON.parse(readFileSync(commandPath, "utf8")) as { args?: string[]; out?: string };
    if (Array.isArray(cmd.args)) {
      const idx = cmd.args.findIndex((a) => a === "-o" || a === "--out");
      if (idx !== -1 && cmd.args[idx + 1]) return cmd.args[idx + 1];
    }
    return typeof cmd.out === "string" && cmd.out.trim() ? cmd.out.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function handleGetProduction(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(200, { noWorkdir: true, recent: await readRecentProjects(ctx.opts.recentDir) });
    return;
  }
  const renderProps = JSON.parse(await readFile(ctx.propsPath(), "utf8"));
  const overrides = existsSync(ctx.overridesPath())
    ? OverrideDocSchema.parse(JSON.parse(await readFile(ctx.overridesPath(), "utf8")))
    : emptyOverrideDoc();
  const autoRedactions = await readAutoRedactions(ctx.workdir);
  send(200, {
    renderProps,
    overrides,
    ...(autoRedactions.length > 0 ? { autoRedactions } : {}),
    workdir: ctx.workdir,
    videoFileName: renderProps.videoFileName,
    canRender: existsSync(ctx.commandPath()),
    defaultOutPath: readDefaultOutPath(ctx.commandPath()),
    recent: await readRecentProjects(ctx.opts.recentDir),
  });
}

async function tryReadWorkdirJson(workdir: string, name: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(join(workdir, name), "utf8"));
  } catch {
    return null;
  }
}

function formatProductionSummary(
  production: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!production) return null;
  const source = production.source as { probe?: { duration?: number } } | undefined;
  return {
    producer: production.producer ?? null,
    clip: production.clip ?? null,
    cleanup: production.cleanup ?? null,
    intent: production.intent ?? null,
    sourceDuration: source?.probe?.duration ?? null,
  };
}

async function handleGetUsage(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  const usage = await tryReadWorkdirJson(ctx.workdir, "usage.json");
  const production = (await tryReadWorkdirJson(ctx.workdir, "production.json")) as Record<
    string,
    unknown
  > | null;
  send(200, { usage, production: formatProductionSummary(production) });
}

async function handleGetTranscript(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  try {
    const raw = JSON.parse(await readFile(join(ctx.workdir, "transcript.json"), "utf8")) as {
      language?: unknown;
      words?: unknown;
    };
    send(200, {
      transcript: Array.isArray(raw.words) ? await ctx.withStoredRepairs(ctx.workdir, raw) : null,
    });
  } catch {
    send(200, { transcript: null });
  }
}

interface RetranscribePlan {
  tools: { ffmpegPath: string; ffprobePath: string };
  language?: string;
  prompt?: string;
  decode: (wavPath: string, req: TranscribeRequest) => Promise<Transcript>;
}

function buildRemoteRetranscribePlan(
  ctx: EditContext,
  cfg: RetranscribeConfig,
  backend: { baseUrl: string; model: string; apiKey?: string },
): { ok: true; plan: RetranscribePlan } | { ok: false; error: string } {
  const settings = retranscribeRemoteSettings(cfg);
  if ("error" in settings) return { ok: false, error: settings.error };
  const provider = createOpenAiCompatibleProvider({
    baseUrl: backend.baseUrl,
    model: backend.model,
    ...(backend.apiKey !== undefined ? { apiKey: backend.apiKey } : {}),
  });
  return {
    ok: true,
    plan: {
      ...settings,
      decode: ctx.opts.transcribeRemote ?? ((wavPath, r) => provider.transcribe(wavPath, r)),
    },
  };
}

function buildLocalRetranscribePlan(
  ctx: EditContext,
  cfg: RetranscribeConfig,
  outBase: string,
): { ok: true; plan: RetranscribePlan } | { ok: false; error: string } {
  const settings = retranscribeSettings(cfg);
  if ("error" in settings) return { ok: false, error: settings.error };
  if (!existsSync(settings.modelPath)) {
    return {
      ok: false,
      error: `whisper model not found at ${settings.modelPath} — run \`clipyk setup\` to download it.`,
    };
  }
  return {
    ok: true,
    plan: {
      ...settings,
      decode: (wavPath, r) =>
        (ctx.opts.runWhisper ?? runWhisper)(
          {
            whisperPath: settings.whisperPath,
            modelPath: settings.modelPath,
            outBase,
            ...(r.language !== undefined ? { language: r.language } : {}),
            ...(r.prompt !== undefined ? { prompt: r.prompt } : {}),
          },
          wavPath,
        ),
    },
  };
}

function buildRetranscribePlan(
  ctx: EditContext,
  outBase: string,
): { ok: true; plan: RetranscribePlan } | { ok: false; error: string } {
  const cfg = (ctx.opts.loadCfg ?? loadConfig)();
  const backendPick = resolveWhisperBackend(undefined, cfg, process.env);
  if (!backendPick.ok) return { ok: false, error: backendPick.message };
  if (backendPick.backend.kind === "remote") {
    return buildRemoteRetranscribePlan(ctx, cfg, backendPick.backend);
  }
  return buildLocalRetranscribePlan(ctx, cfg, outBase);
}

async function runRetranscribeRange(
  ctx: EditContext,
  dir: string,
  srcIn: number,
  srcOut: number,
  tmpWav: string,
  outBase: string,
  send: SendFn,
): Promise<void> {
  const audio = join(dir, "audio.wav");
  if (!existsSync(audio)) {
    send(200, {
      ok: false,
      error: "this workdir has no audio.wav to re-decode — re-run `clipyk produce`.",
    });
    return;
  }
  const transcriptPath = join(dir, "transcript.json");
  if (!existsSync(transcriptPath)) {
    send(200, {
      ok: false,
      error: "this workdir has no transcript.json to re-stamp — re-run `clipyk produce`.",
    });
    return;
  }
  const planRes = buildRetranscribePlan(ctx, outBase);
  if (!planRes.ok) {
    send(200, { ok: false, error: planRes.error });
    return;
  }
  const plan = planRes.plan;

  const transcript = TranscriptSchema.parse(JSON.parse(await readFile(transcriptPath, "utf8")));
  const range = wordsInSpan(transcript.words, srcIn, srcOut);
  if (range.to === range.from) {
    send(200, {
      ok: true,
      mapping: [],
      reports: ["no transcript words lie wholly inside that range"],
    });
    return;
  }
  await (ctx.opts.sliceAudio ?? extractAudioSpan)(plan.tools, audio, tmpWav, srcIn, srcOut - srcIn);
  const fresh = await plan.decode(tmpWav, {
    ...(plan.language !== undefined ? { language: plan.language } : {}),
    ...(plan.prompt !== undefined ? { prompt: plan.prompt } : {}),
  });
  const restamped = alignRestamp(transcript.words.slice(range.from, range.to), fresh.words, srcIn);
  await atomicWriteJson(transcriptPath, spliceTranscript(transcript, range, restamped.words));
  send(200, { ok: true, mapping: restamped.mapping, reports: restamped.reports });
}

async function handleRetranscribeRange(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  if (ctx.retranscribeBusy) {
    send(409, { error: "a re-transcription is already running" });
    return;
  }
  const parsed = z
    .object({ srcIn: z.number().nonnegative(), srcOut: z.number().nonnegative() })
    .refine((v) => v.srcOut > v.srcIn, { message: "srcOut must be after srcIn" })
    .safeParse(await readRequestJson(req));
  if (!parsed.success) {
    send(400, { error: parsed.error.message });
    return;
  }
  const dir = ctx.workdir;
  const tmpWav = join(dir, "whisper-range.wav");
  const outBase = join(dir, "whisper-range");
  ctx.retranscribeBusy = true;
  try {
    await runRetranscribeRange(
      ctx,
      dir,
      parsed.data.srcIn,
      parsed.data.srcOut,
      tmpWav,
      outBase,
      send,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    send(200, {
      ok: false,
      error: `${message} — run \`clipyk doctor\` if ffmpeg or whisper is the problem.`,
    });
  } finally {
    ctx.retranscribeBusy = false;
    await unlink(tmpWav).catch(() => {});
    await unlink(`${outBase}.json`).catch(() => {});
  }
}

async function handleGetCleanup(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) {
    send(409, { error: "no workdir open" });
    return;
  }
  let cutlist: Segment[] = [];
  try {
    const production = JSON.parse(await readFile(join(ctx.workdir, "production.json"), "utf8")) as {
      cutlist?: unknown;
      cutlistProposed?: unknown;
    };
    const source = Array.isArray(production.cutlistProposed)
      ? production.cutlistProposed
      : production.cutlist;
    if (Array.isArray(source)) {
      cutlist = source.flatMap((s) => {
        const parsed = SegmentSchema.safeParse(s);
        return parsed.success ? [parsed.data] : [];
      });
    }
  } catch {
    // degrade
  }
  send(200, { cutlist });
}

async function handlePostWorkdir(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  if (ctx.renderChild) {
    send(409, { error: "a render is running — cancel it first" });
    return;
  }
  const parsed = z.object({ path: z.string().min(1) }).safeParse(await readRequestJson(req));
  if (!parsed.success) {
    send(400, { error: "expected { path }" });
    return;
  }
  try {
    await ctx.openWorkdir(parsed.data.path);
  } catch (err) {
    send(400, { error: err instanceof Error ? err.message : String(err) });
    return;
  }
  send(200, { ok: true, workdir: ctx.workdir });
}

async function parseDefaultSavePath(req: IncomingMessage): Promise<string | undefined> {
  try {
    const raw = await readRawBody(req);
    if (!raw.trim()) return undefined;
    const body = JSON.parse(raw) as { defaultPath?: string };
    return typeof body.defaultPath === "string" ? body.defaultPath : undefined;
  } catch {
    return undefined;
  }
}

async function handlePickSavePath(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  let startLoc = await parseDefaultSavePath(req);
  if (!startLoc && ctx.workdir) {
    const cmd = await ctx.readCommandRecord();
    startLoc = (cmd ? recordedOutPath(cmd) : null) ?? dirname(ctx.workdir);
  }
  const { pickPath, livePickerDeps } = await import("./interactive/picker");
  const picked = await pickPath("save", livePickerDeps(), startLoc);
  send(200, { path: picked ?? null });
}

async function listClipykWorkdirs(
  dir: string,
): Promise<Array<{ name: string; path: string; isWorkdir: boolean }>> {
  const entries: Array<{ name: string; path: string; isWorkdir: boolean }> = [];
  try {
    const inner = await readdir(join(dir, ".clipyk"), { withFileTypes: true });
    for (const w of inner) {
      if (!w.isDirectory()) continue;
      const path = join(dir, ".clipyk", w.name);
      if (isWorkdir(path)) entries.push({ name: `.clipyk/${w.name}`, path, isWorkdir: true });
    }
  } catch {
    // unreadable convention dir
  }
  return entries;
}

async function collectDirEntries(
  dir: string,
): Promise<Array<{ name: string; path: string; isWorkdir: boolean }>> {
  const names = await readdir(dir, { withFileTypes: true });
  const entries: Array<{ name: string; path: string; isWorkdir: boolean }> = [];
  let hasClipykDir = false;
  for (const d of names) {
    if (!d.isDirectory()) continue;
    if (d.name === ".clipyk") {
      hasClipykDir = true;
    } else if (!d.name.startsWith(".")) {
      const path = join(dir, d.name);
      entries.push({ name: d.name, path, isWorkdir: isWorkdir(path) });
    }
  }
  if (hasClipykDir) {
    entries.push(...(await listClipykWorkdirs(dir)));
  }
  return entries.toSorted((a, b) =>
    a.isWorkdir !== b.isWorkdir ? (a.isWorkdir ? -1 : 1) : a.name.localeCompare(b.name),
  );
}

async function handleGetFs(url: URL, send: SendFn): Promise<void> {
  const dir = resolve(url.searchParams.get("dir") || homedir());
  try {
    const entries = await collectDirEntries(dir);
    const parent = dirname(dir);
    send(200, {
      dir,
      parent: parent === dir ? null : parent,
      isWorkdir: isWorkdir(dir),
      entries: entries.slice(0, 500),
    });
  } catch (err) {
    send(400, { error: err instanceof Error ? err.message : String(err) });
  }
}

type CoreHandler = (
  ctx: EditContext,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
) => Promise<void> | void;

const CORE_ROUTES: Record<string, CoreHandler> = {
  [`GET ${EDIT_HEALTH_PATH}`]: (ctx, _req, _url, send) =>
    send(
      200,
      editHealthBody({ version: packageVersion(), workdir: ctx.workdir, pid: process.pid }),
    ),
  "GET /api/production": (ctx, _req, _url, send) => handleGetProduction(ctx, send),
  "GET /api/usage": (ctx, _req, _url, send) => handleGetUsage(ctx, send),
  "GET /api/transcript": (ctx, _req, _url, send) => handleGetTranscript(ctx, send),
  "POST /api/retranscribe-range": (ctx, req, _url, send) => handleRetranscribeRange(ctx, req, send),
  "GET /api/cleanup": (ctx, _req, _url, send) => handleGetCleanup(ctx, send),
  "POST /api/workdir": (ctx, req, _url, send) => handlePostWorkdir(ctx, req, send),
  "POST /api/pick-save-path": (ctx, req, _url, send) => handlePickSavePath(ctx, req, send),
  "GET /api/fs": (_ctx, _req, url, send) => handleGetFs(url, send),
};

export async function handleCoreRoute(
  ctx: EditContext,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = CORE_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (!handler) return false;
  await handler(ctx, req, url, send);
  return true;
}
