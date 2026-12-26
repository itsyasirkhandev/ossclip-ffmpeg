import { createHash } from "node:crypto";
import { existsSync, type Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  archiveStudioVideo,
  loadStudioCatalog,
  slugifyStudioId,
  upsertScannedRoot,
  type StudioAssetKind,
  type StudioIndexedAsset,
  type StudioSourceRoot,
} from "@clipyk/core";
import {
  STUDIO_IMAGE_EXTS,
  STUDIO_VIDEO_EXTS,
  generateStyleSheet,
  probeMediaMeta,
  type CropRect,
} from "./studio-media";

const IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "CacheClip",
  "Premiere Pro Auto-Save",
  "Adobe Premiere Pro Auto-Save",
  "Render Files",
  "Proxy",
  "Optimized Media",
  ".clipyk-cache",
  ".clipyk",
  "__MACOSX",
]);

const THUMB_HINT_RE = /(?:^|[\s._/-])(thumb|thumbnail|cover|poster|banner)(?:$|[\s._/-])/i;

function toPosixRelative(rootAbs: string, fileAbs: string): string {
  return relative(rootAbs, fileAbs).split(sep).join("/");
}

function makeAssetId(rootId: string, relativePath: string, stem: string): string {
  const hash = createHash("sha1").update(`${rootId}:${relativePath}`).digest("hex").slice(0, 8);
  return `${slugifyStudioId(stem).slice(0, 36)}-${hash}`;
}

function classifyAspect(
  width: number | undefined,
  height: number | undefined,
): "9:16" | "16:9" | "1:1" | "other" | undefined {
  if (!width || !height) return undefined;
  const ratio = width / height;
  if (Math.abs(ratio - 16 / 9) < 0.15) return "16:9";
  if (Math.abs(ratio - 9 / 16) < 0.12) return "9:16";
  if (Math.abs(ratio - 1) < 0.1) return "1:1";
  return "other";
}

function classifyImageKind(
  relativePath: string,
  width: number | undefined,
  height: number | undefined,
  aspect: "9:16" | "16:9" | "1:1" | "other" | undefined,
): StudioAssetKind {
  if (THUMB_HINT_RE.test(relativePath)) return "thumbnail";
  if ((aspect === "16:9" || aspect === "9:16") && (width ?? 0) >= 720 && (height ?? 0) >= 720) {
    return "thumbnail";
  }
  return "image";
}

function classifyMediaKind(
  isVideo: boolean,
  relativePath: string,
  meta: { width?: number; height?: number },
  aspect: StudioIndexedAsset["aspect"],
): StudioAssetKind {
  return isVideo ? "video" : classifyImageKind(relativePath, meta.width, meta.height, aspect);
}

function extractFolderTags(relativePath: string): string[] {
  const dirPart = relativePath.includes("/")
    ? relativePath.slice(0, relativePath.lastIndexOf("/"))
    : "";
  if (!dirPart) return [];
  const tags = dirPart
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && !segment.startsWith("."));
  return [...new Set(tags)];
}

interface DiscoveredFile {
  absPath: string;
  relativePath: string;
  ext: string;
  mtimeMs: number;
  sizeBytes: number;
}

interface WalkResult {
  files: DiscoveredFile[];
  workdirDirs: string[];
}

async function statMediaFile(
  rootAbs: string,
  fullPath: string,
  ext: string,
): Promise<DiscoveredFile | undefined> {
  if (!STUDIO_VIDEO_EXTS.has(ext) && !STUDIO_IMAGE_EXTS.has(ext)) return undefined;
  try {
    const info = await stat(fullPath);
    return {
      absPath: fullPath,
      relativePath: toPosixRelative(rootAbs, fullPath),
      ext,
      mtimeMs: Math.round(info.mtimeMs),
      sizeBytes: info.size,
    };
  } catch {
    return undefined;
  }
}

