import type { SKRSContext2D } from "@napi-rs/canvas";
import Yoga from "yoga-layout";
import type {
  IsometricAccent,
  IsometricConfidenceKeyframe,
  IsometricDiagram,
  IsometricEdge,
  IsometricEdgeKeyframe,
  IsometricHudChip,
  IsometricNode,
  IsometricNodeKeyframe,
} from "../../core/src/isometric-diagram-schema";
import { FONT_SANS } from "./isometric-diagram-svg";

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;

type RgbTuple = readonly [number, number, number];

const RGB_MAP: Readonly<Record<IsometricAccent | "gray", RgbTuple>> = {
  gray: [58, 63, 79],
  slate: [148, 163, 184],
  teal: [45, 212, 191],
  amber: [245, 158, 11],
  coral: [224, 92, 122],
  red: [224, 92, 122],
  blue: [79, 141, 249],
};

const GREEN_LED: RgbTuple = [52, 211, 153];

function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function mixRgb(c1: RgbTuple, c2: RgbTuple, t: number): string {
  const k = clamp(t);
  const r = Math.round(lerp(c1[0], c2[0], k));
  const g = Math.round(lerp(c1[1], c2[1], k));
  const b = Math.round(lerp(c1[2], c2[2], k));
  return `rgb(${r}, ${g}, ${b})`;
}

