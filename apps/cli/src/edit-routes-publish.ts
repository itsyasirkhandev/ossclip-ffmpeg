import { existsSync } from "node:fs";
import { type IncomingMessage } from "node:http";
import { z } from "zod/v4";
import {
  PLATFORM_DURATION_CAPS_SEC,
  PLATFORM_SIZE_CAP_BYTES,
  captionCap,
  captionForProvider,
  checkDurationCaps,
  createPostizProvider,
  encodeEta,
  ensureDeliveryFile,
  formatUsageLine,
  generateCaptionRegen,
  probe,
  ungroundedTokens,
  type PublishTarget,
  type PublishWhen,
  type YoutubePack,
} from "@clipyk/core";
import { recordedOutPath } from "./cover";
import { lastFlagValue } from "./thumbnail-panel";
import { YOUTUBE_PRIVACIES, buildPublishPosts, readPublishReceipt } from "./publish";
import {
  buildDeliverySource,
  encodeCappedVariants,
  filterSizeCapTargets,
  publishAndWriteReceipt,
} from "./publish-helpers";
import { parseRequestJson, requireWorkdir, type SendFn } from "./edit-http";
import { type EditContext, type LlmRegenResolution } from "./edit-context";

const PublishBodySchema = z.object({
  integrationIds: z.array(z.string()).min(1),
  at: z.string().optional(),
  captions: z.record(z.string(), z.string()).optional(),
  force: z.boolean().optional(),
  delivery: z.enum(["auto", "master"]).optional(),
  youtubePrivacy: z.enum(YOUTUBE_PRIVACIES).optional(),
});

async function probeDurationLenient(ctx: EditContext, out: string | null): Promise<number | null> {
  if (out === null || !existsSync(out)) return null;
  try {
    return (await (ctx.opts.probeVideo ?? probe)(ctx.publishTools(), out)).duration;
  } catch {
    return null;
  }
}

function resolvePublishTarget(
  ctx: EditContext,
  send: SendFn,
  onUnconfigured: (message: string) => void,
): {
  workdir: string;
  configured: Extract<ReturnType<EditContext["resolvePublishConfig"]>, { ok: true }>;
} | null {
  const workdir = requireWorkdir(ctx.workdir, send);
  if (!workdir) return null;
  const configured = ctx.resolvePublishConfig();
  if (!configured.ok) {
    onUnconfigured(configured.message);
    return null;
  }
  return { workdir, configured };
}

async function handleGetPublish(ctx: EditContext, send: SendFn): Promise<void> {
  const target = resolvePublishTarget(ctx, send, (reason) =>
    send(200, { configured: false, reason }),
  );
  if (!target) return;
  const { workdir, configured } = target;
  const cmd = await ctx.readCommandRecord();
  const out = cmd ? recordedOutPath(cmd) : null;
  const [pack, durationSec] = await Promise.all([
    ctx.currentYoutubePack(),
    probeDurationLenient(ctx, out),
  ]);
  try {
    const provider = createPostizProvider({
      baseUrl: configured.baseUrl,
      apiKey: configured.apiKey,
      fetchImpl: ctx.opts.publishFetch,
    });
    const targets = await provider.listTargets();
    const integrations = targets.map((t) => ({
      ...t,
      caption: pack !== null ? captionForProvider(pack, t.provider) : "",
      durationCapSec: PLATFORM_DURATION_CAPS_SEC[t.provider] ?? null,
      sizeCapBytes: PLATFORM_SIZE_CAP_BYTES[t.provider] ?? null,
    }));
    send(200, {
      configured: true,
      reachable: true,
      integrations,
      packAvailable: pack !== null,
      outPathExists: out !== null && existsSync(out),
      durationSec,
      receipt: await readPublishReceipt(workdir),
    });
  } catch (err) {
    send(200, {
      configured: true,
      reachable: false,
      reason: err instanceof Error ? err.message : String(err),
    });
  }
}

