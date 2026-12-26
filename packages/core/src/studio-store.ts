import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { z } from "zod/v4";
import { CONFIG_DIR } from "./config";
import { FeedbackFileSchema } from "./feedback";
import { OverrideDocSchema } from "./overrides";
import {
  StudioCatalogSchema,
  StudioGraphicKindSchema,
  StudioOverrideDiffSchema,
  StudioTasteSchema,
  type StudioAssetKind,
  type StudioCatalog,
  type StudioContextAsset,
  type StudioContextGraphic,
  type StudioContextPack,
  type StudioContextVideo,
  type StudioGraphicKind,
  type StudioGraphicMeta,
  type StudioIndexedAsset,
  type StudioOverrideDiff,
  type StudioSourceRoot,
  type StudioTaste,
  type StudioVideoSummary,
} from "./studio-schema";
import {
  distillStudioTaste,
  extractOverrideDiff,
  formatTasteMarkdown,
  rankStudioItems,
} from "./studio-taste";

const CATALOG_FILENAME = "catalog.json";
const TASTE_JSON_FILENAME = "taste.json";
const TASTE_MD_FILENAME = "taste.md";

const GRAPHIC_KIND_BY_EXT: Readonly<Record<string, StudioGraphicKind>> = {
  ".motion": "motion",
  ".json": "diagram",
  ".tsx": "takumi",
  ".jsx": "takumi",
  ".ts": "canvas",
  ".js": "canvas",
  ".mp4": "video",
  ".mov": "video",
  ".webm": "video",
};

const RenderPropsSnapshotSchema = z
  .object({
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    fps: z.number().positive().optional(),
    durationInFrames: z.number().nonnegative().optional(),
    captionTheme: z.string().min(1).optional(),
    colorGrade: z
      .union([
        z.literal(false),
        z.object({ preset: z.string().optional(), lut: z.string().optional() }).loose(),
      ])
      .optional(),
    sfxLevel: z.string().min(1).optional(),
    sfx: z.array(z.unknown()).optional(),
    scenes: z
      .array(z.object({ id: z.string().optional(), component: z.string().optional() }).loose())
      .optional(),
    spans: z
      .array(
        z
          .object({
            srcIn: z.number().optional(),
            srcOut: z.number().optional(),
            outIn: z.number().optional(),
            outOut: z.number().optional(),
          })
          .loose(),
      )
      .optional(),
  })
  .loose();

type RenderPropsSnapshot = z.infer<typeof RenderPropsSnapshotSchema>;

export function resolveStudioDir(explicit?: string, configStudioDir?: string): string {
  const raw = explicit?.trim() || process.env.CLIPYK_STUDIO_DIR?.trim() || configStudioDir?.trim();
  return raw ? resolve(raw) : join(CONFIG_DIR, "studio");
}

export function slugifyStudioId(input: string, datePrefix?: string): string {
  const clean = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const base = clean || "item";
  return datePrefix ? `${datePrefix}_${base}` : base;
}

async function atomicWriteText(targetPath: string, text: string): Promise<void> {
  await mkdir(resolve(targetPath, ".."), { recursive: true });
  const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, targetPath);
}

async function readJsonUnknown(path: string): Promise<unknown> {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

export async function loadStudioCatalog(studioDir: string): Promise<StudioCatalog> {
  const parsed = StudioCatalogSchema.safeParse(
    await readJsonUnknown(join(studioDir, CATALOG_FILENAME)),
  );
  if (parsed.success) return parsed.data;
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    videos: [],
    graphics: [],
    roots: [],
    assets: [],
  };
}

export async function saveStudioCatalog(
  studioDir: string,
  catalog: StudioCatalog,
): Promise<string> {
  const target = join(studioDir, CATALOG_FILENAME);
  const next: StudioCatalog = { ...catalog, updatedAt: new Date().toISOString() };
  await atomicWriteText(target, `${JSON.stringify(next, null, 2)}\n`);
  return target;
}

export async function readStudioTasteMarkdown(studioDir: string): Promise<string | undefined> {
  const path = join(studioDir, TASTE_MD_FILENAME);
  if (!existsSync(path)) return undefined;
  const text = (await readFile(path, "utf8")).trim();
  return text.length > 0 ? text : undefined;
}

