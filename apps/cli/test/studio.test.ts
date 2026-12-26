import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { loadStudioCatalog } from "@clipyk/core";
import {
  runStudioArchive,
  runStudioContext,
  runStudioCrop,
  runStudioGrab,
  runStudioGraphics,
  runStudioInspect,
  runStudioList,
  runStudioSaveGraphic,
  runStudioScan,
  runStudioStar,
  runStudioTaste,
} from "../src/studio";
import { probeMediaMeta } from "../src/studio-media";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE_WORKDIR = resolve(THIS_DIR, "../../editor/e2e/fixtures/workdir");
const FIXTURE_VIDEO = join(FIXTURE_WORKDIR, "mezzanine.mp4");
const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe("ve studio CLI handlers", () => {
  it("archives real fixture with style sheet + proxy, saves graphic, learns taste, and exports context", async () => {
    const root = await mkdtemp(join(tmpdir(), "clipyk-cli-studio-"));
    try {
      const studioDir = join(root, "drive-clipyk-studio");
      const motionSrc = join(root, "callout.motion");
      await writeFile(motionSrc, "canvas 1080x1920 30fps 3s\n", "utf8");

      await runStudioArchive(FIXTURE_WORKDIR, {
        studio: studioDir,
        id: "fixture-run",
        title: "Fixture Talking Head",
        intent: "AI coding workflow demo",
        tags: "ai,coding",
        star: true,
        video: FIXTURE_VIDEO,
        proxy: HAS_FFMPEG,
        sheet: HAS_FFMPEG,
        json: true,
      });

      const catalog = await loadStudioCatalog(studioDir);
      const archived = catalog.videos[0]!;
      expect(archived.id).toBe("fixture-run");
      expect(existsSync(join(studioDir, archived.finalVideoFile!))).toBe(true);
      expect(!HAS_FFMPEG || existsSync(join(studioDir, archived.styleSheetFile!))).toBe(true);
      expect(!HAS_FFMPEG || existsSync(join(studioDir, archived.proxyFile!))).toBe(true);

      await runStudioSaveGraphic(motionSrc, {
        studio: studioDir,
        id: "callout-card",
        title: "Cobalt Callout",
        tags: "ai,callout",
        videoId: "fixture-run",
        render: FIXTURE_VIDEO,
        json: true,
      });
      expect(!HAS_FFMPEG || existsSync(join(studioDir, "graphics/callout-card/preview.jpg"))).toBe(
        true,
      );

      await runStudioList({ studio: studioDir, starred: true, json: true });
      await runStudioInspect("fixture-run", { studio: studioDir, json: true });
      await runStudioGraphics({ studio: studioDir, query: "cobalt", json: true });
      await runStudioStar("fixture-run", { studio: studioDir, unstar: true, json: true });
      await runStudioStar("fixture-run", { studio: studioDir, json: true });
      await runStudioTaste({ studio: studioDir, learn: true, json: true });
      await runStudioContext({ studio: studioDir, topic: "ai coding", json: true });
      expect(existsSync(join(studioDir, "taste.md"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("scans nested folders in place, refreshes incrementally, and prunes deleted files", async () => {
    const root = await mkdtemp(join(tmpdir(), "clipyk-cli-scan-"));
    try {
      const studioDir = join(root, "studio");
      const mediaRoot = join(root, "previous-videos");
      const projectDir = join(mediaRoot, "2025", "docker-launch");
      const junkDir = join(mediaRoot, "CacheClip");
      await mkdir(projectDir, { recursive: true });
      await mkdir(junkDir, { recursive: true });

      const videoCopy = join(projectDir, "docker-demo.mp4");
      await copyFile(FIXTURE_VIDEO, videoCopy);
      await copyFile(FIXTURE_VIDEO, join(junkDir, "ignored.mp4"));

      const thumbPath = join(projectDir, "docker-thumbnail.png");
      await writeFile(thumbPath, "fake-png", "utf8");

      await runStudioScan(mediaRoot, {
        studio: studioDir,
        sheets: HAS_FFMPEG,
        json: true,
      });

      const catalog = await loadStudioCatalog(studioDir);
      expect(catalog.roots.length).toBe(1);
      expect(catalog.assets.length).toBe(2);
      expect(catalog.assets.some((a) => a.relativePath.includes("CacheClip"))).toBe(false);

      const indexedVideo = catalog.assets.find((a) => a.kind === "video")!;
      const indexedThumb = catalog.assets.find((a) => a.kind === "thumbnail")!;
      expect(indexedVideo.folderTags).toEqual(["2025", "docker-launch"]);
      expect(indexedThumb.relativePath).toBe("2025/docker-launch/docker-thumbnail.png");
      expect(!HAS_FFMPEG || existsSync(join(studioDir, indexedVideo.styleSheetFile!))).toBe(true);

      await runStudioScan(mediaRoot, { studio: studioDir, sheets: HAS_FFMPEG, json: true });
      expect((await loadStudioCatalog(studioDir)).assets.length).toBe(2);

      await runStudioTaste({ studio: studioDir, learn: true, json: true });
      await runStudioContext({
        studio: studioDir,
        from: mediaRoot,
        topic: "docker",
        kind: "thumbnail",
        json: true,
      });

      await rm(thumbPath);
      await runStudioScan(mediaRoot, {
        studio: studioDir,
        sheets: HAS_FFMPEG,
        prune: true,
        json: true,
      });
      expect((await loadStudioCatalog(studioDir)).assets.length).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it.skipIf(!HAS_FFMPEG)(
    "grabs frame + trimmed clip and crops thumbnail by indexed asset id",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "clipyk-cli-grab-crop-"));
      try {
        const studioDir = join(root, "studio");
        const mediaRoot = join(root, "previous-videos");
        const projectDir = join(mediaRoot, "2025", "docker-launch");
        await mkdir(projectDir, { recursive: true });

        const videoCopy = join(projectDir, "docker-demo.mp4");
        await copyFile(FIXTURE_VIDEO, videoCopy);

        const thumbPath = join(projectDir, "docker-thumbnail.png");
        await runStudioGrab(videoCopy, {
          studio: studioDir,
          at: "1",
          output: thumbPath,
          json: true,
        });

        await runStudioScan(mediaRoot, { studio: studioDir, sheets: true, json: true });
        const catalog = await loadStudioCatalog(studioDir);
        const indexedVideo = catalog.assets.find((a) => a.kind === "video")!;
        const indexedThumb = catalog.assets.find((a) => a.kind === "thumbnail")!;

        const grabbedFrame = join(root, "out", "frame.png");
        await runStudioGrab(indexedVideo.id, {
          studio: studioDir,
          at: "0.5",
          output: grabbedFrame,
          json: true,
        });
        expect(existsSync(grabbedFrame)).toBe(true);

        const grabbedClip = join(root, "out", "clip.mp4");
        await runStudioGrab(indexedVideo.id, {
          studio: studioDir,
          from: "0",
          to: "2",
          output: grabbedClip,
          json: true,
        });
        expect(existsSync(grabbedClip)).toBe(true);

        const croppedThumb = join(root, "out", "crop.png");
        await runStudioCrop(indexedThumb.id, {
          studio: studioDir,
          box: "0.25,0.25,0.5,0.5",
          output: croppedThumb,
          json: true,
        });
        expect(existsSync(croppedThumb)).toBe(true);

        const origMeta = await probeMediaMeta({ ffprobePath: "ffprobe", mediaPath: thumbPath });
        const cropMeta = await probeMediaMeta({ ffprobePath: "ffprobe", mediaPath: croppedThumb });
        expect(cropMeta.width).toBe(Math.round((origMeta.width ?? 0) * 0.5));
        expect(cropMeta.height).toBe(Math.round((origMeta.height ?? 0) * 0.5));
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
