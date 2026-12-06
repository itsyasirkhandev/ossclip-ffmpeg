import {
  lineDirection,
  NASTALIQ_FONT_NAME,
  type CaptionLine,
  type CaptionPhraseRole,
  type CaptionThemeId,
  type FaceCrop,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import { resolveCaptionThemeSpec } from "./caption-themes";
import { frameWindow } from "./frames";
import type { FrameSize } from "./geometry";
import { captionAnchorAvoiding, regionsDuring, type OccupiedRegion } from "./source-fit";
import {
  activeCueAt,
  captionFontSizeFor,
  DEFAULT_FACE,
  freeBands,
  headBand,
  safeAreaFor,
} from "./stage";

export const DEFAULT_CAPTION_ANCHOR = 0.76;

/** Minimum vertical band height (in frame fractions) required to place a hook/impact caption. */
const MIN_HOOK_BAND_H = 0.14;

/** The size a line renders at: an explicit prop wins outright, else the frame default. */
export function resolveCaptionFontSize(
  fontSizePx: number | undefined,
  frame: FrameSize,
): number {
  return fontSizePx ?? captionFontSizeFor(frame);
}

export function captionStrokePx(fontSizePx: number): number {
  return (fontSizePx * 10) / 64;
}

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

export function captionFontFamilyFor(
  direction: "rtl" | "ltr",
  baseFontFamily: string,
): string {
  return direction === "rtl" ? `'${NASTALIQ_FONT_NAME}', ${baseFontFamily}` : baseFontFamily;
}

export function captionLineHeightFor(direction: "rtl" | "ltr"): number {
  return direction === "rtl" ? 1.9 : 1.15;
}

/**
 * Resolve a safe-zone anchor for a choreographed `"hook"` or `"impact"` line
 * using the measured speaker `FaceCrop`, `headBand`, and `freeBands`.
 * Returns `null` whenever choreography cannot safely place the line.
 */
export function resolveChoreographedAnchor(
  line: { start: number; end: number; role?: CaptionPhraseRole },
  activeCue: SceneCue | null,
  face: FaceCrop | null | undefined,
  sourceTextRegions: readonly OccupiedRegion[],
  frame: FrameSize,
  watermark?: boolean,
): number | null {
  if (line.role !== "hook" && line.role !== "impact") return null;
  if (!face || face.subject === "screen") return null;
  if (activeCue !== null && !(activeCue.kind === "plain" && activeCue.layout === "full-bleed")) {
    return null;
  }

  const safe = safeAreaFor(frame);
  const head = headBand({
    centerYFrac: face.centerYFrac,
    sizeFrac: face.sizeFrac ?? DEFAULT_FACE.sizeFrac,
  });

  const activeRegions = regionsDuring(sourceTextRegions, line.start, line.end);
  const blocked: Array<{ y: number; h: number }> = [
    { y: head.start, h: Math.max(0, head.end - head.start) },
    ...activeRegions.map((r) => ({ y: r.y, h: r.h })),
  ];
  if (watermark === true) {
    blocked.push({ y: safe.top, h: 0.06 });
  }

  const bands = freeBands({ start: safe.top, end: 1 - safe.bottom }, blocked);
  const clampAnchor = (a: number): number =>
    Math.min(1 - safe.bottom - 0.06, Math.max(safe.top + 0.06, a));

  if (line.role === "hook") {
    const upper = bands.find(
      (b) => b.end <= head.start + 1e-4 && b.end - b.start >= MIN_HOOK_BAND_H,
    );
    if (upper) return clampAnchor((upper.start + upper.end) / 2);
  }

  const lower = bands.find(
    (b) => b.start >= head.end - 1e-4 && b.end - b.start >= MIN_HOOK_BAND_H,
  );
  return lower ? clampAnchor((lower.start + lower.end) / 2) : null;
}

export function captionAnchorForLine(
  cues: readonly SceneCue[],
  sourceTextRegions: readonly OccupiedRegion[],
  line: { start: number; end: number; role?: CaptionPhraseRole },
  frame: FrameSize,
  verticalAnchor: number,
  face?: FaceCrop | null,
  watermark?: boolean,
): { anchor: number; scale: number } {
  const active = cues.length > 0 ? activeCueAt(cues, line.start) : null;
  if (active?.captionY !== undefined) {
    return { anchor: active.captionY, scale: active.captionScale ?? 1 };
  }
  const choreoAnchor = resolveChoreographedAnchor(
    line,
    active,
    face,
    sourceTextRegions,
    frame,
    watermark,
  );
  if (choreoAnchor !== null) {
    return { anchor: choreoAnchor, scale: active?.captionScale ?? 1 };
  }
  const anchor =
    cues.length > 0 || sourceTextRegions.length > 0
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
  wordScales?: readonly number[],
  uppercase?: boolean,
): number {
  let rows = 1;
  let used = 0;
  const caseMult = uppercase ? 1.12 : 1;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const scale = wordScales?.[i] ?? 1;
    const w = word.length * CAPTION_CHAR_EM * fontSizePx * scale * caseMult;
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
  captionTheme?: CaptionThemeId;
  face?: FaceCrop | null;
  watermark?: boolean;
}

function captionBlockExtent(line: CaptionLine, opts: CaptionGeometryOpts): { top: number; bottom: number } {
  const { frame } = opts;
  const { anchor, scale } = captionAnchorForLine(
    opts.cues ?? [],
    opts.sourceTextRegions ?? [],
    line,
    frame,
    opts.verticalAnchor ?? DEFAULT_CAPTION_ANCHOR,
    opts.face,
    opts.watermark,
  );
  const baseFontPx = resolveCaptionFontSize(opts.fontSizePx, frame) * scale;
  const texts = line.words.map((w) => w.text);
  const direction = lineDirection(texts.join(" "));
  const themeSpec = resolveCaptionThemeSpec(opts.captionTheme, undefined, direction, baseFontPx);
  const fontPx = baseFontPx * themeSpec.fontScale;
  const wordScales = line.words.map((w) => w.emphasisScale ?? 1);
  const maxWordScale = wordScales.reduce((m, s) => Math.max(m, s), 1);
  const safe = safeAreaFor(frame);
  const rows = estimateCaptionRows(
    texts,
    fontPx,
    frame.width * (1 - safe.left - safe.right),
    wordScales,
    themeSpec.textTransform === "uppercase",
  );
  const half =
    (rows * ((fontPx * maxWordScale * captionLineHeightFor(direction)) / frame.height)) / 2;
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