export async function readStudioTasteJson(studioDir: string): Promise<StudioTaste | undefined> {
  const parsed = StudioTasteSchema.safeParse(
    await readJsonUnknown(join(studioDir, TASTE_JSON_FILENAME)),
  );
  return parsed.success ? parsed.data : undefined;
}

export async function writeStudioTaste(
  studioDir: string,
  taste: StudioTaste,
): Promise<{ jsonPath: string; mdPath: string }> {
  const jsonPath = join(studioDir, TASTE_JSON_FILENAME);
  const mdPath = join(studioDir, TASTE_MD_FILENAME);
  await atomicWriteText(jsonPath, `${JSON.stringify(taste, null, 2)}\n`);
  await atomicWriteText(mdPath, formatTasteMarkdown(taste));
  return { jsonPath, mdPath };
}

function inferGraphicKind(filePath: string): StudioGraphicKind {
  return GRAPHIC_KIND_BY_EXT[extname(filePath).toLowerCase()] ?? "image";
}

async function copyOptionalArtifact(
  sourcePath: string | undefined,
  destDir: string,
  relBase: string,
  destName: string,
): Promise<string | undefined> {
  if (!sourcePath) return undefined;
  const abs = resolve(sourcePath);
  if (!existsSync(abs)) return undefined;
  await copyFile(abs, join(destDir, destName));
  return join(relBase, destName);
}

function cleanOptionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function buildGraphicMeta(args: {
  id: string;
  stem: string;
  kind: StudioGraphicKind;
  sourceFileName: string;
  relBase: string;
  title?: string;
  tags?: readonly string[];
  prompt?: string;
  aspect?: "9:16" | "16:9" | "1:1";
  durationSec?: number;
  sourceVideoId?: string;
  renderFile?: string;
  previewFile?: string;
}): StudioGraphicMeta {
  return {
    id: args.id,
    title: cleanOptionalText(args.title) ?? args.stem,
    kind: args.kind,
    tags: [...new Set((args.tags ?? []).map((t) => t.trim()).filter(Boolean))],
    sourceFiles: [join(args.relBase, "source", args.sourceFileName)],
    createdAt: new Date().toISOString(),
    prompt: cleanOptionalText(args.prompt),
    aspect: args.aspect,
    durationSec: args.durationSec,
    sourceVideoId: args.sourceVideoId,
    renderFile: args.renderFile,
    previewFile: args.previewFile,
  };
}

