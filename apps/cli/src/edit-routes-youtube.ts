import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { type IncomingMessage } from "node:http";
import { join } from "node:path";
import { z } from "zod/v4";
import {
  YOUTUBE_PROMPT_VERSION,
  YoutubePackSchema,
  formatUsageLine,
  formatYoutubeMarkdown,
  generateYoutubePack,
  loadConfig,
  readCoverProvenance,
  trimTagsToLimit,
  type YoutubePack,
} from "@ossclip/core";
import { lastFlagValue } from "./thumbnail-panel";
import { atomicWriteJson, readRequestJson, type SendFn } from "./edit-http";
import { type EditContext, type LlmRegenResolution } from "./edit-context";

async function readTranscriptWordsForPack(
  workdir: string,
): Promise<{ words: Array<{ text: string }>; lastWordEnd: number | null }> {
  let words: Array<{ text: string }> = [];
  let lastWordEnd: number | null = null;
  try {
    const raw = JSON.parse(await readFile(join(workdir, "transcript.json"), "utf8")) as {
      words?: unknown;
    };
    if (Array.isArray(raw.words)) {
      words = raw.words.filter(
        (w): w is { text: string } => typeof (w as { text?: unknown } | null)?.text === "string",
      );
      for (const w of raw.words) {
        const end = (w as { end?: unknown } | null)?.end;
        if (typeof end === "number" && Number.isFinite(end)) {
          lastWordEnd = Math.max(lastWordEnd ?? 0, end);
        }
      }
    }
  } catch {
    // absent/corrupt
  }
  return { words, lastWordEnd };
}

async function resolvePackDuration(propsPath: string, lastWordEnd: number | null): Promise<number | null> {
  try {
    const props = JSON.parse(await readFile(propsPath, "utf8")) as { outputDurationSec?: unknown };
    if (typeof props.outputDurationSec === "number" && Number.isFinite(props.outputDurationSec) && props.outputDurationSec > 0) {
      return props.outputDurationSec;
    }
  } catch {
    // fallback below
  }
  return lastWordEnd !== null && lastWordEnd > 0 ? lastWordEnd : null;
}

function nonEmptyString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim().length > 0 ? v : undefined;
}

async function readBeatSheetFields(beatCache: string | null): Promise<{ hook?: string; coverText?: string }> {
  if (beatCache === null) return {};
  try {
    const sheet = JSON.parse(await readFile(beatCache, "utf8")) as { hook?: unknown; coverText?: unknown };
    const hook = nonEmptyString(sheet.hook);
    const coverText = nonEmptyString(sheet.coverText);
    return { ...(hook ? { hook } : {}), ...(coverText ? { coverText } : {}) };
  } catch {
    return {};
  }
}

async function readBeatSheetSteer(
  ctx: EditContext,
  workdir: string,
): Promise<{ hook?: string; coverText?: string }> {
  const beatCache = await ctx.newestWorkdirFile((n) => n.startsWith("beatsheet-") && n.endsWith(".json"));
  const steer = await readBeatSheetFields(beatCache);
  if (steer.coverText !== undefined) return steer;
  const provenance = await readCoverProvenance(workdir);
  const coverText = nonEmptyString(provenance?.text);
  return coverText ? { ...steer, coverText } : steer;
}

async function handleGetYoutube(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) return send(409, { error: "no workdir open" });
  const pack = await ctx.currentYoutubePack();
  send(200, {
    available: pack !== null,
    ...(pack === null ? { reason: "no-pack" as const } : {}),
    pack,
    mdPath: await ctx.recordedArtifactPath(".youtube.md"),
  });
}

async function handlePutYoutube(ctx: EditContext, req: IncomingMessage, send: SendFn): Promise<void> {
  if (!ctx.workdir) return send(409, { error: "no workdir open" });
  const parsed = z.object({ pack: YoutubePackSchema }).safeParse(await readRequestJson(req));
  if (!parsed.success) return send(400, { error: parsed.error.message });
  const pack: YoutubePack = {
    ...parsed.data.pack,
    tags: trimTagsToLimit(parsed.data.pack.tags),
  };
  await atomicWriteJson(ctx.approvedPackPath(), pack);
  const mdPath = await ctx.recordedArtifactPath(".youtube.md");
  if (mdPath !== null) await writeFile(mdPath, formatYoutubeMarkdown(pack));
  send(200, { ok: true, mdPath });
}

