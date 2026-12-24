import { type Canvas, createCanvas, type Path2D, type SKRSContext2D } from "@napi-rs/canvas";
import type { IsometricDiagram, IsometricNode } from "../../core/src/isometric-diagram-schema";
import { drawIsometricStoryFrame } from "./isometric-story-primitives";
import {
  compileCustomIconPaths,
  drawCanvasPolygon,
  drawNodeGlyph,
} from "./isometric-diagram-canvas-glyphs";
import {
  ACCENT_PALETTE,
  type IsoCamera,
  isoOffset,
  type Point2D,
  translatePoint,
} from "./isometric-diagram-glyphs";
import {
  BLOCK_HALF_D,
  BLOCK_HALF_W,
  BLOCK_HEIGHT,
  BLOCK_LEFT,
  BLOCK_RIGHT,
  BLOCK_STROKE,
  BLOCK_TOP,
  CALLOUT_BG,
  CANVAS_BG,
  computeCamera,
  computeStepReveal,
  easeOutBack,
  easeOutCubic,
  evalQuadBezier,
  FONT_SANS,
  FRAME_STROKE,
  projectIsoPoint,
  TEXT_MUTED,
  TEXT_PRIMARY,
} from "./isometric-diagram-svg";

interface ProjectedNode {
  readonly node: IsometricNode;
  readonly index: number;
  readonly reveal: number;
  readonly center: Point2D;
  readonly topCenter: Point2D;
  readonly depth: number;
}

export interface GridBounds {
  readonly minGx: number;
  readonly maxGx: number;
  readonly minGy: number;
  readonly maxGy: number;
}

export interface FitTransform {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly scale: number;
}

export interface PreparedIsometricDiagram {
  readonly backdropCanvas: Canvas;
  readonly headerCanvas: Canvas;
  readonly bounds: GridBounds;
  readonly sortedNodes: readonly {
    readonly node: IsometricNode;
    readonly index: number;
    readonly depth: number;
  }[];
  readonly customPaths: ReadonlyMap<string, readonly Path2D[]>;
  readonly edgeLabelWidths: ReadonlyMap<string, number>;
  readonly calloutTextWidths: ReadonlyMap<string, number>;
  readonly baseFit: FitTransform;
  readonly baseCamZoom: number;
}

function buildBackdropCanvas(spec: IsometricDiagram): Canvas {
  const { width: w, height: h } = spec;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = CANVAS_BG;
  ctx.fillRect(0, 0, w, h);

  const grad = ctx.createRadialGradient(w * 0.5, h * 0.56, 20, w * 0.5, h * 0.56, w * 0.45);
  grad.addColorStop(0, "rgba(45, 212, 191, 0.08)");
  grad.addColorStop(1, "rgba(45, 212, 191, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = FRAME_STROKE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(20, 20, w - 40, h - 40, 24);
  ctx.stroke();

  return canvas;
}

function buildHeaderCanvas(spec: IsometricDiagram): Canvas {
  const headerH = Math.min(spec.height, 160);
  const canvas = createCanvas(spec.width, headerH);
  const ctx = canvas.getContext("2d");

  if (spec.eyebrow) {
    ctx.fillStyle = ACCENT_PALETTE.teal.primary;
    ctx.font = `700 18px ${FONT_SANS}`;
    ctx.textBaseline = "top";
    ctx.fillText(spec.eyebrow.toUpperCase(), 64, 54);
  }
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.font = `700 40px ${FONT_SANS}`;
  ctx.textBaseline = "top";
  ctx.fillText(spec.title, 64, spec.eyebrow ? 84 : 58);

  return canvas;
}

function computeGridBounds(nodes: readonly IsometricNode[]): GridBounds {
  let minGx = Infinity;
  let maxGx = -Infinity;
  let minGy = Infinity;
  let maxGy = -Infinity;
  for (const node of nodes) {
    minGx = Math.min(minGx, node.x);
    maxGx = Math.max(maxGx, node.x);
    minGy = Math.min(minGy, node.y);
    maxGy = Math.max(maxGy, node.y);
  }
  return { minGx, maxGx, minGy, maxGy };
}

function computeBaseFitTransform(spec: IsometricDiagram, cam: IsoCamera): FitTransform {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const node of spec.nodes) {
    const center = projectIsoPoint(node.x, node.y, node.z, cam);
    const topCenter = translatePoint(center, isoOffset(0, 0, BLOCK_HEIGHT * 0.5, cam));
    minX = Math.min(minX, center.x - 95);
    maxX = Math.max(maxX, center.x + 95);
    minY = Math.min(minY, topCenter.y - 75);
    maxY = Math.max(maxY, center.y + 85);
  }

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const availW = Math.max(240, spec.width - 140);
  const availH = Math.max(180, spec.height - 190);
  const fitScale = Math.min(1, availW / spanX, availH / spanY);

  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  return {
    offsetX: spec.width * 0.5 - midX * fitScale,
    offsetY: spec.height * 0.56 - midY * fitScale,
    scale: fitScale,
  };
}

