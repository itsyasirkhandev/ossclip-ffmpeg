import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  archiveStudioVideo,
  buildStudioContextPack,
  inspectStudioVideo,
  learnStudioTaste,
  loadConfig,
  loadStudioCatalog,
  readStudioTasteJson,
  readStudioTasteMarkdown,
  resolveStudioAssetPath,
  resolveStudioDir,
  saveStudioGraphic,
  starStudioVideo,
  userLibraryDir,
  type StudioAssetKind,
  type StudioGraphicKind,
} from "@clipyk/core";
import { expandHome } from "./paths";
import {
  cropImageBox,
  generateGraphicPreview,
  generateProxyVideo,
  generateStyleSheet,
  grabVideoClip,
  grabVideoFrame,
  probeMediaMeta,
} from "./studio-media";
import { parseCropRectCsv, scanStudioFolder } from "./studio-scan";

function studioDirFrom(explicit?: string): string {
  const cfg = loadConfig();
  return resolveStudioDir(explicit ? expandHome(explicit) : undefined, cfg.studioDir);
}

function splitCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function pickSheetMedia(workAbs: string, videoAbs?: string): string | undefined {
  if (videoAbs && existsSync(videoAbs)) return videoAbs;
  const mezzanine = join(workAbs, "mezzanine.mp4");
  return existsSync(mezzanine) ? mezzanine : undefined;
}

async function buildArchiveSheet(args: {
  tempDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  workAbs: string;
  videoAbs?: string;
  wantSheet: boolean;
}): Promise<string | undefined> {
  const sheetMedia = args.wantSheet ? pickSheetMedia(args.workAbs, args.videoAbs) : undefined;
  if (!sheetMedia) return undefined;
  const outPath = join(args.tempDir, "style-sheet.jpg");
  const ok = await generateStyleSheet({
    ffmpegPath: args.ffmpegPath,
    ffprobePath: args.ffprobePath,
    videoPath: sheetMedia,
    outPath,
  });
  return ok ? outPath : undefined;
}

async function buildArchiveProxy(args: {
  tempDir: string;
  ffmpegPath: string;
  videoAbs?: string;
  wantProxy: boolean;
}): Promise<string | undefined> {
  if (!args.wantProxy || !args.videoAbs || !existsSync(args.videoAbs)) return undefined;
  const outPath = join(args.tempDir, "proxy.mp4");
  const ok = await generateProxyVideo({
    ffmpegPath: args.ffmpegPath,
    videoPath: args.videoAbs,
    outPath,
  });
  return ok ? outPath : undefined;
}

async function maybeBuildArchiveMedia(args: {
  tempDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  workAbs: string;
  videoAbs?: string;
  wantSheet: boolean;
  wantProxy: boolean;
}): Promise<{ styleSheetPath?: string; proxyPath?: string }> {
  const [styleSheetPath, proxyPath] = await Promise.all([
    buildArchiveSheet(args),
    buildArchiveProxy(args),
  ]);
  return { styleSheetPath, proxyPath };
}

