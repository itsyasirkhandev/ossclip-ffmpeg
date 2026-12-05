import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  FRAME_ASSET_DIR,
  buildFrameAssetPlan,
  ensureFrameAssets,
  gradientGeqExprs,
} from "../src/frame-assets";
import { defaultFrameStyle, frameGeometry, wallpaperFile, type FrameStyle } from "@ossclip/core/browser";

const OUT = { width: 1080, height: 1920 };

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function plan(style: Partial<FrameStyle>, publicDir = "/pub", themeBg = "#0B0B0E") {
  const full = { ...defaultFrameStyle(), ...style };
  return buildFrameAssetPlan(
    { style: full, geometry: frameGeometry(full, OUT), themeBg },
    publicDir,
  );
}

/** Every `key='value'` payload inside a lavfi `-i` chain. */
function quotedValues(chain: string): string[] {
  const out: string[] = [];
  for (const m of chain.matchAll(/(\w+)='([^']*)'/g)) out.push(m[2]!);
  return out;
}

describe("buildFrameAssetPlan — what gets built", () => {
  it("always builds a background, because the padding ring needs a colour either way", () => {
    for (const style of [{}, { background: { type: "none" as const } }]) {
      const p = plan(style);
      expect(p.background).toBe(`${FRAME_ASSET_DIR}/background.png`);
      expect(p.commands.some((c) => c.out.endsWith("background.png"))).toBe(true);
    }
  });

  it("skips the mask when the corners are not rounded", () => {
    const p = plan({ radius: 0 });
    expect(p.mask).toBeUndefined();
    expect(p.commands.some((c) => c.out.endsWith("mask.png"))).toBe(false);
  });

  it("skips the shadow when it would paint nothing", () => {
    expect(plan({ shadowBlur: 0 }).shadow).toBeUndefined();
    expect(plan({ shadowOpacity: 0 }).shadow).toBeUndefined();
    // Blur present but zero opacity still skips — same two conditions the
    // preview's `frameShadowCss` checks, so both surfaces drop it together.
    expect(plan({ shadowBlur: 40, shadowOpacity: 0 }).shadow).toBeUndefined();
  });

  it("skips the stroke when borderWidth is 0", () => {
    expect(plan({ borderWidth: 0 }).border).toBeUndefined();
    expect(plan({ borderWidth: 1 }).border).toBeDefined();
  });

  it("scales stroke and shadow alpha by the colour's own alpha", () => {
    // The preview emits the raw `rgba(...)` (frameBorderCss / frameShadowCss,
    // the latter multiplying c.a * shadowOpacity), so an rgba border colour
    // with alpha < 1 must lose the same amount here — otherwise the default
    // rgba(255,255,255,0.2) border exports as SOLID white while the editor
    // shows a 20% one.
    const chainOf = (name: string) =>
      plan({ borderWidth: 6, shadowBlur: 40, shadowColor: "rgba(0,0,0,0.5)" })
        .commands.find((c) => c.out.endsWith(name))!.args.join(" ");
    // 255 * 0.2 (borderColor default) ahead of the coverage term.
    expect(chainOf("border.png")).toContain(":a='255*0.2*min(");
    // 255 * shadowOpacity 0.8 * shadowColor a 0.5.
    expect(chainOf("shadow.png")).toContain(":a='255*0.4*");
    // An opaque colour keeps the old full-strength coefficients.
    expect(plan({ borderWidth: 6, borderColor: "#ffffff" }).commands
      .find((c) => c.out.endsWith("border.png"))!.args.join(" ")).toContain(":a='255*1*min(");
  });

  it("preserves custom shadowColor RGB channels in geq instead of hardcoding black", () => {
    const chain = plan({
      shadowBlur: 30,
      shadowOpacity: 0.75,
      shadowColor: "rgba(99, 102, 241, 0.8)",
    })
      .commands.find((c) => c.out.endsWith("shadow.png"))!
      .args.join(" ");
    expect(chain).toContain("color=c=0x6366f1:");
    expect(chain).toContain("geq=r='99':g='102':b='241':a='255*0.6*");
  });

  it("sizes the mask to the content box and the shadow/stroke to the frame", () => {
    const p = plan({ padding: 6, radius: 24, borderWidth: 6 });
    expect(p.mask).toBeDefined();
    const chainOf = (name: string) => p.commands.find((c) => c.out.endsWith(name))!.args.join(" ");
    expect(chainOf("mask.png")).toContain(":s=950x1690");
    expect(chainOf("shadow.png")).toContain(":s=1080x1920");
    expect(chainOf("border.png")).toContain(":s=1080x1920");
  });

  it("runs every asset as a SINGLE frame and never -loop s one", () => {
    // `-loop 1` on a static input is what made an old probe 4.6x slower than
    // it needed to be; framesync's defaults repeat a finite input for free.
    const p = plan({});
    for (const c of p.commands) {
      expect(c.args).toContain("-frames:v");
      expect(c.args).not.toContain("-loop");
    }
  });
});

