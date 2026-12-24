import type { SKRSContext2D } from "@napi-rs/canvas";
import type { IsometricAccent } from "../../core/src/isometric-diagram-schema";
import { drawPolygonPath } from "./yoga-canvas-primitives";

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;

export type RgbTuple = readonly [number, number, number];

const GRAY_RGB: RgbTuple = [58, 63, 79];

const RGB_MAP: Readonly<Record<IsometricAccent | "gray", RgbTuple>> = {
  gray: GRAY_RGB,
  slate: [148, 163, 184],
  teal: [45, 212, 191],
  amber: [245, 158, 11],
  coral: [224, 92, 122],
  red: [224, 92, 122],
  blue: [79, 141, 249],
};

export function getAccentRgb(accent: IsometricAccent | "gray"): RgbTuple {
  return RGB_MAP[accent] ?? GRAY_RGB;
}

const GREEN_LED: RgbTuple = [52, 211, 153];

export function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerpRgbTuple(base: RgbTuple, target: RgbTuple, amount: number): RgbTuple {
  return [
    lerp(base[0], target[0], amount),
    lerp(base[1], target[1], amount),
    lerp(base[2], target[2], amount),
  ];
}

function tupleToRgb(c: RgbTuple): string {
  return `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;
}

export function mixRgb(c1: RgbTuple, c2: RgbTuple, t: number): string {
  return tupleToRgb(lerpRgbTuple(c1, c2, clamp(t)));
}

export function rgbaRgb(c: RgbTuple, alpha: number): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${clamp(alpha)})`;
}

