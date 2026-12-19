#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { emptyOverrideDoc } from "../packages/core/src/overrides-doc-schema";
import { SHIM_LOCAL_IO_JS } from "./standalone-shim-local-io";
import { SHIM_ROUTES_JS } from "./standalone-shim-routes";
import { SHIM_STATE_JS } from "./standalone-shim-state";

interface CliOpts {
  workdir: string | null;
  out: string;
  embedVideo: boolean;
}

const DOCK_CSS = `
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body { display: flex; flex-direction: column; background: #0B0B0E; }
#ossclip-local-stream-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 12px;
  background: #111116;
  border-bottom: 1px solid #26262f;
  color: #e4e4e7;
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 12px;
  z-index: 20;
}
#ossclip-local-stream-bar .ossclip-bar-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
#root {
  flex: 1 1 0;
  min-height: 0;
  height: auto !important;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
#root > * {
  flex: 1 1 0;
  min-height: 0;
  height: 100% !important;
}
`;

function parseArgs(argv: readonly string[]): CliOpts {
  let workdir: string | null = null;
  let out = "apps/editor/dist/ossclip-standalone.html";
  let embedVideo = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--embed-video") {
      embedVideo = true;
      continue;
    }
    const next = argv[i + 1];
    if (!next) continue;
    if (arg === "--workdir" || arg === "-w") {
      workdir = resolve(next);
      i++;
    } else if (arg === "--out" || arg === "-o") {
      out = next;
      i++;
    }
  }
  return { workdir, out: resolve(out), embedVideo };
}

function findAssetFile(assetsDir: string, prefix: string, ext: string): string {
  const match = readdirSync(assetsDir).find((f) => f.startsWith(prefix) && f.endsWith(ext));
  if (!match) throw new Error(`Missing built editor asset ${prefix}*${ext} in ${assetsDir}`);
  return join(assetsDir, match);
}

function compressWallpaperPreview(src: string, dst: string): Buffer {
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        src,
        "-vf",
        "scale='min(720,iw)':-2",
        "-q:v",
        "8",
        dst,
        "-loglevel",
        "error",
      ],
      { stdio: "ignore" },
    );
    return readFileSync(dst);
  } catch {
    return readFileSync(src);
  }
}

function encodeWallpapers(publicDir: string): Record<string, string> {
  const map: Record<string, string> = {};
  const thumbsDir = join(publicDir, "wallpapers", "thumbnails");
  const imagesDir = join(publicDir, "wallpapers", "images");
  if (!existsSync(thumbsDir) || !existsSync(imagesDir)) return map;

  for (const name of readdirSync(thumbsDir).filter((f) => f.endsWith(".jpg")).sort()) {
    map[`/wallpapers/thumbnails/${name}`] =
      `data:image/jpeg;base64,${readFileSync(join(thumbsDir, name)).toString("base64")}`;
  }

  const tmp = mkdtempSync(join(tmpdir(), "ossclip-wp-"));
  try {
    for (const name of readdirSync(imagesDir).filter((f) => f.endsWith(".jpg")).sort()) {
      const bytes = compressWallpaperPreview(join(imagesDir, name), join(tmp, name));
      map[`/wallpapers/images/${name}`] = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return map;
}

function transcodePreviewProxy(videoPath: string): string {
  const tmp = mkdtempSync(join(tmpdir(), "ossclip-proxy-"));
  try {
    const dst = join(tmp, "preview.mp4");
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        videoPath,
        "-vf",
        "scale=-2:360",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "30",
        "-movflags",
        "+faststart",
        "-c:a",
        "aac",
        "-b:a",
        "64k",
        dst,
        "-loglevel",
        "error",
      ],
      { stdio: "ignore" },
    );
    return readFileSync(dst).toString("base64");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function readJsonIfExists<T>(filePath: string): T | null {
  return existsSync(filePath) ? (JSON.parse(readFileSync(filePath, "utf8")) as T) : null;
}

function synthesizeTranscript(renderProps: Record<string, unknown> | null): unknown {
  if (!renderProps || !Array.isArray(renderProps.captionLines)) return null;
  const words: Array<{ text: string; start: number; end: number }> = [];
  for (const line of renderProps.captionLines as Array<{
    words?: Array<{ text: string; start: number; end: number }>;
  }>) {
    for (const w of line.words ?? []) words.push({ text: w.text, start: w.start, end: w.end });
  }
  return words.length > 0 ? { language: "en", words } : null;
}

function loadEmbeddedVideo(
  workdir: string,
  renderProps: Record<string, unknown> | null,
  embedVideo: boolean,
): string {
  if (!embedVideo || !renderProps || typeof renderProps.videoFileName !== "string") return "";
  const videoPath = join(workdir, renderProps.videoFileName);
  return existsSync(videoPath) ? transcodePreviewProxy(videoPath) : "";
}

function loadInitialProject(workdir: string | null, embedVideo: boolean) {
  if (!workdir) {
    return {
      workdirName: "standalone",
      sourceLabel: "Open a local video or workdir",
      renderProps: null,
      overrides: emptyOverrideDoc(),
      transcript: null,
      videoBase64: "",
    };
  }
  const renderProps = readJsonIfExists<Record<string, unknown>>(join(workdir, "render-props.json"));
  const overrides = readJsonIfExists<unknown>(join(workdir, "overrides.json")) ?? emptyOverrideDoc();
  const transcript =
    readJsonIfExists<unknown>(join(workdir, "transcript.json")) ?? synthesizeTranscript(renderProps);
  const videoBase64 = loadEmbeddedVideo(workdir, renderProps, embedVideo);
  const name = basename(workdir);

  return {
    workdirName: name,
    sourceLabel: videoBase64 ? `${name} (360p proxy)` : name,
    renderProps,
    overrides,
    transcript,
    videoBase64,
  };
}

function loadShimBundle(): string {
  return [SHIM_STATE_JS, SHIM_ROUTES_JS, SHIM_LOCAL_IO_JS]
    .map((chunk) => chunk.replace(/<\/script>/g, "<\\/script>"))
    .join("\n");
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repoRoot = resolve(import.meta.dir, "..");
  const distAssets = join(repoRoot, "apps", "editor", "dist", "assets");
  if (!existsSync(distAssets)) {
    throw new Error("Editor is not built yet. Run `bun run build` first.");
  }

  const cssText = readFileSync(findAssetFile(distAssets, "index-", ".css"), "utf8").replace(
    /@font-face\s*\{[^}]*?\/assets\/[^}]*?\}/g,
    "",
  );
  const jsText = readFileSync(findAssetFile(distAssets, "index-", ".js"), "utf8").replace(
    /<\/script>/g,
    "<\\/script>",
  );
  const shimJs = loadShimBundle();
  const initial = loadInitialProject(opts.workdir, opts.embedVideo);
  const wallpapers = encodeWallpapers(join(repoRoot, "apps", "editor", "public"));
  const bootstrapJson = JSON.stringify({
    ...initial,
    wallpapers,
    emptyOverrides: emptyOverrideDoc(),
  }).replace(/<\/script>/g, "<\\/script>");

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>ossclip-ffmpeg Local-Stream Web Editor</title>
    <style>${cssText}\n${DOCK_CSS}</style>
    <script>window.__OSSCLIP_STANDALONE__ = ${bootstrapJson};</script>
    <script>${shimJs}</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module">${jsText}</script>
  </body>
</html>
`;

  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, html, "utf8");
  console.log(
    `Built standalone editor: ${opts.out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`,
  );
}

main();
