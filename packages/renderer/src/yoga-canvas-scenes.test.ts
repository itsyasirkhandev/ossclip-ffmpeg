import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { defaultTheme, type SceneComponentId, type SceneCue } from "@clipyk/core/browser";
import {
  isAnimatedGraphicOnlyCue,
  isAnimatedSceneCue,
  renderSceneGraphicCanvasPng,
  renderSceneGraphicClip,
} from "./yoga-canvas-scenes";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FRAME = { width: 1280, height: 720 };

function makeCue(
  component: Exclude<SceneComponentId, "IsometricDiagram">,
  layout: SceneCue["layout"],
  props: Record<string, unknown>,
  elements?: SceneCue["elements"],
): SceneCue {
  return {
    id: `test-${component.toLowerCase()}`,
    kind: "graphic",
    component,
    layout,
    startSec: 0,
    endSec: 1.5,
    props,
    ...(elements ? { elements } : {}),
  };
}

const SAMPLE_CUES: readonly SceneCue[] = [
  makeCue("TitleCard", "pip-bubble", {
    eyebrow: "CHAPTER 01",
    title: "YOGA ENGINE",
    emphasis: "100%",
  }),
  makeCue("StatCard", "video-top", {
    label: "FRAME RATE",
    value: "60 FPS",
    caption: "Native RGBA",
    inverted: true,
  }),
  makeCue("RuleCard", "video-top", {
    kicker: "BEST PRACTICE",
    text: "PRE-SIGNED URLS",
    struck: "SERVER PROXY",
  }),
  makeCue("StrikethroughReveal", "blurred-behind", {
    lines: [
      { text: "SVG STRING TEMPLATES", struck: true, mark: "cross" },
      { text: "YOGA + CANVAS + FFMPEG", struck: false, mark: "check" },
    ],
  }),
  makeCue("FlowDiagram", "graphic-only", {
    nodes: ["YOGA", "CANVAS", "FFMPEG"],
    emphasizeLast: true,
  }),
  makeCue("TerminalMock", "graphic-only", {
    windows: [{ title: "build", lines: ["$ vp test run", "PASS 18/18"] }],
    fanOut: "READY",
  }),
  makeCue("ChatMock", "blurred-behind", {
    messages: [
      { from: "user", text: "Replace all AI graphics?" },
      { from: "agent", text: "Done with Yoga + Canvas + FFmpeg." },
    ],
  }),
  makeCue("ScreenshotFrame", "video-top", { label: "PREVIEW" }),
  makeCue("BulletList", "blurred-behind", {
    title: "PIPELINE",
    items: ["YOGA FLEXBOX", "NAPI-RS CANVAS", "RAW RGBA PIPE"],
  }),
  makeCue("TechBadge", "lower-third", {
    title: "Yoga Layout",
    subtitle: "Flexbox engine",
    icon: "code",
    tone: "accent",
  }),
  makeCue("ValidationChecklist", "blurred-behind", {
    title: "SERVER VALIDATION",
    status: "Verified",
    items: [
      { text: "Auth & Permissions", state: "check" },
      { text: "Rate Limit", state: "cross" },
      { text: "Audit Log", state: "pending" },
    ],
  }),
  makeCue("UploadProgress", "lower-third", {
    title: "Direct Upload",
    subtitle: "PUT -> S3",
    percent: 85,
    status: "Uploading",
  }),
  makeCue("CodeCard", "blurred-behind", {
    title: "render.ts",
    language: "ts",
    lines: [
      { text: "- renderSceneGraphicSvg(cue)", kind: "removed" },
      { text: "+ renderSceneGraphicCanvasPng(cue)", kind: "added" },
    ],
  }),
  makeCue("KeyShortcut", "lower-third", {
    keys: ["⌘", "K"],
    label: "Command Palette",
    subtitle: "Quick action",
  }),
  makeCue("SplitCompare", "graphic-only", {
    title: "ENGINE COMPARISON",
    leftTitle: "Legacy",
    rightTitle: "Yoga + Canvas",
    leftItems: ["Static SVG strings"],
    rightItems: ["Real flexbox layout", "Animated MP4 clips"],
  }),
  makeCue("AnnotationSpotlight", "blurred-behind", {
    variant: "box",
    label: "Key detail",
    targetX: 50,
    targetY: 50,
    targetW: 44,
    targetH: 24,
    dimBackground: true,
  }),
  makeCue("MetricChart", "blurred-behind", {
    title: "WEEKLY GROWTH",
    chartType: "bar",
    counterTarget: 12.5,
    counterSuffix: "x",
    data: [
      { label: "W1", value: 2 },
      { label: "W2", value: 6 },
      { label: "W3", value: 12.5 },
    ],
  }),
];

