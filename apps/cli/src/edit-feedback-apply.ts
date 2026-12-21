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
  mapFromKeptSpans,
  saveFeedbackFile,
  type FeedbackComment,
  type FeedbackProductionContext,
  type FeedbackRenderPropsContext,
  type FeedbackRevisionPlan,
  type FeedbackTranscriptContext,
  type LlmProvider,
  type OverrideDoc,
} from "@clipyk/core";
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
    provider === "antigravity" ? fallbackProviderName(provider, process.env, binOnPath) : undefined;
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
  return createTieredProvider(
    state.provider,
    buildFeedbackProviderOptions(commandArgs ?? [], state.provider),
  );
}

function asObject<T>(raw: unknown): T | undefined {
  return typeof raw === "object" && raw !== null ? (raw as T) : undefined;
}

async function loadApplyContext(workdir: string): Promise<{
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: OverrideDoc;
  transcript: FeedbackTranscriptContext | undefined;
  production: FeedbackProductionContext | undefined;
}> {
  const [rawProps, rawOverrides, rawTranscript, rawProduction] = await Promise.all([
    readOptionalJson(join(workdir, "render-props.json")),
    readOptionalJson(join(workdir, "overrides.json")),
    readOptionalJson(join(workdir, "transcript.json")),
    readOptionalJson(join(workdir, "production.json")),
  ]);
  const renderProps = asObject<FeedbackRenderPropsContext>(rawProps) ?? {};
  const parsedOverrides = rawOverrides !== null ? OverrideDocSchema.safeParse(rawOverrides) : null;
  const overrideDoc = parsedOverrides?.success ? parsedOverrides.data : OverrideDocSchema.parse({});
  return {
    renderProps,
    overrideDoc,
    transcript: asObject<FeedbackTranscriptContext>(rawTranscript),
    production: asObject<FeedbackProductionContext>(rawProduction),
  };
}

function hasGlobalVisualChange(plan: FeedbackRevisionPlan): boolean {
  return [
    plan.captionTheme,
    plan.captionsHidden,
    plan.graphicsHidden,
    plan.colorGrade,
    plan.frameStylePatch,
    plan.themePatch,
  ].some((v) => v !== undefined);
}

function hasTimelineStructureChange(plan: FeedbackRevisionPlan): boolean {
  if (plan.cleanupPatch !== undefined) return true;
  return [
    plan.hiddenRedactionsToAdd,
    plan.hiddenScreenFocusToAdd,
    plan.cutsToAdd,
    plan.cutsToRemoveIndices,
    plan.splitsToAdd,
    plan.takeLooksToAdd,
    plan.sfxAdded,
    plan.sfxEdits,
    plan.overlayAdded,
    plan.overlayEdits,
    plan.captionRangeEditsToAdd,
    plan.captionLineTimingPatches,
  ].some((arr) => arr.length > 0);
}

function shouldInvalidateAllChunks(plan: FeedbackRevisionPlan): boolean {
  return hasGlobalVisualChange(plan) || hasTimelineStructureChange(plan);
}

function mapSourceWindowsToOutput(
  windows: readonly { srcStart: number; srcEnd: number }[],
  spans: FeedbackRenderPropsContext["spans"],
): { startSec: number; endSec: number }[] {
  if (windows.length === 0) return [];
  const map = spans && spans.length > 0 ? mapFromKeptSpans(spans) : null;
  return windows.map((w) =>
    map === null
      ? { startSec: w.srcStart, endSec: w.srcEnd }
      : { startSec: map.toOutputClamped(w.srcStart), endSec: map.toOutputClamped(w.srcEnd) },
  );
}

function captionKeyWindows(
  edits: readonly { key: string }[],
): { srcStart: number; srcEnd: number }[] {
  const out: { srcStart: number; srcEnd: number }[] = [];
  for (const item of edits) {
    const ms = Number(item.key.slice(1));
    if (!Number.isFinite(ms) || ms < 0) continue;
    const sec = ms / 1000;
    out.push({ srcStart: Math.max(0, sec - 0.5), srcEnd: sec + 0.5 });
  }
  return out;
}

function removedZoomRanges(
  removeIds: readonly string[],
  overrideDoc: OverrideDoc,
  renderProps: FeedbackRenderPropsContext,
): { startSec: number; endSec: number }[] {
  if (removeIds.length === 0) return [];
  const removeSet = new Set(removeIds);
  const existing = (overrideDoc.zoomRegions ?? renderProps.zoomRegions ?? []) as readonly {
    id?: string;
    startSec?: number;
    endSec?: number;
  }[];
  return existing
    .filter(
      (zr) =>
        zr.id !== undefined &&
        removeSet.has(zr.id) &&
        zr.startSec !== undefined &&
        zr.endSec !== undefined,
    )
    .map((zr) => ({ startSec: zr.startSec!, endSec: zr.endSec! }));
}

