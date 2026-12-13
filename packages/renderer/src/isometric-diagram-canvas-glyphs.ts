import { Path2D, type SKRSContext2D } from "@napi-rs/canvas";
import type {
  IsometricCustomIcon,
  IsometricNode,
  IsometricNodeKind,
} from "../../core/src/isometric-diagram-schema";
import {
  type AccentPalette,
  type IsoCamera,
  isoOffset,
  type Point2D,
  translatePoint,
} from "./isometric-diagram-glyphs";

export function drawCanvasPolygon(
  ctx: SKRSContext2D,
  pts: readonly Point2D[],
  fill: string,
  stroke?: string,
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
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
}

interface PrismColors {
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly stroke: string;
  readonly accentEdge?: string;
}

function drawCanvasPrism(
  ctx: SKRSContext2D,
  base: Point2D,
  halfW: number,
  halfD: number,
  height: number,
  cam: IsoCamera,
  colors: PrismColors,
): void {
  const bN = translatePoint(base, isoOffset(-halfW, -halfD, 0, cam));
  const bE = translatePoint(base, isoOffset(halfW, -halfD, 0, cam));
  const bS = translatePoint(base, isoOffset(halfW, halfD, 0, cam));
  const bW = translatePoint(base, isoOffset(-halfW, halfD, 0, cam));

  const dz = height * cam.cosPitch;
  const tN = { x: bN.x, y: bN.y - dz };
  const tE = { x: bE.x, y: bE.y - dz };
  const tS = { x: bS.x, y: bS.y - dz };
  const tW = { x: bW.x, y: bW.y - dz };

  drawCanvasPolygon(ctx, [tW, tS, bS, bW], colors.left, colors.stroke, 1);
  drawCanvasPolygon(ctx, [tS, tE, bE, bS], colors.right, colors.stroke, 1);
  drawCanvasPolygon(ctx, [tN, tE, tS, tW], colors.top, colors.stroke, 1);

  if (colors.accentEdge) {
    ctx.save();
    ctx.globalAlpha *= 0.92;
    ctx.strokeStyle = colors.accentEdge;
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(tW.x, tW.y);
    ctx.lineTo(tS.x, tS.y);
    ctx.lineTo(tE.x, tE.y);
    ctx.stroke();
    ctx.restore();
  }
}

function drawServerGlyph(
  ctx: SKRSContext2D,
  center: Point2D,
  palette: AccentPalette,
  cam: IsoCamera,
): void {
  const { x: cx, y: cy } = center;
  for (const dz of [0, 12, 24]) {
    drawCanvasPrism(ctx, { x: cx, y: cy - dz }, 24, 24, 9, cam, {
      top: "#222d37",
      left: "#172028",
      right: "#10171d",
      stroke: "#334155",
      accentEdge: dz === 24 ? palette.primary : undefined,
    });
    ctx.fillStyle = palette.primary;
    ctx.beginPath();
    ctx.arc(cx - 10, cy - dz + 11, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.globalAlpha *= 0.55;
    ctx.strokeStyle = palette.text;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - 3, cy - dz + 14);
    ctx.lineTo(cx + 9, cy - dz + 8);
    ctx.stroke();
    ctx.restore();
  }
}

function drawLaptopGlyph(
  ctx: SKRSContext2D,
  center: Point2D,
  palette: AccentPalette,
  cam: IsoCamera,
): void {
  const { x: cx, y: cy } = center;
  drawCanvasPrism(ctx, { x: cx, y: cy + 2 }, 26, 20, 5, cam, {
    top: "#24303a",
    left: "#172028",
    right: "#10171d",
    stroke: "#384654",
  });
  const sBL = translatePoint({ x: cx, y: cy - 3 }, isoOffset(-24, -18, 0, cam));
  const sBR = translatePoint({ x: cx, y: cy - 3 }, isoOffset(24, -18, 0, cam));
  const sTR = translatePoint(sBR, { x: -4, y: -28 });
  const sTL = translatePoint(sBL, { x: -4, y: -28 });
  drawCanvasPolygon(ctx, [sTL, sTR, sBR, sBL], "#0f172a", palette.primary, 1.6);

  ctx.save();
  ctx.globalAlpha *= 0.8;
  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo((sTL.x + sBL.x) / 2 + 6, (sTL.y + sBL.y) / 2);
  ctx.lineTo((sTR.x + sBR.x) / 2 - 6, (sTR.y + sBR.y) / 2);
  ctx.stroke();
  ctx.restore();
}

