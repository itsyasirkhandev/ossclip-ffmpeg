import { existsSync } from "node:fs";
import {
  createCanvas,
  GlobalFonts,
  type Image,
  loadImage,
  type SKRSContext2D,
} from "@napi-rs/canvas";
import type { Theme } from "@clipyk/core/browser";
import Yoga, {
  Align,
  Direction,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  type Node as YogaNode,
} from "yoga-layout";
import type { ElementEdits } from "./ffmpeg-scene-svg-utils";

export { Align, Direction, Edge, FlexDirection, Gutter, Justify };
export type { YogaNode };

const SYSTEM_FONT_PATHS: readonly { readonly path: string; readonly family: string }[] = [
  { path: "/usr/share/fonts/opentype/inter/Inter-Regular.otf", family: "Inter" },
  { path: "/usr/share/fonts/opentype/inter/Inter-Medium.otf", family: "Inter" },
  { path: "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf", family: "Inter" },
  { path: "/usr/share/fonts/opentype/inter/Inter-Bold.otf", family: "Inter" },
  { path: "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", family: "DejaVu Sans Mono" },
  { path: "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", family: "DejaVu Sans Mono" },
  { path: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", family: "DejaVu Sans" },
  { path: "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", family: "DejaVu Sans" },
];

let fontsRegistered = false;

export function ensureCanvasFonts(): void {
  if (fontsRegistered) return;
  fontsRegistered = true;
  for (const entry of SYSTEM_FONT_PATHS) {
    if (!existsSync(entry.path)) continue;
    try {
      GlobalFonts.registerFromPath(entry.path, entry.family);
    } catch {
      // Ignore font registration failures on unsupported platforms.
    }
  }
}

export interface CanvasFontSpec {
  readonly family: string;
  readonly size: number;
  readonly weight: number;
  readonly letterSpacingEm?: number;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function staggerAlpha(progress: number, index: number, total: number): number {
  if (progress >= 0.999) return 1;
  const span = Math.max(1, total);
  const start = (index / (span + 1)) * 0.55;
  return easeOutCubic(clamp01((progress - start) / 0.35));
}

function withEasedAlpha(
  ctx: SKRSContext2D,
  progress: number,
  applyTransform: (eased: number) => void,
  drawFn: () => void,
): void {
  const t = clamp01(progress);
  if (t <= 0) return;
  if (t >= 0.999) {
    drawFn();
    return;
  }
  const eased = easeOutCubic(t);
  ctx.save();
  ctx.globalAlpha *= eased;
  applyTransform(eased);
  drawFn();
  ctx.restore();
}

export function withPopTransform(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  progress: number,
  drawFn: () => void,
): void {
  withEasedAlpha(
    ctx,
    progress,
    (eased) => {
      const s = 0.92 + 0.08 * eased;
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.translate(-cx, -cy);
    },
    drawFn,
  );
}

export function withRiseTransform(
  ctx: SKRSContext2D,
  progress: number,
  distPx: number,
  drawFn: () => void,
): void {
  withEasedAlpha(
    ctx,
    progress,
    (eased) => {
      ctx.translate(0, (1 - eased) * distPx);
    },
    drawFn,
  );
}

function resolveFontFamily(themeFont: string, mono = false): string {
  const cleaned = themeFont.trim();
  if (cleaned) {
    return mono
      ? `${cleaned}, "DejaVu Sans Mono", monospace`
      : `${cleaned}, Inter, "DejaVu Sans", sans-serif`;
  }
  return mono ? '"DejaVu Sans Mono", monospace' : 'Inter, "DejaVu Sans", sans-serif';
}

const MEASURE_WIDTH_CACHE = new Map<string, number>();
const WRAP_TEXT_CACHE = new Map<string, readonly string[]>();
const MAX_TEXT_CACHE_ENTRIES = 4096;

function fontCacheKey(font: CanvasFontSpec): string {
  return `${font.weight}|${font.size}|${font.family}|${font.letterSpacingEm ?? 0}`;
}

function applyCanvasFont(ctx: SKRSContext2D, font: CanvasFontSpec): void {
  ctx.font = `${font.weight} ${font.size}px ${font.family}`;
}

export function measureLineWidth(ctx: SKRSContext2D, text: string, font: CanvasFontSpec): number {
  const key = `${fontCacheKey(font)}\u0000${text}`;
  const cached = MEASURE_WIDTH_CACHE.get(key);
  if (cached !== undefined) return cached;
  applyCanvasFont(ctx, font);
  const base = ctx.measureText(text).width;
  const trackingPx = (font.letterSpacingEm ?? 0) * font.size;
  const width = trackingPx <= 0 || text.length <= 1 ? base : base + trackingPx * (text.length - 1);
  if (MEASURE_WIDTH_CACHE.size >= MAX_TEXT_CACHE_ENTRIES) {
    MEASURE_WIDTH_CACHE.clear();
  }
  MEASURE_WIDTH_CACHE.set(key, width);
  return width;
}

function splitWordByWidth(
  ctx: SKRSContext2D,
  word: string,
  budget: number,
  font: CanvasFontSpec,
  out: string[],
): string {
  let chunk = "";
  for (const ch of word) {
    const next = chunk + ch;
    if (chunk && measureLineWidth(ctx, next, font) > budget) {
      out.push(chunk);
      chunk = ch;
    } else {
      chunk = next;
    }
  }
  return chunk;
}

function pushWrappedWord(
  ctx: SKRSContext2D,
  acc: { lines: string[]; current: string },
  word: string,
  budget: number,
  font: CanvasFontSpec,
): { lines: string[]; current: string } {
  const candidate = acc.current ? `${acc.current} ${word}` : word;
  if (measureLineWidth(ctx, candidate, font) <= budget) {
    return { lines: acc.lines, current: candidate };
  }
  if (acc.current) acc.lines.push(acc.current);
  const nextCurrent =
    measureLineWidth(ctx, word, font) <= budget
      ? word
      : splitWordByWidth(ctx, word, budget, font, acc.lines);
  return { lines: acc.lines, current: nextCurrent };
}

function wrapParagraphCanvas(
  ctx: SKRSContext2D,
  para: string,
  budget: number,
  font: CanvasFontSpec,
): string[] {
  const words = para.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const state = words.reduce((acc, word) => pushWrappedWord(ctx, acc, word, budget, font), {
    lines: [] as string[],
    current: "",
  });
  return state.current ? [...state.lines, state.current] : state.lines;
}

export function wrapTextCanvas(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  font: CanvasFontSpec,
): string[] {
  const budget = Math.max(8, maxWidth);
  const key = `${fontCacheKey(font)}|${Math.round(budget * 100)}\u0000${text}`;
  const cached = WRAP_TEXT_CACHE.get(key);
  if (cached !== undefined) return [...cached];
  const out = text.split(/\r?\n/).flatMap((para) => wrapParagraphCanvas(ctx, para, budget, font));
  const result = out.length > 0 ? out : [""];
  if (WRAP_TEXT_CACHE.size >= MAX_TEXT_CACHE_ENTRIES) {
    WRAP_TEXT_CACHE.clear();
  }
  WRAP_TEXT_CACHE.set(key, result);
  return [...result];
}

export function fitFontSizeToWidth(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  baseSize: number,
  minSize: number,
  font: Omit<CanvasFontSpec, "size">,
): number {
  const raw = measureLineWidth(ctx, text, { ...font, size: baseSize });
  if (raw <= maxWidth || raw <= 0) return baseSize;
  return Math.max(minSize, Math.floor((baseSize * maxWidth) / raw));
}

export function withYogaTree<T>(fn: (root: YogaNode) => T): T {
  const root = Yoga.Node.create();
  try {
    return fn(root);
  } finally {
    root.freeRecursive();
  }
}

export function withCenteredColumnYoga(
  width: number,
  gap: number,
  fn: (root: YogaNode) => void,
): number {
  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);
    if (gap > 0) root.setGap(Gutter.Row, gap);
    fn(root);
    return root.getComputedHeight();
  });
}