function iso(x: number, y: number, z: number, ox: number, oy: number): [number, number] {
  return [ox + (x - y) * COS30, oy + (x + y) * SIN30 - z];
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
  const faces: readonly {
    readonly pts: readonly (readonly [number, number, number])[];
    readonly fill: string;
  }[] = [
    {
      pts: [
        [x0, y1, z1],
        [x1, y1, z1],
        [x1, y1, z0],
        [x0, y1, z0],
      ],
      fill: leftCol,
    },
    {
      pts: [
        [x1, y0, z1],
        [x1, y1, z1],
        [x1, y1, z0],
        [x1, y0, z0],
      ],
      fill: rightCol,
    },
    {
      pts: [
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      fill: topCol,
    },
  ];
  for (const face of faces) {
    drawPolygonPath(
      ctx,
      face.pts.map(([x, y, z]) => iso(x, y, z, ox, oy)),
      face.fill,
      strokeCol,
      lineWidth,
    );
  }
}

export function drawPhoneHandsetArc(ctx: SKRSContext2D, offsetY: number, radius: number): void {
  ctx.save();
  ctx.rotate(-Math.PI / 4);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, offsetY, radius, Math.PI * 1.18, Math.PI * 1.82, false);
  ctx.stroke();
  ctx.restore();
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
  drawPolygonPath(ctx, head, fillCol, strokeCol, 1.8);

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

interface ServerPalette {
  topCol: string;
  leftCol: string;
  rightCol: string;
  strokeCol: string;
  ledColor: string;
  iconCol: string;
}

function resolveLedColor(isRed: boolean, active: number): string {
  if (active <= 0.3) return "rgba(82, 90, 112, 0.65)";
  return isRed ? rgbaRgb(getAccentRgb("red"), 0.95) : rgbaRgb(GREEN_LED, 0.95);
}

function resolveIconColor(isRed: boolean, active: number): string {
  if (isRed && active > 0.3) return mixRgb([180, 190, 210], getAccentRgb("red"), active);
  return mixRgb([165, 175, 196], [235, 243, 255], isRed ? 0 : active);
}

function resolveServerPalette(accent: IsometricAccent, active: number): ServerPalette {
  const isRed = accent === "red" || accent === "coral";
  const amount = active > 0.01 ? active : 0;
  const targets: readonly [RgbTuple, RgbTuple, RgbTuple] = isRed
    ? [
        [60, 26, 38],
        [44, 18, 28],
        [31, 13, 20],
      ]
    : [
        [28, 43, 74],
        [21, 33, 58],
        [15, 24, 43],
      ];

  return {
    topCol: mixRgb([34, 38, 50], targets[0], amount),
    leftCol: mixRgb([24, 27, 37], targets[1], amount),
    rightCol: mixRgb([17, 19, 27], targets[2], amount),
    strokeCol: mixRgb([52, 58, 76], getAccentRgb(accent), amount),
    ledColor: resolveLedColor(isRed, active),
    iconCol: resolveIconColor(isRed, active),
  };
}

function drawServerBlade(
  ctx: SKRSContext2D,
  w: number,
  d: number,
  bladeH: number,
  z0: number,
  palette: ServerPalette,
): void {
  drawIsoBox(
    ctx,
    0,
    12,
    -w / 2,
    -d / 2,
    z0,
    w,
    d,
    bladeH,
    palette.topCol,
    palette.leftCol,
    palette.rightCol,
    palette.strokeCol,
    1.15,
  );

  ctx.save();
  ctx.shadowBlur = 0;
  for (let k = 0; k < 3; k += 1) {
    const [px, py] = iso(-w / 2 + 12 + k * 9, d / 2, z0 + bladeH * 0.52, 0, 12);
    ctx.beginPath();
    ctx.arc(px, py, 2.0, 0, Math.PI * 2);
    ctx.fillStyle = palette.ledColor;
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

  const palette = resolveServerPalette(accent, active);
  if (active > 0.1) {
    ctx.shadowColor = rgbaRgb(getAccentRgb(accent), 0.35 * active);
    ctx.shadowBlur = 16;
  }

  const bladeH = 14;
  const gap = 4;
  for (let i = 0; i < 3; i += 1) {
    const z0 = (i - 1) * (bladeH + gap) - 6;
    drawServerBlade(ctx, 62, 62, bladeH, z0, palette);
  }

  ctx.shadowBlur = 0;
  const topZ = bladeH + gap - 6 + bladeH;
  drawIsoBotIcon(ctx, 0, 12, topZ + 0.5, palette.iconCol, "rgba(15, 18, 28, 0.55)");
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

  if (glow > 0.05) {
    ctx.shadowColor = rgbaRgb(getAccentRgb("blue"), 0.45 * glow);
    ctx.shadowBlur = 20;
  }

  drawIsoBox(
    ctx,
    0,
    8,
    -w / 2,
    -d / 2,
    -6,
    w,
    d,
    h,
    mixRgb([26, 30, 42], [33, 45, 72], glow),
    mixRgb([19, 22, 32], [24, 34, 56], glow),
    mixRgb([14, 16, 24], [18, 25, 42], glow),
    mixRgb([48, 54, 72], getAccentRgb("blue"), glow * 0.85),
    1.25,
  );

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

function drawCallerPhone(ctx: SKRSContext2D, t: number): void {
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

  drawPhoneHandsetArc(ctx, 2, 5.2);

  for (let w = 0; w < 2; w += 1) {
    const a = 0.35 + 0.5 * Math.sin((t * 3 - w * 0.9) % (Math.PI * 2)) * 0.5 + 0.25;
    ctx.beginPath();
    ctx.arc(14, -4, 14 + w * 9, -0.65, 0.65);
    ctx.strokeStyle = `rgba(34, 197, 94, ${clamp(a)})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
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

  drawCallerPhone(ctx, t);
  ctx.restore();
}

function drawPaperSheetLines(ctx: SKRSContext2D, w: number, d: number, zText: number): void {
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

  for (let i = 0; i < visibleSheets; i += 1) {
    const isTop = i === visibleSheets - 1;
    const sheetAlpha = isTop ? clamp(progress * totalSheets - (visibleSheets - 1) + 0.35) : 1;
    ctx.save();
    ctx.globalAlpha = sheetAlpha;
    const z0 = -16 + i * 4.2;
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
      drawPaperSheetLines(ctx, w, d, z0 + h + 0.3);
    }
    ctx.restore();
  }

  ctx.restore();
}

export function drawStoryDatabase(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  active: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  const rx = 30;
  const ry = 13;
  const h = 42;

  const bodyGrad = ctx.createLinearGradient(-rx, 0, rx, 0);
  bodyGrad.addColorStop(0, mixRgb([22, 26, 36], [28, 42, 70], active));
  bodyGrad.addColorStop(0.4, mixRgb([32, 37, 50], [42, 62, 102], active));
  bodyGrad.addColorStop(1, mixRgb([14, 16, 23], [18, 26, 44], active));

  const strokeCol = mixRgb([55, 62, 82], getAccentRgb("blue"), active);
  const topFill = mixRgb([36, 41, 56], [46, 68, 112], active);

  if (active > 0.1) {
    ctx.shadowColor = rgbaRgb(getAccentRgb("blue"), 0.35 * active);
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
    ctx.beginPath();
    ctx.ellipse(0, -h / 2 + h * frac, rx, ry, 0, 0, Math.PI, false);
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
