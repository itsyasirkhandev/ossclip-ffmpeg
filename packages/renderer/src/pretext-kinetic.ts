import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  materializeRichInlineLineRange,
  measureRichInlineStats,
  prepareRichInline,
  walkRichInlineLineRanges,
  type PreparedRichInline,
  type RichInlineBox,
  type RichInlineItem,
  type RichInlineOptions,
} from "@chenglou/pretext/rich-inline";
import { SPRING_PRESETS, springValue, type SpringConfig } from "./motion-engine";
import { registerClipykFonts } from "./typography-emoji";

export type RichKineticRun =
  | {
      kind: "text";
      text: string;
      font: string;
      color: string;
      letterSpacing?: number;
      staggerGroup?: number;
    }
  | {
      kind: "pill";
      text: string;
      font: string;
      color: string;
      background: string;
      borderColor?: string;
      paddingX?: number;
      paddingY?: number;
      radius?: number;
      letterSpacing?: number;
      staggerGroup?: number;
    }
  | {
      kind: "box";
      width: number;
      height: number;
      draw: (ctx: SKRSContext2D, x: number, y: number, progress: number) => void;
      staggerGroup?: number;
    };

export interface PreparedRichKineticBlock {
  readonly prepared: PreparedRichInline;
  readonly runs: readonly RichKineticRun[];
}

export interface KineticPositionedFragment {
  readonly runIndex: number;
  readonly run: RichKineticRun;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly lineIndex: number;
}

export interface KineticPositionedLine {
  readonly lineIndex: number;
  readonly y: number;
  readonly width: number;
  readonly fragments: readonly KineticPositionedFragment[];
}

export interface RichKineticLayout {
  readonly width: number;
  readonly height: number;
  readonly lineHeight: number;
  readonly lineCount: number;
  readonly lines: readonly KineticPositionedLine[];
}

export interface DrawRichKineticOptions {
  /** Base start time in seconds when the kinetic reveal begins (default: 0). */
  startSec?: number;
  /** Delay between staggered lines or fragments in seconds (default: 0.08). */
  staggerSec?: number;
  /** Animate per-line ("line") or per-fragment ("fragment", default: "line"). */
  staggerBy?: "line" | "fragment";
  /** Vertical entrance slide distance in px (default: 26). */
  slideY?: number;
  /** Starting scale during spring entrance (default: 0.92). */
  scaleFrom?: number;
  /** Spring config for entrance motion (default: SPRING_PRESETS.snappy). */
  spring?: SpringConfig;
}

class SkiaOffscreenCanvasShim {
  readonly width: number;
  readonly height: number;
  private readonly inner: Canvas;

  constructor(width: number, height: number) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.inner = createCanvas(this.width, this.height);
  }

  getContext(type: string): SKRSContext2D | null {
    if (type !== "2d") return null;
    return this.inner.getContext("2d");
  }
}

let shimInstalled = false;

/**
 * Install an `@napi-rs/canvas`-backed `OffscreenCanvas` shim on `globalThis`
 * so `@chenglou/pretext` measures glyph widths using Skia in Bun/Node without a DOM.
 */
export function ensurePretextCanvasShim(): void {
  if (shimInstalled) return;
  registerClipykFonts();
  const g = globalThis as Record<string, unknown>;
  if (typeof g.OffscreenCanvas === "undefined") {
    g.OffscreenCanvas = SkiaOffscreenCanvasShim;
  }
  shimInstalled = true;
}

function toPretextItem(run: RichKineticRun): RichInlineItem | RichInlineBox {
  if (run.kind === "box") {
    return { width: Math.max(0, run.width) };
  }
  if (run.kind === "pill") {
    const padX = run.paddingX ?? 14;
    return {
      text: run.text,
      font: run.font,
      letterSpacing: run.letterSpacing,
      break: "never",
      extraWidth: padX * 2,
    };
  }
  return {
    text: run.text,
    font: run.font,
    letterSpacing: run.letterSpacing,
    break: "normal",
  };
}

/** Prepare mixed-font text, inline pills, and atomic boxes once for fast repeated layout. */
export function prepareRichKineticText(
  runs: readonly RichKineticRun[],
  options?: RichInlineOptions,
): PreparedRichKineticBlock {
  ensurePretextCanvasShim();
  const items = runs.map(toPretextItem);
  return {
    prepared: prepareRichInline(items, options),
    runs: [...runs],
  };
}

function lineStartOffset(
  align: "left" | "center" | "right",
  maxWidth: number,
  lineWidth: number,
): number {
  if (align === "center") return (maxWidth - lineWidth) / 2;
  if (align === "right") return maxWidth - lineWidth;
  return 0;
}

/** Lay out a prepared rich-inline block into positioned lines and fragments. */
export function layoutRichKineticLines(
  block: PreparedRichKineticBlock,
  maxWidth: number,
  lineHeight: number,
  align: "left" | "center" | "right" = "left",
): RichKineticLayout {
  const safeWidth = Math.max(1, maxWidth);
  const lines: KineticPositionedLine[] = [];
  let maxLineWidth = 0;

  walkRichInlineLineRanges(block.prepared, safeWidth, (range) => {
    const lineIdx = lines.length;
    const mat = materializeRichInlineLineRange(block.prepared, range);
    const y = lineIdx * lineHeight;
    let cursorX = lineStartOffset(align, safeWidth, mat.width);
    const fragments: KineticPositionedFragment[] = [];

    for (const frag of mat.fragments) {
      cursorX += frag.gapBefore;
      const run = block.runs[frag.itemIndex];
      if (run) {
        fragments.push({
          runIndex: frag.itemIndex,
          run,
          text: frag.text,
          x: cursorX,
          y,
          width: frag.occupiedWidth,
          lineIndex: lineIdx,
        });
      }
      cursorX += frag.occupiedWidth;
    }

    maxLineWidth = Math.max(maxLineWidth, mat.width);
    lines.push({ lineIndex: lineIdx, y, width: mat.width, fragments });
  });

  return {
    width: maxLineWidth,
    height: lines.length * lineHeight,
    lineHeight,
    lineCount: lines.length,
    lines,
  };
}