function rgbaRgb(c: RgbTuple, alpha: number): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${clamp(alpha)})`;
}

function iso(x: number, y: number, z: number, ox: number, oy: number): [number, number] {
  return [ox + (x - y) * COS30, oy + (x + y) * SIN30 - z];
}

function drawPoly(
  ctx: SKRSContext2D,
  pts: readonly [number, number][],
  fill: string,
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
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
}

function drawIsoBox(
  ctx: SKRSContext2D,
  ox: number,
  oy: number,
  x0: number,
  y0: number,
  z0: number,
  dx: number,
  dy: number,
  dz: number,
  topCol: string,
  leftCol: string,
  rightCol: string,
  strokeCol: string,
  lineWidth = 1,
): void {
  const x1 = x0 + dx;
  const y1 = y0 + dy;
  const z1 = z0 + dz;

  drawPoly(
    ctx,
    [iso(x0, y1, z1, ox, oy), iso(x1, y1, z1, ox, oy), iso(x1, y1, z0, ox, oy), iso(x0, y1, z0, ox, oy)],
    leftCol,
    strokeCol,
    lineWidth,
  );
  drawPoly(
    ctx,
    [iso(x1, y0, z1, ox, oy), iso(x1, y1, z1, ox, oy), iso(x1, y1, z0, ox, oy), iso(x1, y0, z0, ox, oy)],
    rightCol,
    strokeCol,
    lineWidth,
  );
  drawPoly(
    ctx,
    [iso(x0, y0, z1, ox, oy), iso(x1, y0, z1, ox, oy), iso(x1, y1, z1, ox, oy), iso(x0, y1, z1, ox, oy)],
    topCol,
    strokeCol,
    lineWidth,
  );
}

function drawIsoBotIcon(
  ctx: SKRSContext2D,
  ox: number,
  oy: number,
  zTop: number,
  strokeCol: string,
  fillCol: string,
): void {
  const head = [
    iso(-14, -10, zTop, ox, oy),
    iso(14, -10, zTop, ox, oy),
    iso(14, 12, zTop, ox, oy),
    iso(-14, 12, zTop, ox, oy),
  ];
  drawPoly(ctx, head, fillCol, strokeCol, 1.8);

  const ant0 = iso(0, -10, zTop, ox, oy);
  const ant1 = iso(0, -17, zTop, ox, oy);
  ctx.beginPath();
  ctx.moveTo(ant0[0], ant0[1]);
  ctx.lineTo(ant1[0], ant1[1]);
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(ant1[0], ant1[1], 2.5, 0, Math.PI * 2);
  ctx.fillStyle = strokeCol;
  ctx.fill();

  const e1 = iso(-6, -1, zTop, ox, oy);
  const e2 = iso(6, -1, zTop, ox, oy);
  ctx.fillStyle = strokeCol;
  ctx.beginPath();
  ctx.arc(e1[0], e1[1], 2.2, 0, Math.PI * 2);
  ctx.arc(e2[0], e2[1], 2.2, 0, Math.PI * 2);
  ctx.fill();

  const m1 = iso(-5, 6, zTop, ox, oy);
  const m2 = iso(5, 6, zTop, ox, oy);
  ctx.beginPath();
  ctx.moveTo(m1[0], m1[1]);
  ctx.lineTo(m2[0], m2[1]);
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

export function drawStoryServerStack(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  accent: IsometricAccent,
  active: number,
  scale = 1,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const isRed = accent === "red" || accent === "coral";
  const redAmount = isRed ? active : 0;
  const blueAmount = isRed ? 0 : active;
  const accentRgb = RGB_MAP[accent];

  let topC: RgbTuple = [34, 38, 50];
  let leftC: RgbTuple = [24, 27, 37];
  let rightC: RgbTuple = [17, 19, 27];
  let edgeC: RgbTuple = [52, 58, 76];

  if (redAmount > 0.01) {
    topC = [lerp(topC[0], 60, redAmount), lerp(topC[1], 26, redAmount), lerp(topC[2], 38, redAmount)];
    leftC = [lerp(leftC[0], 44, redAmount), lerp(leftC[1], 18, redAmount), lerp(leftC[2], 28, redAmount)];
    rightC = [lerp(rightC[0], 31, redAmount), lerp(rightC[1], 13, redAmount), lerp(rightC[2], 20, redAmount)];
    edgeC = [lerp(edgeC[0], accentRgb[0], redAmount), lerp(edgeC[1], accentRgb[1], redAmount), lerp(edgeC[2], accentRgb[2], redAmount)];
  } else if (blueAmount > 0.01) {
    topC = [lerp(topC[0], 28, blueAmount), lerp(topC[1], 43, blueAmount), lerp(topC[2], 74, blueAmount)];
    leftC = [lerp(leftC[0], 21, blueAmount), lerp(leftC[1], 33, blueAmount), lerp(leftC[2], 58, blueAmount)];
    rightC = [lerp(rightC[0], 15, blueAmount), lerp(rightC[1], 24, blueAmount), lerp(rightC[2], 43, blueAmount)];
    edgeC = [lerp(edgeC[0], accentRgb[0], blueAmount), lerp(edgeC[1], accentRgb[1], blueAmount), lerp(edgeC[2], accentRgb[2], blueAmount)];
  }

  const topCol = `rgb(${Math.round(topC[0])},${Math.round(topC[1])},${Math.round(topC[2])})`;
  const leftCol = `rgb(${Math.round(leftC[0])},${Math.round(leftC[1])},${Math.round(leftC[2])})`;
  const rightCol = `rgb(${Math.round(rightC[0])},${Math.round(rightC[1])},${Math.round(rightC[2])})`;
  const strokeCol = `rgb(${Math.round(edgeC[0])},${Math.round(edgeC[1])},${Math.round(edgeC[2])})`;

  if (active > 0.1) {
    ctx.shadowColor = rgbaRgb(accentRgb, 0.35 * active);
    ctx.shadowBlur = 16;
  }

  const w = 62;
  const d = 62;
  const bladeH = 14;
  const gap = 4;

  for (let i = 0; i < 3; i += 1) {
    const z0 = (i - 1) * (bladeH + gap) - 6;
    drawIsoBox(ctx, 0, 12, -w / 2, -d / 2, z0, w, d, bladeH, topCol, leftCol, rightCol, strokeCol, 1.15);

    ctx.save();
    ctx.shadowBlur = 0;
    const ledColor =
      redAmount > 0.3
        ? rgbaRgb(RGB_MAP.red, 0.95)
        : blueAmount > 0.3
          ? rgbaRgb(GREEN_LED, 0.95)
          : "rgba(82, 90, 112, 0.65)";

    for (let k = 0; k < 3; k += 1) {
      const lx = -w / 2 + 12 + k * 9;
      const lz = z0 + bladeH * 0.52;
      const [px, py] = iso(lx, d / 2, lz, 0, 12);
      ctx.beginPath();
      ctx.arc(px, py, 2.0, 0, Math.PI * 2);
      ctx.fillStyle = ledColor;
      ctx.fill();
    }

    const v1 = iso(w / 2, -d / 2 + 12, z0 + bladeH * 0.5, 0, 12);
    const v2 = iso(w / 2, d / 2 - 12, z0 + bladeH * 0.5, 0, 12);
    ctx.beginPath();
    ctx.moveTo(v1[0], v1[1]);
    ctx.lineTo(v2[0], v2[1]);
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  ctx.shadowBlur = 0;
  const topZ = 1 * (bladeH + gap) - 6 + bladeH;
  const iconCol =
    redAmount > 0.3
      ? mixRgb([180, 190, 210], RGB_MAP.red, redAmount)
      : mixRgb([165, 175, 196], [235, 243, 255], blueAmount);
  drawIsoBotIcon(ctx, 0, 12, topZ + 0.5, iconCol, "rgba(15, 18, 28, 0.55)");

  ctx.restore();
}

export function drawStoryDecisionModel(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  active: number,
  pulse: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  const w = 78;
  const d = 78;
  const h = 18;
  const glow = clamp(active * 0.5 + pulse * 0.8);

  const topCol = mixRgb([26, 30, 42], [33, 45, 72], glow);
  const leftCol = mixRgb([19, 22, 32], [24, 34, 56], glow);
  const rightCol = mixRgb([14, 16, 24], [18, 25, 42], glow);
  const strokeCol = mixRgb([48, 54, 72], RGB_MAP.blue, glow * 0.85);

  if (glow > 0.05) {
    ctx.shadowColor = rgbaRgb(RGB_MAP.blue, 0.45 * glow);
    ctx.shadowBlur = 20;
  }

  drawIsoBox(ctx, 0, 8, -w / 2, -d / 2, -6, w, d, h, topCol, leftCol, rightCol, strokeCol, 1.25);

  const zTop = -6 + h + 0.5;
  const rOuter = 32 + pulse * 3;
  const tips = [
    iso(0, -rOuter, zTop, 0, 8),
    iso(rOuter, 0, zTop, 0, 8),
    iso(0, rOuter, zTop, 0, 8),
    iso(-rOuter, 0, zTop, 0, 8),
  ] as const;
  const center = iso(0, 0, zTop, 0, 8);
  const grad = ctx.createRadialGradient(center[0], center[1], 2, center[0], center[1], 34);
  grad.addColorStop(0, "#93c5fd");
  grad.addColorStop(0.55, "#4f8df9");
  grad.addColorStop(1, "#3b5bdb");

  ctx.shadowColor = rgbaRgb([96, 165, 250], 0.55 + 0.35 * pulse);
  ctx.shadowBlur = 16 + 10 * pulse;

  ctx.beginPath();
  ctx.moveTo(tips[0][0], tips[0][1]);
  ctx.quadraticCurveTo(center[0], center[1], tips[1][0], tips[1][1]);
  ctx.quadraticCurveTo(center[0], center[1], tips[2][0], tips[2][1]);
  ctx.quadraticCurveTo(center[0], center[1], tips[3][0], tips[3][1]);
  ctx.quadraticCurveTo(center[0], center[1], tips[0][0], tips[0][1]);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.restore();
}

export function drawStoryCaller(ctx: SKRSContext2D, cx: number, cy: number, t: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.ellipse(0, 56, 36, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.fill();

  const torsoGrad = ctx.createLinearGradient(-26, -10, 28, 56);
  torsoGrad.addColorStop(0, "#f1f5f9");
  torsoGrad.addColorStop(0.45, "#cbd5e1");
  torsoGrad.addColorStop(1, "#475569");

  ctx.beginPath();
  ctx.moveTo(-26, 48);
  ctx.bezierCurveTo(-28, 12, -18, -4, 0, -4);
  ctx.bezierCurveTo(18, -4, 28, 12, 26, 48);
  ctx.bezierCurveTo(16, 56, -16, 56, -26, 48);
  ctx.closePath();
  ctx.fillStyle = torsoGrad;
  ctx.fill();

  const headGrad = ctx.createRadialGradient(-6, -34, 3, 0, -28, 22);
  headGrad.addColorStop(0, "#ffffff");
  headGrad.addColorStop(0.55, "#cbd5e1");
  headGrad.addColorStop(1, "#475569");

  ctx.beginPath();
  ctx.arc(0, -28, 20, 0, Math.PI * 2);
  ctx.fillStyle = headGrad;
  ctx.fill();

  ctx.save();
  ctx.translate(34, 2);
  ctx.fillStyle = "#0f172a";
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-16, -28, 32, 56, 7);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#141a29";
  ctx.beginPath();
  ctx.roundRect(-13, -24, 26, 48, 4);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, Math.PI * 2);
  ctx.fillStyle = "#22c55e";
  ctx.fill();

  ctx.save();
  ctx.rotate(-Math.PI / 4);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, 2, 5.2, Math.PI * 1.18, Math.PI * 1.82, false);
  ctx.stroke();
  ctx.restore();

  for (let w = 0; w < 2; w += 1) {
    const a = 0.35 + 0.5 * Math.sin((t * 3 - w * 0.9) % (Math.PI * 2)) * 0.5 + 0.25;
    ctx.beginPath();
    ctx.arc(14, -4, 14 + w * 9, -0.65, 0.65);
    ctx.strokeStyle = `rgba(34, 197, 94, ${clamp(a)})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  ctx.restore();
  ctx.restore();
}