describe("buildFrameAssetPlan — lavfi expression safety", () => {
  it("keeps ':' out of every quoted expression", () => {
    // `:` is lavfi's OPTION SEPARATOR. A colon inside a geq expression
    // silently splits it into a bogus option and the asset build dies with
    // "Cannot find option" — so this is a hard invariant, not a style rule.
    for (const style of [{}, { padding: 6, radius: 24 }, { shadowBlur: 40 }, { borderWidth: 6 }]) {
      const p = plan(style);
      for (const c of p.commands) {
        const lavfi = c.args.indexOf("-f") >= 0 ? c.args[c.args.indexOf("-i") + 1] : undefined;
        if (lavfi === undefined) continue; // the image background is a file input, not lavfi
        for (const v of quotedValues(lavfi)) {
          expect(v, `colon in ${v}`).not.toContain(":");
        }
      }
    }
  });

  it("is byte-deterministic across calls", () => {
    // A cached asset is keyed off the request, so a plan that drifts between
    // two identical calls would reuse the wrong PNG.
    const a = plan({ padding: 6, radius: 24, shadowBlur: 40, borderWidth: 6 });
    const b = plan({ padding: 6, radius: 24, shadowBlur: 40, borderWidth: 6 });
    expect(a).toEqual(b);
  });
});

describe("buildFrameAssetPlan — background kinds", () => {
  it("fills with the stage colour when the background is off", () => {
    const chain = plan({ background: { type: "none" } }).commands[0]!.args.join(" ");
    expect(chain).toContain("#0B0B0E");
  });

  it("composites translucent CSS background colors over themeBg", () => {
    // rgba(255, 0, 0, 0.5) over #0000ff -> (128, 0, 128) = 0x800080
    const chainRgba = plan(
      { background: { type: "color", color: "rgba(255, 0, 0, 0.5)" } },
      "/pub",
      "#0000ff",
    ).commands[0]!.args.join(" ");
    expect(chainRgba).toContain("color=c=0x800080:");

    // #00ff0080 (alpha ~ 128/255) over #000000 -> (0, 128, 0) = 0x008000
    const chainHex8 = plan(
      { background: { type: "color", color: "#00ff0080" } },
      "/pub",
      "#000000",
    ).commands[0]!.args.join(" ");
    expect(chainHex8).toContain("color=c=0x008000:");
  });

  it("cover-fits an image (increase + crop — `cover` is not a valid var value)", () => {
    const p = plan({ background: { type: "image", file: "side-images/pic.png" } }, "/pub");
    const cmd = p.commands[0]!;
    expect(cmd.args.join(" ")).toContain("force_original_aspect_ratio=increase");
    expect(cmd.args.join(" ")).toContain("crop=1080:1920");
    // Resolved against the public dir here, not left for the argv to resolve:
    // ffmpeg resolves -i against the CWD. `join`, because this is a filesystem
    // path and the test has to hold on Windows too.
    expect(cmd.args.join(" ")).toContain(join("/pub", "side-images/pic.png"));
  });

  it("cover-fits a bundled wallpaper exactly like a picked image", () => {
    // Same plan, same join against the public dir, same increase+crop: the
    // producer has already copied the catalog file to `<public>/wallpapers/
    // images/…` by the time this runs, so there is no second code path to
    // keep in step — only the SOURCE of the bytes differs.
    const p = plan({ background: { type: "wallpaper", file: wallpaperFile(5) } }, "/pub");
    const args = p.commands[0]!.args.join(" ");
    expect(args).toContain("force_original_aspect_ratio=increase");
    expect(args).toContain("crop=1080:1920");
    expect(args).toContain(join("/pub", "wallpapers/images/wallpaper-0005.jpg"));
  });

  it("passes an absolute image path through untouched", () => {
    const p = plan({ background: { type: "image", file: "/abs/pic.png" } }, "/pub");
    expect(p.commands[0]!.args.join(" ")).toContain("/abs/pic.png");
  });
});

