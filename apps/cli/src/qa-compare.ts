import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface BeforeAfterCompareOptions {
  beforePath: string;
  afterPath: string;
  outPath: string;
  atSec?: number;
  beforeLabel?: string;
  afterLabel?: string;
}

function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(path);
}

function escapeDrawtext(text: string): string {
  return text.replace(/[\\':]/g, (ch) => `\\${ch}`);
}

function extractLabeledPanel(
  inputPath: string,
  outPng: string,
  label: string,
  barColor: string,
  atSec: number,
): boolean {
  const args: string[] = ["-y", "-v", "error"];
  if (!isImagePath(inputPath)) {
    args.push("-ss", atSec.toFixed(2));
  }
  const vf = [
    "scale=540:-2",
    "drawbox=x=0:y=0:w=iw:h=44:color=0x0b0b0e@0.86:t=fill",
    `drawbox=x=0:y=42:w=iw:h=4:color=${barColor}:t=fill`,
    `drawtext=text='${escapeDrawtext(label)}':fontcolor=white:fontsize=20:x=14:y=12`,
  ].join(",");
  args.push("-i", inputPath, "-frames:v", "1", "-vf", vf, outPng);
  const res = spawnSync("ffmpeg", args);
  return res.status === 0 && existsSync(outPng);
}

/**
 * Render a side-by-side Before vs. After comparison PNG (works on both MP4s and PNGs).
 */
export function renderBeforeAfterComparisonPng(opts: BeforeAfterCompareOptions): boolean {
  mkdirSync(dirname(opts.outPath), { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "clipyk-compare-"));
  const atSec = opts.atSec ?? 1.0;
  try {
    const leftPng = join(dir, "before.png");
    const rightPng = join(dir, "after.png");
    const okL = extractLabeledPanel(
      opts.beforePath,
      leftPng,
      opts.beforeLabel ?? "BEFORE",
      "0xdc2626",
      atSec,
    );
    const okR = extractLabeledPanel(
      opts.afterPath,
      rightPng,
      opts.afterLabel ?? "AFTER",
      "0x16a34a",
      atSec,
    );
    if (!okL || !okR) return false;
    const res = spawnSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      leftPng,
      "-i",
      rightPng,
      "-filter_complex",
      "[0:v][1:v]hstack=inputs=2",
      opts.outPath,
    ]);
    return res.status === 0 && existsSync(opts.outPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
