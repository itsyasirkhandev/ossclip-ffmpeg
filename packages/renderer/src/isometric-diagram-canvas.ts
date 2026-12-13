import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type {
  IsometricDiagram,
  IsometricNode,
} from "../../core/src/isometric-diagram-schema";
import {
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

interface GridBounds {
  readonly minGx: number;
  readonly maxGx: number;
  readonly minGy: number;
  readonly maxGy: number;
}

function drawBackgroundAndHeader(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  timeSec: number,
): void {
  const { width: w, height: h } = spec;
  ctx.globalAlpha = 1;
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

  const headerReveal = easeOutCubic(timeSec / 0.45);
  ctx.save();
  ctx.globalAlpha = headerReveal;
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
  ctx.restore();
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

function computeFitTransform(
  projected: readonly ProjectedNode[],
  width: number,
  height: number,
  camZoom: number,
): { offsetX: number; offsetY: number; scale: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of projected) {
    minX = Math.min(minX, p.center.x - 95);
    maxX = Math.max(maxX, p.center.x + 95);
    minY = Math.min(minY, p.topCenter.y - 75);
    maxY = Math.max(maxY, p.center.y + 85);
  }

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const availW = Math.max(240, width - 140);
  const availH = Math.max(180, height - 190);
  const fitScale = Math.min(1, availW / spanX, availH / spanY) * camZoom;

  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  return {
    offsetX: width * 0.5 - midX * fitScale,
    offsetY: height * 0.56 - midY * fitScale,
    scale: fitScale,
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
      const tw = ctx.measureText(edge.label).width + 16;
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

    drawNodeGlyph(ctx, node, topCenter, accent, cam);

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
    const tw = ctx.measureText(callout.text).width + 24;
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
): void {
  const cam = computeCamera(timeSec);
  drawBackgroundAndHeader(ctx, spec, timeSec);

  const bounds = computeGridBounds(spec.nodes);
  const projected: ProjectedNode[] = spec.nodes.map((node, index) => {
    const reveal = computeStepReveal(timeSec, node.step, spec.stepDurationSec);
    const popZ = node.z + (1 - easeOutBack(reveal)) * -0.45;
    const center = projectIsoPoint(node.x, node.y, popZ, cam);
    const topCenter = translatePoint(center, isoOffset(0, 0, BLOCK_HEIGHT * 0.5, cam));
    return {
      node,
      index,
      reveal,
      center,
      topCenter,
      depth: node.x + node.y - node.z * 0.25,
    };
  });

  const byId = new Map<string, ProjectedNode>(projected.map((p) => [p.node.id, p]));
  const sorted = [...projected].sort((a, b) => a.depth - b.depth || a.index - b.index);
  const fit = computeFitTransform(projected, spec.width, spec.height, cam.zoom);

  ctx.save();
  ctx.translate(fit.offsetX, fit.offsetY);
  ctx.scale(fit.scale, fit.scale);

  drawFloorGrid(ctx, bounds, cam);
  drawEdges(ctx, spec, byId, timeSec);
  drawProjectedNodes(ctx, sorted, cam);
  drawCallouts(ctx, spec, byId, timeSec);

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