export async function saveStudioGraphic(args: {
  studioDir: string;
  sourcePath: string;
  id?: string;
  title?: string;
  kind?: StudioGraphicKind;
  tags?: readonly string[];
  prompt?: string;
  aspect?: "9:16" | "16:9" | "1:1";
  durationSec?: number;
  sourceVideoId?: string;
  renderPath?: string;
  previewPath?: string;
}): Promise<StudioGraphicMeta> {
  const srcAbs = resolve(args.sourcePath);
  if (!existsSync(srcAbs)) throw new Error(`Graphic source not found: ${srcAbs}`);
  const kind = args.kind ? StudioGraphicKindSchema.parse(args.kind) : inferGraphicKind(srcAbs);
  const stem = basename(srcAbs, extname(srcAbs));
  const id = slugifyStudioId(args.id ?? args.title ?? stem);
  const relBase = join("graphics", id);
  const graphicDir = join(args.studioDir, relBase);
  await mkdir(join(graphicDir, "source"), { recursive: true });

  const sourceFileName = basename(srcAbs);
  await copyFile(srcAbs, join(graphicDir, "source", sourceFileName));
  const [renderFile, previewFile] = await Promise.all([
    copyOptionalArtifact(
      args.renderPath,
      graphicDir,
      relBase,
      `render${extname(args.renderPath ?? "") || ".mp4"}`,
    ),
    copyOptionalArtifact(
      args.previewPath,
      graphicDir,
      relBase,
      `preview${extname(args.previewPath ?? "") || ".jpg"}`,
    ),
  ]);

  const meta = buildGraphicMeta({
    ...args,
    id,
    stem,
    kind,
    sourceFileName,
    relBase,
    renderFile,
    previewFile,
  });
  await atomicWriteText(join(graphicDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  const catalog = await loadStudioCatalog(args.studioDir);
  await saveStudioCatalog(args.studioDir, {
    ...catalog,
    graphics: [...catalog.graphics.filter((g) => g.id !== id), meta],
  });
  return meta;
}

function summarizeScenes(scenes: RenderPropsSnapshot["scenes"]): {
  sceneCount: number;
  sceneComponents: Record<string, number>;
} {
  const counts: Record<string, number> = {};
  const list = scenes ?? [];
  for (const scene of list) {
    if (scene.component) counts[scene.component] = (counts[scene.component] ?? 0) + 1;
  }
  return { sceneCount: list.length, sceneComponents: counts };
}

function computeCutRatio(
  durationSec: number,
  sourceDurationSec: number | undefined,
): number | undefined {
  if (!sourceDurationSec || durationSec > sourceDurationSec) return undefined;
  return Number(((sourceDurationSec - durationSec) / sourceDurationSec).toFixed(3));
}

function computeDurations(props: RenderPropsSnapshot): {
  durationSec: number;
  sourceDurationSec?: number;
  cutRatio?: number;
} {
  const fps = props.fps ?? 30;
  const spans = props.spans ?? [];
  const rawDuration = props.durationInFrames
    ? props.durationInFrames / fps
    : (spans.at(-1)?.outOut ?? 0);
  const durationSec = Number(rawDuration.toFixed(2));
  const maxSrcOut = Math.max(0, ...spans.map((s) => s.srcOut ?? 0));
  const sourceDurationSec = maxSrcOut > 0 ? Number(maxSrcOut.toFixed(2)) : undefined;
  return {
    durationSec,
    sourceDurationSec,
    cutRatio: computeCutRatio(durationSec, sourceDurationSec),
  };
}

function colorGradeLabel(grade: RenderPropsSnapshot["colorGrade"]): string | undefined {
  if (grade === false) return "off";
  return grade ? (grade.preset ?? grade.lut) : undefined;
}

interface StagedVideoFiles {
  overridesDiffFile: string;
  scenesFile?: string;
  feedbackFile?: string;
  styleSheetFile?: string;
  proxyFile?: string;
  finalVideoFile?: string;
}

async function stageVideoFiles(args: {
  workAbs: string;
  videoDir: string;
  relBase: string;
  props: RenderPropsSnapshot;
  diff: StudioOverrideDiff;
  styleSheetPath?: string;
  proxyPath?: string;
  finalVideoPath?: string;
}): Promise<StagedVideoFiles> {
  const { workAbs, videoDir, relBase, props, diff } = args;
  await mkdir(videoDir, { recursive: true });
  const overridesDiffFile = join(relBase, "overrides-diff.json");
  await atomicWriteText(
    join(videoDir, "overrides-diff.json"),
    `${JSON.stringify(diff, null, 2)}\n`,
  );
  let scenesFile: string | undefined;
  if (props.scenes && props.scenes.length > 0) {
    scenesFile = join(relBase, "scenes.json");
    await atomicWriteText(
      join(videoDir, "scenes.json"),
      `${JSON.stringify(props.scenes, null, 2)}\n`,
    );
  }
  const [feedbackFile, styleSheetFile, proxyFile, finalVideoFile] = await Promise.all([
    copyOptionalArtifact(join(workAbs, "feedback.json"), videoDir, relBase, "feedback.json"),
    copyOptionalArtifact(args.styleSheetPath, videoDir, relBase, "style-sheet.jpg"),
    copyOptionalArtifact(args.proxyPath, videoDir, relBase, "proxy.mp4"),
    copyOptionalArtifact(
      args.finalVideoPath,
      videoDir,
      relBase,
      `final${extname(args.finalVideoPath ?? "") || ".mp4"}`,
    ),
  ]);
  return { overridesDiffFile, scenesFile, feedbackFile, styleSheetFile, proxyFile, finalVideoFile };
}

function buildVideoSummary(args: {
  id: string;
  title: string;
  workAbs: string;
  props: RenderPropsSnapshot;
  files: StagedVideoFiles;
  intent?: string;
  speaker?: string;
  tags?: readonly string[];
  starred?: boolean;
  graphicIds?: readonly string[];
}): StudioVideoSummary {
  const { props, files } = args;
  const width = Math.round(props.width ?? 1080);
  const height = Math.round(props.height ?? 1920);
  const durations = computeDurations(props);
  return {
    id: args.id,
    title: args.title,
    intent: cleanOptionalText(args.intent),
    speaker: cleanOptionalText(args.speaker),
    aspect: width >= height ? "16:9" : "9:16",
    width,
    height,
    ...durations,
    captionTheme: props.captionTheme,
    colorGrade: colorGradeLabel(props.colorGrade),
    sfxLevel: props.sfxLevel,
    sfxCount: props.sfx?.length ?? 0,
    ...summarizeScenes(props.scenes),
    tags: [...new Set((args.tags ?? []).map((t) => t.trim()).filter(Boolean))],
    starred: args.starred === true,
    archivedAt: new Date().toISOString(),
    workdirPath: args.workAbs,
    ...files,
    graphicIds: [...new Set(args.graphicIds ?? [])],
  };
}

export async function archiveStudioVideo(args: {
  studioDir: string;
  workdir: string;
  id?: string;
  title?: string;
  intent?: string;
  speaker?: string;
  tags?: readonly string[];
  starred?: boolean;
  finalVideoPath?: string;
  styleSheetPath?: string;
  proxyPath?: string;
  graphicIds?: readonly string[];
}): Promise<StudioVideoSummary> {
  const workAbs = resolve(args.workdir);
  const [propsRaw, overridesRaw, feedbackRaw] = await Promise.all([
    readJsonUnknown(join(workAbs, "render-props.json")),
    readJsonUnknown(join(workAbs, "overrides.json")),
    readJsonUnknown(join(workAbs, "feedback.json")),
  ]);
  const propsParsed = RenderPropsSnapshotSchema.safeParse(propsRaw);
  const props: RenderPropsSnapshot = propsParsed.success ? propsParsed.data : {};
  const overridesParsed = OverrideDocSchema.safeParse(overridesRaw);
  const feedbackParsed = FeedbackFileSchema.safeParse(feedbackRaw);

  const title = args.title?.trim() || basename(workAbs);
  const id = args.id
    ? slugifyStudioId(args.id)
    : slugifyStudioId(title, new Date().toISOString().slice(0, 10));
  const relBase = join("videos", id);
  const videoDir = join(args.studioDir, relBase);
  const diff = extractOverrideDiff({
    overrides: overridesParsed.success ? overridesParsed.data : undefined,
    scenes: props.scenes,
    feedback: feedbackParsed.success ? feedbackParsed.data.comments : undefined,
  });
  const files = await stageVideoFiles({
    workAbs,
    videoDir,
    relBase,
    props,
    diff,
    styleSheetPath: args.styleSheetPath,
    proxyPath: args.proxyPath,
    finalVideoPath: args.finalVideoPath,
  });
  const summary = buildVideoSummary({ ...args, id, title, workAbs, props, files });
  await atomicWriteText(
    join(videoDir, "project-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  const catalog = await loadStudioCatalog(args.studioDir);
  await saveStudioCatalog(args.studioDir, {
    ...catalog,
    videos: [...catalog.videos.filter((v) => v.id !== id), summary],
  });
  return summary;
}

export async function starStudioVideo(
  studioDir: string,
  videoId: string,
  starred: boolean,
): Promise<StudioVideoSummary> {
  const catalog = await loadStudioCatalog(studioDir);
  const idx = catalog.videos.findIndex((v) => v.id === videoId);
  if (idx === -1) throw new Error(`Video not found in studio catalog: ${videoId}`);
  const updated: StudioVideoSummary = { ...catalog.videos[idx]!, starred };
  const videos = [...catalog.videos];
  videos[idx] = updated;
  await saveStudioCatalog(studioDir, { ...catalog, videos });
  await atomicWriteText(
    join(studioDir, "videos", videoId, "project-summary.json"),
    `${JSON.stringify(updated, null, 2)}\n`,
  );
  return updated;
}

export function resolveIndexedAssetAbsolutePath(
  root: StudioSourceRoot,
  relativePath: string,
): string {
  return resolve(root.localPath, ...relativePath.split("/"));
}

export async function upsertScannedRoot(args: {
  studioDir: string;
  root: StudioSourceRoot;
  assets: readonly StudioIndexedAsset[];
  seenRelativePaths: ReadonlySet<string>;
  prune?: boolean;
}): Promise<{
  root: StudioSourceRoot;
  added: number;
  updated: number;
  skipped: number;
  pruned: number;
  totalAssets: number;
}> {
  const catalog = await loadStudioCatalog(args.studioDir);
  const otherAssets = catalog.assets.filter((a) => a.rootId !== args.root.id);
  const existingForRoot = catalog.assets.filter((a) => a.rootId === args.root.id);
  const existingByRel = new Map(existingForRoot.map((a) => [a.relativePath, a]));

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const nextByRel = new Map<string, StudioIndexedAsset>();

  for (const existing of existingForRoot) {
    if (!args.prune || args.seenRelativePaths.has(existing.relativePath)) {
      nextByRel.set(existing.relativePath, existing);
    }
  }
  const pruned = args.prune ? existingForRoot.length - nextByRel.size : 0;

  for (const incoming of args.assets) {
    const prev = existingByRel.get(incoming.relativePath);
    if (!prev) {
      added += 1;
      nextByRel.set(incoming.relativePath, incoming);
    } else if (
      prev.mtimeMs !== incoming.mtimeMs ||
      prev.sizeBytes !== incoming.sizeBytes ||
      prev.styleSheetFile !== incoming.styleSheetFile ||
      prev.linkedWorkdirVideoId !== incoming.linkedWorkdirVideoId
    ) {
      updated += 1;
      nextByRel.set(incoming.relativePath, { ...incoming, starred: prev.starred });
    } else {
      skipped += 1;
    }
  }

  const nextRoots = [...catalog.roots.filter((r) => r.id !== args.root.id), args.root];
  const nextAssets = [...otherAssets, ...nextByRel.values()];
  await saveStudioCatalog(args.studioDir, {
    ...catalog,
    roots: nextRoots,
    assets: nextAssets,
  });
  return {
    root: args.root,
    added,
    updated,
    skipped,
    pruned,
    totalAssets: nextByRel.size,
  };
}

export async function resolveStudioAssetPath(
  studioDir: string,
  sourceOrId: string,
): Promise<{ path: string; asset?: StudioIndexedAsset }> {
  const direct = resolve(sourceOrId);
  if (existsSync(direct)) return { path: direct };

  const catalog = await loadStudioCatalog(studioDir);
  const asset = catalog.assets.find((a) => a.id === sourceOrId);
  if (asset) {
    const root = catalog.roots.find((r) => r.id === asset.rootId);
    if (!root) throw new Error(`Source root not found for asset: ${sourceOrId}`);
    const abs = resolveIndexedAssetAbsolutePath(root, asset.relativePath);
    if (!existsSync(abs)) throw new Error(`Indexed asset file missing on disk: ${abs}`);
    return { path: abs, asset };
  }

  const video = catalog.videos.find((v) => v.id === sourceOrId);
  if (video?.finalVideoFile) {
    const abs = join(studioDir, video.finalVideoFile);
    if (existsSync(abs)) return { path: abs };
  }

  throw new Error(`Studio asset or file not found: ${sourceOrId}`);
}

async function loadVideoDiff(
  studioDir: string,
  video: StudioVideoSummary,
): Promise<StudioOverrideDiff | undefined> {
  if (!video.overridesDiffFile) return undefined;
  const parsed = StudioOverrideDiffSchema.safeParse(
    await readJsonUnknown(join(studioDir, video.overridesDiffFile)),
  );
  return parsed.success ? parsed.data : undefined;
}

function collectReferenceThumbnailPaths(catalog: StudioCatalog): string[] {
  const rootsById = new Map(catalog.roots.map((r) => [r.id, r]));
  return catalog.assets
    .filter((a) => a.kind === "thumbnail")
    .toSorted((a, b) => Number(b.starred) - Number(a.starred) || b.mtimeMs - a.mtimeMs)
    .map((a) => {
      const root = rootsById.get(a.rootId);
      if (!root) return undefined;
      const abs = resolveIndexedAssetAbsolutePath(root, a.relativePath);
      return existsSync(abs) ? abs : undefined;
    })
    .filter((p): p is string => Boolean(p))
    .slice(0, 8);
}

export async function learnStudioTaste(
  studioDir: string,
): Promise<{ taste: StudioTaste; jsonPath: string; mdPath: string }> {
  const catalog = await loadStudioCatalog(studioDir);
  const diffs = new Map<string, StudioOverrideDiff>();
  for (const video of catalog.videos) {
    const diff = await loadVideoDiff(studioDir, video);
    if (diff) diffs.set(video.id, diff);
  }
  const taste = distillStudioTaste(catalog.videos, diffs, undefined, {
    assets: catalog.assets,
    referenceThumbnailPaths: collectReferenceThumbnailPaths(catalog),
  });
  const paths = await writeStudioTaste(studioDir, taste);
  return { taste, ...paths };
}

function resolveIfPresent(studioDir: string, rel: string | undefined): string | undefined {
  if (!rel) return undefined;
  const full = join(studioDir, rel);
  return existsSync(full) ? full : undefined;
}

export async function inspectStudioVideo(
  studioDir: string,
  videoId: string,
): Promise<StudioContextVideo | undefined> {
  const catalog = await loadStudioCatalog(studioDir);
  const summary = catalog.videos.find((v) => v.id === videoId);
  if (!summary) return undefined;
  const overridesDiff = await loadVideoDiff(studioDir, summary);
  const styleSheetPath = resolveIfPresent(studioDir, summary.styleSheetFile);
  const proxyPath = resolveIfPresent(studioDir, summary.proxyFile);
  const finalVideoPath = resolveIfPresent(studioDir, summary.finalVideoFile);
  const scenesPath = resolveIfPresent(studioDir, summary.scenesFile);
  return {
    summary,
    ...(overridesDiff ? { overridesDiff } : {}),
    ...(styleSheetPath ? { styleSheetPath } : {}),
    ...(proxyPath ? { proxyPath } : {}),
    ...(finalVideoPath ? { finalVideoPath } : {}),
    ...(scenesPath ? { scenesPath } : {}),
  };
}

function buildContextAssets(
  studioDir: string,
  catalog: StudioCatalog,
  rankedAssets: readonly StudioIndexedAsset[],
): StudioContextAsset[] {
  const rootsById = new Map(catalog.roots.map((r) => [r.id, r]));
  const out: StudioContextAsset[] = [];
  for (const asset of rankedAssets) {
    const root = rootsById.get(asset.rootId);
    if (!root) continue;
    const absolutePath = resolveIndexedAssetAbsolutePath(root, asset.relativePath);
    if (!existsSync(absolutePath)) continue;
    const styleSheetPath = resolveIfPresent(studioDir, asset.styleSheetFile);
    out.push({
      asset,
      absolutePath,
      ...(styleSheetPath ? { styleSheetPath } : {}),
    });
  }
  return out;
}

export async function buildStudioContextPack(args: {
  studioDir: string;
  topic?: string;
  refs?: readonly string[];
  rootId?: string;
  assetKind?: StudioAssetKind;
  limit?: number;
  libraryDir?: string;
}): Promise<StudioContextPack> {
  const catalog = await loadStudioCatalog(args.studioDir);
  const [tasteMarkdown, taste] = await Promise.all([
    readStudioTasteMarkdown(args.studioDir),
    readStudioTasteJson(args.studioDir),
  ]);
  const ranked = rankStudioItems({
    videos: catalog.videos,
    graphics: catalog.graphics,
    assets: catalog.assets,
    topic: args.topic,
    refs: args.refs,
    rootId: args.rootId,
    assetKind: args.assetKind,
    limit: args.limit ?? 5,
  });

  const videos: StudioContextVideo[] = [];
  for (const video of ranked.videos) {
    const inspected = await inspectStudioVideo(args.studioDir, video.id);
    if (inspected) videos.push(inspected);
  }
  const graphics: StudioContextGraphic[] = ranked.graphics.map((meta) => {
    const previewPath = resolveIfPresent(args.studioDir, meta.previewFile);
    const renderPath = resolveIfPresent(args.studioDir, meta.renderFile);
    return {
      meta,
      ...(previewPath ? { previewPath } : {}),
      ...(renderPath ? { renderPath } : {}),
      sourcePaths: meta.sourceFiles
        .map((f) => resolveIfPresent(args.studioDir, f))
        .filter((p): p is string => Boolean(p)),
    };
  });
  const assets = buildContextAssets(args.studioDir, catalog, ranked.assets);

  return {
    studioDir: args.studioDir,
    generatedAt: new Date().toISOString(),
    ...(args.topic?.trim() ? { topic: args.topic.trim() } : {}),
    ...(tasteMarkdown ? { tasteMarkdown } : {}),
    ...(taste ? { taste } : {}),
    videos,
    graphics,
    assets,
    ...(args.libraryDir && existsSync(args.libraryDir) ? { libraryDir: args.libraryDir } : {}),
  };
}