function drawDockerGlyph(
  ctx: SKRSContext2D,
  center: Point2D,
  palette: AccentPalette,
  cam: IsoCamera,
): void {
  const { x: cx, y: cy } = center;
  drawCanvasPrism(ctx, { x: cx, y: cy + 2 }, 28, 22, 10, cam, {
    top: "#1e293b",
    left: "#131c24",
    right: "#0d141a",
    stroke: "#334155",
    accentEdge: palette.primary,
  });
  const offsets = [
    isoOffset(-12, -6, 10, cam),
    isoOffset(2, -6, 10, cam),
    isoOffset(16, -6, 10, cam),
    isoOffset(-5, 6, 10, cam),
    isoOffset(9, 6, 10, cam),
    isoOffset(2, -6, 21, cam),
  ];
  for (const offset of offsets) {
    drawCanvasPrism(ctx, translatePoint({ x: cx, y: cy + 2 }, offset), 6, 6, 9, cam, {
      top: palette.primary,
      left: palette.soft,
      right: "#0f2930",
      stroke: "#0b0f12",
    });
  }
}

function drawBrowserGlyph(ctx: SKRSContext2D, center: Point2D, palette: AccentPalette): void {
  const { x: cx, y: cy } = center;
  const w = 48;
  const h = 34;
  const x0 = cx - w / 2;
  const y0 = cy - h + 2;

  ctx.beginPath();
  ctx.roundRect(x0, y0, w, h, 5);
  ctx.fillStyle = "#111921";
  ctx.fill();
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.strokeStyle = "#27333e";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x0, y0 + 9);
  ctx.lineTo(x0 + w, y0 + 9);
  ctx.stroke();

  const dots: [number, string][] = [
    [x0 + 7, "#f43f5e"],
    [x0 + 13, "#f59e0b"],
    [x0 + 19, "#2dd4bf"],
  ];
  for (const [dx, color] of dots) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(dx, y0 + 4.5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.roundRect(x0 + 7, y0 + 15, 16, 4, 2);
  ctx.fillStyle = palette.primary;
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(x0 + 7, y0 + 23, 30, 3.5, 1.5);
  ctx.fillStyle = "#475569";
  ctx.fill();
}

function drawMailGlyph(ctx: SKRSContext2D, center: Point2D, palette: AccentPalette): void {
  const { x: cx, y: cy } = center;
  const w = 46;
  const h = 30;
  const x0 = cx - w / 2;
  const y0 = cy - h + 4;

  ctx.beginPath();
  ctx.roundRect(x0, y0, w, h, 4);
  ctx.fillStyle = "#131c24";
  ctx.fill();
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x0 + 2, y0 + 3);
  ctx.lineTo(cx, y0 + 17);
  ctx.lineTo(x0 + w - 2, y0 + 3);
  ctx.stroke();

  ctx.fillStyle = palette.primary;
  ctx.beginPath();
  ctx.arc(cx, y0 + 17, 2.4, 0, Math.PI * 2);
  ctx.fill();
}

