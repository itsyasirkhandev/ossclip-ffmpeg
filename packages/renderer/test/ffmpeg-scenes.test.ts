import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { defaultTheme, type SceneCue } from "@clipyk/core/browser";
import { renderSceneGraphicSvg } from "../src/ffmpeg-scene-svg";
import { rasterizeSceneGraphics } from "../src/ffmpeg-scenes";
import { isAnimatedSceneCue, renderSceneGraphicCanvasPng } from "../src/yoga-canvas-scenes";

const PORTRAIT = { width: 1080, height: 1920 };
const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "clipyk-scenes-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function extractLastFramePng(videoPath: string, outPng: string): string {
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-sseof",
    "-0.1",
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-pix_fmt",
    "rgba",
    outPng,
  ]);
  return outPng;
}

async function countOpaquePixels(pngPath: string): Promise<number> {
  const { data, info } = await sharp(pngPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let opaque = 0;
  for (let i = 3; i < data.length; i += info.channels) {
    if (data[i]! > 0) opaque++;
  }
  return opaque;
}

function makeCue(
  overrides: Partial<SceneCue> & Pick<SceneCue, "id" | "component" | "props">,
): SceneCue {
  return {
    kind: "graphic",
    startSec: 1,
    endSec: 4,
    layout: "graphic-only",
    ...overrides,
  };
}

const ALL_NINE_CUES: SceneCue[] = [
  makeCue({
    id: "title-1",
    component: "TitleCard",
    layout: "blurred-behind",
    props: {
      eyebrow: "KEY INSIGHT",
      emphasis: "861%",
      title: "FASTER BUILDS & <ZERO> FLAKE",
      sub: 'Measured on "real" repos',
    },
  }),
  makeCue({
    id: "stat-1",
    component: "StatCard",
    layout: "split-left",
    props: {
      label: "RENDER SPEEDUP",
      value: "12.4x",
      caption: "FFMPEG DIRECT PIPELINE",
      inverted: true,
    },
  }),
  makeCue({
    id: "rule-1",
    component: "RuleCard",
    layout: "graphic-only",
    props: {
      kicker: "RULE #01",
      text: "MEASURE BEFORE YOU OPTIMIZE",
      struck: "GUESSING IN THE DARK",
    },
  }),
  makeCue({
    id: "reveal-1",
    component: "StrikethroughReveal",
    layout: "graphic-only",
    props: {
      lines: [
        { text: "MANUAL EXPORTS", struck: true, mark: "cross" },
        { text: "ONE-CLICK RENDER", struck: false, mark: "check" },
      ],
    },
  }),
  makeCue({
    id: "flow-1",
    component: "FlowDiagram",
    layout: "graphic-only",
    props: {
      nodes: ["SCRIPT", "EDIT", "SHIP"],
      emphasizeLast: true,
    },
  }),
  makeCue({
    id: "term-1",
    component: "TerminalMock",
    layout: "graphic-only",
    props: {
      windows: [
        {
          title: "zsh — clipyk",
          lines: ["$ pnpm render --fast", "✓ 1080x1920 @ 30fps"],
        },
      ],
      fanOut: "OUTPUT ×3",
    },
  }),
  makeCue({
    id: "chat-1",
    component: "ChatMock",
    layout: "pip-bubble",
    props: {
      messages: [
        { from: "agent", text: "Drop the keyword below" },
        { from: "user", text: "AGENTS" },
      ],
    },
  }),
  makeCue({
    id: "shot-1",
    component: "ScreenshotFrame",
    layout: "graphic-only",
    props: {
      label: "LIVE PREVIEW",
      kenBurns: true,
    },
  }),
  makeCue({
    id: "bullets-1",
    component: "BulletList",
    layout: "graphic-only",
    props: {
      title: "WHAT YOU NEED",
      items: ["AI HARNESS", "CONTEXT ENGINEERING", "PROMPT ENGINEERING"],
    },
  }),
];

describe("ffmpeg scene SVG & sharp rasterizer", () => {
  it("generates valid XML-escaped SVG and rasterizes all 9 components to RGBA PNGs", async () => {
    const publicDir = await makeTempDir();

    for (const cue of ALL_NINE_CUES) {
      const svg = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT);
      expect(svg).not.toBeNull();
      expect(svg).toContain("<svg ");
      expect(svg).toContain("</svg>");
    }

    const titleSvg = renderSceneGraphicSvg(ALL_NINE_CUES[0]!, defaultTheme, PORTRAIT)!;
    expect(titleSvg).toContain("&amp;");
    expect(titleSvg).toContain("&lt;ZERO&gt;");
    expect(titleSvg).toContain("&quot;real&quot;");

    const cuesToRasterize = hasFfmpeg
      ? ALL_NINE_CUES
      : ALL_NINE_CUES.filter((cue) => !isAnimatedSceneCue(cue));

    const specs = await rasterizeSceneGraphics(cuesToRasterize, defaultTheme, PORTRAIT, publicDir);
    expect(specs).toHaveLength(cuesToRasterize.length);

    const layoutById = new Map(ALL_NINE_CUES.map((c) => [c.id, c.layout]));
    for (const spec of specs) {
      expect(existsSync(spec.filePath)).toBe(true);
    }
    for (const spec of specs.filter((s) => s.isVideo)) {
      const expectedExt = layoutById.get(spec.id) === "graphic-only" ? ".mp4" : ".mov";
      expect(spec.filePath.endsWith(expectedExt)).toBe(true);
      expect(statSync(spec.filePath).size).toBeGreaterThan(1000);
    }
    for (const spec of specs.filter((s) => !s.isVideo)) {
      const meta = await sharp(spec.filePath).metadata();
      expect(meta.width).toBe(spec.w);
      expect(meta.height).toBe(spec.h);
      expect(meta.channels).toBe(4);
      const opaque = await countOpaquePixels(spec.filePath);
      expect(opaque).toBeGreaterThan(50);
    }

    const fallbackCues = hasFfmpeg ? [] : ALL_NINE_CUES.filter(isAnimatedSceneCue);
    for (const cue of fallbackCues) {
      const png = await renderSceneGraphicCanvasPng(cue, defaultTheme, PORTRAIT);
      expect(png).not.toBeNull();
      const meta = await sharp(png!).metadata();
      expect(meta.channels).toBe(4);
    }
  });

  it("embeds and rasterizes ScreenshotFrame with a real local PNG file", async () => {
    const publicDir = await makeTempDir();
    const localPng = await sharp({
      create: {
        width: 320,
        height: 180,
        channels: 4,
        background: { r: 30, g: 144, b: 255, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    await writeFile(join(publicDir, "demo-shot.png"), localPng);

    const cue = makeCue({
      id: "shot-real",
      component: "ScreenshotFrame",
      layout: "graphic-only",
      props: {
        src: "demo-shot.png",
        label: "REAL CAPTURE",
        kenBurns: false,
      },
    });

    const specs = await rasterizeSceneGraphics([cue], defaultTheme, PORTRAIT, publicDir);
    expect(specs).toHaveLength(1);
    const spec = specs[0]!;
    const framePng = spec.isVideo
      ? extractLastFramePng(spec.filePath, join(publicDir, "shot-frame.png"))
      : spec.filePath;
    const meta = await sharp(framePng).metadata();
    expect(meta.width).toBe(spec.w);
    expect(meta.height).toBe(spec.h);
    expect(meta.channels).toBe(4);

    const { data, info } = await sharp(framePng)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let bluePixels = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      if (data[i + 2]! > 200 && data[i]! < 80 && data[i + 3]! > 200) bluePixels++;
    }
    expect(bluePixels).toBeGreaterThan(500);
  });

  it("clamps SVG scale so wrapped TitleCard eyebrow text is never clipped at the top edge on 1080p landscape", async () => {
    const publicDir = await makeTempDir();
    const cue = makeCue({
      id: "title-landscape",
      component: "TitleCard",
      layout: "blurred-behind",
      props: { eyebrow: "Next.js + Convex", title: "File Uploads" },
    });
    const specs = await rasterizeSceneGraphics(
      [cue],
      defaultTheme,
      { width: 1920, height: 1080 },
      publicDir,
    );
    expect(specs).toHaveLength(1);
    const titleSpec = specs[0]!;
    const titleFramePng = titleSpec.isVideo
      ? extractLastFramePng(titleSpec.filePath, join(publicDir, "title-frame.png"))
      : titleSpec.filePath;
    const { data, info } = await sharp(titleFramePng)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Top 4 pixel rows must be fully transparent (no eyebrow glyphs cut off at y=0).
    let topEdgeOpaque = 0;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * info.channels + 3]! > 0) topEdgeOpaque++;
      }
    }
    expect(topEdgeOpaque).toBe(0);
  });

  it("skips all AI scene graphics when graphicsHidden is true", async () => {
    const publicDir = await makeTempDir();
    const hidden = await rasterizeSceneGraphics(
      ALL_NINE_CUES,
      defaultTheme,
      PORTRAIT,
      publicDir,
      true,
    );
    expect(hidden).toEqual([]);

    const visible = await rasterizeSceneGraphics(
      [ALL_NINE_CUES[0]!],
      defaultTheme,
      PORTRAIT,
      publicDir,
      false,
    );
    expect(visible).toHaveLength(1);
  });

  it.skipIf(!hasFfmpeg)(
    "renders IsometricDiagram cues into animated MP4 scene graphics",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "clipyk-iso-scene-"));
      try {
        const specs = await rasterizeSceneGraphics(
          [
            {
              id: "iso-1",
              kind: "graphic",
              component: "IsometricDiagram",
              layout: "graphic-only",
              startSec: 1,
              endSec: 2,
              props: {
                eyebrow: "ARCH",
                title: "Client to Storage",
                nodes: [
                  { id: "c", label: "Client", kind: "laptop", x: 0, y: 0, accent: "teal", step: 0 },
                  {
                    id: "s",
                    label: "Storage",
                    kind: "database",
                    x: 1.8,
                    y: 0,
                    accent: "amber",
                    step: 1,
                  },
                ],
                edges: [{ from: "c", to: "s", label: "PUT", accent: "teal", step: 1 }],
              },
            },
          ],
          defaultTheme,
          { width: 1080, height: 1920 },
          dir,
        );
        expect(specs).toHaveLength(1);
        expect(specs[0]!.isVideo).toBe(true);
        expect(specs[0]!.filePath.endsWith(".mp4")).toBe(true);
        expect(existsSync(specs[0]!.filePath)).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
