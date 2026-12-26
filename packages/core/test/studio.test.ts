import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  archiveStudioVideo,
  buildStudioContextPack,
  distillStudioTaste,
  extractOverrideDiff,
  formatTasteMarkdown,
  inspectStudioVideo,
  learnStudioTaste,
  loadStudioCatalog,
  rankStudioItems,
  readStudioTasteMarkdown,
  resolveStudioAssetPath,
  saveStudioGraphic,
  starStudioVideo,
  upsertScannedRoot,
  type StudioIndexedAsset,
  type StudioVideoSummary,
} from "../src/index";

function sampleVideo(overrides: Partial<StudioVideoSummary>): StudioVideoSummary {
  return {
    id: "2026-12-01_sample",
    title: "Sample Video",
    aspect: "16:9",
    width: 1920,
    height: 1080,
    durationSec: 60,
    sfxCount: 0,
    sceneCount: 0,
    sceneComponents: {},
    tags: [],
    starred: false,
    archivedAt: "2026-12-01T00:00:00Z",
    graphicIds: [],
    ...overrides,
  };
}

describe("studio taste & override diff", () => {
  it("extractOverrideDiff captures theme, caption, hidden scenes, and feedback rules", () => {
    const diff = extractOverrideDiff({
      overrides: {
        theme: { accent: "#38bdf8" },
        captionTheme: "punch",
        colorGrade: { preset: "talking-head" },
        scenes: {
          "scene-1": { hidden: true, props: {}, elements: {} },
          "scene-2": { captionY: 0.72, props: {}, elements: {} },
        },
        addedScenes: [
          { id: "added-1", component: "MetricChart", srcStart: 1, srcEnd: 4, props: {} },
        ],
      },
      scenes: [
        { id: "scene-1", component: "BulletList" },
        { id: "scene-2", component: "CodeCard" },
      ],
      feedback: [
        {
          id: "fb-1",
          chunkId: "c1",
          timestampSec: 2,
          frame: 60,
          box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
          note: "Avoid covering bottom-left terminal",
          status: "resolved",
          createdAt: "2026-12-20T00:00:00Z",
          target: { kind: "caption", id: "cap-1", label: "Caption" },
        },
      ],
    });

    expect(diff.captionThemeChanged).toBe("punch");
    expect(diff.colorGradeChanged).toBe("talking-head");
    expect(diff.removedSceneCount).toBe(1);
    expect(diff.editedSceneCount).toBe(1);
    expect(diff.addedSceneCount).toBe(1);
    expect(diff.removedSceneComponents).toEqual(["BulletList"]);
    expect(diff.addedSceneComponents).toEqual(["MetricChart"]);
    expect(diff.themeOverrides).toEqual({ accent: "#38bdf8" });
    expect(diff.feedbackRules).toEqual(["[caption] Avoid covering bottom-left terminal"]);
  });

  it("distillStudioTaste prioritizes starred videos and formats markdown", () => {
    const videos: StudioVideoSummary[] = [
      sampleVideo({
        id: "2026-12-01_rough",
        aspect: "9:16",
        captionTheme: "minimal",
        sceneComponents: { BulletList: 2 },
        starred: false,
      }),
      sampleVideo({
        id: "2026-12-10_bench",
        aspect: "16:9",
        cutRatio: 0.25,
        captionTheme: "founder",
        colorGrade: "talking-head",
        sfxLevel: "subtle",
        sceneComponents: { MetricChart: 3, CodeCard: 2 },
        starred: true,
      }),
    ];
    const diffs = new Map([
      [
        "2026-12-10_bench",
        {
          captionThemeChanged: "punch",
          removedSceneCount: 1,
          editedSceneCount: 0,
          addedSceneCount: 0,
          removedSceneComponents: ["BulletList"],
          addedSceneComponents: [],
          themeOverrides: { accent: "#2563eb" },
          feedbackRules: ["[scene] Keep dark cobalt theme"],
        },
      ],
    ]);

    const taste = distillStudioTaste(videos, diffs, "2026-12-22T00:00:00Z");
    expect(taste.starredOnly).toBe(true);
    expect(taste.preferredCaptionTheme).toBe("punch");
    expect(taste.avoidedSceneComponents).toEqual(["BulletList"]);

    const md = formatTasteMarkdown(taste);
    expect(md).toContain("# Creator Editorial Taste Profile");
    expect(md).toContain("Preferred caption theme: punch");
    expect(md).toContain("Keep dark cobalt theme");
  });

  it("distillStudioTaste infers aspect and thumbnails from scanned assets when no clipyk videos exist", () => {
    const assets: StudioIndexedAsset[] = [
      {
        id: "docker-demo-12345678",
        rootId: "youtube",
        relativePath: "2025/docker/demo.mp4",
        kind: "video",
        title: "demo",
        folderTags: ["2025", "docker"],
        mtimeMs: 1000,
        sizeBytes: 5000,
        width: 1920,
        height: 1080,
        aspect: "16:9",
        starred: false,
      },
    ];
    const taste = distillStudioTaste([], new Map(), "2026-12-26T00:00:00Z", {
      assets,
      referenceThumbnailPaths: ["/tmp/youtube/2025/docker/thumb.png"],
    });
    expect(taste.preferredAspect).toBe("16:9");
    expect(taste.scannedVideoCount).toBe(1);
    expect(taste.referenceThumbnailPaths).toEqual(["/tmp/youtube/2025/docker/thumb.png"]);

    const md = formatTasteMarkdown(taste);
    expect(md).toContain("1 scanned folder video(s)");
    expect(md).toContain("## Reference Thumbnails");
    expect(md).toContain("/tmp/youtube/2025/docker/thumb.png");
  });

  it("rankStudioItems boosts explicit refs, starred videos, rootId, and topic overlap", () => {
    const ranked = rankStudioItems({
      videos: [
        sampleVideo({ id: "v-old", title: "Cooking Vlog", tags: ["food"] }),
        sampleVideo({
          id: "v-bench",
          title: "Frontier AI Benchmark",
          tags: ["benchmark", "llm"],
          starred: true,
        }),
      ],
      graphics: [
        {
          id: "g-chart",
          title: "Cobalt Benchmark Bar",
          kind: "takumi",
          tags: ["benchmark", "chart"],
          sourceFiles: ["graphics/g-chart/source/chart.tsx"],
          createdAt: "2026-12-05T00:00:00Z",
        },
      ],
      assets: [
        {
          id: "a-other",
          rootId: "other",
          relativePath: "misc/photo.png",
          kind: "image",
          title: "photo",
          folderTags: ["misc"],
          mtimeMs: 5000,
          sizeBytes: 100,
          starred: false,
        },
        {
          id: "a-thumb",
          rootId: "youtube",
          relativePath: "benchmark/thumb.png",
          kind: "thumbnail",
          title: "thumb",
          folderTags: ["benchmark"],
          mtimeMs: 2000,
          sizeBytes: 100,
          starred: false,
        },
      ],
      topic: "new llm benchmark",
      rootId: "youtube",
      limit: 3,
    });

    expect(ranked.videos[0]?.id).toBe("v-bench");
    expect(ranked.graphics[0]?.id).toBe("g-chart");
    expect(ranked.assets[0]?.id).toBe("a-thumb");
  });
});