export function createSpaceBetweenRow(height: number): YogaNode {
  const row = Yoga.Node.create();
  row.setFlexDirection(FlexDirection.Row);
  row.setAlignItems(Align.Center);
  row.setJustifyContent(Justify.SpaceBetween);
  row.setHeight(height);
  return row;
}

export function createCenteredTextColumn(gap = 4): YogaNode {
  const col = Yoga.Node.create();
  col.setFlexDirection(FlexDirection.Column);
  col.setJustifyContent(Justify.Center);
  col.setGap(Gutter.Row, gap);
  return col;
}

export interface ComputedRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function getYogaRect(node: YogaNode, offsetX = 0, offsetY = 0): ComputedRect {
  const layout = node.getComputedLayout();
  return {
    left: offsetX + layout.left,
    top: offsetY + layout.top,
    width: layout.width,
    height: layout.height,
  };
}

export interface MeasuredYogaText {
  readonly node: YogaNode;
  readonly getLines: () => readonly string[];
}

export function createYogaTextNode(
  ctx: SKRSContext2D,
  text: string,
  font: CanvasFontSpec,
  lineHeight = 1.2,
): MeasuredYogaText {
  const node = Yoga.Node.create();
  let cachedLines: string[] = [text];
  let cachedMaxW = -1;

  node.setMeasureFunc((width) => {
    const budget = Number.isFinite(width) && width > 0 ? width : 100000;
    if (budget !== cachedMaxW) {
      cachedMaxW = budget;
      cachedLines = wrapTextCanvas(ctx, text, budget, font);
    }
    let widest = 0;
    for (const line of cachedLines) {
      widest = Math.max(widest, measureLineWidth(ctx, line, font));
    }
    const totalH = Math.max(1, cachedLines.length) * font.size * lineHeight;
    return {
      width: Math.min(budget, Math.ceil(widest)),
      height: Math.ceil(totalH),
    };
  });

  return {
    node,
    getLines: () => cachedLines,
  };
}