export function drawStoryPaperStack(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  progress: number,
): void {
  if (progress <= 0.01) return;
  ctx.save();
  ctx.translate(cx, cy);

  const totalSheets = 13;
  const visibleSheets = Math.max(1, Math.round(progress * totalSheets));
  const w = 52;
  const d = 64;
  const h = 3.2;
  const stepZ = 4.2;

  for (let i = 0; i < visibleSheets; i += 1) {
    const sheetAlpha =
      i === visibleSheets - 1 ? clamp(progress * totalSheets - (visibleSheets - 1) + 0.35) : 1;
    ctx.save();
    ctx.globalAlpha = sheetAlpha;
    const z0 = -16 + i * stepZ;
    const isTop = i === visibleSheets - 1;
    drawIsoBox(
      ctx,
      0,
      10,
      -w / 2,
      -d / 2,
      z0,
      w,
      d,
      h,
      isTop ? "#e2e8f0" : "#cbd5e1",
      "#94a3b8",
      "#64748b",
      "rgba(15, 23, 42, 0.35)",
      0.8,
    );

    if (isTop && progress > 0.7) {
      const zText = z0 + h + 0.3;
      ctx.strokeStyle = "rgba(51, 65, 85, 0.55)";
      ctx.lineWidth = 1.4;
      for (let line = 0; line < 5; line += 1) {
        const yOff = -d / 2 + 12 + line * 9;
        const p1 = iso(-w / 2 + 9, yOff, zText, 0, 10);
        const p2 = iso(w / 2 - (line === 4 ? 22 : 9), yOff, zText, 0, 10);
        ctx.beginPath();
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  ctx.restore();
}

export function drawStoryDatabase(ctx: SKRSContext2D, cx: number, cy: number, active: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  const rx = 30;
  const ry = 13;
  const h = 42;

  const bodyGrad = ctx.createLinearGradient(-rx, 0, rx, 0);
  bodyGrad.addColorStop(0, mixRgb([22, 26, 36], [28, 42, 70], active));
  bodyGrad.addColorStop(0.4, mixRgb([32, 37, 50], [42, 62, 102], active));
  bodyGrad.addColorStop(1, mixRgb([14, 16, 23], [18, 26, 44], active));

  const strokeCol = mixRgb([55, 62, 82], RGB_MAP.blue, active);
  const topFill = mixRgb([36, 41, 56], [46, 68, 112], active);

  if (active > 0.1) {
    ctx.shadowColor = rgbaRgb(RGB_MAP.blue, 0.35 * active);
    ctx.shadowBlur = 14;
  }

  ctx.beginPath();
  ctx.moveTo(-rx, -h / 2);
  ctx.lineTo(-rx, h / 2);
  ctx.ellipse(0, h / 2, rx, ry, 0, Math.PI, 0, true);
  ctx.lineTo(rx, -h / 2);
  ctx.closePath();
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  for (const frac of [0.33, 0.66]) {
    const yy = -h / 2 + h * frac;
    ctx.beginPath();
    ctx.ellipse(0, yy, rx, ry, 0, 0, Math.PI, false);
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.0;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.ellipse(0, -h / 2, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = topFill;
  ctx.fill();
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.restore();
}

function evalNodeKeyframe(
  keyframes: readonly IsometricNodeKeyframe[] | undefined,
  defaultAccent: IsometricAccent,
  t: number,
): { accent: IsometricAccent; active: number; pulse: number; progress: number } {
  if (!keyframes || keyframes.length === 0) {
    return { accent: defaultAccent, active: 0.7, pulse: 0, progress: 1 };
  }
  const sorted = [...keyframes].sort((a, b) => a.atSec - b.atSec);
  let prev = sorted[0]!;
  let next = prev;
  for (const kf of sorted) {
    if (kf.atSec <= t) prev = kf;
    if (kf.atSec > t) {
      next = kf;
      break;
    }
  }
  const span = next.atSec - prev.atSec;
  const k = span > 0.001 ? easeInOutCubic((t - prev.atSec) / span) : 1;
  const accent = (k > 0.5 ? next.accent : prev.accent) ?? prev.accent ?? defaultAccent;
  const active = lerp(prev.active ?? 0, next.active ?? prev.active ?? 0, k);
  const pulse = lerp(prev.pulse ?? 0, next.pulse ?? prev.pulse ?? 0, k);
  const progress = lerp(prev.progress ?? 0, next.progress ?? prev.progress ?? 0, k);
  return { accent, active, pulse, progress };
}

function evalEdgeKeyframe(
  edge: IsometricEdge,
  t: number,
): { accent: IsometricAccent; active: number; dashed: boolean } {
  const kfs: readonly IsometricEdgeKeyframe[] | undefined = edge.keyframes;
  if (!kfs || kfs.length === 0) {
    return { accent: edge.accent, active: 0.85, dashed: edge.dashed };
  }
  const sorted = [...kfs].sort((a, b) => a.atSec - b.atSec);
  let prev = sorted[0]!;
  let next = prev;
  for (const kf of sorted) {
    if (kf.atSec <= t) prev = kf;
    if (kf.atSec > t) {
      next = kf;
      break;
    }
  }
  const span = next.atSec - prev.atSec;
  const k = span > 0.001 ? easeInOutCubic((t - prev.atSec) / span) : 1;
  const accent = (k > 0.5 ? next.accent : prev.accent) ?? prev.accent ?? edge.accent;
  const active = lerp(prev.active ?? 0, next.active ?? prev.active ?? 0, k);
  const dashed = next.dashed ?? prev.dashed ?? edge.dashed;
  return { accent, active, dashed };
}

function evalConfidenceValue(
  keyframes: readonly IsometricConfidenceKeyframe[],
  t: number,
): number {
  const sorted = [...keyframes].sort((a, b) => a.atSec - b.atSec);
  let prev = sorted[0]!;
  let next = prev;
  for (const kf of sorted) {
    if (kf.atSec <= t) prev = kf;
    if (kf.atSec > t) {
      next = kf;
      break;
    }
  }
  const span = next.atSec - prev.atSec;
  if (span <= 0.001) return prev.value;
  return lerp(prev.value, next.value, easeOutCubic((t - prev.atSec) / span));
}

function drawCubicEdge(
  ctx: SKRSContext2D,
  p0: readonly [number, number],
  c1: readonly [number, number],
  c2: readonly [number, number],
  p1: readonly [number, number],
  color: string,
  alpha: number,
  dashed: boolean,
  dashOffset: number,
  lineWidth: number,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  if (dashed) {
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = dashOffset;
  }
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]);
  ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1]);
  ctx.stroke();
  ctx.restore();
}

function evalCubic(
  p0: readonly [number, number],
  c1: readonly [number, number],
  c2: readonly [number, number],
  p1: readonly [number, number],
  u: number,
): [number, number] {
  const mu = 1 - u;
  return [
    mu * mu * mu * p0[0] + 3 * mu * mu * u * c1[0] + 3 * mu * u * u * c2[0] + u * u * u * p1[0],
    mu * mu * mu * p0[1] + 3 * mu * mu * u * c1[1] + 3 * mu * u * u * c2[1] + u * u * u * p1[1],
  ];
}

function drawChatBubbleYoga(
  ctx: SKRSContext2D,
  anchorX: number,
  anchorY: number,
  text: string,
  icon: "dots" | "user" | "bot",
): void {
  ctx.save();
  ctx.font = `500 13px ${FONT_SANS}`;
  const textW = text ? ctx.measureText(text).width : 24;
  const targetW = Math.max(84, Math.ceil(textW + 52));
  const targetH = 34;

  const root = Yoga.Node.create();
  try {
    root.setWidth(targetW);
    root.setHeight(targetH);
    root.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    root.setAlignItems(Yoga.ALIGN_CENTER);
    root.setPadding(Yoga.EDGE_HORIZONTAL, 12);

    const iconNode = Yoga.Node.create();
    iconNode.setWidth(14);
    iconNode.setHeight(14);
    root.insertChild(iconNode, 0);

    const textNode = Yoga.Node.create();
    textNode.setMargin(Yoga.EDGE_LEFT, 8);
    textNode.setFlexGrow(1);
    textNode.setHeight(18);
    root.insertChild(textNode, 1);

    root.calculateLayout(targetW, targetH, Yoga.DIRECTION_LTR);
    const il = iconNode.getComputedLayout();
    const tl = textNode.getComputedLayout();

    const bx = anchorX - targetW / 2;
    const by = anchorY - targetH / 2;
    const active = text !== "..." && text.length > 0;

    ctx.fillStyle = active ? "rgba(22, 26, 38, 0.95)" : "rgba(18, 21, 30, 0.9)";
    ctx.strokeStyle = active ? "rgba(79, 141, 249, 0.45)" : "rgba(58, 63, 79, 0.75)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, targetW, targetH, 8);
    ctx.fill();
    ctx.stroke();

    const ix = bx + il.left + il.width / 2;
    const iy = by + il.top + il.height / 2;
    ctx.strokeStyle = active ? "#93c5fd" : "#8b95ab";
    ctx.fillStyle = active ? "#93c5fd" : "#8b95ab";
    ctx.lineWidth = 1.4;

    if (icon === "user") {
      ctx.beginPath();
      ctx.arc(ix, iy - 3, 2.8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ix, iy + 5, 4.8, Math.PI, 0, false);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.roundRect(ix - 5, iy - 4, 10, 8, 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ix - 2, iy, 1, 0, Math.PI * 2);
      ctx.arc(ix + 2, iy, 1, 0, Math.PI * 2);
      ctx.fill();
    }

    if (text) {
      ctx.fillStyle = text === "..." ? "#8b95ab" : "#e2e8f0";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(text, bx + tl.left, by + targetH / 2 + 0.5);
    }
  } finally {
    root.freeRecursive();
  }
  ctx.restore();
}

function drawHudChipYoga(
  ctx: SKRSContext2D,
  chip: IsometricHudChip,
  active: number,
): { x: number; y: number; w: number; h: number } {
  ctx.save();
  ctx.font = chip.icon === "code" ? `500 12.5px monospace` : `500 12.5px ${FONT_SANS}`;
  const textW = ctx.measureText(chip.label).width;
  const w = Math.max(114, Math.ceil(textW + 48));
  const h = 34;

  const root = Yoga.Node.create();
  try {
    root.setWidth(w);
    root.setHeight(h);
    root.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    root.setAlignItems(Yoga.ALIGN_CENTER);
    root.setPadding(Yoga.EDGE_HORIZONTAL, 12);

    const iconNode = Yoga.Node.create();
    iconNode.setWidth(14);
    iconNode.setHeight(14);
    root.insertChild(iconNode, 0);

    const labelNode = Yoga.Node.create();
    labelNode.setMargin(Yoga.EDGE_LEFT, 8);
    labelNode.setFlexGrow(1);
    labelNode.setHeight(18);
    root.insertChild(labelNode, 1);

    root.calculateLayout(w, h, Yoga.DIRECTION_LTR);
    const il = iconNode.getComputedLayout();
    const ll = labelNode.getComputedLayout();

    const bg = mixRgb([18, 20, 28], [22, 34, 60], active);
    const border = mixRgb([48, 54, 72], RGB_MAP.blue, active);
    const fg = mixRgb([156, 163, 175], [224, 236, 255], active);

    if (active > 0.1) {
      ctx.shadowColor = rgbaRgb(RGB_MAP.blue, 0.3 * active);
      ctx.shadowBlur = 12;
    }

    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(chip.x, chip.y, w, h, 8);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    const ix = chip.x + il.left + il.width / 2;
    const iy = chip.y + il.top + il.height / 2;
    ctx.strokeStyle = fg;
    ctx.fillStyle = fg;
    ctx.lineWidth = 1.4;

    if (chip.icon === "doc") {
      ctx.beginPath();
      ctx.roundRect(ix - 5, iy - 6, 10, 12, 1.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ix - 2.5, iy - 2);
      ctx.lineTo(ix + 2.5, iy - 2);
      ctx.moveTo(ix - 2.5, iy + 1.5);
      ctx.lineTo(ix + 2.5, iy + 1.5);
      ctx.stroke();
    } else if (chip.icon === "code") {
      ctx.font = `600 11px ${FONT_SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("<>", ix, iy + 0.5);
    } else {
      ctx.beginPath();
      ctx.roundRect(ix - 4.5, iy - 1, 9, 7, 1.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ix, iy - 2, 3, Math.PI, 0, false);
      ctx.stroke();
    }

    ctx.font = chip.icon === "code" ? `500 12.5px monospace` : `500 12.5px ${FONT_SANS}`;
    ctx.fillStyle = fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(chip.label, chip.x + ll.left, chip.y + h / 2 + 0.5);

    return { x: chip.x, y: chip.y, w, h };
  } finally {
    root.freeRecursive();
  }
  ctx.restore();
}

function drawConfidenceCardYoga(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  t: number,
): void {
  const meter = spec.story?.confidenceMeter;
  if (!meter) return;

  const value = evalConfidenceValue(meter.keyframes, t);
  const reached = value >= meter.thresholdPct ? 1 : 0;
  const cardX = meter.x ?? spec.width * 0.45;
  const cardY = meter.y ?? spec.height - meter.height - 22;

  const root = Yoga.Node.create();
  try {
    root.setWidth(meter.width);
    root.setHeight(meter.height);
    root.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
    root.setPadding(Yoga.EDGE_HORIZONTAL, 20);
    root.setPadding(Yoga.EDGE_VERTICAL, 16);

    const topRow = Yoga.Node.create();
    topRow.setWidthPercent(100);
    topRow.setHeight(54);
    topRow.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    topRow.setJustifyContent(Yoga.JUSTIFY_SPACE_BETWEEN);
    topRow.setAlignItems(Yoga.ALIGN_FLEX_START);
    root.insertChild(topRow, 0);

    const pctBox = Yoga.Node.create();
    pctBox.setWidth(130);
    pctBox.setHeight(52);
    topRow.insertChild(pctBox, 0);

    const pillBox = Yoga.Node.create();
    pillBox.setWidth(reached > 0.5 ? 114 : 106);
    pillBox.setHeight(32);
    topRow.insertChild(pillBox, 1);

    const spacer = Yoga.Node.create();
    spacer.setFlexGrow(1);
    root.insertChild(spacer, 1);

    const labelsRow = Yoga.Node.create();
    labelsRow.setWidthPercent(100);
    labelsRow.setHeight(22);
    labelsRow.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    labelsRow.setJustifyContent(Yoga.JUSTIFY_SPACE_BETWEEN);
    labelsRow.setAlignItems(Yoga.ALIGN_CENTER);
    root.insertChild(labelsRow, 2);

    const trackBox = Yoga.Node.create();
    trackBox.setWidthPercent(100);
    trackBox.setHeight(24);
    trackBox.setMargin(Yoga.EDGE_TOP, 8);
    root.insertChild(trackBox, 3);

    root.calculateLayout(meter.width, meter.height, Yoga.DIRECTION_LTR);

    const trL = topRow.getComputedLayout();
    const pctL = pctBox.getComputedLayout();
    const pillL = pillBox.getComputedLayout();
    const lblL = labelsRow.getComputedLayout();
    const trkL = trackBox.getComputedLayout();

    ctx.save();
    const grad = ctx.createLinearGradient(cardX, cardY, cardX, cardY + meter.height);
    grad.addColorStop(0, "rgba(26, 29, 40, 0.92)");
    grad.addColorStop(1, "rgba(18, 20, 29, 0.95)");

    ctx.fillStyle = grad;
    ctx.strokeStyle = reached > 0.5 ? "rgba(59, 130, 246, 0.4)" : "rgba(54, 60, 78, 0.7)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, meter.width, meter.height, 14);
    ctx.fill();
    ctx.stroke();

    ctx.font = `500 44px ${FONT_SANS}`;
    ctx.fillStyle = "#f1f5f9";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(
      `${Math.round(value)}%`,
      cardX + trL.left + pctL.left,
      cardY + trL.top + pctL.top + pctL.height / 2,
    );

    const px = cardX + trL.left + pillL.left;
    const py = cardY + trL.top + pillL.top;
    ctx.fillStyle = mixRgb([30, 34, 46], [59, 130, 246], reached);
    ctx.strokeStyle = mixRgb([55, 62, 82], [96, 165, 250], reached);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(px, py, pillL.width, pillL.height, 8);
    ctx.fill();
    ctx.stroke();

    const pix = px + 15;
    const piy = py + pillL.height / 2;
    ctx.strokeStyle = reached > 0.5 ? "#ffffff" : "#94a3b8";
    ctx.lineWidth = 1.5;
    if (reached > 0.5) {
      ctx.beginPath();
      ctx.moveTo(pix - 4, piy);
      ctx.lineTo(pix - 1, piy + 3);
      ctx.lineTo(pix + 4.5, piy - 3.5);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(pix, piy, 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.font = `500 12.5px ${FONT_SANS}`;
    ctx.fillStyle = reached > 0.5 ? "#ffffff" : "#cbd5e1";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(meter.targetLabel, px + 28, piy + 0.5);

    ctx.font = `500 12.5px ${FONT_SANS}`;
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "left";
    ctx.fillText(meter.label, cardX + lblL.left, cardY + lblL.top + lblL.height / 2);
    ctx.textAlign = "right";
    ctx.fillText(
      `${meter.thresholdPct}%`,
      cardX + lblL.left + lblL.width,
      cardY + lblL.top + lblL.height / 2,
    );

    const tx = cardX + trkL.left;
    const ty = cardY + trkL.top;
    ctx.fillStyle = "rgba(20, 23, 33, 0.9)";
    ctx.strokeStyle = "rgba(65, 72, 92, 0.8)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(tx, ty, trkL.width, trkL.height, 6);
    ctx.fill();
    ctx.stroke();

    const fillFrac = clamp(value / 100);
    if (fillFrac > 0.005) {
      const fillW = Math.max(8, trkL.width * fillFrac);
      ctx.fillStyle = mixRgb([110, 118, 138], [59, 130, 246], reached);
      ctx.beginPath();
      ctx.roundRect(tx + 2, ty + 2, Math.min(fillW, trkL.width - 4), trkL.height - 4, 4);
      ctx.fill();
    }

    const threshX = tx + trkL.width * (meter.thresholdPct / 100);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.75)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(threshX, ty - 3);
    ctx.lineTo(threshX, ty + trkL.height + 3);
    ctx.stroke();

    ctx.restore();
  } finally {
    root.freeRecursive();
  }
}

function drawNodeByKind(
  ctx: SKRSContext2D,
  node: IsometricNode,
  cx: number,
  cy: number,
  t: number,
): void {
  const kf = evalNodeKeyframe(node.keyframes, node.accent, t);
  const scale = node.scale ?? 1;

  switch (node.kind) {
    case "caller":
      drawStoryCaller(ctx, cx, cy, t);
      break;
    case "decision-model":
      drawStoryDecisionModel(ctx, cx, cy, kf.active, kf.pulse);
      break;
    case "paper-stack":
      drawStoryPaperStack(ctx, cx, cy, kf.progress);
      break;
    case "database":
      drawStoryDatabase(ctx, cx, cy, kf.active);
      break;
    default:
      drawStoryServerStack(ctx, cx, cy, kf.accent, kf.active, scale);
      break;
  }

  if (node.kind !== "paper-stack" && node.kind !== "database") {
    ctx.save();
    ctx.font = `500 12.5px ${FONT_SANS}`;
    ctx.fillStyle = kf.active > 0.6 && kf.accent === "blue" ? "#ffffff" : "#cbd5e1";
    ctx.textBaseline = "middle";
    if (node.labelPosition === "left") {
      ctx.textAlign = "right";
      ctx.fillText(node.label, cx - 54, cy + 4);
    } else {
      ctx.textAlign = "center";
      ctx.fillText(node.label, cx, cy + (node.kind === "caller" ? 76 : 64));
    }
    ctx.restore();
  }
}

export function drawIsometricStoryFrame(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  timeSec: number,
): void {
  const { width: w, height: h } = spec;

  ctx.fillStyle = "#0e0e16";
  ctx.fillRect(0, 0, w, h);

  const bgGlow = ctx.createRadialGradient(w * 0.45, h * 0.45, 40, w * 0.45, h * 0.45, 580);
  bgGlow.addColorStop(0, "rgba(30, 36, 56, 0.16)");
  bgGlow.addColorStop(1, "rgba(14, 14, 22, 0)");
  ctx.fillStyle = bgGlow;
  ctx.fillRect(0, 0, w, h);

  const nodePos = new Map<string, [number, number]>();
  for (const node of spec.nodes) {
    nodePos.set(node.id, [node.x, node.y]);
  }

  const dashFlow = -timeSec * 28;

  for (const edge of spec.edges) {
    const p0 = nodePos.get(edge.from);
    const p1 = nodePos.get(edge.to);
    if (!p0 || !p1) continue;
    const kf = evalEdgeKeyframe(edge, timeSec);
    const color = mixRgb(RGB_MAP.gray, RGB_MAP[kf.accent], kf.active);
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const c1: [number, number] = [p0[0] + dx * 0.42, p0[1] + dy * 0.08];
    const c2: [number, number] = [p0[0] + dx * 0.58, p1[1] - dy * 0.08];
    drawCubicEdge(
      ctx,
      p0,
      c1,
      c2,
      p1,
      color,
      0.55 + 0.4 * kf.active,
      kf.dashed,
      kf.active > 0.05 ? dashFlow : 0,
      kf.active > 0.2 ? 2.0 : 1.3,
    );
  }

  const story = spec.story;
  if (story) {
    for (const chip of story.hudChips) {
      const active =
        chip.activeAtSec !== undefined ? clamp((timeSec - chip.activeAtSec) / 0.8) : 0;
      const box = drawHudChipYoga(ctx, chip, active);
      if (chip.connectFrom) {
        const src = nodePos.get(chip.connectFrom);
        if (src) {
          const p0: [number, number] = [src[0] + 40, src[1]];
          const p1: [number, number] = [box.x - 4, box.y + box.h / 2];
          drawCubicEdge(
            ctx,
            p0,
            [p0[0] + 45, p0[1] - 12],
            [p1[0] - 40, p1[1]],
            p1,
            mixRgb(RGB_MAP.gray, RGB_MAP.blue, active),
            0.65 + 0.35 * active,
            true,
            active > 0.05 ? dashFlow : 0,
            active > 0.2 ? 1.8 : 1.2,
          );
        }
      }
    }
  }

  for (const node of spec.nodes) {
    const pos = nodePos.get(node.id);
    if (pos) drawNodeByKind(ctx, node, pos[0], pos[1], timeSec);
  }

  if (story) {
    for (const badge of story.travelingBadges) {
      if (timeSec < badge.startSec) continue;
      const p0 = nodePos.get(badge.from);
      const p1 = nodePos.get(badge.to);
      if (!p0 || !p1) continue;
      const span = Math.max(0.1, badge.endSec - badge.startSec);
      const u = easeInOutCubic((timeSec - badge.startSec) / span);
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const [bx, by] = evalCubic(
        p0,
        [p0[0] + dx * 0.42, p0[1] + dy * 0.08],
        [p0[0] + dx * 0.58, p1[1] - dy * 0.08],
        p1,
        u,
      );
      ctx.save();
      ctx.translate(bx, by);
      ctx.shadowColor = "rgba(59, 130, 246, 0.7)";
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = "#3b82f6";
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.save();
      ctx.rotate(-Math.PI / 4);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, 2.2, 6, Math.PI * 1.18, Math.PI * 1.82, false);
      ctx.stroke();
      ctx.restore();
      ctx.restore();
    }

    for (const bubble of story.chatBubbles) {
      const pos = nodePos.get(bubble.targetNodeId);
      if (!pos) continue;
      let activeTurn = bubble.turns[0];
      for (const turn of bubble.turns) {
        if (turn.atSec <= timeSec && (turn.untilSec === undefined || timeSec < turn.untilSec)) {
          activeTurn = turn;
        }
      }
      if (!activeTurn) continue;
      drawChatBubbleYoga(
        ctx,
        pos[0] + bubble.offsetX,
        pos[1] + bubble.offsetY,
        activeTurn.text,
        activeTurn.icon,
      );
    }

    drawConfidenceCardYoga(ctx, spec, timeSec);
  }
}
