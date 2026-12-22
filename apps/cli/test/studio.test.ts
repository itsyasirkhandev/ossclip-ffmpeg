import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { loadStudioCatalog } from "@clipyk/core";
import {
  runStudioArchive,
  runStudioContext,
  runStudioGraphics,
  runStudioInspect,
  runStudioList,
  runStudioSaveGraphic,
  runStudioStar,
  runStudioTaste,
} from "../src/studio";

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
});
