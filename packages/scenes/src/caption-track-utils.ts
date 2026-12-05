import {
  lineDirection,
  NASTALIQ_FONT_NAME,
  type CaptionLine,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import { frameWindow } from "./frames";
import type { FrameSize } from "./geometry";
import { captionAnchorAvoiding, regionsDuring, type OccupiedRegion } from "./source-fit";
import { activeCueAt, captionFontSizeFor, safeAreaFor } from "./stage";

export const DEFAULT_CAPTION_ANCHOR = 0.76;

/** The size a line renders at: an explicit prop wins outright, else the frame default. */
export function resolveCaptionFontSize(
  fontSizePx: number | undefined,
  frame: FrameSize,
): number {
  return fontSizePx ?? captionFontSizeFor(frame);
}

/**
 * Stroke width for a caption font size. The historical 10px stroke was tuned
 * against 64px portrait type; fixed at 10 it swallows the smaller landscape
 * letterforms (44px default, 2026-08-16), so it rides the font instead.
 * Portrait output is byte-identical: 64 → 10.
 */
export function captionStrokePx(fontSizePx: number): number {
  return (fontSizePx * 10) / 64;
}

/**
 * Caption typography from the theme (F6, 2026-08-16). The fallbacks ARE the
 * historical literals, so a themeless caller (pre-theme render-props, the
 * editor before it passes one) renders byte-identically — and the default
 * theme differs from them only in spelling white as #FFFFFF, the same color.
 * The stroke's rgba is deliberately NOT themed: it is an outline for
 * contrast against arbitrary video, not a palette color, and a light theme
 * fg with a theme-matched light stroke would erase caption legibility.
 * Pure — the theme prop's honored/absent matrix is testable without Remotion.
 */
export function captionTypography(theme: Theme | undefined): {
  fontFamily: string;
  color: string;
} {
  return {
    fontFamily:
      theme?.fontDisplay ?? "'Inter', 'Helvetica Neue', 'Arial Black', Arial, sans-serif",
    color: theme?.fg ?? "white",
  };
}

/**
 * Per-line font stack (bundled Nastaliq, 2026-08-17). An RTL line leads with
 * the bundled Noto Nastaliq Urdu; an LTR line keeps the resolved base stack
 * BYTE-IDENTICAL, so Latin captions cannot change appearance. PREPENDED, not
 * replacing: a config theme's `fontDisplay` (F6) stays the rest of the stack,
 * so an RTL line still falls back to the user's own fonts for anything
 * Nastaliq lacks. Within an RTL line, embedded Latin loanwords and digits DO
 * render in Nastaliq's own Latin glyphs (verified against the v3.007 TTF's
 * cmap: A–z and 0–9 are covered) — accepted, since one face per line keeps
 * the weight consistent through a code-switched Urdu line.
 */
export function captionFontFamilyFor(
  direction: "rtl" | "ltr",
  baseFontFamily: string,
): string {
  return direction === "rtl" ? `'${NASTALIQ_FONT_NAME}', ${baseFontFamily}` : baseFontFamily;
}

/**
 * Per-line line-height. Nastaliq's diagonal stacking runs far above and below
 * the Latin baseline — the bundled face declares ascender−descender = 2.5×
 * its em (read from the v3.007 TTF's hhea table; Inter is ~1.2×) — so at the
 * historical 1.15 a wrapped Urdu line's stacks collide with the row beneath.
 * RTL lines get 1.9: glyphs are never CLIPPED (nothing here sets
 * overflow:hidden — the box is just spacing), and most caption lines are a
 * single ≤3-word row, so going all the way to the font's own 2.5 would only
 * push a rare two-row line out of its safe-area band. LTR lines keep 1.15,
 * the byte-identical historical value.
 */
export function captionLineHeightFor(direction: "rtl" | "ltr"): number {
  return direction === "rtl" ? 1.9 : 1.15;
}

export function captionAnchorForLine(
  cues: readonly SceneCue[],
  sourceTextRegions: readonly OccupiedRegion[],
  line: { start: number; end: number },
  frame: FrameSize,
  verticalAnchor: number,
): { anchor: number; scale: number } {
  const active = cues.length > 0 ? activeCueAt(cues, line.start) : null;
  const anchor =
    active?.captionY !== undefined
      ? active.captionY
      : cues.length > 0 || sourceTextRegions.length > 0
        ? captionAnchorAvoiding(
            active?.layout ?? "full-bleed",
            regionsDuring(sourceTextRegions, line.start, line.end),
            active?.graphicRect,
            frame,
          )
        : verticalAnchor;
  return { anchor, scale: active?.captionScale ?? 1 };
}

export function hiddenAtFrame(
  absFrame: number,
  windows: readonly { start: number; end: number }[],
  fps: number,
): boolean {
  return windows.some((w) => {
    const { from, durationInFrames } = frameWindow(w.start, w.end, fps);
    return absFrame >= from && absFrame < from + durationInFrames;
  });
}

const CAPTION_CHAR_EM = 0.66;
const CAPTION_WORD_GAP_EM = 0.28;

export function estimateCaptionRows(
  words: readonly string[],
  fontSizePx: number,
  availableWidthPx: number,
): number {
  let rows = 1;
  let used = 0;
  for (const word of words) {
    const w = word.length * CAPTION_CHAR_EM * fontSizePx;
    const next = used === 0 ? w : used + CAPTION_WORD_GAP_EM * fontSizePx + w;
    if (used > 0 && next > availableWidthPx) {
      rows += 1;
      used = w;
    } else {
      used = next;
    }
  }
  return rows;
}

export interface CaptionGeometryOpts {
  cues?: readonly SceneCue[];
  sourceTextRegions?: readonly OccupiedRegion[];
  frame: FrameSize;
  verticalAnchor?: number;
  fontSizePx?: number;
}

function captionBlockExtent(line: CaptionLine, opts: CaptionGeometryOpts): { top: number; bottom: number } {
  const { frame } = opts;
  const { anchor, scale } = captionAnchorForLine(
    opts.cues ?? [],
    opts.sourceTextRegions ?? [],
    line,
    frame,
    opts.verticalAnchor ?? DEFAULT_CAPTION_ANCHOR,
  );
  const fontPx = resolveCaptionFontSize(opts.fontSizePx, frame) * scale;
  const texts = line.words.map((w) => w.text);
  const direction = lineDirection(texts.join(" "));
  const safe = safeAreaFor(frame);
  const rows = estimateCaptionRows(texts, fontPx, frame.width * (1 - safe.left - safe.right));
  const half = (rows * ((fontPx * captionLineHeightFor(direction)) / frame.height)) / 2;
  return { top: anchor - half, bottom: anchor + half };
}

export function captionBlockTop(line: CaptionLine, opts: CaptionGeometryOpts): number {
  return captionBlockExtent(line, opts).top;
}

export function captionBlockBottom(line: CaptionLine, opts: CaptionGeometryOpts): number {
  return captionBlockExtent(line, opts).bottom;
}

export function captionTopAtFor(
  lines: readonly CaptionLine[],
  opts: CaptionGeometryOpts,
): (tSec: number) => number | null {
  return (tSec) => {
    let top: number | null = null;
    for (const line of lines) {
      if (tSec < line.start || tSec >= line.end) continue;
      const t = captionBlockTop(line, opts);
      top = top === null ? t : Math.min(top, t);
    }
    return top;
  };
}

export function captionBottomAtFor(
  lines: readonly CaptionLine[],
  opts: CaptionGeometryOpts,
): (tSec: number) => number | null {
  return (tSec) => {
    let bottom: number | null = null;
    for (const line of lines) {
      if (tSec < line.start || tSec >= line.end) continue;
      const b = captionBlockBottom(line, opts);
      bottom = bottom === null ? b : Math.max(bottom, b);
    }
    return bottom;
  };
}
