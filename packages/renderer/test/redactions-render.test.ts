import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { loadConfig } from "@ossclip/core";
import type { ResolvedRedaction } from "@ossclip/core/browser";
import { renderProductionFfmpeg } from "../src/ffmpeg-renderer";
import type { ProductionCompProps } from "../src/ProductionComposition";
import { defaultProductionProps } from "../src/defaults";

const hasFfmpeg = (() => {
  try {
    const cfg = loadConfig();
    execFileSync(cfg.ffmpegPath || "ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const thinRedactions: ResolvedRedaction[] = [
  {
    id: "thin-blur",
    outStart: 0.1,
    outEnd: 0.4,
    rect: { x: 0.97, y: 0.98, w: 0.005, h: 0.005 },
    style: "blur",
  },
  {
    id: "thin-pix",
    outStart: 0.1,
    outEnd: 0.4,
    rect: { x: 0.1, y: 0.2, w: 0.12, h: 0.015 }, // ~11px on 720p, ~16px on 1080p
    style: "pixelate",
  },
  {
    id: "thin-solid",
    outStart: 0.1,
    outEnd: 0.4,
    rect: { x: 0.5, y: 0.5, w: 0.001, h: 0.001 },
    style: "solid",
  },
];

describe("buildFfmpegFilterGraph — redaction styles & ordering", () => {
  it.skipIf(!hasFfmpeg)(
    "safely clamps thin token boxes and edge coordinates without crashing ffmpeg",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "ossclip-redact-render-"));
      try {
        const cfg = loadConfig();
        const ffmpeg = cfg.ffmpegPath || "ffmpeg";
        const inPath = join(dir, "in.mp4");
        const outPath = join(dir, "out.mp4");

        execFileSync(ffmpeg, [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "testsrc=s=640x360:d=0.5:r=30",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=48000:cl=stereo:d=0.5",
          "-pix_fmt",
          "yuv420p",
          "-shortest",
          inPath,
        ]);

        const props: ProductionCompProps = {
          ...defaultProductionProps,
          videoFileName: "in.mp4",
          spans: [{ srcIn: 0, srcOut: 0.5, outIn: 0, outOut: 0.5 }],
          settings: { width: 640, height: 360, fps: 30 },
          outputDurationSec: 0.5,
          redactions: thinRedactions,
        };

        await renderProductionFfmpeg(props, {
          publicDir: dir,
          outPath,
          ffmpegPath: ffmpeg,
        });

        expect(existsSync(outPath)).toBe(true);
        expect(statSync(outPath).size).toBeGreaterThan(1000);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!hasFfmpeg)(
    "blurs across the full width of the redacted box rather than shrinking to 1/10th",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "ossclip-redact-fullbox-"));
      try {
        const cfg = loadConfig();
        const ffmpeg = cfg.ffmpegPath || "ffmpeg";
        const inPath = join(dir, "in.mp4");
        const outPath = join(dir, "out.mp4");
        const rawBefore = join(dir, "before.gray");
        const rawAfter = join(dir, "after.gray");

        // Black 640x360 canvas with white bar filling the box height and black notches at x=160 and x=400
        execFileSync(ffmpeg, [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=black:s=640x360:d=0.2:r=30",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=48000:cl=stereo:d=0.2",
          "-vf",
          "drawbox=x=128:y=144:w=320:h=36:color=white:t=fill,drawbox=x=160:y=144:w=20:h=36:color=black:t=fill,drawbox=x=400:y=144:w=20:h=36:color=black:t=fill",
          "-pix_fmt",
          "yuv420p",
          "-shortest",
          inPath,
        ]);

        const fullBox: ResolvedRedaction = {
          id: "full-blur",
          outStart: 0,
          outEnd: 0.2,
          rect: { x: 0.2, y: 0.4, w: 0.5, h: 0.1 }, // x: 128..448, y: 144..180
          style: "blur",
        };
        await renderProductionFfmpeg(
          {
            ...defaultProductionProps,
            videoFileName: "in.mp4",
            spans: [{ srcIn: 0, srcOut: 0.2, outIn: 0, outOut: 0.2 }],
            settings: { width: 640, height: 360, fps: 30 },
            outputDurationSec: 0.2,
            redactions: [fullBox],
          },
          { publicDir: dir, outPath, ffmpegPath: ffmpeg },
        );

        execFileSync(ffmpeg, [
          "-v",
          "error",
          "-y",
          "-i",
          inPath,
          "-frames:v",
          "1",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "gray",
          rawBefore,
        ]);
        execFileSync(ffmpeg, [
          "-v",
          "error",
          "-y",
          "-i",
          outPath,
          "-frames:v",
          "1",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "gray",
          rawAfter,
        ]);

        const before = readFileSync(rawBefore);
        const after = readFileSync(rawAfter);
        // Far-right black notch inside the white bar at (x=410, y=162) was ~16 (TV black)
        // before blur and must rise substantially once the full box is blurred.
        const idxRightNotch = 162 * 640 + 410;
        expect(before[idxRightNotch]!).toBeLessThan(40);
        expect(after[idxRightNotch]!).toBeGreaterThan(70);
        // Outside the box at (x=50, y=50) stays untouched black.
        expect(after[50 * 640 + 50]!).toBeLessThan(40);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