function parsePublishWhen(
  at: string | undefined,
): { ok: true; when: PublishWhen } | { ok: false; error: string } {
  if (at === undefined) return { ok: true, when: { kind: "now" } };
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return { ok: false, error: `not an ISO-8601 time: "${at}"` };
  if (ms <= Date.now()) return { ok: false, error: `schedule time already passed: "${at}"` };
  return { ok: true, when: { kind: "at", iso: new Date(ms).toISOString() } };
}

async function encodeServerDeliveryFiles(
  ctx: EditContext,
  wd: string,
  tools: { ffmpegPath: string; ffprobePath: string },
  out: string,
  duration: number,
  capGroups: Map<number, PublishTarget[]>,
): Promise<{ uploadPath: string; cappedPaths: Map<number, string> }> {
  const runEnsure = async (sizeCapBytes?: number): ReturnType<typeof ensureDeliveryFile> => {
    let currentFile: string | null = null;
    ctx.publishProgress = { phase: "encoding", pct: 0, etaSec: null, speed: null, file: null };
    return (ctx.opts.ensureDelivery ?? ensureDeliveryFile)(tools, wd, out, {
      ...(sizeCapBytes !== undefined ? { sizeCapBytes } : {}),
      onStart: (name) => {
        currentFile = name;
        ctx.publishProgress = { phase: "encoding", pct: 0, etaSec: null, speed: null, file: name };
      },
      onProgress: (p) => {
        ctx.publishProgress = {
          phase: "encoding",
          pct:
            p.outTimeSec !== undefined && duration > 0
              ? Math.min(100, Math.round((p.outTimeSec / duration) * 100))
              : null,
          etaSec:
            p.outTimeSec !== undefined && p.speed !== undefined
              ? encodeEta(duration, p.outTimeSec, p.speed)
              : null,
          speed: p.speed ?? null,
          file: currentFile,
        };
      },
    });
  };
  const uploadPath = (await runEnsure()).path;
  const cappedPaths = await encodeCappedVariants(capGroups, runEnsure);
  return { uploadPath, cappedPaths };
}

function applyServerDurationCaps(
  picked: PublishTarget[],
  duration: number,
): { kept: PublishTarget[]; dropped: Array<Record<string, unknown>> } {
  const violations = checkDurationCaps(picked, duration);
  const dropped: Array<Record<string, unknown>> = violations.map((v) => ({
    id: v.target.id,
    provider: v.target.provider,
    name: v.target.name,
    capSec: v.capSec,
  }));
  if (violations.length === 0) return { kept: picked, dropped };
  const over = new Set(violations.map((v) => v.target.id));
  return { kept: picked.filter((t) => !over.has(t.id)), dropped };
}

async function resolvePublishTargetsAndCaps(
  ctx: EditContext,
  provider: ReturnType<typeof createPostizProvider>,
  data: z.infer<typeof PublishBodySchema>,
  out: string,
): Promise<
  | { ok: false; error: string; dropped: Array<Record<string, unknown>> }
  | {
      ok: true;
      picked: PublishTarget[];
      capGroups: Map<number, PublishTarget[]>;
      dropped: Array<Record<string, unknown>>;
      duration: number;
    }