/**
 * Yoga-compatible custom measurement function for rich-inline text nodes.
 * Pair with `yogaNode.setMeasureFunc(...)` so Flexbox sizing matches Skia rendering 1:1.
 */
export function measureRichKineticForYoga(
  block: PreparedRichKineticBlock,
  lineHeight: number,
): (width: number) => { width: number; height: number } {
  return (width: number) => {
    const maxWidth = Number.isFinite(width) && width > 0 ? width : 100_000;
    const stats = measureRichInlineStats(block.prepared, maxWidth);
    return {
      width: Math.ceil(stats.maxLineWidth),
      height: Math.ceil(stats.lineCount * lineHeight),
    };
  };
}

function drawRoundedRectPath(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function drawPillFragment(
  ctx: SKRSContext2D,
  frag: KineticPositionedFragment,
  run: Extract<RichKineticRun, { kind: "pill" }>,
  lineHeight: number,
): void {
  const padX = run.paddingX ?? 14;
  const padY = run.paddingY ?? 6;
  const pillHeight = Math.max(24, lineHeight * 0.78 + padY * 0.5);
  const pillY = (lineHeight - pillHeight) / 2;
  const radius = run.radius ?? pillHeight / 2;

  ctx.fillStyle = run.background;
  drawRoundedRectPath(ctx, 0, pillY, frag.width, pillHeight, radius);
  ctx.fill();

  if (run.borderColor) {
    ctx.strokeStyle = run.borderColor;
    ctx.lineWidth = 1.5;
    drawRoundedRectPath(ctx, 0, pillY, frag.width, pillHeight, radius);
    ctx.stroke();
  }

  ctx.font = run.font;
  ctx.fillStyle = run.color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(frag.text, padX, lineHeight / 2);
}

function drawFragmentBody(
  ctx: SKRSContext2D,
  frag: KineticPositionedFragment,
  lineHeight: number,
  progress: number,
): void {
  if (frag.run.kind === "box") {
    const boxY = (lineHeight - frag.run.height) / 2;
    frag.run.draw(ctx, 0, boxY, progress);
    return;
  }
  if (frag.run.kind === "pill") {
    drawPillFragment(ctx, frag, frag.run, lineHeight);
    return;
  }
  ctx.font = frag.run.font;
  ctx.fillStyle = frag.run.color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(frag.text, 0, lineHeight / 2);
}

interface ResolvedDrawOptions {
  startSec: number;
  staggerSec: number;
  staggerBy: "line" | "fragment";
  slideY: number;
  scaleFrom: number;
  spring: SpringConfig;
}

function drawAnimatedFragment(
  ctx: SKRSContext2D,
  frag: KineticPositionedFragment,
  lineHeight: number,
  originX: number,
  originY: number,
  timeSec: number,
  staggerIndex: number,
  opts: ResolvedDrawOptions,
): void {
  const delaySec = opts.startSec + staggerIndex * opts.staggerSec;
  const p = springValue(timeSec, { from: 0, to: 1, delaySec, ...opts.spring });
  const alpha = Math.max(0, Math.min(1, p * 1.15));
  if (alpha <= 0.005) return;

  const scale = opts.scaleFrom + (1 - opts.scaleFrom) * p;
  const dy = (1 - p) * opts.slideY;
  const cx = originX + frag.x + frag.width / 2;
  const cy = originY + frag.y + lineHeight / 2 + dy;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.translate(-frag.width / 2, -lineHeight / 2);
  drawFragmentBody(ctx, frag, lineHeight, p);
  ctx.restore();
}

function resolveDrawOptions(opts: DrawRichKineticOptions): ResolvedDrawOptions {
  return {
    startSec: opts.startSec ?? 0,
    staggerSec: opts.staggerSec ?? 0.08,
    staggerBy: opts.staggerBy ?? "line",
    slideY: opts.slideY ?? 26,
    scaleFrom: opts.scaleFrom ?? 0.92,
    spring: opts.spring ?? SPRING_PRESETS.snappy,
  };
}

/** Render a laid-out rich-inline kinetic text block with per-line or per-fragment spring motion. */
export function drawRichKineticText(
  ctx: SKRSContext2D,
  layout: RichKineticLayout,
  originX: number,
  originY: number,
  timeSec: number,
  opts: DrawRichKineticOptions = {},
): void {
  const resolved = resolveDrawOptions(opts);

  let fragCounter = 0;
  for (const line of layout.lines) {
    for (const frag of line.fragments) {
      const idx =
        frag.run.staggerGroup ?? (resolved.staggerBy === "fragment" ? fragCounter : line.lineIndex);
      fragCounter++;
      drawAnimatedFragment(ctx, frag, layout.lineHeight, originX, originY, timeSec, idx, resolved);
    }
  }
}
