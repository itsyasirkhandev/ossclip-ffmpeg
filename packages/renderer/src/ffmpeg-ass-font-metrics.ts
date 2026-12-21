import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";

/**
 * Exact libass text-width measurement backed by @napi-rs/canvas + OS/2 font
 * height scaling (`unitsPerEm / (usWinAscent + usWinDescent)`).
 *
 * libass scales ASS `Fontsize` against the font's OS/2 winAscent + winDescent
 * rather than the CSS em square. For fonts like Inter (~0.826x) that mismatch
 * makes hand-estimated word widths drift far enough that `\p1` active-word
 * highlight pills miss or clip the glyph they sit behind.
 */

export interface AssTextMeasurer {
  emScale: number;
  spaceWidthPx: number;
  measureWordPx: (text: string) => number;
}

const MEASURER_CACHE = new Map<string, AssTextMeasurer | null>();
const REGISTERED_FONTS = new Map<string, string>();
let sharedCtx: SKRSContext2D | null = null;
let fontCounter = 0;

function getCanvasCtx(): SKRSContext2D {
  if (!sharedCtx) {
    sharedCtx = createCanvas(16, 16).getContext("2d");
  }
  return sharedCtx;
}

function readUInt16(buf: Buffer, offset: number): number | null {
  return offset + 2 <= buf.length ? buf.readUInt16BE(offset) : null;
}

function readFontTableOffsets(buf: Buffer): Map<string, number> | null {
  const numTables = readUInt16(buf, 4);
  if (numTables === null || 12 + numTables * 16 > buf.length) return null;
  const tables = new Map<string, number>();
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = buf.toString("ascii", off, off + 4);
    tables.set(tag, buf.readUInt32BE(off + 8));
  }
  return tables;
}

/**
 * Compute `unitsPerEm / (winAscent + winDescent)` from an SFNT (.ttf/.otf)
 * binary. Falls back to `hhea` ascender/descender, then `1`.
 */
export function readSfntLibassScale(fontPath: string): number {
  try {
    const buf = readFileSync(fontPath);
    const tables = readFontTableOffsets(buf);
    if (!tables) return 1;
    const head = tables.get("head");
    if (head === undefined) return 1;
    const upem = readUInt16(buf, head + 18);
    if (!upem || upem <= 0) return 1;

    const os2 = tables.get("OS/2");
    if (os2 !== undefined) {
      const winAsc = readUInt16(buf, os2 + 74);
      const winDesc = readUInt16(buf, os2 + 76);
      if (winAsc !== null && winDesc !== null && winAsc + winDesc > 0) {
        return upem / (winAsc + winDesc);
      }
    }

    const hhea = tables.get("hhea");
    if (hhea !== undefined && hhea + 8 <= buf.length) {
      const asc = buf.readInt16BE(hhea + 4);
      const desc = buf.readInt16BE(hhea + 6);
      const total = asc - desc;
      if (total > 0) return upem / total;
    }
    return 1;
  } catch {
    return 1;
  }
}

function resolveFontFilePath(fontFamily: string, boldWeight: number): string | null {
  const safeFamily = fontFamily.replace(/[:\\"]/g, "").trim();
  if (!safeFamily) return null;
  const pattern = boldWeight >= 700 || boldWeight === -1 ? `${safeFamily}:bold` : safeFamily;
  try {
    const out = execFileSync("fc-match", ["-f", "%{file}", pattern], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function ensureRegisteredFont(fontPath: string): string {
  const existing = REGISTERED_FONTS.get(fontPath);
  if (existing) return existing;
  const alias = `ClipykAssFont${fontCounter++}`;
  GlobalFonts.registerFromPath(fontPath, alias);
  REGISTERED_FONTS.set(fontPath, alias);
  return alias;
}

/**
 * Create a cached text measurer matching libass metrics for a given font family,
 * weight, and ASS `Fontsize`. Returns `null` when fontconfig or canvas loading
 * is unavailable so callers can fall back to heuristic estimation.
 */
export function getAssTextMeasurer(
  fontFamily: string,
  boldWeight: number,
  fontSizePx: number,
): AssTextMeasurer | null {
  if (!(fontSizePx > 0)) return null;
  const cacheKey = `${fontFamily}|${boldWeight}|${fontSizePx}`;
  const cached = MEASURER_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  try {
    const fontPath = resolveFontFilePath(fontFamily, boldWeight);
    if (!fontPath) {
      MEASURER_CACHE.set(cacheKey, null);
      return null;
    }
    const emScale = readSfntLibassScale(fontPath);
    const alias = ensureRegisteredFont(fontPath);
    const ctx = getCanvasCtx();
    const cssSize = fontSizePx * emScale;
    const cssWeight = boldWeight === -1 ? 700 : Math.max(100, Math.min(900, boldWeight));
    const fontSpec = `${cssWeight} ${cssSize.toFixed(2)}px "${alias}"`;
    ctx.font = fontSpec;
    const spaceWidthPx = ctx.measureText(" ").width;
    const measurer: AssTextMeasurer = {
      emScale,
      spaceWidthPx,
      measureWordPx: (text: string) => {
        ctx.font = fontSpec;
        return ctx.measureText(text).width;
      },
    };
    MEASURER_CACHE.set(cacheKey, measurer);
    return measurer;
  } catch {
    MEASURER_CACHE.set(cacheKey, null);
    return null;
  }
}