export async function runStudioArchive(
  workdir: string,
  opts: {
    studio?: string;
    id?: string;
    title?: string;
    intent?: string;
    speaker?: string;
    tags?: string;
    star?: boolean;
    video?: string;
    proxy?: boolean;
    sheet?: boolean;
    json?: boolean;
  },
): Promise<void> {
  const cfg = loadConfig();
  const studioDir = studioDirFrom(opts.studio);
  const workAbs = resolve(expandHome(workdir));
  const videoAbs = opts.video ? resolve(expandHome(opts.video)) : undefined;
  const tempDir = await mkdtemp(join(tmpdir(), "clipyk-studio-"));
  try {
    const media = await maybeBuildArchiveMedia({
      tempDir,
      ffmpegPath: cfg.ffmpegPath || "ffmpeg",
      ffprobePath: cfg.ffprobePath || "ffprobe",
      workAbs,
      videoAbs,
      wantSheet: opts.sheet !== false,
      wantProxy: opts.proxy !== false,
    });
    const summary = await archiveStudioVideo({
      studioDir,
      workdir: workAbs,
      id: opts.id,
      title: opts.title,
      intent: opts.intent,
      speaker: opts.speaker ?? cfg.speaker,
      tags: splitCsv(opts.tags),
      starred: opts.star === true,
      finalVideoPath: videoAbs,
      ...media,
    });
    if (opts.json) {
      printJson(summary);
      return;
    }
    console.log(`✓ archived video → ${summary.id} (${studioDir})`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function runStudioList(opts: {
  studio?: string;
  starred?: boolean;
  tag?: string;
  limit?: number;
  json?: boolean;
}): Promise<void> {
  const studioDir = studioDirFrom(opts.studio);
  const catalog = await loadStudioCatalog(studioDir);
  let videos = catalog.videos.toSorted((a, b) => b.archivedAt.localeCompare(a.archivedAt));
  if (opts.starred) videos = videos.filter((v) => v.starred);
  if (opts.tag) {
    const target = opts.tag.toLowerCase();
    videos = videos.filter((v) => v.tags.some((t) => t.toLowerCase() === target));
  }
  if (opts.limit && opts.limit > 0) videos = videos.slice(0, opts.limit);
  if (opts.json) {
    printJson({ studioDir, count: videos.length, videos });
    return;
  }
  if (videos.length === 0) {
    console.log(`No archived videos in ${studioDir}. Run \`ve memory archive <workdir>\` first.`);
    return;
  }
  for (const v of videos) {
    console.log(
      `${v.starred ? "★" : " "} ${v.id} · ${v.title} (${v.aspect}, ${v.durationSec}s, ${v.sceneCount} scenes)`,
    );
  }
}

export async function runStudioInspect(
  id: string,
  opts: { studio?: string; json?: boolean },
): Promise<void> {
  const studioDir = studioDirFrom(opts.studio);
  const info = await inspectStudioVideo(studioDir, id);
  if (!info) throw new Error(`Video not found in studio catalog: ${id}`);
  if (opts.json) {
    printJson(info);
    return;
  }
  console.log(`${info.summary.starred ? "★ " : ""}${info.summary.title} (${info.summary.id})`);
  console.log(`  aspect: ${info.summary.aspect} (${info.summary.width}x${info.summary.height})`);
  console.log(`  duration: ${info.summary.durationSec}s · scenes: ${info.summary.sceneCount}`);
}

export async function runStudioStar(
  id: string,
  opts: { studio?: string; unstar?: boolean; json?: boolean },
): Promise<void> {
  const studioDir = studioDirFrom(opts.studio);
  const updated = await starStudioVideo(studioDir, id, opts.unstar !== true);
  if (opts.json) {
    printJson(updated);
    return;
  }
  console.log(`${updated.starred ? "★ starred" : "☆ unstarred"} ${updated.id}`);
}

async function resolveGraphicPreviewPath(args: {
  explicit?: string;
  renderAbs?: string;
  srcAbs: string;
  tempDir: string;
  ffmpegPath: string;
  ffprobePath: string;
}): Promise<string | undefined> {
  if (args.explicit) return resolve(expandHome(args.explicit));
  const mediaPath = args.renderAbs && existsSync(args.renderAbs) ? args.renderAbs : args.srcAbs;
  const candidate = join(args.tempDir, "preview.jpg");
  const ok = await generateGraphicPreview({
    ffmpegPath: args.ffmpegPath,
    ffprobePath: args.ffprobePath,
    mediaPath,
    outPath: candidate,
  });
  return ok ? candidate : undefined;
}

export async function runStudioSaveGraphic(
  sourcePath: string,
  opts: {
    studio?: string;
    id?: string;
    title?: string;
    kind?: StudioGraphicKind;
    tags?: string;
    prompt?: string;
    aspect?: "9:16" | "16:9" | "1:1";
    duration?: number;
    videoId?: string;
    render?: string;
    preview?: string;
    json?: boolean;
  },
): Promise<void> {
  const cfg = loadConfig();
  const studioDir = studioDirFrom(opts.studio);
  const srcAbs = resolve(expandHome(sourcePath));
  const renderAbs = opts.render ? resolve(expandHome(opts.render)) : undefined;
  const tempDir = await mkdtemp(join(tmpdir(), "clipyk-graphic-"));
  try {
    const previewPath = await resolveGraphicPreviewPath({
      explicit: opts.preview,
      renderAbs,
      srcAbs,
      tempDir,
      ffmpegPath: cfg.ffmpegPath || "ffmpeg",
      ffprobePath: cfg.ffprobePath || "ffprobe",
    });
    const meta = await saveStudioGraphic({
      studioDir,
      sourcePath: srcAbs,
      id: opts.id,
      title: opts.title,
      kind: opts.kind,
      tags: splitCsv(opts.tags),
      prompt: opts.prompt,
      aspect: opts.aspect,
      durationSec: opts.duration,
      sourceVideoId: opts.videoId,
      renderPath: renderAbs,
      previewPath,
    });
    if (opts.json) {
      printJson(meta);
      return;
    }
    console.log(`✓ saved graphic → ${meta.id} (${meta.kind})`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function runStudioGraphics(opts: {
  studio?: string;
  query?: string;
  kind?: StudioGraphicKind;
  json?: boolean;
}): Promise<void> {
  const studioDir = studioDirFrom(opts.studio);
  const catalog = await loadStudioCatalog(studioDir);
  let graphics = catalog.graphics.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (opts.kind) graphics = graphics.filter((g) => g.kind === opts.kind);
  if (opts.query?.trim()) {
    const q = opts.query.trim().toLowerCase();
    graphics = graphics.filter((g) =>
      [g.id, g.title, g.kind, g.tags.join(" "), g.prompt ?? ""].join(" ").toLowerCase().includes(q),
    );
  }
  if (opts.json) {
    printJson({ studioDir, count: graphics.length, graphics });
    return;
  }
  if (graphics.length === 0) {
    console.log(`No saved graphics in ${studioDir}.`);
    return;
  }
  for (const g of graphics) {
    console.log(`• ${g.id} (${g.kind}) — ${g.title}`);
  }
}

export async function runStudioTaste(opts: {
  studio?: string;
  learn?: boolean;
  json?: boolean;
}): Promise<void> {
  const studioDir = studioDirFrom(opts.studio);
  if (opts.learn) {
    const learned = await learnStudioTaste(studioDir);
    if (opts.json) {
      printJson(learned);
      return;
    }
    console.log(`✓ updated taste profile → ${learned.mdPath}`);
    return;
  }
  const [taste, markdown] = await Promise.all([
    readStudioTasteJson(studioDir),
    readStudioTasteMarkdown(studioDir),
  ]);
  if (!taste && !markdown) {
    const learned = await learnStudioTaste(studioDir);
    if (opts.json) {
      printJson(learned);
      return;
    }
    console.log((await readStudioTasteMarkdown(studioDir)) ?? "No taste profile yet.");
    return;
  }
  if (opts.json) {
    printJson({ studioDir, taste, tasteMarkdown: markdown });
    return;
  }
  console.log(markdown ?? JSON.stringify(taste, null, 2));
}

export async function runStudioScan(
  folderDir: string,
  opts: {
    studio?: string;
    label?: string;
    maxDepth?: number;
    sheets?: boolean;
    prune?: boolean;
    json?: boolean;
  },
): Promise<void> {
  const cfg = loadConfig();
  const studioDir = studioDirFrom(opts.studio);
  const summary = await scanStudioFolder({
    studioDir,
    folderDir: expandHome(folderDir),
    label: opts.label,
    maxDepth: opts.maxDepth,
    wantSheets: opts.sheets !== false,
    prune: opts.prune === true,
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  });
  if (opts.json) {
    printJson(summary);
    return;
  }
  console.log(
    `✓ scanned ${summary.root.label} (${summary.totalAssets} assets: +${summary.added} added, ~${summary.updated} updated, ${summary.skipped} unchanged${summary.pruned > 0 ? `, -${summary.pruned} pruned` : ""})`,
  );
}

export async function runStudioContext(opts: {
  studio?: string;
  from?: string;
  topic?: string;
  refs?: string;
  kind?: StudioAssetKind;
  limit?: number;
  json?: boolean;
}): Promise<void> {
  const cfg = loadConfig();
  const studioDir = studioDirFrom(opts.studio);
  let rootId: string | undefined;
  if (opts.from) {
    const scanned = await scanStudioFolder({
      studioDir,
      folderDir: expandHome(opts.from),
      ffmpegPath: cfg.ffmpegPath || "ffmpeg",
      ffprobePath: cfg.ffprobePath || "ffprobe",
    });
    rootId = scanned.root.id;
  }
  const pack = await buildStudioContextPack({
    studioDir,
    topic: opts.topic,
    refs: splitCsv(opts.refs),
    rootId,
    assetKind: opts.kind,
    limit: opts.limit ?? 5,
    libraryDir: userLibraryDir(),
  });
  if (opts.json) {
    printJson(pack);
    return;
  }
  console.log(`Studio: ${pack.studioDir}`);
  if (pack.tasteMarkdown) console.log(`\n${pack.tasteMarkdown}`);
  console.log(
    `Matching videos: ${pack.videos.length} · graphics: ${pack.graphics.length} · scanned assets: ${pack.assets.length}`,
  );
}

async function resolveMediaToolPaths(source: string, output: string, studio?: string) {
  const cfg = loadConfig();
  const studioDir = studioDirFrom(studio);
  const resolved = await resolveStudioAssetPath(studioDir, expandHome(source));
  return {
    sourcePath: resolved.path,
    outAbs: resolve(expandHome(output)),
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  };
}

function resolveGrabRequest(opts: {
  at?: string;
  from?: string;
  to?: string;
}): { mode: "frame"; at: string } | { mode: "clip"; from: string; to: string } {
  const at = opts.at?.trim();
  const from = opts.from?.trim();
  const to = opts.to?.trim();
  if (Boolean(at) === Boolean(from || to)) {
    throw new Error(
      "Specify either --at <time> (frame) OR both --from <time> and --to <time> (clip).",
    );
  }
  if (at) return { mode: "frame", at };
  if (!from || !to) throw new Error("Clip extraction requires both --from <time> and --to <time>.");
  return { mode: "clip", from, to };
}

export async function runStudioGrab(
  source: string,
  opts: {
    studio?: string;
    at?: string;
    from?: string;
    to?: string;
    reencode?: boolean;
    output: string;
    json?: boolean;
  },
): Promise<void> {
  const req = resolveGrabRequest(opts);
  const io = await resolveMediaToolPaths(source, opts.output, opts.studio);
  if (req.mode === "frame") {
    await grabVideoFrame({
      ffmpegPath: io.ffmpegPath,
      videoPath: io.sourcePath,
      at: req.at,
      outPath: io.outAbs,
    });
  } else {
    await grabVideoClip({
      ffmpegPath: io.ffmpegPath,
      videoPath: io.sourcePath,
      from: req.from,
      to: req.to,
      reencode: opts.reencode === true,
      outPath: io.outAbs,
    });
  }
  const meta = await probeMediaMeta({ ffprobePath: io.ffprobePath, mediaPath: io.outAbs });
  const payload = {
    sourcePath: io.sourcePath,
    outputPath: io.outAbs,
    mode: req.mode,
    ...(meta.width ? { width: meta.width } : {}),
    ...(meta.height ? { height: meta.height } : {}),
    ...(req.mode === "clip" && meta.durationSec !== undefined
      ? { durationSec: meta.durationSec }
      : {}),
  };
  if (opts.json) {
    printJson(payload);
    return;
  }
  console.log(`✓ grabbed ${req.mode} → ${io.outAbs}`);
}

export async function runStudioCrop(
  source: string,
  opts: {
    studio?: string;
    box?: string;
    px?: string;
    pad?: number;
    output: string;
    json?: boolean;
  },
): Promise<void> {
  if (Boolean(opts.box) === Boolean(opts.px)) {
    throw new Error("Specify exactly one of --box <x,y,w,h> (normalized 0..1) or --px <x,y,w,h>.");
  }
  const io = await resolveMediaToolPaths(source, opts.output, opts.studio);
  const result = await cropImageBox({
    ffmpegPath: io.ffmpegPath,
    ffprobePath: io.ffprobePath,
    imagePath: io.sourcePath,
    box: opts.box ? parseCropRectCsv(opts.box, true) : undefined,
    px: opts.px ? parseCropRectCsv(opts.px, false) : undefined,
    pad: opts.pad,
    outPath: io.outAbs,
  });
  const payload = { sourcePath: io.sourcePath, outputPath: io.outAbs, ...result };
  if (opts.json) {
    printJson(payload);
    return;
  }
  console.log(`✓ cropped ${result.width}x${result.height} → ${io.outAbs}`);
}