async function readDirSafe(dirAbs: string): Promise<Dirent[]> {
  try {
    return await readdir(dirAbs, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isVisibleEntry(entry: Dirent): boolean {
  return !entry.name.startsWith(".") || entry.name === ".clipyk";
}

function isScannableSubdir(entry: Dirent): boolean {
  return entry.isDirectory() && isVisibleEntry(entry) && !IGNORED_DIRS.has(entry.name);
}

function isMediaFileEntry(entry: Dirent): boolean {
  return entry.isFile() && isVisibleEntry(entry);
}

async function walkFolder(rootAbs: string, maxDepth: number): Promise<WalkResult> {
  const files: DiscoveredFile[] = [];
  const workdirDirs: string[] = [];

  async function visit(dirAbs: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    const entries = await readDirSafe(dirAbs);
    if (entries.some((e) => e.isFile() && e.name === "render-props.json")) {
      workdirDirs.push(dirAbs);
    }
    const foundFiles = await Promise.all(
      entries
        .filter(isMediaFileEntry)
        .map((entry) =>
          statMediaFile(rootAbs, join(dirAbs, entry.name), extname(entry.name).toLowerCase()),
        ),
    );
    files.push(...foundFiles.filter((f): f is DiscoveredFile => f !== undefined));
    const subdirs = entries.filter(isScannableSubdir).map((entry) => join(dirAbs, entry.name));
    await Promise.all(subdirs.map((sub) => visit(sub, depth + 1)));
  }

  await visit(rootAbs, 0);
  return { files, workdirDirs };
}

async function archiveWorkdirSafe(studioDir: string, workAbs: string): Promise<string | undefined> {
  try {
    const summary = await archiveStudioVideo({
      studioDir,
      workdir: workAbs,
      title: basename(workAbs),
    });
    return summary.id;
  } catch {
    return undefined;
  }
}

async function runSequentially<T>(
  items: readonly T[],
  fn: (item: T) => Promise<void>,
  index = 0,
): Promise<void> {
  if (index >= items.length) return;
  await fn(items[index]!);
  await runSequentially(items, fn, index + 1);
}

async function linkNestedWorkdirs(args: {
  studioDir: string;
  workdirDirs: readonly string[];
  existingByWorkdir: ReadonlyMap<string, string>;
}): Promise<Map<string, string>> {
  const linked = new Map(args.existingByWorkdir);
  const pending = args.workdirDirs.filter((workAbs) => !linked.has(workAbs));
  await runSequentially(pending, async (workAbs) => {
    const id = await archiveWorkdirSafe(args.studioDir, workAbs);
    if (id) linked.set(workAbs, id);
  });
  return linked;
}

function hasRequiredStyleSheet(
  prev: StudioIndexedAsset,
  studioDir: string,
  wantSheets: boolean,
): boolean {
  if (prev.kind !== "video" || !wantSheets) return true;
  return Boolean(prev.styleSheetFile && existsSync(join(studioDir, prev.styleSheetFile)));
}

function findReusableAsset(
  prev: StudioIndexedAsset | undefined,
  file: DiscoveredFile,
  studioDir: string,
  wantSheets: boolean,
  linkedWorkdirVideoId: string | undefined,
): StudioIndexedAsset | undefined {
  if (!prev) return undefined;
  const unchanged =
    prev.mtimeMs === file.mtimeMs &&
    prev.sizeBytes === file.sizeBytes &&
    prev.linkedWorkdirVideoId === linkedWorkdirVideoId;
  return unchanged && hasRequiredStyleSheet(prev, studioDir, wantSheets) ? prev : undefined;
}

async function maybeGenerateScannedSheet(args: {
  isVideo: boolean;
  wantSheets: boolean;
  studioDir: string;
  id: string;
  videoPath: string;
  prevSheet?: string;
  ffmpegPath: string;
  ffprobePath: string;
}): Promise<string | undefined> {
  if (!args.isVideo || !args.wantSheets) return args.prevSheet;
  const relSheet = join("scanned", args.id, "style-sheet.jpg").split(sep).join("/");
  const ok = await generateStyleSheet({
    ffmpegPath: args.ffmpegPath,
    ffprobePath: args.ffprobePath,
    videoPath: args.videoPath,
    outPath: join(args.studioDir, relSheet),
  });
  return ok ? relSheet : undefined;
}

function pickVideoFields(
  isVideo: boolean,
  meta: { fps?: number; durationSec?: number },
): { fps?: number; durationSec?: number } {
  if (!isVideo) return {};
  return {
    ...(meta.fps ? { fps: meta.fps } : {}),
    ...(meta.durationSec !== undefined ? { durationSec: meta.durationSec } : {}),
  };
}

function pickDimensionFields(
  meta: { width?: number; height?: number },
  aspect: StudioIndexedAsset["aspect"],
): Pick<StudioIndexedAsset, "width" | "height" | "aspect"> {
  return {
    ...(meta.width ? { width: meta.width } : {}),
    ...(meta.height ? { height: meta.height } : {}),
    ...(aspect ? { aspect } : {}),
  };
}

function pickOptionalAssetRefs(
  styleSheetFile: string | undefined,
  linkedWorkdirVideoId: string | undefined,
): Pick<StudioIndexedAsset, "styleSheetFile" | "linkedWorkdirVideoId"> {
  return {
    ...(styleSheetFile ? { styleSheetFile } : {}),
    ...(linkedWorkdirVideoId ? { linkedWorkdirVideoId } : {}),
  };
}

async function buildIndexedAsset(args: {
  studioDir: string;
  rootId: string;
  file: DiscoveredFile;
  prev?: StudioIndexedAsset;
  linkedWorkdirVideoId?: string;
  wantSheets: boolean;
  ffmpegPath: string;
  ffprobePath: string;
}): Promise<StudioIndexedAsset> {
  const { file, studioDir, rootId, linkedWorkdirVideoId, wantSheets, prev } = args;
  const reused = findReusableAsset(prev, file, studioDir, wantSheets, linkedWorkdirVideoId);
  if (reused) return reused;

  const stem = basename(file.absPath, file.ext);
  const id = prev?.id ?? makeAssetId(rootId, file.relativePath, stem);
  const meta = await probeMediaMeta({ ffprobePath: args.ffprobePath, mediaPath: file.absPath });
  const aspect = classifyAspect(meta.width, meta.height);
  const isVideo = STUDIO_VIDEO_EXTS.has(file.ext);
  const styleSheetFile = await maybeGenerateScannedSheet({
    isVideo,
    wantSheets,
    studioDir,
    id,
    videoPath: file.absPath,
    prevSheet: prev?.styleSheetFile,
    ffmpegPath: args.ffmpegPath,
    ffprobePath: args.ffprobePath,
  });

  return {
    id,
    rootId,
    relativePath: file.relativePath,
    kind: classifyMediaKind(isVideo, file.relativePath, meta, aspect),
    title: stem,
    folderTags: extractFolderTags(file.relativePath),
    mtimeMs: file.mtimeMs,
    sizeBytes: file.sizeBytes,
    ...pickDimensionFields(meta, aspect),
    ...pickVideoFields(isVideo, meta),
    ...pickOptionalAssetRefs(styleSheetFile, linkedWorkdirVideoId),
    starred: prev?.starred ?? false,
  };
}

async function mapInBatches<T, R>(
  items: readonly T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    chunks.push(items.slice(i, i + batchSize));
  }
  const results: R[] = [];
  await runSequentially(chunks, async (chunk) => {
    results.push(...(await Promise.all(chunk.map(fn))));
  });
  return results;
}

export interface StudioScanSummary {
  root: StudioSourceRoot;
  added: number;
  updated: number;
  skipped: number;
  pruned: number;
  totalAssets: number;
  linkedWorkdirs: number;
}

export async function scanStudioFolder(args: {
  studioDir: string;
  folderDir: string;
  label?: string;
  maxDepth?: number;
  wantSheets?: boolean;
  prune?: boolean;
  ffmpegPath: string;
  ffprobePath: string;
}): Promise<StudioScanSummary> {
  const rootAbs = resolve(args.folderDir);
  if (!existsSync(rootAbs)) throw new Error(`Folder not found: ${rootAbs}`);

  const catalog = await loadStudioCatalog(args.studioDir);
  const existingRoot = catalog.roots.find((r) => resolve(r.localPath) === rootAbs);
  const label = args.label?.trim() || existingRoot?.label || basename(rootAbs);
  const rootId = existingRoot?.id ?? slugifyStudioId(label);
  const root: StudioSourceRoot = {
    id: rootId,
    label,
    localPath: rootAbs,
    lastScannedAt: new Date().toISOString(),
  };

  const walked = await walkFolder(rootAbs, Math.max(0, args.maxDepth ?? 6));
  const existingByWorkdir = new Map(
    catalog.videos
      .filter((v): v is typeof v & { workdirPath: string } => Boolean(v.workdirPath))
      .map((v) => [resolve(v.workdirPath), v.id]),
  );
  const linkedMap = await linkNestedWorkdirs({
    studioDir: args.studioDir,
    workdirDirs: walked.workdirDirs,
    existingByWorkdir,
  });

  const existingByRel = new Map(
    catalog.assets.filter((a) => a.rootId === rootId).map((a) => [a.relativePath, a]),
  );
  const wantSheets = args.wantSheets !== false;
  const seenRelativePaths = new Set(walked.files.map((file) => file.relativePath));
  const assets = await mapInBatches(walked.files, 4, (file) =>
    buildIndexedAsset({
      studioDir: args.studioDir,
      rootId,
      file,
      prev: existingByRel.get(file.relativePath),
      linkedWorkdirVideoId: linkedMap.get(dirname(file.absPath)),
      wantSheets,
      ffmpegPath: args.ffmpegPath,
      ffprobePath: args.ffprobePath,
    }),
  );

  const saved = await upsertScannedRoot({
    studioDir: args.studioDir,
    root,
    assets,
    seenRelativePaths,
    prune: args.prune === true,
  });
  return {
    ...saved,
    linkedWorkdirs: walked.workdirDirs.length,
  };
}

function isValidNormalizedRect(rect: CropRect): boolean {
  return (
    rect.x >= 0 &&
    rect.x < 1 &&
    rect.y >= 0 &&
    rect.y < 1 &&
    rect.w > 0 &&
    rect.w <= 1 &&
    rect.h > 0 &&
    rect.h <= 1
  );
}

function isValidPixelRect(rect: CropRect): boolean {
  return rect.x >= 0 && rect.y >= 0 && rect.w > 0 && rect.h > 0;
}

export function parseCropRectCsv(raw: string, normalized: boolean): CropRect {
  const parts = raw.split(",").map((s) => Number.parseFloat(s.trim()));
  if (parts.length !== 4 || !parts.every(Number.isFinite)) {
    throw new Error(`Invalid crop coordinates "${raw}" — expected "x,y,w,h"`);
  }
  const rect: CropRect = { x: parts[0]!, y: parts[1]!, w: parts[2]!, h: parts[3]! };
  if (normalized && !isValidNormalizedRect(rect)) {
    throw new Error(`Normalized --box values must satisfy 0<=x,y<1 and 0<w,h<=1 (got "${raw}")`);
  }
  if (!normalized && !isValidPixelRect(rect)) {
    throw new Error(`Pixel --px values must satisfy x,y>=0 and w,h>0 (got "${raw}")`);
  }
  return rect;
}