interface PackGenContext {
  words: Array<{ text: string }>;
  durationSec: number;
  intent?: string;
  audience?: string;
  steer: { hook?: string; coverText?: string };
}

async function resolvePackGenInputs(
  ctx: EditContext,
  cmdArgs: readonly string[],
): Promise<{ ok: false; error: string } | { ok: true; input: PackGenContext }> {
  const { words, lastWordEnd } = await readTranscriptWordsForPack(ctx.workdir!);
  if (words.length === 0) {
    return { ok: false, error: "no transcript in this workdir — the pack would have nothing to ground against; re-run `ossclip produce`." };
  }
  const durationSec = await resolvePackDuration(ctx.propsPath(), lastWordEnd);
  if (durationSec === null) {
    return { ok: false, error: "cannot determine the video's duration — re-run `ossclip produce`." };
  }
  const cfg = (ctx.opts.loadCfg ?? loadConfig)();
  const intent = lastFlagValue(cmdArgs, ["--intent"]);
  const audience = lastFlagValue(cmdArgs, ["--audience"]) ?? nonEmptyString(cfg.audience);
  const steer = await readBeatSheetSteer(ctx, ctx.workdir!);
  return { ok: true, input: { words, durationSec, intent, audience, steer } };
}

async function runYoutubePackGeneration(
  ctx: EditContext,
  llm: Extract<LlmRegenResolution, { ok: true }>,
  input: PackGenContext,
  send: SendFn,
): Promise<void> {
  const result = await ctx.runLlmAndRecordUsage(llm, (provider) =>
    generateYoutubePack(provider, {
      transcriptText: input.words.map((w) => w.text).join(" "),
      ...(input.intent !== undefined ? { intent: input.intent } : {}),
      ...input.steer,
      ...(input.audience !== undefined ? { audience: input.audience } : {}),
      durationSec: input.durationSec,
    }),
  );
  if (!result.ok) return send(200, { ok: false, error: result.error });
  const key = createHash("sha1")
    .update(JSON.stringify([YOUTUBE_PROMPT_VERSION, llm.providerName, input.intent ?? "", input.audience ?? "", input.words.map((w) => w.text)]))
    .digest("hex")
    .slice(0, 8);
  await atomicWriteJson(join(ctx.workdir!, `youtube-${key}.json`), result.value);
  send(200, { ok: true, usage: formatUsageLine(llm.provider.usage, result.pricing) });
}

async function handleGenerateYoutube(ctx: EditContext, send: SendFn): Promise<void> {
  if (!ctx.workdir) return send(409, { error: "no workdir open" });
  if (ctx.packGenBusy) return send(409, { error: "a caption-pack generation is already running" });
  const cmd = await ctx.readCommandRecord();
  const prep = await resolvePackGenInputs(ctx, cmd?.args ?? []);
  if (!prep.ok) return send(412, { error: prep.error });
  const llm = await ctx.resolveLlmRegenProvider(cmd);
  if (!llm.ok) return send(412, { error: llm.error });
  ctx.packGenBusy = true;
  try {
    await runYoutubePackGeneration(ctx, llm, prep.input, send);
  } finally {
    ctx.packGenBusy = false;
  }
}

type YoutubeHandler = (ctx: EditContext, req: IncomingMessage, send: SendFn) => Promise<void> | void;

const YOUTUBE_ROUTES: Record<string, YoutubeHandler> = {
  "GET /api/youtube": (ctx, _req, send) => handleGetYoutube(ctx, send),
  "PUT /api/youtube": (ctx, req, send) => handlePutYoutube(ctx, req, send),
  "POST /api/youtube/generate": (ctx, _req, send) => handleGenerateYoutube(ctx, send),
};

export async function handleYoutubeRoute(
  ctx: EditContext,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = YOUTUBE_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (!handler) return false;
  await handler(ctx, req, send);
  return true;
}