function measureLabelsMap(
  ctx: SKRSContext2D,
  font: string,
  labels: readonly string[],
  padPx: number,
): ReadonlyMap<string, number> {
  const widths = new Map<string, number>();
  if (labels.length === 0) return widths;
  ctx.font = font;
  for (const label of labels) {
    if (!widths.has(label)) widths.set(label, ctx.measureText(label).width + padPx);
  }
  return widths;
}

function premeasureStaticLabels(spec: IsometricDiagram): {
  readonly edgeLabelWidths: ReadonlyMap<string, number>;
  readonly calloutTextWidths: ReadonlyMap<string, number>;
} {
  const edgeLabels = spec.edges.map((e) => e.label).filter((l): l is string => Boolean(l));
  const calloutTexts = spec.callouts.map((c) => c.text);
  if (edgeLabels.length === 0 && calloutTexts.length === 0) {
    return { edgeLabelWidths: new Map(), calloutTextWidths: new Map() };
  }
  const measureCtx = createCanvas(4, 4).getContext("2d");
  return {
    edgeLabelWidths: measureLabelsMap(measureCtx, `600 13px ${FONT_SANS}`, edgeLabels, 16),
    calloutTextWidths: measureLabelsMap(measureCtx, `600 14px ${FONT_SANS}`, calloutTexts, 24),
  };
}

export function prepareIsometricDiagram(spec: IsometricDiagram): PreparedIsometricDiagram {
  const customPaths = new Map<string, readonly Path2D[]>();
  for (const node of spec.nodes) {
    if (node.customIcon) {
      customPaths.set(node.id, compileCustomIconPaths(node.customIcon));
    }
  }

  const sortedNodes = spec.nodes
    .map((node, index) => ({
      node,
      index,
      depth: node.x + node.y - node.z * 0.25,
    }))
    .toSorted((a, b) => a.depth - b.depth || a.index - b.index);

  const baseCam = computeCamera(0);
  const { edgeLabelWidths, calloutTextWidths } = premeasureStaticLabels(spec);
  return {
    backdropCanvas: buildBackdropCanvas(spec),
    headerCanvas: buildHeaderCanvas(spec),
    bounds: computeGridBounds(spec.nodes),
    sortedNodes,
    customPaths,
    edgeLabelWidths,
    calloutTextWidths,
    baseFit: computeBaseFitTransform(spec, baseCam),
    baseCamZoom: baseCam.zoom || 1,
  };
}

