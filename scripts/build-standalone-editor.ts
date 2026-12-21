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
import { parseArgs as parseCliArgs } from "node:util";
import { emptyOverrideDoc } from "../packages/core/src/overrides-doc-schema";
import { SHIM_LOCAL_IO_JS } from "./standalone-shim-local-io";
import { SHIM_ROUTES_JS } from "./standalone-shim-routes";
import { SHIM_STATE_JS } from "./standalone-shim-state";

interface CliOpts {
  workdir: string | null;
  out: string;
  embedVideo: boolean;
  compact: boolean;
}

interface CaptionWordLike {
  text: string;
  start: number;
  end: number;
}

interface CaptionLineLike {
  words?: CaptionWordLike[];
}

const BLOB_URL_SHIM_JS = `(function () {
  var NativeURL = window.URL;
  if (!NativeURL || window.__clipykBlobUrlPatched) return;
  window.__clipykBlobUrlPatched = true;
  var FALLBACK_BASE = "http://localhost/";
  function isInvalidBase(b) {
    if (b == null) return true;
    var s = String(b);
    return !s || s === "null" || /^(?:blob|about|data|file):/i.test(s);
  }
  class SafeURL extends NativeURL {
    constructor(input, base) {
      if (arguments.length >= 2) {
        if (isInvalidBase(base)) {
          try { super(input); } catch { super(input, FALLBACK_BASE); }
        } else {
          try { super(input, base); } catch { super(input, FALLBACK_BASE); }
        }
      } else {
        super(input);
      }
    }
  }
  window.URL = SafeURL;
  if (typeof globalThis !== "undefined") globalThis.URL = SafeURL;
})();`;

const DEFAULT_OUT = "apps/editor/dist/clipyk-standalone.html";