> {
  const targets = await provider.listTargets();
  const initialPicked = data.integrationIds.map((id) => {
    const hit = targets.find((t) => t.id === id);
    if (!hit) throw new Error(`no integration with id "${id}" in Postiz`);
    return hit;
  });
  const masterProbe = await (ctx.opts.probeVideo ?? probe)(ctx.publishTools(), out);
  const { kept: afterDuration, dropped } = applyServerDurationCaps(
    initialPicked,
    masterProbe.duration,
  );
  if (afterDuration.length === 0) {
    return {
      ok: false,
      error: `every picked channel refuses a ${Math.round(masterProbe.duration)}s video — nothing to publish`,
      dropped,
    };
  }
  const src = await buildDeliverySource(out, masterProbe);
  const filtered = filterSizeCapTargets(afterDuration, src, data.delivery ?? "auto");
  for (const u of filtered.unattainable) {
    for (const t of u.group) {
      dropped.push({
        id: t.id,
        provider: t.provider,
        name: t.name,
        sizeCapBytes: u.capBytes,
        reason: "size",
      });
    }
  }
  if (filtered.picked.length === 0) {
    return {
      ok: false,
      error: `every picked channel's size cap is unattainable for a ${Math.round(masterProbe.duration)}s video — nothing to publish`,
      dropped,
    };
  }
  return {
    ok: true,
    picked: filtered.picked,
    capGroups: filtered.capGroups,
    dropped,
    duration: masterProbe.duration,
  };
}

async function executePostPublish(
  ctx: EditContext,
  configured: { baseUrl: string; apiKey: string },
  data: z.infer<typeof PublishBodySchema>,
  when: PublishWhen,
  out: string,
  pack: YoutubePack,
  send: SendFn,
): Promise<void> {
  const wd = ctx.workdir!;
  const provider = createPostizProvider({
    baseUrl: configured.baseUrl,
    apiKey: configured.apiKey,
    fetchImpl: ctx.opts.publishFetch,
  });
  const capRes = await resolvePublishTargetsAndCaps(ctx, provider, data, out);
  if (!capRes.ok) {
    send(412, { error: capRes.error, dropped: capRes.dropped });
    return;
  }

  const posts = buildPublishPosts(
    pack,
    capRes.picked,
    data.youtubePrivacy !== undefined ? { youtubePrivacy: data.youtubePrivacy } : {},
  ).map((p) => ({ ...p, caption: data.captions?.[p.target.id] ?? p.caption }));
  const { uploadPath, cappedPaths } =
    data.delivery === "master"
      ? { uploadPath: out, cappedPaths: new Map<number, string>() }
      : await encodeServerDeliveryFiles(
          ctx,
          wd,
          ctx.publishTools(),
          out,
          capRes.duration,
          capRes.capGroups,
        );
  ctx.publishProgress = { phase: "uploading", pct: null, etaSec: null, speed: null, file: null };
  const result = await publishAndWriteReceipt(provider, wd, {
    videoPath: uploadPath,
    posts,
    cappedPaths,
    when,
  });
  send(200, { ok: true, receipt: result, dropped: capRes.dropped });
}

async function checkPostPublishArtifacts(
  ctx: EditContext,
  force: boolean | undefined,
): Promise<
  | { ok: false; code: number; body: Record<string, unknown> }
  | { ok: true; out: string; pack: YoutubePack }
> {
  const cmd = await ctx.readCommandRecord();
  const out = cmd ? recordedOutPath(cmd) : null;
  if (out === null || !existsSync(out)) {
    return {
      ok: false,
      code: 412,
      body: { error: "no finished render to publish — render first" },
    };
  }
  const pack = await ctx.currentYoutubePack();
  if (pack === null) {
    return {
      ok: false,
      code: 412,
      body: { error: "no YouTube pack — approve one in the SEO panel first" },
    };
  }
  const receipt = await readPublishReceipt(ctx.workdir!);
  if (receipt !== null && force !== true) {
    return {
      ok: false,
      code: 412,
      body: {
        error: `already published on ${receipt.publishedAt} — pass force to publish again`,
        receipt,
      },
    };
  }
  return { ok: true, out, pack };
}

