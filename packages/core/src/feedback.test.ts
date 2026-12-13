import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { run } from "./exec";
import {
  FeedbackBoxSchema,
  addFeedbackComment,
  deleteFeedbackComment,
  loadFeedbackFile,
  renderAnnotatedFrame,
  resolveFeedbackComment,
  saveFeedbackFile,
  updateFeedbackComment,
} from "./feedback";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ossclip-feedback-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("feedback.json CRUD", () => {
  it("loads an empty feedback file when feedback.json does not exist yet", async () => {
    const dir = await makeTempDir();
    const doc = await loadFeedbackFile(dir);
    expect(doc).toEqual({ version: 1, comments: [] });
  });

  it("supports add, update, resolve, save, and delete operations", async () => {
    const dir = await makeTempDir();

    const first = await addFeedbackComment(dir, {
      chunkId: "chunk-0001",
      timestampSec: 12.5,
      endTimestampSec: 14.0,
      frame: 375,
      box: { x: 0.1, y: 0.2, w: 0.3, h: 0.25 },
      note: "Caption overlaps lower-third badge",
    });

    expect(first.status).toBe("open");
    expect(first.id).toMatch(/^fb_/);

    const second = await addFeedbackComment(dir, {
      id: "fb_custom01",
      chunkId: "chunk-0002",
      timestampSec: 28.25,
      frame: 848,
      box: { x: 0.5, y: 0.1, w: 0.2, h: 0.2 },
      note: "Logo looks slightly clipped",
    });

    expect(second.id).toBe("fb_custom01");

    const updated = await updateFeedbackComment(dir, first.id, {
      note: "Caption overlaps lower-third badge — shift up 40px",
    });
    expect(updated?.note).toBe("Caption overlaps lower-third badge — shift up 40px");

    const resolved = await resolveFeedbackComment(dir, first.id);
    expect(resolved?.status).toBe("resolved");
    expect(await resolveFeedbackComment(dir, "fb_missing")).toBeNull();

    const reloaded = await loadFeedbackFile(dir);
    expect(reloaded.comments).toHaveLength(2);
    expect(reloaded.comments[0]?.status).toBe("resolved");
    expect(reloaded.comments[1]?.status).toBe("open");

    expect(await deleteFeedbackComment(dir, second.id)).toBe(true);
    expect(await deleteFeedbackComment(dir, second.id)).toBe(false);

    const afterDelete = await loadFeedbackFile(dir);
    expect(afterDelete.comments.map((c) => c.id)).toEqual([first.id]);

    await saveFeedbackFile(dir, { version: 1, comments: [] });
    expect((await loadFeedbackFile(dir)).comments).toEqual([]);
  });

  it("validates normalized 0-1 FeedbackBox coordinates", () => {
    expect(FeedbackBoxSchema.safeParse({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }).success).toBe(true);
    expect(FeedbackBoxSchema.safeParse({ x: -0.1, y: 0.2, w: 0.3, h: 0.4 }).success).toBe(false);
    expect(FeedbackBoxSchema.safeParse({ x: 0.1, y: 0.2, w: 0, h: 0.4 }).success).toBe(false);
    expect(FeedbackBoxSchema.safeParse({ x: 0.1, y: 1.2, w: 0.3, h: 0.4 }).success).toBe(false);
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe("renderAnnotatedFrame", () => {
  it.skipIf(!hasFfmpeg)(
    "extracts a frame and draws the flagged box as a non-empty PNG via ffmpeg",
    async () => {
      const dir = await makeTempDir();
      const videoPath = join(dir, "sample.mp4");
      const outPngPath = join(dir, "feedback", "fb_live.png");

      await run("ffmpeg", [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=2:size=320x240:rate=25",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        videoPath,
      ]);

      const written = await renderAnnotatedFrame(
        "ffmpeg",
        videoPath,
        0.8,
        { x: 0.2, y: 0.25, w: 0.4, h: 0.3 },
        outPngPath,
      );

      expect(written).toBe(outPngPath);
      const info = await stat(outPngPath);
      expect(info.size).toBeGreaterThan(100);

      const bytes = await readFile(outPngPath);
      expect(bytes[0]).toBe(0x89);
      expect(bytes[1]).toBe(0x50);
      expect(bytes[2]).toBe(0x4e);
      expect(bytes[3]).toBe(0x47);
    },
  );
});
