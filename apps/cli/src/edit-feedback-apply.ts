import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  OverrideDocSchema,
  applyFeedbackWithProvider,
  createTieredProvider,
  fallbackProviderName,
  loadConfig,
  loadFeedbackFile,
  saveFeedbackFile,
  type FeedbackRenderPropsContext,
  type LlmProvider,
  type OverrideDoc,
} from "@ossclip/core";
import { captionRegenProvider } from "./caption-regen-panel";
import type { ChunkRenderWorker } from "./edit-chunk-worker";
import type { SendFn } from "./edit-http";
import { binOnPath } from "./llm-detect";
import { lastFlagValue } from "./thumbnail-panel";

const LlmEffortSchema = z.enum(["low", "medium", "high"]);

async function readOptionalJson(filePath: string): Promise<unknown> {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function extractCommandArgs(cmdRaw: unknown): string[] | null {
  if (typeof cmdRaw !== "object" || cmdRaw === null) return null;
  const args = (cmdRaw as { args?: unknown }).args;
  if (!Array.isArray(args)) return null;
  return args.filter((a): a is string => typeof a === "string");
}

function buildFeedbackProviderOptions(commandArgs: readonly string[], provider: string) {
  const cfg = loadConfig();
  const model = lastFlagValue(commandArgs, ["--llm-model"]);
  const fastModel = lastFlagValue(commandArgs, ["--llm-fast-model"]) ?? cfg.fastModel;
  const effortParsed = LlmEffortSchema.safeParse(lastFlagValue(commandArgs, ["--llm-effort"]));
  const fallback =
    provider === "antigravity"
      ? fallbackProviderName(provider, process.env, binOnPath)
      : undefined;
  return {
    ...(model !== undefined ? { model } : {}),
    ...(fastModel !== undefined ? { fastModel } : {}),
    ...(effortParsed.success ? { effort: effortParsed.data } : {}),
    ...(fallback !== undefined ? { fallback } : {}),
  };
}

async function resolveFeedbackProvider(workdir: string): Promise<LlmProvider> {
  const [usageLog, cmdRaw] = await Promise.all([
    readOptionalJson(join(workdir, "usage.json")),
    readOptionalJson(join(workdir, "command.json")),
  ]);
  const commandArgs = extractCommandArgs(cmdRaw);
  const state = captionRegenProvider({
    usageLog,
    commandArgs,
    env: process.env,
    hasBin: binOnPath,
  });
  if (state.status === "unavailable") {
    throw new Error(state.reason);
  }
  return createTieredProvider(state.provider, buildFeedbackProviderOptions(commandArgs ?? [], state.provider));
}

async function loadApplyContext(workdir: string): Promise<{
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: OverrideDoc;
}> {
  let renderProps: FeedbackRenderPropsContext = {};
  const rawProps = await readOptionalJson(join(workdir, "render-props.json"));
  if (typeof rawProps === "object" && rawProps !== null) {
    renderProps = rawProps as FeedbackRenderPropsContext;
  }
  let overrideDoc = OverrideDocSchema.parse({});
  const rawOverrides = await readOptionalJson(join(workdir, "overrides.json"));
  if (rawOverrides !== null) {
    const parsed = OverrideDocSchema.safeParse(rawOverrides);
    if (parsed.success) overrideDoc = parsed.data;
  }
  return { renderProps, overrideDoc };
}

export async function applyOpenFeedback(
  workdir: string,
  opts: { provider?: LlmProvider; worker?: ChunkRenderWorker } = {},
): Promise<{
  ok: true;
  appliedCount: number;
  resolvedIds: string[];
  summary: string;
  provider: string;
  updatedDoc?: OverrideDoc;
}> {
  const dir = resolve(workdir);
  const doc = await loadFeedbackFile(dir);
  const openComments = doc.comments.filter((c) => c.status === "open");
  if (openComments.length === 0) {
    return {
      ok: true,
      appliedCount: 0,
      resolvedIds: [],
      summary: "No open feedback notes.",
      provider: "none",
    };
  }

  const { renderProps, overrideDoc } = await loadApplyContext(dir);
  const provider = opts.provider ?? (await resolveFeedbackProvider(dir));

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

  if (opts.worker !== undefined) {
    if (
      plan.captionTheme !== undefined ||
      plan.themePatch !== undefined ||
      plan.hiddenRedactionsToAdd.length > 0
    ) {
      await opts.worker.invalidateAllChunks();
    } else {
      const patchedIds = new Set(plan.scenePatches.map((p) => p.sceneId));
      const sceneRanges = (renderProps.sceneCues ?? [])
        .filter((cue) => cue.id !== undefined && patchedIds.has(cue.id) && cue.startSec !== undefined && cue.endSec !== undefined)
        .map((cue) => ({ startSec: cue.startSec!, endSec: cue.endSec! }));
      const ranges = [
        ...openComments
          .filter((c) => resolvedSet.has(c.id))
          .map((c) => ({ startSec: c.timestampSec, endSec: c.endTimestampSec })),
        ...plan.zoomRegionsToAdd.map((z) => ({ startSec: z.startSec, endSec: z.endSec })),
        ...sceneRanges,
      ];
      await opts.worker.invalidateChunksForRanges(ranges);
    }
  }

  return {
    ok: true,
    appliedCount: resolvedIds.length,
    resolvedIds,
    summary: plan.summary,
    provider: provider.name,
    updatedDoc,
  };
}

export async function handlePostFeedbackApply(
  workdir: string,
  worker: ChunkRenderWorker | undefined,
  send: SendFn,
): Promise<void> {
  try {
    const result = await applyOpenFeedback(workdir, { worker });
    send(200, result);
  } catch (err) {
    send(500, { error: err instanceof Error ? err.message : String(err) });
  }
}