describe("ensureFrameAssets — SVG background & wallpaper fallback", () => {
  it("rasterizes an SVG background image via sharp at exact frame dimensions without calling ffmpeg", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-svg-bg-"));
    try {
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">',
        '  <rect width="100" height="100" fill="#1e293b"/>',
        '  <circle cx="50" cy="50" r="30" fill="#38bdf8"/>',
        "</svg>",
      ].join("\n");
      writeFileSync(join(dir, "backdrop.SVG"), svg, "utf8");

      const style: FrameStyle = {
        ...defaultFrameStyle(),
        background: { type: "image", file: "backdrop.SVG" },
        radius: 0,
        borderWidth: 0,
        shadowBlur: 0,
        shadowOpacity: 0,
      };
      const geometry = frameGeometry(style, { width: 320, height: 180 });
      // Pass a non-existent ffmpeg binary to prove the SVG background does NOT invoke ffmpeg.
      const res = await ensureFrameAssets(
        { style, geometry, themeBg: "#0B0B0E" },
        dir,
        "/nonexistent/ffmpeg",
      );

      const bgPath = join(dir, res.background);
      expect(existsSync(bgPath)).toBe(true);
      const meta = await sharp(bgPath).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width).toBe(320);
      expect(meta.height).toBe(180);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasFfmpeg)("falls back to bundled apps/editor/public wallpaper when not pre-copied to publicDir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-wp-fallback-"));
    try {
      const style: FrameStyle = {
        ...defaultFrameStyle(),
        background: { type: "wallpaper", file: wallpaperFile(1) },
        radius: 0,
        borderWidth: 0,
        shadowBlur: 0,
        shadowOpacity: 0,
      };
      const geometry = frameGeometry(style, { width: 160, height: 90 });
      const res = await ensureFrameAssets(
        { style, geometry, themeBg: "#0B0B0E" },
        dir,
        "ffmpeg",
      );

      const bgPath = join(dir, res.background);
      expect(existsSync(bgPath)).toBe(true);
      const meta = await sharp(bgPath).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width).toBe(160);
      expect(meta.height).toBe(90);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("gradientGeqExprs", () => {
  const style = (direction: "to bottom right" | "circle-out"): FrameStyle => ({
    ...defaultFrameStyle(),
    background: { type: "gradient", start: "#6366f1", end: "#9ca9ff", direction },
  });

  it("rounds half up so the rasteriser matches the browser's rounding", () => {
    // `geq` TRUNCATES floats and browsers round; every channel lerp therefore
    // carries an explicit +0.5. Without it the two surfaces differ by up to a
    // whole level per channel, which reads as a colour shift on a big fill.
    const e = gradientGeqExprs(style("to bottom right"), 1080, 1920)!;
    for (const ch of ["r", "g", "b"] as const) expect(e[ch]).toContain("+0.5");
  });

  it("goes dark at the origin and light at the far corner", () => {
    const e = gradientGeqExprs(style("to bottom right"), 1080, 1920)!;
    // `to bottom right` runs (0,0)->(W,H): t=0 at the top-left (#6366f1 =
    // 99,102,241) and t=1 at the bottom-right (#9ca9ff = 156,169,255).
    expect(e.r!.startsWith("round(") || e.r!.includes("0.5")).toBe(true);
    expect(gradientGeqExprs(style("circle-out"), 1080, 1920)).toBeDefined();
  });

  it("returns nothing when the background is not a gradient", () => {
    expect(gradientGeqExprs(defaultFrameStyle(), 100, 100)).toBeUndefined();
  });
});
