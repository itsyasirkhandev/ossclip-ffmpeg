import type { FeedbackComment } from "./feedback";
import type { OverrideDoc } from "./overrides";
import type {
  StudioAssetKind,
  StudioGraphicMeta,
  StudioIndexedAsset,
  StudioOverrideDiff,
  StudioTaste,
  StudioVideoSummary,
} from "./studio-schema";

export interface StudioSceneRef {
  id?: string;
  component?: string;
}

export interface StudioTasteScanInput {
  assets?: readonly StudioIndexedAsset[];
  referenceThumbnailPaths?: readonly string[];
}

function colorGradeLabelFromOverride(grade: OverrideDoc["colorGrade"]): string | undefined {
  if (grade === false) return "off";
  return grade ? (grade.preset ?? grade.lut) : undefined;
}

function collectThemeOverrides(theme: OverrideDoc["theme"] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!theme) return out;
  for (const [key, value] of Object.entries(theme)) {
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return out;
}

function collectFeedbackRules(feedback: readonly FeedbackComment[] | undefined): string[] {
  if (!feedback || feedback.length === 0) return [];
  const sorted = feedback.toSorted((a, b) =>
    a.status === b.status ? 0 : a.status === "resolved" ? -1 : 1,
  );
  const seen = new Set<string>();
  const rules: string[] = [];
  for (const item of sorted) {
    const note = item.note.trim();
    if (!note) continue;
    const formatted = item.target?.kind ? `[${item.target.kind}] ${note}` : note;
    const key = formatted.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push(formatted);
  }
  return rules;
}

function indexSceneComponents(scenes: readonly StudioSceneRef[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const scene of scenes) {
    if (scene.id && scene.component) map.set(scene.id, scene.component);
  }
  return map;
}

function summarizeSceneOverrides(
  sceneOverrides: OverrideDoc["scenes"] | undefined,
  scenes: readonly StudioSceneRef[],
): {
  removedSceneCount: number;
  editedSceneCount: number;
  removedSceneComponents: string[];
} {
  const componentById = indexSceneComponents(scenes);
  const entries = Object.entries(sceneOverrides ?? {});
  const hiddenEntries = entries.filter(([, patch]) => patch.hidden === true);
  const editedEntries = entries.filter(
    ([, patch]) => patch.hidden !== true && Object.keys(patch).length > 0,
  );
  const removedSceneComponents = [
    ...new Set(
      hiddenEntries.map(([id]) => componentById.get(id)).filter((c): c is string => Boolean(c)),
    ),
  ];
  return {
    removedSceneCount: hiddenEntries.length,
    editedSceneCount: editedEntries.length,
    removedSceneComponents,
  };
}

export function extractOverrideDiff(args: {
  overrides?: Partial<OverrideDoc>;
  scenes?: readonly StudioSceneRef[];
  feedback?: readonly FeedbackComment[];
}): StudioOverrideDiff {
  const { overrides, scenes = [], feedback } = args;
  const sceneStats = summarizeSceneOverrides(overrides?.scenes, scenes);
  const addedScenes = overrides?.addedScenes ?? [];
  const addedSceneComponents = [
    ...new Set(addedScenes.map((s) => s.component).filter((c): c is string => Boolean(c))),
  ];
  const colorGradeChanged = colorGradeLabelFromOverride(overrides?.colorGrade);
  const diff: StudioOverrideDiff = {
    ...sceneStats,
    addedSceneCount: addedScenes.length,
    addedSceneComponents,
    themeOverrides: collectThemeOverrides(overrides?.theme),
    feedbackRules: collectFeedbackRules(feedback),
  };
  if (overrides?.captionTheme) diff.captionThemeChanged = overrides.captionTheme;
  if (colorGradeChanged) diff.colorGradeChanged = colorGradeChanged;
  if (overrides?.captionsHidden !== undefined) diff.captionsHidden = overrides.captionsHidden;
  if (overrides?.graphicsHidden !== undefined) diff.graphicsHidden = overrides.graphicsHidden;
  return diff;
}

