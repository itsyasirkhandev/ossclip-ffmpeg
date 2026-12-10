import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  OverrideDocSchema,
  applyFeedbackWithProvider,
  createTieredProvider,
  defaultProviderName,
  emptyOverrideDoc,
  loadFeedbackFile,
  saveFeedbackFile,
  type FeedbackRenderPropsContext,
  type LlmProvider,
} from "@ossclip/core";
import type { ChunkRenderWorker } from "./edit-chunk-worker";
import type { SendFn } from "./edit-http";
import { binOnPath } from "./llm-detect";

async function loadApplyContext(workdir: string): Promise<{
  renderProps: FeedbackRenderPropsContext;
  overrideDoc: ReturnType<typeof emptyOverrideDoc>;
}> {
  let renderProps: FeedbackRenderPropsContext = {};
  const propsPath = join(workdir, "render-props.json");
  if (existsSync(propsPath)) {
    try {
      renderProps = JSON.parse(await readFile(propsPath, "utf8")) as FeedbackRenderPropsContext;
    } catch {
      // ignore malformed render-props.json
    }
  }
  let overrideDoc = emptyOverrideDoc();
  const overridesPath = join(workdir, "overrides.json");
  if (existsSync(overridesPath)) {
    const parsed = OverrideDocSchema.safeParse(JSON.parse(await readFile(overridesPath, "utf8")));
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
  const provider =
    opts.provider ?? createTieredProvider(defaultProviderName(process.env, (bin) => binOnPath(bin)));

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
    if (plan.captionTheme !== undefined || plan.themePatch !== undefined) {
      await opts.worker.invalidateAllChunks();
    } else {
      const ranges = [
        ...openComments
          .filter((c) => resolvedSet.has(c.id))
          .map((c) => ({ startSec: c.timestampSec, endSec: c.endTimestampSec })),
        ...plan.zoomRegionsToAdd.map((z) => ({ startSec: z.startSec, endSec: z.endSec })),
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
