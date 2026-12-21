export type RgbTriple = readonly [number, number, number];

export interface NormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WcagElementSpec {
  id: string;
  fgRgb: RgbTriple;
  box: NormalizedBox;
  minRatio?: number;
}

export interface WcagCheckResult {
  id: string;
  fgRgb: RgbTriple;
  bgRgb: RgbTriple;
  contrastRatio: number;
  minRatio: number;
  passed: boolean;
}

function channelToLinear(byte: number): number {
  const s = Math.max(0, Math.min(255, byte)) / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance in [0.0, 1.0]. */
export function wcagRelativeLuminance(rgb: RgbTriple): number {
  const r = channelToLinear(rgb[0]);
  const g = channelToLinear(rgb[1]);
  const b = channelToLinear(rgb[2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio in [1.0, 21.0]. */
export function wcagContrastRatio(fg: RgbTriple, bg: RgbTriple): number {
  const l1 = wcagRelativeLuminance(fg);
  const l2 = wcagRelativeLuminance(bg);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return Number(((bright + 0.05) / (dark + 0.05)).toFixed(2));
}

/** Pick black or white foreground yielding the higher WCAG contrast against `bg`. */
export function pickHighContrastTextRgb(bg: RgbTriple): RgbTriple {
  const white: RgbTriple = [255, 255, 255];
  const dark: RgbTriple = [10, 10, 12];
  return wcagContrastRatio(white, bg) >= wcagContrastRatio(dark, bg) ? white : dark;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function pushPixel(
  rgb: Uint8Array,
  width: number,
  x: number,
  y: number,
  rs: number[],
  gs: number[],
  bs: number[],
): void {
  const idx = (y * width + x) * 3;
  if (idx < 0 || idx + 2 >= rgb.length) return;
  rs.push(rgb[idx]!);
  gs.push(rgb[idx + 1]!);
  bs.push(rgb[idx + 2]!);
}

/** Sample median RGB from a 2px border ring around a normalized box in an RGB24 frame. */
export function sampleBorderRingMedianRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  box: NormalizedBox,
): RgbTriple {
  const x0 = Math.max(1, Math.min(width - 2, Math.floor(box.x * width)));
  const y0 = Math.max(1, Math.min(height - 2, Math.floor(box.y * height)));
  const x1 = Math.max(x0 + 1, Math.min(width - 2, Math.ceil((box.x + box.w) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height - 2, Math.ceil((box.y + box.h) * height)));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let x = x0; x <= x1; x++) {
    pushPixel(rgb, width, x, Math.max(0, y0 - 1), rs, gs, bs);
    pushPixel(rgb, width, x, Math.min(height - 1, y1 + 1), rs, gs, bs);
  }
  for (let y = y0; y <= y1; y++) {
    pushPixel(rgb, width, Math.max(0, x0 - 1), y, rs, gs, bs);
    pushPixel(rgb, width, Math.min(width - 1, x1 + 1), y, rs, gs, bs);
  }
  return [medianOf(rs), medianOf(gs), medianOf(bs)];
}

export function auditElementWcagContrast(
  rgb: Uint8Array,
  width: number,
  height: number,
  elements: readonly WcagElementSpec[],
): WcagCheckResult[] {
  return elements.map((el) => {
    const minRatio = el.minRatio ?? 4.5;
    const bgRgb = sampleBorderRingMedianRgb(rgb, width, height, el.box);
    const contrastRatio = wcagContrastRatio(el.fgRgb, bgRgb);
    return {
      id: el.id,
      fgRgb: el.fgRgb,
      bgRgb,
      contrastRatio,
      minRatio,
      passed: contrastRatio >= minRatio,
    };
  });
}
