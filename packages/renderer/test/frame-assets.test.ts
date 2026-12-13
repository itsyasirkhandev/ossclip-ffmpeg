import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vite-plus/test";
import { buildFrameAssetPlan, ensureFrameAssets } from "../src/frame-assets";
import {
  defaultFrameStyle,
  frameGeometry,
  wallpaperFile,
  type FrameStyle,
} from "@ossclip/core/browser";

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

  it.skipIf(!hasFfmpeg)(
    "falls back to bundled apps/editor/public wallpaper when not pre-copied to publicDir",
    async () => {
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
        const res = await ensureFrameAssets({ style, geometry, themeBg: "#0B0B0E" }, dir, "ffmpeg");

        const bgPath = join(dir, res.background);
        expect(existsSync(bgPath)).toBe(true);
        const meta = await sharp(bgPath).metadata();
        expect(meta.format).toBe("png");
        expect(meta.width).toBe(160);
        expect(meta.height).toBe(90);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