function mostFrequent<T extends string>(values: readonly (T | undefined)[]): T | undefined {
  const counts = new Map<T, number>();
  for (const v of values) {
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best: T | undefined;
  let bestCount = 0;
  for (const [val, count] of counts) {
    if (count > bestCount) {
      best = val;
      bestCount = count;
    }
  }
  return best;
}

function mergeVideoDiff(
  diff: StudioOverrideDiff,
  removedCounts: Map<string, number>,
  themeTokens: Record<string, string>,
  rulesSeen: Set<string>,
  feedbackRules: string[],
): void {
  for (const comp of diff.removedSceneComponents) {
    removedCounts.set(comp, (removedCounts.get(comp) ?? 0) + 1);
  }
  Object.assign(themeTokens, diff.themeOverrides);
  for (const rule of diff.feedbackRules) {
    const key = rule.toLowerCase();
    if (!rulesSeen.has(key)) {
      rulesSeen.add(key);
      feedbackRules.push(rule);
    }
  }
}

function aggregateSceneStats(
  videos: readonly StudioVideoSummary[],
  diffs: ReadonlyMap<string, StudioOverrideDiff>,
): {
  topSceneComponents: Array<{ component: string; count: number }>;
  avoidedSceneComponents: string[];
  themeTokens: Record<string, string>;
  feedbackRules: string[];
} {
  const componentCounts = new Map<string, number>();
  const removedCounts = new Map<string, number>();
  const themeTokens: Record<string, string> = {};
  const rulesSeen = new Set<string>();
  const feedbackRules: string[] = [];

  for (const video of videos) {
    for (const [comp, count] of Object.entries(video.sceneComponents)) {
      if (count > 0) componentCounts.set(comp, (componentCounts.get(comp) ?? 0) + count);
    }
    const diff = diffs.get(video.id);
    if (diff) mergeVideoDiff(diff, removedCounts, themeTokens, rulesSeen, feedbackRules);
  }

  const topSceneComponents = [...componentCounts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([component, count]) => ({ component, count }));
  const avoidedSceneComponents = [...removedCounts.entries()]
    .filter(([comp, removed]) => removed >= 2 || (componentCounts.get(comp) ?? 0) === 0)
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([component]) => component);

  return { topSceneComponents, avoidedSceneComponents, themeTokens, feedbackRules };
}

function formatComponentNotes(taste: Omit<StudioTaste, "styleNotes">): string[] {
  const notes: string[] = [];
  if (taste.topSceneComponents.length > 0) {
    const top = taste.topSceneComponents
      .slice(0, 5)
      .map((item) => item.component)
      .join(", ");
    notes.push(`Favorite visual components: ${top}`);
  }
  if (taste.avoidedSceneComponents.length > 0) {
    notes.push(`Frequently removed components (avoid): ${taste.avoidedSceneComponents.join(", ")}`);
  }
  if (taste.scannedVideoCount > 0) {
    notes.push(`Indexed ${taste.scannedVideoCount} previous video(s) from local folders`);
  }
  return notes;
}

function buildStyleNotes(taste: Omit<StudioTaste, "styleNotes">): string[] {
  const labeled: ReadonlyArray<[string, string | undefined]> = [
    ["Default aspect ratio", taste.preferredAspect],
    ["Preferred caption theme", taste.preferredCaptionTheme],
    ["Preferred color grade", taste.preferredColorGrade],
    ["Preferred SFX level", taste.preferredSfxLevel],
  ];
  const notes = labeled.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : []));
  if (taste.avgCutRatio !== undefined) {
    notes.push(`Typical pacing trims ~${Math.round(taste.avgCutRatio * 100)}% of raw duration`);
  }
  return [...notes, ...formatComponentNotes(taste)];
}

function inferScannedAspect(assets: readonly StudioIndexedAsset[]): "9:16" | "16:9" | undefined {
  const videoAspects = assets
    .filter((a) => a.kind === "video")
    .map((a) => (a.aspect === "9:16" || a.aspect === "16:9" ? a.aspect : undefined));
  return mostFrequent(videoAspects);
}

export function distillStudioTaste(
  videos: readonly StudioVideoSummary[],
  diffsByVideoId: ReadonlyMap<string, StudioOverrideDiff> = new Map(),
  now: string = new Date().toISOString(),
  scanInput?: StudioTasteScanInput,
): StudioTaste {
  const starred = videos.filter((v) => v.starred);
  const pool = starred.length > 0 ? starred : videos;
  const scannedAssets = scanInput?.assets ?? [];
  const scannedVideoCount = scannedAssets.filter((a) => a.kind === "video").length;
  const referenceThumbnailPaths = (scanInput?.referenceThumbnailPaths ?? []).slice(0, 8);

  const cutRatios = pool
    .map((v) => v.cutRatio)
    .filter((r): r is number => typeof r === "number" && Number.isFinite(r));
  const avgCutRatio =
    cutRatios.length > 0
      ? Number((cutRatios.reduce((acc, n) => acc + n, 0) / cutRatios.length).toFixed(3))
      : undefined;

  const preferredAspect =
    mostFrequent(pool.map((v) => v.aspect)) ?? inferScannedAspect(scannedAssets);
  const preferredCaptionTheme = mostFrequent(
    pool.map((v) => diffsByVideoId.get(v.id)?.captionThemeChanged ?? v.captionTheme),
  );
  const preferredColorGrade = mostFrequent(
    pool.map((v) => diffsByVideoId.get(v.id)?.colorGradeChanged ?? v.colorGrade),
  );
  const preferredSfxLevel = mostFrequent(pool.map((v) => v.sfxLevel));

  const base: Omit<StudioTaste, "styleNotes"> = {
    version: 1,
    generatedAt: now,
    basedOnVideoIds: pool.map((v) => v.id),
    starredOnly: starred.length > 0,
    ...(preferredAspect ? { preferredAspect } : {}),
    ...(preferredCaptionTheme ? { preferredCaptionTheme } : {}),
    ...(preferredColorGrade ? { preferredColorGrade } : {}),
    ...(preferredSfxLevel ? { preferredSfxLevel } : {}),
    ...(avgCutRatio !== undefined ? { avgCutRatio } : {}),
    scannedVideoCount,
    referenceThumbnailPaths,
    ...aggregateSceneStats(pool, diffsByVideoId),
  };
  return { ...base, styleNotes: buildStyleNotes(base) };
}