describe("Yoga + @napi-rs/canvas + ffmpeg scene graphics engine", () => {
  it("renders valid PNGs for all 17 non-isometric scene components", async () => {
    for (const cue of SAMPLE_CUES) {
      const png = await renderSceneGraphicCanvasPng(cue, defaultTheme, FRAME);
      expect(png, `Expected PNG buffer for ${cue.component}`).not.toBeNull();
      expect(png!.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
      expect(png!.byteLength).toBeGreaterThan(200);
    }
  });

  it("supports element edits (hidden, dx, dy, scale) and partial animation progress", async () => {
    const edited = makeCue(
      "RuleCard",
      "video-top",
      { kicker: "RULE", text: "CAP AGENTS", struck: "UNLIMITED" },
      { struck: { hidden: true }, text: { dx: 10, dy: -4, scale: 0.95 } },
    );
    const png = await renderSceneGraphicCanvasPng(edited, defaultTheme, FRAME, undefined, 0.5);
    expect(png).not.toBeNull();
    expect(png!.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  });

  it("identifies animated cues across all layouts while keeping graphic-only detection", () => {
    const animated = makeCue("MetricChart", "graphic-only", {
      title: "GROWTH",
      chartType: "line",
      counterTarget: 100,
      data: [
        { label: "A", value: 10 },
        { label: "B", value: 100 },
      ],
    });
    const overlay = makeCue("MetricChart", "lower-third", {
      title: "GROWTH",
      chartType: "bar",
      counterTarget: 100,
      data: [
        { label: "A", value: 10 },
        { label: "B", value: 100 },
      ],
    });
    const shortCue = { ...overlay, endSec: 0.2 };
    expect(isAnimatedGraphicOnlyCue(animated)).toBe(true);
    expect(isAnimatedGraphicOnlyCue(overlay)).toBe(false);
    expect(isAnimatedSceneCue(animated)).toBe(true);
    expect(isAnimatedSceneCue(overlay)).toBe(true);
    expect(isAnimatedSceneCue(shortCue)).toBe(false);
  });

  it("animates TitleCard, StatCard, TechBadge, and ScreenshotFrame across progress", async () => {
    const animatedCards = SAMPLE_CUES.filter((cue) =>
      ["TitleCard", "StatCard", "TechBadge", "ScreenshotFrame"].includes(cue.component!),
    );
    expect(animatedCards).toHaveLength(4);
    for (const cue of animatedCards) {
      const early = await renderSceneGraphicCanvasPng(cue, defaultTheme, FRAME, undefined, 0.25);
      const settled = await renderSceneGraphicCanvasPng(cue, defaultTheme, FRAME, undefined, 1);
      expect(early).not.toBeNull();
      expect(settled).not.toBeNull();
      expect(early!.equals(settled!)).toBe(false);
    }
  });

  it.skipIf(!hasFfmpeg)(
    "renders an animated graphic-only scene cue to MP4 via ffmpeg raw RGBA pipe",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "clipyk-yoga-scene-"));
      try {
        const outMp4 = join(dir, "metric-chart.mp4");
        const cue = makeCue("MetricChart", "graphic-only", {
          title: "WEEKLY GROWTH",
          chartType: "bar",
          counterTarget: 12400,
          counterSuffix: "+",
          data: [
            { label: "W1", value: 2400 },
            { label: "W2", value: 5200 },
            { label: "W3", value: 8900 },
            { label: "W4", value: 12400 },
          ],
        });
        await renderSceneGraphicClip(
          cue,
          defaultTheme,
          { width: 640, height: 360 },
          outMp4,
          undefined,
          {
            fps: 10,
            preset: "ultrafast",
          },
        );
        const bytes = await readFile(outMp4);
        expect(bytes.byteLength).toBeGreaterThan(1000);
        expect(bytes.subarray(4, 8).toString("ascii")).toBe("ftyp");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!hasFfmpeg)(
    "renders an animated over-video scene cue to transparent qtrle MOV",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "clipyk-yoga-alpha-"));
      try {
        const outMov = join(dir, "tech-badge.mov");
        const cue = makeCue("TechBadge", "lower-third", {
          title: "FFmpeg Alpha",
          subtitle: "Transparent qtrle clip",
          icon: "code",
          tone: "accent",
        });
        await renderSceneGraphicClip(
          cue,
          defaultTheme,
          { width: 640, height: 360 },
          outMov,
          undefined,
          {
            fps: 10,
          },
        );
        const bytes = await readFile(outMov);
        expect(bytes.byteLength).toBeGreaterThan(1000);
        expect(bytes.subarray(4, 8).toString("ascii")).toBe("ftyp");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