function drawFloorGrid(ctx: SKRSContext2D, bounds: GridBounds, cam: IsoCamera): void {
  ctx.save();
  ctx.strokeStyle = "#1b2630";
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  const zFloor = -0.22;
  ctx.beginPath();
  for (let gx = Math.floor(bounds.minGx) - 1; gx <= Math.ceil(bounds.maxGx) + 1; gx += 1) {
    const a = projectIsoPoint(gx, bounds.minGy - 1, zFloor, cam);
    const b = projectIsoPoint(gx, bounds.maxGy + 1, zFloor, cam);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  for (let gy = Math.floor(bounds.minGy) - 1; gy <= Math.ceil(bounds.maxGy) + 1; gy += 1) {
    const a = projectIsoPoint(bounds.minGx - 1, gy, zFloor, cam);
    const b = projectIsoPoint(bounds.maxGx + 1, gy, zFloor, cam);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawEdges(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  byId: ReadonlyMap<string, ProjectedNode>,
  edgeLabelWidths: ReadonlyMap<string, number>,
  timeSec: number,
): void {
  for (const edge of spec.edges) {
    const fromP = byId.get(edge.from);
    const toP = byId.get(edge.to);
    if (!fromP || !toP) continue;
    const reveal = computeStepReveal(timeSec, edge.step, spec.stepDurationSec);
    if (reveal <= 0.01) continue;

    const p0 = fromP.topCenter;
    const p2 = toP.topCenter;
    const mid: Point2D = { x: (p0.x + p2.x) * 0.5, y: (p0.y + p2.y) * 0.5 - 38 };
    const accent = ACCENT_PALETTE[edge.accent];

    ctx.save();
    ctx.globalAlpha = reveal;
    ctx.strokeStyle = accent.primary;
    ctx.lineWidth = 2.6;
    if (edge.dashed) ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(mid.x, mid.y, p2.x, p2.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const tPacket = (timeSec * 0.75 + fromP.index * 0.2) % 1;
    const pkt = evalQuadBezier(p0, mid, p2, tPacket);
    ctx.fillStyle = accent.glow;
    ctx.beginPath();
    ctx.arc(pkt.x, pkt.y, 4.5, 0, Math.PI * 2);
    ctx.fill();

    if (edge.label) {
      ctx.font = `600 13px ${FONT_SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tw = edgeLabelWidths.get(edge.label) ?? ctx.measureText(edge.label).width + 16;
      ctx.beginPath();
      ctx.roundRect(mid.x - tw / 2, mid.y - 12, tw, 24, 6);
      ctx.fillStyle = CALLOUT_BG;
      ctx.fill();
      ctx.strokeStyle = accent.soft;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = accent.text;
      ctx.fillText(edge.label, mid.x, mid.y);
    }
    ctx.restore();
  }
}

function drawProjectedNodes(
  ctx: SKRSContext2D,
  sorted: readonly ProjectedNode[],
  cam: IsoCamera,
  customPaths: ReadonlyMap<string, readonly Path2D[]>,
): void {
  const hw = BLOCK_HALF_W;
  const hd = BLOCK_HALF_D;
  const hh = BLOCK_HEIGHT * 0.5;
  for (const item of sorted) {
    if (item.reveal <= 0.01) continue;
    const { node, center, topCenter, reveal } = item;
    const accent = ACCENT_PALETTE[node.accent];

    const t0 = translatePoint(center, isoOffset(-hw, -hd, hh, cam));
    const t1 = translatePoint(center, isoOffset(hw, -hd, hh, cam));
    const t2 = translatePoint(center, isoOffset(hw, hd, hh, cam));
    const t3 = translatePoint(center, isoOffset(-hw, hd, hh, cam));
    const b1 = translatePoint(center, isoOffset(hw, -hd, -hh, cam));
    const b2 = translatePoint(center, isoOffset(hw, hd, -hh, cam));
    const b3 = translatePoint(center, isoOffset(-hw, hd, -hh, cam));

    ctx.save();
    ctx.globalAlpha = reveal;

    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.beginPath();
    ctx.ellipse(center.x, center.y + 34, 48, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    drawCanvasPolygon(ctx, [t3, t2, b2, b3], BLOCK_LEFT, BLOCK_STROKE);
    drawCanvasPolygon(ctx, [t2, t1, b1, b2], BLOCK_RIGHT, BLOCK_STROKE);
    drawCanvasPolygon(ctx, [t0, t1, t2, t3], BLOCK_TOP, accent.primary, 1.8);

    drawNodeGlyph(ctx, node, topCenter, accent, cam, customPaths);

    ctx.fillStyle = TEXT_PRIMARY;
    ctx.font = `700 17px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(node.label, center.x, center.y + 42);
    if (node.sublabel) {
      ctx.fillStyle = TEXT_MUTED;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.fillText(node.sublabel, center.x, center.y + 64);
    }

    ctx.restore();
  }
}

function drawCallouts(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  byId: ReadonlyMap<string, ProjectedNode>,
  calloutTextWidths: ReadonlyMap<string, number>,
  timeSec: number,
): void {
  for (const callout of spec.callouts) {
    const target = byId.get(callout.targetNodeId);
    if (!target) continue;
    const reveal = computeStepReveal(timeSec, callout.step, spec.stepDurationSec);
    if (reveal <= 0.01) continue;
    const accent = ACCENT_PALETTE[callout.accent];
    const cx = target.topCenter.x;
    const cy = target.topCenter.y - 46;

    ctx.save();
    ctx.globalAlpha = reveal;
    ctx.font = `600 14px ${FONT_SANS}`;
    const tw = calloutTextWidths.get(callout.text) ?? ctx.measureText(callout.text).width + 24;
    ctx.beginPath();
    ctx.roundRect(cx - tw / 2, cy - 16, tw, 30, 8);
    ctx.fillStyle = CALLOUT_BG;
    ctx.fill();
    ctx.strokeStyle = accent.primary;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = accent.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(callout.text, cx, cy - 1);
    ctx.restore();
  }
}

export function drawIsometricDiagramFrame(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  timeSec: number,
  prepared?: PreparedIsometricDiagram,
): void {
  if (spec.story) {
    drawIsometricStoryFrame(ctx, spec, timeSec);
    return;
  }
  const prep = prepared ?? prepareIsometricDiagram(spec);
  const cam = computeCamera(timeSec);

  ctx.globalAlpha = 1;
  ctx.drawImage(prep.backdropCanvas, 0, 0);

  const headerReveal = easeOutCubic(timeSec / 0.45);
  if (headerReveal > 0.01) {
    ctx.save();
    ctx.globalAlpha = headerReveal;
    ctx.drawImage(prep.headerCanvas, 0, 0);
    ctx.restore();
  }

  const projected: ProjectedNode[] = prep.sortedNodes.map(({ node, index, depth }) => {
    const reveal = computeStepReveal(timeSec, node.step, spec.stepDurationSec);
    const popZ = node.z + (1 - easeOutBack(reveal)) * -0.45;
    const center = projectIsoPoint(node.x, node.y, popZ, cam);
    const topCenter = translatePoint(center, isoOffset(0, 0, BLOCK_HEIGHT * 0.5, cam));
    return { node, index, reveal, center, topCenter, depth };
  });

  const byId = new Map<string, ProjectedNode>(projected.map((p) => [p.node.id, p]));
  const zoomRatio = cam.zoom / prep.baseCamZoom;
  const scale = prep.baseFit.scale * zoomRatio;

  ctx.save();
  ctx.translate(
    spec.width * 0.5 + (prep.baseFit.offsetX - spec.width * 0.5) * zoomRatio,
    spec.height * 0.56 + (prep.baseFit.offsetY - spec.height * 0.56) * zoomRatio,
  );
  ctx.scale(scale, scale);

  drawFloorGrid(ctx, prep.bounds, cam);
  drawEdges(ctx, spec, byId, prep.edgeLabelWidths, timeSec);
  drawProjectedNodes(ctx, projected, cam, prep.customPaths);
  drawCallouts(ctx, spec, byId, prep.calloutTextWidths, timeSec);

  ctx.restore();
}

export function rasterizeIsometricDiagramCanvasPng(
  spec: IsometricDiagram,
  timeSec: number,
): Buffer {
  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext("2d");
  drawIsometricDiagramFrame(ctx, spec, timeSec);
  return canvas.toBuffer("image/png");
}
