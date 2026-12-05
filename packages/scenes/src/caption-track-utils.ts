import { NASTALIQ_FONT_NAME, type Theme } from "@ossclip/core/browser";
import { captionFontSizeFor, type FrameSize } from "./stage";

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