async function handlePostPublish(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const target = resolvePublishTarget(ctx, send, (error) => send(412, { error }));
  if (!target) return;
  const { configured } = target;
  const data = await parseRequestJson(req, send, PublishBodySchema);
  if (data === null) return;
  const whenRes = parsePublishWhen(data.at);
  if (!whenRes.ok) {
    send(400, { error: whenRes.error });
    return;
  }

  const artifacts = await checkPostPublishArtifacts(ctx, data.force);
  if (!artifacts.ok) {
    send(artifacts.code, artifacts.body);
    return;
  }
  try {
    await executePostPublish(
      ctx,
      configured,
      data,
      whenRes.when,
      artifacts.out,
      artifacts.pack,
      send,
    );
  } catch (err) {
    send(502, { error: err instanceof Error ? err.message : String(err) });
  } finally {
    ctx.publishProgress = null;
  }
}

async function readTranscriptForCaptionRegen(
  ctx: EditContext,
  workdir: string,
): Promise<{ words: Array<{ text: string }> } | null> {
  const heard = await ctx.heardWords(workdir);
  return heard.length > 0 ? { words: heard } : null;
}

async function runCaptionRegeneration(
  ctx: EditContext,
  llm: Extract<LlmRegenResolution, { ok: true }>,
  data: { network: string; instruction: string; currentCaption: string },
  transcript: { words: Array<{ text: string }> },
  speaker: string | undefined,
  send: SendFn,
): Promise<void> {
  const result = await ctx.runLlmAndRecordUsage(llm, (provider) =>
    generateCaptionRegen(provider, {
      network: data.network,
      currentCaption: data.currentCaption,
      instruction: data.instruction,
      transcriptText: transcript.words.map((w) => w.text).join(" "),
      charCap: captionCap(data.network),
    }),
  );
  if (!result.ok) {
    send(200, { ok: false, error: result.error });
    return;
  }
  const notes = [...new Set(ungroundedTokens(result.value, transcript, speaker))].map(
    (token) => `⚠ grounding: "${token}" — not in the take`,
  );
  send(200, {
    ok: true,
    caption: result.value,
    usage: formatUsageLine(llm.provider.usage, result.pricing),
    notes,
  });
}

async function handleRegenerateCaption(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const workdir = requireWorkdir(ctx.workdir, send);
  if (!workdir) return;
  if (ctx.captionRegenBusy) {
    send(409, { error: "a caption regeneration is already running" });
    return;
  }
  const data = await parseRequestJson(
    req,
    send,
    z.object({
      network: z.string().min(1),
      instruction: z.string().min(1),
      currentCaption: z.string(),
    }),
  );
  if (data === null) return;
  const transcript = await readTranscriptForCaptionRegen(ctx, workdir);
  if (transcript === null) {
    send(412, {
      error:
        "no transcript in this workdir — the rewrite would have nothing to ground against; re-run `clipyk produce`.",
    });
    return;
  }
  const cmd = await ctx.readCommandRecord();
  const llm = await ctx.resolveLlmRegenProvider(cmd);
  if (!llm.ok) {
    send(412, { error: llm.error });
    return;
  }

  ctx.captionRegenBusy = true;
  try {
    const speaker = lastFlagValue(cmd?.args ?? [], ["--speaker"]);
    await runCaptionRegeneration(ctx, llm, data, transcript, speaker, send);
  } finally {
    ctx.captionRegenBusy = false;
  }
}

type PublishHandler = (
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
) => Promise<void> | void;

const PUBLISH_ROUTES: Record<string, PublishHandler> = {
  "GET /api/publish": (ctx, _req, send) => handleGetPublish(ctx, send),
  "POST /api/publish": (ctx, req, send) => handlePostPublish(ctx, req, send),
  "GET /api/publish/progress": (ctx, _req, send) => send(200, { progress: ctx.publishProgress }),
  "POST /api/publish/regenerate": (ctx, req, send) => handleRegenerateCaption(ctx, req, send),
};

export async function handlePublishRoute(
  ctx: EditContext,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const handler = PUBLISH_ROUTES[`${req.method ?? "GET"} ${url.pathname}`];
  if (!handler) return false;
  await handler(ctx, req, send);
  return true;
}
