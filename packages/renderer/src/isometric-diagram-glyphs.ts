import type { IsometricAccent, IsometricNodeKind } from "../../core/src/isometric-diagram-schema";
import { fmt } from "./ffmpeg-scene-svg-utils";

export interface AccentPalette {
  readonly primary: string;
  readonly soft: string;
  readonly glow: string;
  readonly text: string;
}

export const ACCENT_PALETTE: Readonly<Record<IsometricAccent, AccentPalette>> = {
  teal: { primary: "#2dd4bf", soft: "#134e4a", glow: "#5eead4", text: "#99f6e4" },
  amber: { primary: "#f59e0b", soft: "#451a03", glow: "#fbbf24", text: "#fde68a" },
  coral: { primary: "#f43f5e", soft: "#4c0519", glow: "#fb7185", text: "#fecdd3" },
  slate: { primary: "#94a3b8", soft: "#1e293b", glow: "#cbd5e1", text: "#e2e8f0" },
  blue: { primary: "#4f8df9", soft: "#16223c", glow: "#93c5fd", text: "#dbeafe" },
  red: { primary: "#e05c7a", soft: "#3a1d28", glow: "#fda4af", text: "#ffe4e6" },
};

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface IsoCamera {
  readonly cosYaw: number;
  readonly sinYaw: number;
  readonly sinPitch: number;
  readonly cosPitch: number;
  readonly zoom: number;
}

export interface PrismColors {
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly stroke: string;
  readonly accentEdge?: string;
}

export interface PrismCorners {
  readonly bN: Point2D;
  readonly bE: Point2D;
  readonly bS: Point2D;
  readonly bW: Point2D;
  readonly tN: Point2D;
  readonly tE: Point2D;
  readonly tS: Point2D;
  readonly tW: Point2D;
}

export type GlyphRenderer = (center: Point2D, palette: AccentPalette, camera: IsoCamera) => string;

export function pointsAttr(pts: readonly Point2D[]): string {
  return pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
}

export function translatePoint(base: Point2D, delta: Point2D): Point2D {
  return { x: base.x + delta.x, y: base.y + delta.y };
}

export function isoOffset(dx: number, dy: number, dz: number, cam: IsoCamera): Point2D {
  const rx = dx * cam.cosYaw - dy * cam.sinYaw;
  const ry = dx * cam.sinYaw + dy * cam.cosYaw;
  return {
    x: rx,
    y: ry * cam.sinPitch - dz * cam.cosPitch,
  };
}

export function computePrismCorners(
  base: Point2D,
  halfW: number,
  halfD: number,
  height: number,
  cam: IsoCamera,
): PrismCorners {
  const bN = translatePoint(base, isoOffset(-halfW, -halfD, 0, cam));
  const bE = translatePoint(base, isoOffset(halfW, -halfD, 0, cam));
  const bS = translatePoint(base, isoOffset(halfW, halfD, 0, cam));
  const bW = translatePoint(base, isoOffset(-halfW, halfD, 0, cam));

  const dz = height * cam.cosPitch;
  return {
    bN,
    bE,
    bS,
    bW,
    tN: { x: bN.x, y: bN.y - dz },
    tE: { x: bE.x, y: bE.y - dz },
    tS: { x: bS.x, y: bS.y - dz },
    tW: { x: bW.x, y: bW.y - dz },
  };
}

export function serverLayerColors(palette: AccentPalette, dz: number): PrismColors {
  return {
    top: "#222d37",
    left: "#172028",
    right: "#10171d",
    stroke: "#334155",
    accentEdge: dz === 24 ? palette.primary : undefined,
  };
}

export function computeLaptopGeometry(
  center: Point2D,
  cam: IsoCamera,
): {
  readonly baseColors: PrismColors;
  readonly sBL: Point2D;
  readonly sBR: Point2D;
  readonly sTR: Point2D;
  readonly sTL: Point2D;
} {
  const sBL = translatePoint({ x: center.x, y: center.y - 3 }, isoOffset(-24, -18, 0, cam));
  const sBR = translatePoint({ x: center.x, y: center.y - 3 }, isoOffset(24, -18, 0, cam));
  return {
    baseColors: {
      top: "#24303a",
      left: "#172028",
      right: "#10171d",
      stroke: "#384654",
    },
    sBL,
    sBR,
    sTR: translatePoint(sBR, { x: -4, y: -28 }),
    sTL: translatePoint(sBL, { x: -4, y: -28 }),
  };
}