async function seedTestWorkdir(workdir: string): Promise<void> {
  await mkdir(workdir, { recursive: true });
  await writeFile(
    join(workdir, "render-props.json"),
    JSON.stringify({
      width: 1920,
      height: 1080,
      fps: 30,
      durationInFrames: 900,
      captionTheme: "founder",
      colorGrade: { preset: "talking-head" },
      sfxLevel: "subtle",
      sfx: [{ id: "pop" }],
      scenes: [
        { id: "s1", component: "CodeCard" },
        { id: "s2", component: "MetricChart" },
      ],
      spans: [{ srcIn: 0, srcOut: 40, outIn: 0, outOut: 30 }],
    }),
    "utf8",
  );
  await writeFile(
    join(workdir, "overrides.json"),
    JSON.stringify({
      theme: { accent: "#38bdf8" },
      captionTheme: "punch",
      scenes: { s1: { hidden: true } },
    }),
    "utf8",
  );
}

describe("studio store round-trip", () => {
  it("archives workdir, saves graphic, stars video, learns taste, and builds context pack", async () => {
    const root = await mkdtemp(join(tmpdir(), "clipyk-core-studio-"));
    try {
      const studioDir = join(root, "clipyk-studio");
      const workdir = join(root, "run-1");
      const graphicSrc = join(root, "intro.motion");
      const finalVid = join(root, "final.mp4");
      await seedTestWorkdir(workdir);
      await writeFile(graphicSrc, "canvas 1920x1080 30fps 4s\n", "utf8");
      await writeFile(finalVid, "fake-mp4-bytes", "utf8");

      const summary = await archiveStudioVideo({
        studioDir,
        workdir,
        id: "demo-video",
        title: "Demo Benchmark Video",
        intent: "Compare LLM speed benchmarks",
        tags: ["benchmark", "dev"],
        finalVideoPath: finalVid,
      });
      expect(summary.cutRatio).toBe(0.25);
      expect(existsSync(join(studioDir, "videos/demo-video/final.mp4"))).toBe(true);

      await starStudioVideo(studioDir, "demo-video", true);
      const graphic = await saveStudioGraphic({
        studioDir,
        sourcePath: graphicSrc,
        title: "Obsidian Intro Overlay",
        tags: ["intro", "benchmark"],
        sourceVideoId: "demo-video",
      });
      expect(graphic.kind).toBe("motion");

      const learned = await learnStudioTaste(studioDir);
      expect(learned.taste.preferredCaptionTheme).toBe("punch");
      expect(await readStudioTasteMarkdown(studioDir)).toContain("Preferred caption theme: punch");

      const inspected = await inspectStudioVideo(studioDir, "demo-video");
      expect(inspected?.overridesDiff?.removedSceneComponents).toEqual(["CodeCard"]);

      const pack = await buildStudioContextPack({ studioDir, topic: "benchmark", limit: 3 });
      expect(pack.videos.length).toBe(1);
      expect(pack.graphics.length).toBe(1);
      expect((await loadStudioCatalog(studioDir)).videos.length).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("upserts, prunes, resolves, and packs scanned folder assets", async () => {
    const root = await mkdtemp(join(tmpdir(), "clipyk-core-scan-"));
    try {
      const studioDir = join(root, "studio");
      const mediaRoot = join(root, "youtube");
      const thumbPath = join(mediaRoot, "2025", "docker", "thumb.png");
      const videoPath = join(mediaRoot, "2025", "docker", "final.mp4");
      await mkdir(join(mediaRoot, "2025", "docker"), { recursive: true });
      await writeFile(thumbPath, "png-bytes", "utf8");
      await writeFile(videoPath, "mp4-bytes", "utf8");

      const sourceRoot = {
        id: "youtube",
        label: "youtube",
        localPath: mediaRoot,
        lastScannedAt: "2026-12-26T00:00:00Z",
      };
      const assets: StudioIndexedAsset[] = [
        {
          id: "thumb-11111111",
          rootId: "youtube",
          relativePath: "2025/docker/thumb.png",
          kind: "thumbnail",
          title: "thumb",
          folderTags: ["2025", "docker"],
          mtimeMs: 1000,
          sizeBytes: 9,
          width: 1280,
          height: 720,
          aspect: "16:9",
          starred: false,
        },
        {
          id: "final-22222222",
          rootId: "youtube",
          relativePath: "2025/docker/final.mp4",
          kind: "video",
          title: "final",
          folderTags: ["2025", "docker"],
          mtimeMs: 2000,
          sizeBytes: 9,
          width: 1920,
          height: 1080,
          aspect: "16:9",
          starred: false,
        },
      ];

      const first = await upsertScannedRoot({
        studioDir,
        root: sourceRoot,
        assets,
        seenRelativePaths: new Set(assets.map((a) => a.relativePath)),
      });
      expect(first.added).toBe(2);
      expect(first.skipped).toBe(0);

      const second = await upsertScannedRoot({
        studioDir,
        root: sourceRoot,
        assets,
        seenRelativePaths: new Set(assets.map((a) => a.relativePath)),
      });
      expect(second.added).toBe(0);
      expect(second.skipped).toBe(2);

      const resolved = await resolveStudioAssetPath(studioDir, "thumb-11111111");
      expect(resolved.path).toBe(thumbPath);

      const learned = await learnStudioTaste(studioDir);
      expect(learned.taste.scannedVideoCount).toBe(1);
      expect(learned.taste.referenceThumbnailPaths).toEqual([thumbPath]);

      const pack = await buildStudioContextPack({
        studioDir,
        topic: "docker",
        assetKind: "thumbnail",
        limit: 5,
      });
      expect(pack.assets.length).toBe(1);
      expect(pack.assets[0]?.absolutePath).toBe(thumbPath);

      const pruned = await upsertScannedRoot({
        studioDir,
        root: sourceRoot,
        assets: [assets[0]!],
        seenRelativePaths: new Set([assets[0]!.relativePath]),
        prune: true,
      });
      expect(pruned.pruned).toBe(1);
      expect(pruned.totalAssets).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
