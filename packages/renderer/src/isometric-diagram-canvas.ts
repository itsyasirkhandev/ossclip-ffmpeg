import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type {
  IsometricDiagram,
  IsometricNode,
} from "../../core/src/isometric-diagram-schema";
import {
  ACCENT_PALETTE,
  type IsoCamera,
  isoOffset,
  type Point2D,
  translatePoint,
} from "./isometric-diagram-glyphs";

const ISO_GRID_STEP = 165;
const BLOCK_HALF_W = 54;
const BLOCK_HALF_D = 54;
const BLOCK_HEIGHT = 28;
const ELEVATION_UNIT = 72;

const CANVAS_BG = "#0b0f12";
const FRAME_STROKE = "#161d22";
const BLOCK_TOP = "#1c242c";
const BLOCK_LEFT = "#141b21";
const BLOCK_RIGHT = "#0e1318";
const BLOCK_STROKE = "#27333e";
const TEXT_PRIMARY = "#f8fafc";
const TEXT_MUTED = "#94a3b8";
const CALLOUT_BG = "#11181f";
const FONT_SANS = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";

interface ProjectedNode {
  readonly node: IsometricNode;
  readonly index: number;
  readonly reveal: number;
  readonly center: Point2D;
  readonly topCenter: Point2D;
  readonly depth: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeOutCubic(t: number): number {
  const clamped = clamp(t, 0, 1);
  return 1 - (1 - clamped) ** 3;
}

function easeOutBack(t: number): number {
  const c = clamp(t, 0, 1);
  const s = 1.35;
  return 1 + (s + 1) * (c - 1) ** 3 + s * (c - 1) ** 2;
}

function computeCamera(timeSec: number): IsoCamera {
  const yaw = Math.PI / 4 + Math.sin(timeSec * 0.35) * 0.025;
  const pitch = 0.5236 + Math.cos(timeSec * 0.3) * 0.01;
  const zoom = 1 + 0.015 * easeOutCubic(timeSec / 2.2);
  return {
    cosYaw: Math.cos(yaw),
    sinYaw: Math.sin(yaw),
    sinPitch: Math.sin(pitch),
    cosPitch: Math.cos(pitch),
    zoom,
  };
}

function computeStepReveal(timeSec: number, step: number, stepDurationSec: number): number {
  if (step <= 0) return 1;
  const startSec = step * stepDurationSec;
  if (timeSec <= startSec) return 0;
  const enterSec = Math.min(0.45, stepDurationSec * 0.65);
  return easeOutCubic((timeSec - startSec) / enterSec);
}

function projectIsoPoint(x: number, y: number, z: number, cam: IsoCamera): Point2D {
  const rx = x * cam.cosYaw - y * cam.sinYaw;
  const ry = x * cam.sinYaw + y * cam.cosYaw;
  return {
    x: rx * ISO_GRID_STEP,
    y: ry * cam.sinPitch * ISO_GRID_STEP - z * ELEVATION_UNIT * cam.cosPitch,
  };
}

function evalQuadBezier(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

function drawPolygon(
  ctx: SKRSContext2D,
  pts: readonly Point2D[],
  fill: string,
  stroke: string,
  lineWidth = 1.2,
): void {
  const first = pts[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < pts.length; i += 1) {
    const pt = pts[i];
    if (pt) ctx.lineTo(pt.x, pt.y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = "round";
  ctx.stroke();
}

export function drawIsometricDiagramFrame(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  timeSec: number,
): void {
  const { width: w, height: h } = spec;
  const cam = computeCamera(timeSec);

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

  let minGx = Infinity;
  let maxGx = -Infinity;
  let minGy = Infinity;
  let maxGy = -Infinity;
  for (const node of spec.nodes) {
    minGx = Math.min(minGx, node.x);
    maxGx = Math.max(maxGx, node.x);
    minGy = Math.min(minGy, node.y);
    maxGy = Math.max(maxGy, node.y);
  }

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

  ctx.save();
  ctx.translate(w * 0.5, h * 0.57);
  ctx.scale(cam.zoom, cam.zoom);

  // Floor grid
  ctx.save();
  ctx.strokeStyle = "#1b2630";
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  const zFloor = -0.22;
  ctx.beginPath();
  for (let gx = Math.floor(minGx) - 1; gx <= Math.ceil(maxGx) + 1; gx += 1) {
    const a = projectIsoPoint(gx, minGy - 1, zFloor, cam);
    const b = projectIsoPoint(gx, maxGy + 1, zFloor, cam);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  for (let gy = Math.floor(minGy) - 1; gy <= Math.ceil(maxGy) + 1; gy += 1) {
    const a = projectIsoPoint(minGx - 1, gy, zFloor, cam);
    const b = projectIsoPoint(maxGx + 1, gy, zFloor, cam);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.restore();

  // Edges + animated pulse dots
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

  // Depth-sorted 3D prisms + badges + labels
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

    drawPolygon(ctx, [t3, t2, b2, b3], BLOCK_LEFT, BLOCK_STROKE);
    drawPolygon(ctx, [t2, t1, b1, b2], BLOCK_RIGHT, BLOCK_STROKE);
    drawPolygon(ctx, [t0, t1, t2, t3], BLOCK_TOP, accent.primary, 1.8);

    ctx.fillStyle = accent.soft;
    ctx.strokeStyle = accent.glow;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(topCenter.x, topCenter.y, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent.glow;
    ctx.font = `700 13px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.kind.slice(0, 2).toUpperCase(), topCenter.x, topCenter.y);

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

  // Callouts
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