export function appendMeasuredText(
  parent: YogaNode,
  ctx: SKRSContext2D,
  text: string,
  font: CanvasFontSpec,
  lineHeight: number,
  maxWidth?: number,
  visible = true,
): MeasuredYogaText | null {
  if (!text || !visible) return null;
  const measured = createYogaTextNode(ctx, text, font, lineHeight);
  if (maxWidth !== undefined) measured.node.setMaxWidth(maxWidth);
  parent.insertChild(measured.node, parent.getChildCount());
  return measured;
}

export type CornerRadii = number | readonly [number, number, number, number];

export function traceRoundedRect(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadii,
): void {
  const [tl, tr, br, bl] = typeof radii === "number" ? [radii, radii, radii, radii] : radii;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, [tl, tr, br, bl]);
  ctx.closePath();
}

export function drawRoundedRect(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadii,
  fill?: string,
  stroke?: string,
  lineWidth = 2,
): void {
  traceRoundedRect(ctx, x, y, w, h, radii);
  if (fill && fill !== "transparent" && fill !== "none") {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke && stroke !== "none") {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export function drawCardFrame(
  ctx: SKRSContext2D,
  w: number,
  h: number,
  theme: Theme,
  borderColor = theme.cardBorder,
  lineWidth = 2,
): void {
  drawRoundedRect(ctx, 0, 0, w, h, theme.radiusPx, theme.cardBg, borderColor, lineWidth);
}

export function drawPolygonPath(
  ctx: SKRSContext2D,
  pts: readonly (readonly [number, number])[],
  fill?: string,
  stroke?: string,
  lineWidth = 1,
): void {
  const first = pts[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  for (let i = 1; i < pts.length; i += 1) {
    const pt = pts[i];
    if (pt) ctx.lineTo(pt[0], pt[1]);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
}

export function drawHorizontalDivider(
  ctx: SKRSContext2D,
  x1: number,
  x2: number,
  y: number,
  color: string,
  lineWidth = 1,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

export function drawTrafficLights(
  ctx: SKRSContext2D,
  startX: number,
  cy: number,
  step: number,
  radius: number,
  colors: readonly string[],
): void {
  colors.forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(startX + idx * step, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  });
}

export function drawTextLine(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  font: CanvasFontSpec,
  fill: string,
  align: "left" | "center" | "right" = "left",
): void {
  applyCanvasFont(ctx, font);
  ctx.fillStyle = fill;
  ctx.textBaseline = "alphabetic";
  const trackingPx = (font.letterSpacingEm ?? 0) * font.size;

  if (trackingPx <= 0 || text.length <= 1) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return;
  }

  const totalW = measureLineWidth(ctx, text, font);
  let cursorX = align === "center" ? x - totalW / 2 : align === "right" ? x - totalW : x;
  ctx.textAlign = "left";
  for (const ch of text) {
    ctx.fillText(ch, cursorX, y);
    cursorX += ctx.measureText(ch).width + trackingPx;
  }
}

export function drawFramedTextBox(
  ctx: SKRSContext2D,
  rect: ComputedRect,
  box: {
    readonly radius: number | readonly [number, number, number, number];
    readonly fill: string;
    readonly stroke: string;
    readonly strokeWidth: number;
  },
  text: Parameters<typeof drawMultilineTextCanvas>[1],
): void {
  drawRoundedRect(
    ctx,
    rect.left,
    rect.top,
    rect.width,
    rect.height,
    box.radius,
    box.fill,
    box.stroke,
    box.strokeWidth,
  );
  drawMultilineTextCanvas(ctx, text);
}

export function drawMultilineTextCanvas(
  ctx: SKRSContext2D,
  opts: {
    readonly lines: readonly string[];
    readonly x: number;
    readonly y: number;
    readonly font: CanvasFontSpec;
    readonly lineHeight: number;
    readonly fill: string;
    readonly align: "left" | "center" | "right";
  },
): void {
  const step = opts.font.size * opts.lineHeight;
  const baselineOffset = opts.font.size * 0.8 + (step - opts.font.size) / 2;
  for (let i = 0; i < opts.lines.length; i++) {
    const line = opts.lines[i] ?? "";
    const ly = opts.y + i * step + baselineOffset;
    drawTextLine(ctx, line, opts.x, ly, opts.font, opts.fill, opts.align);
  }
}

export function withEditTransform(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  id: string,
  cx: number,
  cy: number,
  drawFn: () => void,
): void {
  const edit = edits?.[id];
  if (edit?.hidden) return;
  const dx = edit?.dx ?? 0;
  const dy = edit?.dy ?? 0;
  const scale = edit?.scale ?? 1;
  if (dx === 0 && dy === 0 && scale === 1) {
    drawFn();
    return;
  }
  ctx.save();
  ctx.translate(cx + dx, cy + dy);
  if (scale !== 1) ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  drawFn();
  ctx.restore();
}

export function withStaggeredEdit(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  id: string,
  cx: number,
  cy: number,
  alpha: number,
  drawFn: () => void,
): void {
  if (alpha <= 0) return;
  withEditTransform(ctx, edits, id, cx, cy, () => {
    ctx.save();
    ctx.globalAlpha *= alpha;
    drawFn();
    ctx.restore();
  });
}

export interface MeasuredTextDrawItem {
  readonly measured: MeasuredYogaText | null;
  readonly editId: string;
  readonly font: CanvasFontSpec;
  readonly lineHeight: number;
  readonly fill: string;
  readonly align: "left" | "center" | "right";
}

export function drawMeasuredTextNode(
  ctx: SKRSContext2D,
  opts: MeasuredTextDrawItem & {
    readonly edits: ElementEdits;
    readonly offsetX: number;
    readonly offsetY: number;
  },
): void {
  if (!opts.measured) return;
  const r = getYogaRect(opts.measured.node, opts.offsetX, opts.offsetY);
  const drawX =
    opts.align === "center"
      ? r.left + r.width / 2
      : opts.align === "right"
        ? r.left + r.width
        : r.left;
  withEditTransform(
    ctx,
    opts.edits,
    opts.editId,
    r.left + r.width / 2,
    r.top + r.height / 2,
    () => {
      drawMultilineTextCanvas(ctx, {
        lines: opts.measured!.getLines(),
        x: drawX,
        y: r.top,
        font: opts.font,
        lineHeight: opts.lineHeight,
        fill: opts.fill,
        align: opts.align,
      });
    },
  );
}

export function drawMeasuredTextGroup(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  offsetX: number,
  offsetY: number,
  items: readonly MeasuredTextDrawItem[],
): void {
  for (const item of items) {
    drawMeasuredTextNode(ctx, { ...item, edits, offsetX, offsetY });
  }
}

export function createMeasureContext(): SKRSContext2D {
  ensureCanvasFonts();
  return createCanvas(4, 4).getContext("2d");
}

export async function loadOptionalImage(dataUri?: string): Promise<Image | undefined> {
  if (!dataUri) return undefined;
  try {
    return await loadImage(dataUri);
  } catch {
    return undefined;
  }
}

export function resolveCanvasFonts(theme: Theme): {
  readonly displayFamily: string;
  readonly monoFamily: string;
} {
  return {
    displayFamily: resolveFontFamily(theme.fontDisplay),
    monoFamily: resolveFontFamily(theme.fontMono, true),
  };
}

export function configureColumnCard(
  node: YogaNode,
  width: number,
  padX: number,
  padY: number,
  gap: number,
): void {
  node.setWidth(width);
  node.setFlexDirection(FlexDirection.Column);
  node.setPadding(Edge.Horizontal, padX);
  node.setPadding(Edge.Vertical, padY);
  node.setGap(Gutter.Row, gap);
}

export function appendFixedRowNode(parent: YogaNode, width: number, height: number): YogaNode {
  const node = Yoga.Node.create();
  node.setWidth(width);
  node.setHeight(height);
  parent.insertChild(node, parent.getChildCount());
  return node;
}