const DOCK_CSS = `
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body { display: flex; flex-direction: column; background: #0B0B0E; }
#clipyk-local-stream-bar {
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
#clipyk-local-stream-bar .clipyk-bar-group {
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
  const { values } = parseCliArgs({
    args: [...argv],
    options: {
      workdir: { type: "string", short: "w" },
      out: { type: "string", short: "o", default: DEFAULT_OUT },
      "embed-video": { type: "boolean", default: false },
      compact: { type: "boolean", default: false },
    },
  });
  return {
    workdir: values.workdir ? resolve(values.workdir) : null,
    out: resolve(values.out ?? DEFAULT_OUT),
    embedVideo: values["embed-video"],
    compact: values.compact,
  };
}

function findAssetFile(assetsDir: string, prefix: string, ext: string): string {
  const match = readdirSync(assetsDir).find((f) => f.startsWith(prefix) && f.endsWith(ext));
  if (!match) throw new Error(`Missing built editor asset ${prefix}*${ext} in ${assetsDir}`);
  return join(assetsDir, match);
}

function listJpgFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".jpg"))
    .toSorted();
}

function compressWallpaperPreview(src: string, dst: string): Buffer {
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-i", src, "-vf", "scale='min(720,iw)':-2", "-q:v", "8", dst, "-loglevel", "error"],
      { stdio: "ignore" },
    );
    return readFileSync(dst);
  } catch {
    return readFileSync(src);
  }
}

function encodeWallpaperThumbs(thumbsDir: string, map: Record<string, string>): void {
  for (const name of listJpgFiles(thumbsDir)) {
    const b64 = readFileSync(join(thumbsDir, name)).toString("base64");
    map[`/wallpapers/thumbnails/${name}`] = `data:image/jpeg;base64,${b64}`;
  }
}

function encodeWallpaperImages(imagesDir: string, map: Record<string, string>): void {
  const tmp = mkdtempSync(join(tmpdir(), "clipyk-wp-"));
  try {
    for (const name of listJpgFiles(imagesDir)) {
      const bytes = compressWallpaperPreview(join(imagesDir, name), join(tmp, name));
      map[`/wallpapers/images/${name}`] = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function encodeWallpapers(publicDir: string): Record<string, string> {
  const map: Record<string, string> = {};
  const thumbsDir = join(publicDir, "wallpapers", "thumbnails");
  const imagesDir = join(publicDir, "wallpapers", "images");
  if (!existsSync(thumbsDir) || !existsSync(imagesDir)) return map;
  encodeWallpaperThumbs(thumbsDir, map);
  encodeWallpaperImages(imagesDir, map);
  return map;
}

const PROXY_PROFILES = {
  compact: {
    vf: "scale='if(gt(iw,ih),-2,min(iw,320))':'if(gt(iw,ih),min(ih,320),-2)'",
    videoExtra: ["-r", "15"],
    preset: "veryfast",
    crf: "34",
    audioArgs: ["-ac", "1", "-b:a", "48k", "-ar", "22050"],
  },
  standard: {
    vf: "scale='if(gt(iw,ih),-2,min(iw,480))':'if(gt(iw,ih),min(ih,480),-2)'",
    videoExtra: [] as string[],
    preset: "fast",
    crf: "24",
    audioArgs: ["-b:a", "128k", "-ar", "44100"],
  },
} as const;

function transcodePreviewProxy(videoPath: string, compact: boolean): string {
  const tmp = mkdtempSync(join(tmpdir(), "clipyk-proxy-"));
  try {
    const dst = join(tmp, "preview.mp4");
    const profile = PROXY_PROFILES[compact ? "compact" : "standard"];
    const args = [
      "-y",
      "-i",
      videoPath,
      "-vf",
      profile.vf,
      ...profile.videoExtra,
      "-c:v",
      "libx264",
      "-preset",
      profile.preset,
      "-crf",
      profile.crf,
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      ...profile.audioArgs,
      dst,
      "-loglevel",
      "error",
    ];
    execFileSync("ffmpeg", args, { stdio: "ignore" });
    return readFileSync(dst).toString("base64");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function readJsonIfExists<T>(filePath: string): T | null {
  return existsSync(filePath) ? (JSON.parse(readFileSync(filePath, "utf8")) as T) : null;
}

function extractLineWords(line: CaptionLineLike): CaptionWordLike[] {
  return (line.words ?? []).map(({ text, start, end }) => ({ text, start, end }));
}

function synthesizeTranscript(renderProps: Record<string, unknown> | null): unknown {
  const lines = renderProps?.captionLines;
  if (!Array.isArray(lines)) return null;
  const words = (lines as CaptionLineLike[]).flatMap(extractLineWords);
  return words.length > 0 ? { language: "en", words } : null;
}

function loadEmbeddedVideo(
  workdir: string,
  renderProps: Record<string, unknown> | null,
  embedVideo: boolean,
  compact: boolean,
): string {
  const videoName = embedVideo ? renderProps?.videoFileName : null;
  if (typeof videoName !== "string") return "";
  const videoPath = join(workdir, videoName);
  return existsSync(videoPath) ? transcodePreviewProxy(videoPath, compact) : "";
}

function formatSourceLabel(name: string, hasEmbeddedVideo: boolean): string {
  return hasEmbeddedVideo ? `${name} (preview proxy)` : name;
}

function emptyInitialProject() {
  return {
    workdirName: "standalone",
    sourceLabel: "Open a local video or workdir",
    renderProps: null,
    overrides: emptyOverrideDoc(),
    transcript: null,
    videoBase64: "",
  };
}

function loadInitialProject(workdir: string | null, embedVideo: boolean, compact: boolean) {
  if (!workdir) return emptyInitialProject();
  const renderProps = readJsonIfExists<Record<string, unknown>>(join(workdir, "render-props.json"));
  const overrides =
    readJsonIfExists<unknown>(join(workdir, "overrides.json")) ?? emptyOverrideDoc();
  const transcript =
    readJsonIfExists<unknown>(join(workdir, "transcript.json")) ??
    synthesizeTranscript(renderProps);
  const videoBase64 = loadEmbeddedVideo(workdir, renderProps, embedVideo, compact);
  const name = basename(workdir);

  return {
    workdirName: name,
    sourceLabel: formatSourceLabel(name, Boolean(videoBase64)),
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
  const repoRoot = resolve(import.meta.dirname, "..");
  const distAssets = join(repoRoot, "apps", "editor", "dist", "assets");
  if (!existsSync(distAssets)) {
    const vpBin = join(repoRoot, "node_modules", ".bin", "vp");
    if (existsSync(vpBin)) {
      execFileSync("bun", ["--bun", vpBin, "build", "apps/editor"], {
        cwd: repoRoot,
        stdio: "inherit",
      });
    }
    if (!existsSync(distAssets)) {
      throw new Error("Editor is not built yet. Run `bun run build` first.");
    }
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
  const initial = loadInitialProject(opts.workdir, opts.embedVideo, opts.compact);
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
    <title>clipyk Local-Stream Web Editor</title>
    <style>${cssText}\n${DOCK_CSS}</style>
    <script>${BLOB_URL_SHIM_JS}</script>
    <script>window.__CLIPYK_STANDALONE__ = ${bootstrapJson};</script>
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