export function formatTasteMarkdown(taste: StudioTaste): string {
  const scanSuffix =
    taste.scannedVideoCount > 0 ? ` + ${taste.scannedVideoCount} scanned folder video(s)` : "";
  const lines: string[] = [
    "# Creator Editorial Taste Profile",
    "",
    `Generated from ${taste.basedOnVideoIds.length} ${taste.starredOnly ? "starred " : ""}video(s)${scanSuffix} (${taste.generatedAt}).`,
  ];
  if (taste.styleNotes.length > 0) {
    lines.push("", "## Preferences", ...taste.styleNotes.map((note) => `- ${note}`));
  }
  const themeEntries = Object.entries(taste.themeTokens);
  if (themeEntries.length > 0) {
    lines.push("", "## Theme Tokens", ...themeEntries.map(([k, v]) => `- \`${k}\`: \`${v}\``));
  }
  if (taste.referenceThumbnailPaths.length > 0) {
    lines.push(
      "",
      "## Reference Thumbnails",
      ...taste.referenceThumbnailPaths.map((p) => `- \`${p}\``),
    );
  }
  if (taste.feedbackRules.length > 0) {
    lines.push(
      "",
      "## Creator Review Rules (from past feedback)",
      ...taste.feedbackRules.slice(0, 15).map((rule) => `- ${rule}`),
    );
  }
  return `${lines.join("\n")}\n`;
}

function tokenize(text: string | undefined): Set<string> {
  if (!text) return new Set();
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2),
  );
}

function scoreOverlap(haystack: string, queryTokens: ReadonlySet<string>): number {
  if (queryTokens.size === 0) return 0;
  const hay = tokenize(haystack);
  let hits = 0;
  for (const token of queryTokens) {
    if (hay.has(token)) hits += 1;
  }
  return hits;
}

export function rankStudioItems(args: {
  videos: readonly StudioVideoSummary[];
  graphics: readonly StudioGraphicMeta[];
  assets?: readonly StudioIndexedAsset[];
  topic?: string;
  refs?: readonly string[];
  rootId?: string;
  assetKind?: StudioAssetKind;
  limit?: number;
}): {
  videos: StudioVideoSummary[];
  graphics: StudioGraphicMeta[];
  assets: StudioIndexedAsset[];
} {
  const limit = Math.max(1, args.limit ?? 5);
  const refSet = new Set(args.refs ?? []);
  const queryTokens = tokenize(args.topic);

  const rankedVideos = args.videos
    .map((video) => {
      const text = [
        video.id,
        video.title,
        video.intent ?? "",
        video.tags.join(" "),
        Object.keys(video.sceneComponents).join(" "),
      ].join(" ");
      const score =
        (refSet.has(video.id) ? 100 : 0) +
        (video.starred ? 10 : 0) +
        scoreOverlap(text, queryTokens) * 5;
      return { video, score };
    })
    .toSorted((a, b) => b.score - a.score || b.video.archivedAt.localeCompare(a.video.archivedAt))
    .slice(0, limit)
    .map((item) => item.video);

  const rankedGraphics = args.graphics
    .map((graphic) => {
      const text = [
        graphic.id,
        graphic.title,
        graphic.kind,
        graphic.tags.join(" "),
        graphic.prompt ?? "",
      ].join(" ");
      const score =
        (graphic.sourceVideoId && refSet.has(graphic.sourceVideoId) ? 50 : 0) +
        scoreOverlap(text, queryTokens) * 5;
      return { graphic, score };
    })
    .toSorted((a, b) => b.score - a.score || b.graphic.createdAt.localeCompare(a.graphic.createdAt))
    .slice(0, limit)
    .map((item) => item.graphic);

  const candidateAssets = args.assetKind
    ? (args.assets ?? []).filter((a) => a.kind === args.assetKind)
    : (args.assets ?? []);

  const rankedAssets = candidateAssets
    .map((asset) => {
      const text = [asset.id, asset.title, asset.relativePath, asset.folderTags.join(" ")].join(
        " ",
      );
      const score =
        (refSet.has(asset.id) ? 100 : 0) +
        (args.rootId && asset.rootId === args.rootId ? 20 : 0) +
        (asset.starred ? 10 : 0) +
        (asset.kind === "thumbnail" ? 2 : 0) +
        scoreOverlap(text, queryTokens) * 5;
      return { asset, score };
    })
    .toSorted((a, b) => b.score - a.score || b.asset.mtimeMs - a.asset.mtimeMs)
    .slice(0, limit)
    .map((item) => item.asset);

  return { videos: rankedVideos, graphics: rankedGraphics, assets: rankedAssets };
}