function drawDatabaseGlyph(ctx: SKRSContext2D, center: Point2D, palette: AccentPalette): void {
  const { x: cx, y: cy } = center;
  const rx = 21;
  const ry = 9;
  const topY = cy - 26;
  const botY = cy + 2;

  ctx.beginPath();
  ctx.moveTo(cx - rx, topY);
  ctx.lineTo(cx - rx, botY);
  ctx.ellipse(cx, botY, rx, ry, 0, Math.PI, 0, true);
  ctx.lineTo(cx + rx, topY);
  ctx.closePath();
  ctx.fillStyle = "#152028";
  ctx.fill();
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 1.3;
  ctx.stroke();

  for (const [dy, alpha] of [
    [10, 0.7],
    [19, 0.55],
  ] as const) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.strokeStyle = palette.primary;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(cx, topY + dy, rx, ry, 0, Math.PI, 0, true);
    ctx.stroke();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.ellipse(cx, topY, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#22303c";
  ctx.fill();
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

function drawTokenGlyph(ctx: SKRSContext2D, center: Point2D, palette: AccentPalette): void {
  const { x: cx, y: cy } = center;
  const r = 18;
  const cyHex = cy - 14;
  const hexPts: Point2D[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    hexPts.push({ x: cx + Math.cos(angle) * r, y: cyHex + Math.sin(angle) * r });
  }
  drawCanvasPolygon(ctx, hexPts, "#131d25", palette.primary, 1.8);

  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx, cyHex - 2, 4.5, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, cyHex + 2.5);
  ctx.lineTo(cx, cyHex + 10);
  ctx.moveTo(cx, cyHex + 7);
  ctx.lineTo(cx + 4, cyHex + 7);
  ctx.stroke();
}

function drawOrchestratorGlyph(
  ctx: SKRSContext2D,
  center: Point2D,
  palette: AccentPalette,
): void {
  const { x: cx, y: cy } = center;
  const hubY = cy - 14;
  const spokes = [
    { x: cx - 18, y: hubY - 10 },
    { x: cx + 18, y: hubY - 10 },
    { x: cx - 18, y: hubY + 10 },
    { x: cx + 18, y: hubY + 10 },
  ];
  for (const p of spokes) {
    ctx.strokeStyle = palette.primary;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, hubY);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();

    ctx.fillStyle = "#131c24";
    ctx.strokeStyle = palette.glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = "#131c24";
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, hubY, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = palette.glow;
  ctx.beginPath();
  ctx.arc(cx, hubY, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawSpeakerGlyph(ctx: SKRSContext2D, center: Point2D, palette: AccentPalette): void {
  const { x: cx, y: cy } = center;
  const cySpk = cy - 14;
  drawCanvasPolygon(
    ctx,
    [
      { x: cx - 18, y: cySpk - 6 },
      { x: cx - 9, y: cySpk - 6 },
      { x: cx + 2, y: cySpk - 14 },
      { x: cx + 2, y: cySpk + 14 },
      { x: cx - 9, y: cySpk + 6 },
      { x: cx - 18, y: cySpk + 6 },
    ],
    "#152028",
    palette.primary,
    1.6,
  );
  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 1.8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx + 4, cySpk, 8, -0.75, 0.75);
  ctx.stroke();

  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx + 4, cySpk, 14, -0.75, 0.75);
  ctx.stroke();
}

function drawGlobeGlyph(ctx: SKRSContext2D, center: Point2D, palette: AccentPalette): void {
  const { x: cx, y: cy } = center;
  const r = 17;
  const cyGlobe = cy - 14;

  ctx.fillStyle = "#131d25";
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cx, cyGlobe, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(cx, cyGlobe, 8, r, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - r, cyGlobe);
  ctx.lineTo(cx + r, cyGlobe);
  ctx.stroke();

  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.85, cyGlobe - 8);
  ctx.quadraticCurveTo(cx, cyGlobe - 4, cx + r * 0.85, cyGlobe - 8);
  ctx.moveTo(cx - r * 0.85, cyGlobe + 8);
  ctx.quadraticCurveTo(cx, cyGlobe + 4, cx + r * 0.85, cyGlobe + 8);
  ctx.stroke();
}

function drawCustomIconGlyph(
  ctx: SKRSContext2D,
  center: Point2D,
  palette: AccentPalette,
  customIcon: IsometricCustomIcon,
): void {
  const badgeY = center.y - 12;
  ctx.save();
  ctx.translate(center.x, badgeY);

  ctx.fillStyle = palette.soft;
  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = palette.glow;
  ctx.fillStyle = palette.glow;

  for (const d of customIcon.paths) {
    const path = new Path2D(d);
    if (customIcon.fill) {
      ctx.fill(path);
    } else {
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

type CanvasGlyphFn = (
  ctx: SKRSContext2D,
  center: Point2D,
  palette: AccentPalette,
  cam: IsoCamera,
) => void;

const CANVAS_GLYPHS: Readonly<Record<IsometricNodeKind, CanvasGlyphFn>> = {
  server: drawServerGlyph,
  laptop: drawLaptopGlyph,
  docker: drawDockerGlyph,
  browser: (ctx, c, p) => drawBrowserGlyph(ctx, c, p),
  mail: (ctx, c, p) => drawMailGlyph(ctx, c, p),
  database: (ctx, c, p) => drawDatabaseGlyph(ctx, c, p),
  token: (ctx, c, p) => drawTokenGlyph(ctx, c, p),
  orchestrator: (ctx, c, p) => drawOrchestratorGlyph(ctx, c, p),
  speaker: (ctx, c, p) => drawSpeakerGlyph(ctx, c, p),
  globe: (ctx, c, p) => drawGlobeGlyph(ctx, c, p),
};

export function drawNodeGlyph(
  ctx: SKRSContext2D,
  node: IsometricNode,
  topCenter: Point2D,
  palette: AccentPalette,
  cam: IsoCamera,
): void {
  if (node.customIcon) {
    drawCustomIconGlyph(ctx, topCenter, palette, node.customIcon);
    return;
  }
  CANVAS_GLYPHS[node.kind](ctx, topCenter, palette, cam);
}
