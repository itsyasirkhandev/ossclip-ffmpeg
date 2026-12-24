import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BeatSheetSchema,
  appendUsageRun,
  formatGraphicsAccounting,
  formatUsageLine,
  isAddedKey,
  landscapeLayout,
  loadConfig,
  produceScenes,
  type AiVisualRedaction,
  type BeatSheet,
  type BeatsValidationIssue,
  type LlmProvider,
  type Production,
  type ProviderName,
  type Scene,
  type Transcript,
} from "@clipyk/core";
import { existingProducerStamp } from "./cache-keys";

export async function adoptAndCacheScenesResult(args: {
  result: Awaited<ReturnType<typeof produceScenes>>;
  transcript: Transcript;
  work: string;
  cacheKey: string;
}) {
  const { result, transcript, work, cacheKey } = args;
  const scenes = result.scenes;
  const beatSheet = { hook: result.beatSheet.hook, coverText: result.beatSheet.coverText };
  const fullSheet = result.beatSheet;
  console.log(`▸ hook: ${result.beatSheet.hook}`);
  console.log(
    `▸ planned ${result.beatSheet.moments.length} moments, ${scenes.length} scenes` +
      (result.failures.length > 0 ? ` (${result.failures.length} fell back to TitleCard)` : ""),
  );
  for (const issue of result.beatIssues) console.log(`  ⚠ moment ${issue.moment}: ${issue.issue}`);
  const beatIssues = result.beatIssues;
  const graphicsLine = formatGraphicsAccounting(
    result.graphics.delivered,
    result.graphics.asked,
    transcript,
  );
  await writeFile(join(work, `scenes-${cacheKey}.json`), JSON.stringify(scenes, null, 2));
  await writeFile(
    join(work, `beatsheet-${cacheKey}.json`),
    JSON.stringify(
      {
        ...beatSheet,
        moments: fullSheet.moments,
        ...(result.visualRedactions && result.visualRedactions.length > 0
          ? { visualRedactions: result.visualRedactions }
          : {}),
        graphics: graphicsLine,
        issues: beatIssues,
      },
      null,
      2,
    ),
  );
  return {
    scenes,
    beatSheet,
    fullSheet,
    beatIssues,
    graphicsLine,
    aiZoomRegions: result.zoomRegions,
    aiVisualRedactions: result.visualRedactions,
  };
}

export async function loadCachedBeatSheet(
  beatCache: string,
  redactionsEnabled: boolean,
): Promise<{
  beatSheet?: { hook: string; coverText?: string };
  fullSheet?: BeatSheet;
  graphicsLine?: string;
  beatIssues: BeatsValidationIssue[];
  aiVisualRedactions?: AiVisualRedaction[];
}> {
  if (!existsSync(beatCache)) return { beatIssues: [] };
  const cached = JSON.parse(await readFile(beatCache, "utf8")) as {
    hook: string;
    coverText?: string;
    moments?: unknown;
    visualRedactions?: unknown;
    graphics?: string;
    issues?: BeatsValidationIssue[];
  };
  const sheet = BeatSheetSchema.safeParse({
    hook: cached.hook,
    coverText: cached.coverText,
    moments: cached.moments,
    ...(cached.visualRedactions !== undefined ? { visualRedactions: cached.visualRedactions } : {}),
  });
  const fullSheet = sheet.success ? sheet.data : undefined;
  const cachedRedactions = redactionsEnabled ? fullSheet?.visualRedactions : undefined;
  return {
    beatSheet: { hook: cached.hook, coverText: cached.coverText },
    fullSheet,
    graphicsLine: cached.graphics,
    beatIssues: cached.issues ?? [],
    ...(cachedRedactions?.length ? { aiVisualRedactions: cachedRedactions } : {}),
  };
}

export async function recordUsageAndStamp(
  work: string,
  provider: LlmProvider,
  providerName: ProviderName,
  cfg: ReturnType<typeof loadConfig>,
): Promise<Production["producer"]> {
  console.log(
    provider.usage.length === 0
      ? "▸ llm: no calls — repairs and scenes came from the workdir cache"
      : formatUsageLine(provider.usage, cfg.pricing),
  );
  const logPath = join(work, "usage.json");
  let existing: unknown = {};
  try {
    existing = JSON.parse(await readFile(logPath, "utf8"));
  } catch {
    existing = {};
  }
  const log = appendUsageRun(
    existing,
    { at: new Date().toISOString(), records: provider.usage, provider: providerName },
    cfg.pricing,
  );
  await writeFile(logPath, JSON.stringify(log, null, 2));
  const last = log.runs[log.runs.length - 1]!;
  const answered = provider.usage.filter((r) => !r.failed);
  const priorStamp = existingProducerStamp(work);
  if (answered.length === 0 && priorStamp) return priorStamp;
  const providersSeen = [...new Set(answered.map((r) => r.provider))];
  return {
    provider:
      providersSeen.length > 1
        ? providersSeen.join(" → ")
        : (providersSeen[0] ?? last.provider ?? providerName),
    models: last.models,
    cached: last.cached,
    at: last.at,
  };
}

const STACK_COMPONENTS = new Set<string>(["BulletList", "ChatMock", "TerminalMock"]);
const VARIETY_CYCLE: Array<Scene["layout"]> = [
  "lower-third",
  "split-right",
  "blurred-behind",
  "split-left",
];

function pickVariedLandscapeLayout(sc: Scene, prevLayout: Scene["layout"] | null): Scene["layout"] {
  const want =
    STACK_COMPONENTS.has(sc.component) && sc.layout === "lower-third" ? "split-right" : sc.layout;
  if (want !== prevLayout) return want;
  const alternatives = VARIETY_CYCLE.filter(
    (l) => l !== prevLayout && !(STACK_COMPONENTS.has(sc.component) && l === "lower-third"),
  );
  return alternatives[Math.max(0, VARIETY_CYCLE.indexOf(want)) % alternatives.length]!;
}

export function applyLandscapeLayoutVariety(scenes: Scene[]): void {
  const remapped = scenes.filter((sc) => landscapeLayout(sc.layout) !== sc.layout);
  for (const sc of remapped) {
    console.log(`  ▸ ${sc.id}: ${sc.layout} → ${landscapeLayout(sc.layout)} (landscape)`);
    sc.layout = landscapeLayout(sc.layout);
  }
  if (remapped.length > 0)
    console.log(`▸ ${remapped.length} scene(s) re-laid out for the 16:9 frame`);

  let prevLayout: Scene["layout"] | null = null;
  let varied = 0;
  for (const sc of scenes) {
    if (isAddedKey(sc.id)) continue;
    const want = pickVariedLandscapeLayout(sc, prevLayout);
    if (want !== sc.layout) {
      console.log(`  ▸ ${sc.id}: ${sc.layout} → ${want} (landscape variety)`);
      sc.layout = want;
      varied++;
    }
    prevLayout = want;
  }
  if (varied > 0) console.log(`▸ ${varied} scene(s) re-laid out for variety`);
}