function collectInvalidationRanges(
  plan: FeedbackRevisionPlan,
  openComments: readonly FeedbackComment[],
  resolvedSet: ReadonlySet<string>,
  renderProps: FeedbackRenderPropsContext,
  overrideDoc: OverrideDoc,
): { startSec: number; endSec?: number }[] {
  const patchedIds = new Set(plan.scenePatches.map((p) => p.sceneId));
  const sceneRanges = (renderProps.sceneCues ?? [])
    .filter(
      (cue) =>
        cue.id !== undefined &&
        patchedIds.has(cue.id) &&
        cue.startSec !== undefined &&
        cue.endSec !== undefined,
    )
    .map((cue) => ({ startSec: cue.startSec!, endSec: cue.endSec! }));
  const movedSceneWindows = plan.scenePatches
    .map((p) => p.timing)
    .filter(
      (t): t is { srcStart: number; srcEnd: number } => t !== undefined && t.srcEnd > t.srcStart,
    );
  const srcWindows = [
    ...plan.redactionsToAdd,
    ...plan.screenFocusToAdd,
    ...plan.addedScenesToAdd,
    ...movedSceneWindows,
    ...captionKeyWindows(plan.captionEditsToAdd),
    ...captionKeyWindows(plan.captionWordsToHide),
  ];
  return [
    ...openComments
      .filter((c) => resolvedSet.has(c.id))
      .map((c) => ({ startSec: c.timestampSec, endSec: c.endTimestampSec })),
    ...plan.zoomRegionsToAdd.map((zr) => ({ startSec: zr.startSec, endSec: zr.endSec })),
    ...removedZoomRanges(plan.zoomRegionIdsToRemove, overrideDoc, renderProps),
    ...sceneRanges,
    ...mapSourceWindowsToOutput(srcWindows, renderProps.spans),
  ];
}

export async function applyOpenFeedback(
  workdir: string,
  opts: { provider?: LlmProvider; worker?: ChunkRenderWorker } = {},
): Promise<{
  ok: true;
  appliedCount: number;
  resolvedIds: string[];
  unresolvedNotes: Array<{ id: string; reason: string }>;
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
      unresolvedNotes: [],
      summary: "No open feedback notes.",
      provider: "none",
    };
  }

  const [{ renderProps, overrideDoc, transcript, production }, provider] = await Promise.all([
    loadApplyContext(dir),
    opts.provider ? Promise.resolve(opts.provider) : resolveFeedbackProvider(dir),
  ]);

  const { plan, updatedDoc, resolvedIds, unresolvedNotes } = await applyFeedbackWithProvider({
    provider,
    comments: openComments,
    workdir: dir,
    renderProps,
    overrideDoc,
    ...(transcript !== undefined ? { transcript } : {}),
    ...(production !== undefined ? { production } : {}),
  });

  await writeFile(join(dir, "overrides.json"), `${JSON.stringify(updatedDoc, null, 2)}\n`, "utf8");
  const resolvedSet = new Set(resolvedIds);
  const unresolvedMap = new Map(unresolvedNotes.map((u) => [u.id, u.reason]));
  const fallbackNote =
    resolvedSet.size === 0 && unresolvedMap.size === 0 && plan.summary.trim().length > 0
      ? plan.summary.trim()
      : undefined;
  const nextComments = doc.comments.map((c) => {
    if (resolvedSet.has(c.id)) {
      const { aiNote: _cleared, ...rest } = c;
      return { ...rest, status: "resolved" as const };
    }
    if (c.status === "open") {
      const reason = unresolvedMap.get(c.id) ?? fallbackNote;
      if (reason !== undefined) {
        return { ...c, status: "open" as const, aiNote: reason };
      }
    }
    return c;
  });
  await saveFeedbackFile(dir, { version: 1, comments: nextComments });

  if (opts.worker !== undefined) {
    if (shouldInvalidateAllChunks(plan)) {
      await opts.worker.invalidateAllChunks();
    } else {
      await opts.worker.invalidateChunksForRanges(
        collectInvalidationRanges(plan, openComments, resolvedSet, renderProps, overrideDoc),
      );
    }
  }

  return {
    ok: true,
    appliedCount: resolvedIds.length,
    resolvedIds,
    unresolvedNotes,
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
