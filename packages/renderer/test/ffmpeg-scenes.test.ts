import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { defaultTheme, type Layout, type SceneCue } from "@ossclip/core/browser";
import { renderSceneGraphicSvg } from "../src/ffmpeg-scene-svg";
import { rasterizeSceneGraphics } from "../src/ffmpeg-scenes";

const PORTRAIT = { width: 1080, height: 1920 };
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ossclip-ffmpeg-scenes-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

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
  } as SceneCue;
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
          title: "zsh — ossclip",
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

    const specs = await rasterizeSceneGraphics(ALL_NINE_CUES, defaultTheme, PORTRAIT, publicDir);
    expect(specs).toHaveLength(9);

    for (const spec of specs) {
      expect(existsSync(spec.filePath)).toBe(true);
      const meta = await sharp(spec.filePath).metadata();
      expect(meta.width).toBe(spec.w);
      expect(meta.height).toBe(spec.h);
      expect(meta.channels).toBe(4);
      const opaque = await countOpaquePixels(spec.filePath);
      expect(opaque).toBeGreaterThan(50);
    }
  });

  it("handles TitleCard redundant title suppression and ChatMock keyword CTA mode", () => {
    const redundantTitleCue = makeCue({
      id: "title-redundant",
      component: "TitleCard",
      props: {
        emphasis: "861%",
        title: "861%",
      },
    });
    const titleSvg = renderSceneGraphicSvg(redundantTitleCue, defaultTheme, PORTRAIT)!;
    const matches = titleSvg.match(/861%/g) ?? [];
    expect(matches).toHaveLength(1);

    const ctaCue = makeCue({
      id: "chat-cta",
      component: "ChatMock",
      props: {
        messages: [
          { from: "user", text: "send me the link" },
          { from: "agent", text: "link sent" },
        ],
        keyword: "agents",
      },
    });
    const chatSvg = renderSceneGraphicSvg(ctaCue, defaultTheme, PORTRAIT)!;
    expect(chatSvg).toContain("&quot;AGENTS&quot;");
    expect(chatSvg).not.toContain("link sent");
  });

  it("returns null for plain cues and skips plain or zero-duration cues during rasterization", async () => {
    const publicDir = await makeTempDir();
    const plainCue: SceneCue = {
      id: "plain-1",
      kind: "plain",
      startSec: 0,
      endSec: 3,
      layout: "full-bleed",
    };
    const zeroDurationCue = makeCue({
      id: "zero-1",
      component: "TitleCard",
      startSec: 5,
      endSec: 5,
      props: { title: "NEVER SHOWN" },
    });

    expect(renderSceneGraphicSvg(plainCue, defaultTheme, PORTRAIT)).toBeNull();
    const specs = await rasterizeSceneGraphics(
      [plainCue, zeroDurationCue],
      defaultTheme,
      PORTRAIT,
      publicDir,
    );
    expect(specs).toEqual([]);
  });

  it("applies element edits: hidden omits elements and dx/dy emits compensated translate", () => {
    const baseCue = makeCue({
      id: "edit-title",
      component: "TitleCard",
      layout: "graphic-only",
      props: {
        eyebrow: "HIDE ME",
        title: "VISIBLE TITLE",
        sub: "Nudged subtitle",
      },
      elements: {
        eyebrow: { hidden: true },
        sub: { dx: 40, dy: -20 },
      },
    });

    const svg = renderSceneGraphicSvg(baseCue, defaultTheme, PORTRAIT)!;
    expect(svg).not.toContain("HIDE ME");
    expect(svg).toContain("VISIBLE");
    expect(svg).toContain("TITLE");
    expect(svg).toContain("Nudged subtitle");
    const translateMatch = /<g transform="translate\(([-0-9.]+) ([-0-9.]+)\)">/.exec(svg);
    expect(translateMatch).not.toBeNull();
    expect(Number(translateMatch![1])).toBeGreaterThan(0);
    expect(Number(translateMatch![1])).toBeLessThan(40);
    expect(Number(translateMatch![2])).toBeLessThan(0);

    const bulletCue = makeCue({
      id: "edit-bullets",
      component: "BulletList",
      layout: "graphic-only",
      props: {
        items: ["FIRST ITEM", "SECOND ITEM"],
      },
      elements: {
        "item-0": { hidden: true },
        "item-1": { dx: 15, dy: 10 },
      },
    });
    const bulletSvg = renderSceneGraphicSvg(bulletCue, defaultTheme, PORTRAIT)!;
    expect(bulletSvg).not.toContain("FIRST ITEM");
    expect(bulletSvg).toContain("SECOND ITEM");
    expect(bulletSvg).toContain('transform="translate(15 10)"');
  });

  it("sets overVideo and generates rounded-rect scrim mask only for lower-third and full-bleed", async () => {
    const publicDir = await makeTempDir();
    const layouts: Array<{ layout: Layout; expectedOverVideo: boolean }> = [
      { layout: "lower-third", expectedOverVideo: true },
      { layout: "full-bleed", expectedOverVideo: true },
      { layout: "split-left", expectedOverVideo: false },
      { layout: "pip-bubble", expectedOverVideo: false },
      { layout: "graphic-only", expectedOverVideo: false },
      { layout: "blurred-behind", expectedOverVideo: false },
    ];

    const cues = layouts.map(({ layout }, idx) =>
      makeCue({
        id: `layout-${idx}-${layout}`,
        component: "TitleCard",
        layout,
        startSec: idx * 2,
        endSec: idx * 2 + 1.5,
        props: { title: layout },
      }),
    );

    const specs = await rasterizeSceneGraphics(cues, defaultTheme, PORTRAIT, publicDir);
    expect(specs).toHaveLength(layouts.length);

    for (let i = 0; i < layouts.length; i++) {
      const spec = specs[i]!;
      const expected = layouts[i]!.expectedOverVideo;
      expect(spec.overVideo).toBe(expected);
      if (expected) {
        expect(spec.scrimBgHex).toBe(defaultTheme.bg);
        expect(spec.scrimRadiusPx).toBe(defaultTheme.radiusPx);
        expect(spec.scrimMaskPath).toBeDefined();
        expect(existsSync(spec.scrimMaskPath!)).toBe(true);
        const maskMeta = await sharp(spec.scrimMaskPath!).metadata();
        expect(maskMeta.width).toBe(spec.w);
        expect(maskMeta.height).toBe(spec.h);
        expect(maskMeta.channels).toBe(4);
      } else {
        expect(spec.scrimBgHex).toBeUndefined();
        expect(spec.scrimRadiusPx).toBeUndefined();
        expect(spec.scrimMaskPath).toBeUndefined();
      }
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
    const meta = await sharp(spec.filePath).metadata();
    expect(meta.width).toBe(spec.w);
    expect(meta.height).toBe(spec.h);
    expect(meta.channels).toBe(4);

    const { data, info } = await sharp(spec.filePath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let bluePixels = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      if (data[i + 2]! > 200 && data[i]! < 80 && data[i + 3]! > 200) bluePixels++;
    }
    expect(bluePixels).toBeGreaterThan(500);
  });

  it("shrinks enterSec/exitSec proportionally on short cues and reuses cached PNG paths", async () => {
    const publicDir = await makeTempDir();
    const shortCue = makeCue({
      id: "short-cue",
      component: "StatCard",
      startSec: 2,
      endSec: 2.4,
      props: { label: "LATENCY", value: "4ms" },
    });

    const first = await rasterizeSceneGraphics([shortCue], defaultTheme, PORTRAIT, publicDir);
    const second = await rasterizeSceneGraphics([shortCue], defaultTheme, PORTRAIT, publicDir);

    expect(first).toHaveLength(1);
    expect(first[0]!.enterSec).toBeCloseTo(0.2, 5);
    expect(first[0]!.exitSec).toBeCloseTo(0.2, 5);
    expect(second[0]!.filePath).toBe(first[0]!.filePath);
  });
});