export function computeDockerGeometry(
  palette: AccentPalette,
  cam: IsoCamera,
): {
  readonly deckColors: PrismColors;
  readonly cubeColors: PrismColors;
  readonly offsets: readonly Point2D[];
} {
  return {
    deckColors: {
      top: "#1e293b",
      left: "#131c24",
      right: "#0d141a",
      stroke: "#334155",
      accentEdge: palette.primary,
    },
    cubeColors: {
      top: palette.primary,
      left: palette.soft,
      right: "#0f2930",
      stroke: "#0b0f12",
    },
    offsets: [
      isoOffset(-12, -6, 10, cam),
      isoOffset(2, -6, 10, cam),
      isoOffset(16, -6, 10, cam),
      isoOffset(-5, 6, 10, cam),
      isoOffset(9, 6, 10, cam),
      isoOffset(2, -6, 21, cam),
    ],
  };
}

export function computeHexagonPoints(cx: number, cyHex: number, radius: number): Point2D[] {
  const hexPts: Point2D[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    hexPts.push({ x: cx + Math.cos(angle) * radius, y: cyHex + Math.sin(angle) * radius });
  }
  return hexPts;
}

export function computeOrchestratorSpokes(cx: number, hubY: number): Point2D[] {
  return [
    { x: cx - 18, y: hubY - 10 },
    { x: cx + 18, y: hubY - 10 },
    { x: cx - 18, y: hubY + 10 },
    { x: cx + 18, y: hubY + 10 },
  ];
}

export function renderPrism(
  base: Point2D,
  halfW: number,
  halfD: number,
  height: number,
  cam: IsoCamera,
  colors: PrismColors,
): string {
  const { bE, bS, bW, tN, tE, tS, tW } = computePrismCorners(base, halfW, halfD, height, cam);

  const accentRim = colors.accentEdge
    ? `<polyline points="${pointsAttr([tW, tS, tE])}" fill="none" stroke="${colors.accentEdge}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.92"/>`
    : "";

  return [
    `<polygon points="${pointsAttr([tW, tS, bS, bW])}" fill="${colors.left}" stroke="${colors.stroke}" stroke-width="1"/>`,
    `<polygon points="${pointsAttr([tS, tE, bE, bS])}" fill="${colors.right}" stroke="${colors.stroke}" stroke-width="1"/>`,
    `<polygon points="${pointsAttr([tN, tE, tS, tW])}" fill="${colors.top}" stroke="${colors.stroke}" stroke-width="1"/>`,
    accentRim,
  ].join("");
}

function renderServerGlyph(center: Point2D, palette: AccentPalette, cam: IsoCamera): string {
  const { x: cx, y: cy } = center;
  return [0, 12, 24]
    .map((dz) => {
      const prism = renderPrism(
        { x: cx, y: cy - dz },
        24,
        24,
        9,
        cam,
        serverLayerColors(palette, dz),
      );
      const led = `<circle cx="${fmt(cx - 10)}" cy="${fmt(cy - dz + 11)}" r="2.2" fill="${palette.primary}"/>`;
      const slit = `<line x1="${fmt(cx - 3)}" y1="${fmt(cy - dz + 14)}" x2="${fmt(cx + 9)}" y2="${fmt(cy - dz + 8)}" stroke="${palette.text}" stroke-width="1.2" opacity="0.55"/>`;
      return `${prism}${led}${slit}`;
    })
    .join("");
}

function renderLaptopGlyph(center: Point2D, palette: AccentPalette, cam: IsoCamera): string {
  const { x: cx, y: cy } = center;
  const { baseColors, sBL, sBR, sTR, sTL } = computeLaptopGeometry(center, cam);
  const base = renderPrism({ x: cx, y: cy + 2 }, 26, 20, 5, cam, baseColors);
  const screenFrame = `<polygon points="${pointsAttr([sTL, sTR, sBR, sBL])}" fill="#0f172a" stroke="${palette.primary}" stroke-width="1.6"/>`;
  const screenGlow = `<line x1="${fmt((sTL.x + sBL.x) / 2 + 6)}" y1="${fmt((sTL.y + sBL.y) / 2)}" x2="${fmt((sTR.x + sBR.x) / 2 - 6)}" y2="${fmt((sTR.y + sBR.y) / 2)}" stroke="${palette.glow}" stroke-width="2" stroke-linecap="round" opacity="0.8"/>`;
  return `${base}${screenFrame}${screenGlow}`;
}

function renderDockerGlyph(center: Point2D, palette: AccentPalette, cam: IsoCamera): string {
  const { x: cx, y: cy } = center;
  const { deckColors, cubeColors, offsets } = computeDockerGeometry(palette, cam);
  const deck = renderPrism({ x: cx, y: cy + 2 }, 28, 22, 10, cam, deckColors);
  const cubes = offsets.map((offset) =>
    renderPrism(translatePoint({ x: cx, y: cy + 2 }, offset), 6, 6, 9, cam, cubeColors),
  );
  return `${deck}${cubes.join("")}`;
}

function renderBrowserGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const w = 48;
  const h = 34;
  const x0 = cx - w / 2;
  const y0 = cy - h + 2;
  return [
    `<rect x="${fmt(x0)}" y="${fmt(y0)}" width="${fmt(w)}" height="${fmt(h)}" rx="5" fill="#111921" stroke="${palette.primary}" stroke-width="1.6"/>`,
    `<line x1="${fmt(x0)}" y1="${fmt(y0 + 9)}" x2="${fmt(x0 + w)}" y2="${fmt(y0 + 9)}" stroke="#27333e" stroke-width="1.2"/>`,
    `<circle cx="${fmt(x0 + 7)}" cy="${fmt(y0 + 4.5)}" r="1.6" fill="#f43f5e"/>`,
    `<circle cx="${fmt(x0 + 13)}" cy="${fmt(y0 + 4.5)}" r="1.6" fill="#f59e0b"/>`,
    `<circle cx="${fmt(x0 + 19)}" cy="${fmt(y0 + 4.5)}" r="1.6" fill="#2dd4bf"/>`,
    `<rect x="${fmt(x0 + 7)}" y="${fmt(y0 + 15)}" width="16" height="4" rx="2" fill="${palette.primary}" opacity="0.9"/>`,
    `<rect x="${fmt(x0 + 7)}" y="${fmt(y0 + 23)}" width="30" height="3.5" rx="1.5" fill="#475569"/>`,
  ].join("");
}

function renderMailGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const w = 46;
  const h = 30;
  const x0 = cx - w / 2;
  const y0 = cy - h + 4;
  return [
    `<rect x="${fmt(x0)}" y="${fmt(y0)}" width="${fmt(w)}" height="${fmt(h)}" rx="4" fill="#131c24" stroke="${palette.primary}" stroke-width="1.6"/>`,
    `<polyline points="${fmt(x0 + 2)},${fmt(y0 + 3)} ${fmt(cx)},${fmt(y0 + 17)} ${fmt(x0 + w - 2)},${fmt(y0 + 3)}" fill="none" stroke="${palette.glow}" stroke-width="1.6" stroke-linejoin="round"/>`,
    `<circle cx="${fmt(cx)}" cy="${fmt(y0 + 17)}" r="2.4" fill="${palette.primary}"/>`,
  ].join("");
}

function renderDatabaseGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const rx = 21;
  const ry = 9;
  const topY = cy - 26;
  const botY = cy + 2;
  return [
    `<path d="M ${fmt(cx - rx)} ${fmt(topY)} L ${fmt(cx - rx)} ${fmt(botY)} A ${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(cx + rx)} ${fmt(botY)} L ${fmt(cx + rx)} ${fmt(topY)} Z" fill="#152028" stroke="#334155" stroke-width="1.3"/>`,
    `<path d="M ${fmt(cx - rx)} ${fmt(topY + 10)} A ${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(cx + rx)} ${fmt(topY + 10)}" fill="none" stroke="${palette.primary}" stroke-width="1.2" opacity="0.7"/>`,
    `<path d="M ${fmt(cx - rx)} ${fmt(topY + 19)} A ${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(cx + rx)} ${fmt(topY + 19)}" fill="none" stroke="${palette.primary}" stroke-width="1.2" opacity="0.55"/>`,
    `<ellipse cx="${fmt(cx)}" cy="${fmt(topY)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="#22303c" stroke="${palette.primary}" stroke-width="1.6"/>`,
  ].join("");
}

function renderTokenGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const cyHex = cy - 14;
  const hexPts = computeHexagonPoints(cx, cyHex, 18);
  return [
    `<polygon points="${pointsAttr(hexPts)}" fill="#131d25" stroke="${palette.primary}" stroke-width="1.8"/>`,
    `<circle cx="${fmt(cx)}" cy="${fmt(cyHex - 2)}" r="4.5" fill="none" stroke="${palette.glow}" stroke-width="1.6"/>`,
    `<line x1="${fmt(cx)}" y1="${fmt(cyHex + 2.5)}" x2="${fmt(cx)}" y2="${fmt(cyHex + 10)}" stroke="${palette.glow}" stroke-width="1.8" stroke-linecap="round"/>`,
    `<line x1="${fmt(cx)}" y1="${fmt(cyHex + 7)}" x2="${fmt(cx + 4)}" y2="${fmt(cyHex + 7)}" stroke="${palette.glow}" stroke-width="1.6" stroke-linecap="round"/>`,
  ].join("");
}

function renderOrchestratorGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const hubY = cy - 14;
  const spokes = computeOrchestratorSpokes(cx, hubY);
  const spokeLines = spokes
    .map(
      (p) =>
        `<line x1="${fmt(cx)}" y1="${fmt(hubY)}" x2="${fmt(p.x)}" y2="${fmt(p.y)}" stroke="${palette.primary}" stroke-width="1.4" opacity="0.8"/>` +
        `<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="3.4" fill="#131c24" stroke="${palette.glow}" stroke-width="1.4"/>`,
    )
    .join("");
  return [
    spokeLines,
    `<circle cx="${fmt(cx)}" cy="${fmt(hubY)}" r="9" fill="#131c24" stroke="${palette.primary}" stroke-width="2"/>`,
    `<circle cx="${fmt(cx)}" cy="${fmt(hubY)}" r="3.5" fill="${palette.glow}"/>`,
  ].join("");
}

function renderSpeakerGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const cySpk = cy - 14;
  return [
    `<polygon points="${fmt(cx - 18)},${fmt(cySpk - 6)} ${fmt(cx - 9)},${fmt(cySpk - 6)} ${fmt(cx + 2)},${fmt(cySpk - 14)} ${fmt(cx + 2)},${fmt(cySpk + 14)} ${fmt(cx - 9)},${fmt(cySpk + 6)} ${fmt(cx - 18)},${fmt(cySpk + 6)}" fill="#152028" stroke="${palette.primary}" stroke-width="1.6" stroke-linejoin="round"/>`,
    `<path d="M ${fmt(cx + 8)} ${fmt(cySpk - 7)} A 10 10 0 0 1 ${fmt(cx + 8)} ${fmt(cySpk + 7)}" fill="none" stroke="${palette.glow}" stroke-width="1.8" stroke-linecap="round"/>`,
    `<path d="M ${fmt(cx + 14)} ${fmt(cySpk - 12)} A 16 16 0 0 1 ${fmt(cx + 14)} ${fmt(cySpk + 12)}" fill="none" stroke="${palette.primary}" stroke-width="1.5" stroke-linecap="round" opacity="0.75"/>`,
  ].join("");
}

function renderGlobeGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const r = 17;
  const cyGlobe = cy - 14;
  return [
    `<circle cx="${fmt(cx)}" cy="${fmt(cyGlobe)}" r="${fmt(r)}" fill="#131d25" stroke="${palette.primary}" stroke-width="1.8"/>`,
    `<ellipse cx="${fmt(cx)}" cy="${fmt(cyGlobe)}" rx="8" ry="${fmt(r)}" fill="none" stroke="${palette.glow}" stroke-width="1.2" opacity="0.8"/>`,
    `<line x1="${fmt(cx - r)}" y1="${fmt(cyGlobe)}" x2="${fmt(cx + r)}" y2="${fmt(cyGlobe)}" stroke="${palette.glow}" stroke-width="1.2" opacity="0.75"/>`,
    `<path d="M ${fmt(cx - r * 0.85)} ${fmt(cyGlobe - 8)} Q ${fmt(cx)} ${fmt(cyGlobe - 4)} ${fmt(cx + r * 0.85)} ${fmt(cyGlobe - 8)}" fill="none" stroke="${palette.primary}" stroke-width="1.1" opacity="0.65"/>`,
    `<path d="M ${fmt(cx - r * 0.85)} ${fmt(cyGlobe + 8)} Q ${fmt(cx)} ${fmt(cyGlobe + 4)} ${fmt(cx + r * 0.85)} ${fmt(cyGlobe + 8)}" fill="none" stroke="${palette.primary}" stroke-width="1.1" opacity="0.65"/>`,
  ].join("");
}

export const GLYPH_RENDERERS: Readonly<Record<IsometricNodeKind, GlyphRenderer>> = {
  server: renderServerGlyph,
  laptop: renderLaptopGlyph,
  docker: renderDockerGlyph,
  browser: renderBrowserGlyph,
  mail: renderMailGlyph,
  database: renderDatabaseGlyph,
  token: renderTokenGlyph,
  orchestrator: renderOrchestratorGlyph,
  speaker: renderSpeakerGlyph,
  globe: renderGlobeGlyph,
  "server-stack": renderServerGlyph,
  "decision-model": renderOrchestratorGlyph,
  caller: renderSpeakerGlyph,
  "paper-stack": renderDockerGlyph,
  chip: renderTokenGlyph,
};
