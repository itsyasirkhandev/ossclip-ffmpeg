import type {
  IsometricAccent,
  IsometricCallout,
  IsometricDiagram,
  IsometricEdge,
  IsometricNode,
  IsometricNodeKind,
} from "../../core/src/isometric-diagram-schema";
import { escapeXml, fmt } from "./ffmpeg-scene-svg-utils";

const COS30 = Math.sqrt(3) / 2;
const SIN30 = 0.5;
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

interface AccentPalette {
  readonly primary: string;
  readonly soft: string;
  readonly glow: string;
  readonly text: string;
}

const ACCENT_PALETTE: Readonly<Record<IsometricAccent, AccentPalette>> = {
  teal: { primary: "#2dd4bf", soft: "#134e4a", glow: "#5eead4", text: "#99f6e4" },
  amber: { primary: "#f59e0b", soft: "#451a03", glow: "#fbbf24", text: "#fde68a" },
  coral: { primary: "#f43f5e", soft: "#4c0519", glow: "#fb7185", text: "#fecdd3" },
  slate: { primary: "#94a3b8", soft: "#1e293b", glow: "#cbd5e1", text: "#e2e8f0" },
};

interface Point2D {
  readonly x: number;
  readonly y: number;
}

interface ProjectedNode {
  readonly node: IsometricNode;
  readonly center: Point2D;
  readonly topCenter: Point2D;
  readonly depth: number;
}

type GlyphRenderer = (center: Point2D, palette: AccentPalette) => string;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeOutCubic(t: number): number {
  const clamped = clamp(t, 0, 1);
  return 1 - (1 - clamped) ** 3;
}

/**
 * Step 0 is immediately visible at t = 0 so static previews and frame 0 are never blank.
 * Subsequent steps fade and slide in starting at `step * stepDurationSec`.
 */
function computeStepReveal(timeSec: number, step: number, stepDurationSec: number): number {
  if (step <= 0) return 1;
  const startSec = step * stepDurationSec;
  if (timeSec <= startSec) return 0;
  const enterSec = Math.min(0.45, stepDurationSec * 0.65);
  return easeOutCubic((timeSec - startSec) / enterSec);
}

function projectIsoPoint(x: number, y: number, z: number): Point2D {
  return {
    x: (x - y) * COS30 * ISO_GRID_STEP,
    y: (x + y) * SIN30 * ISO_GRID_STEP - z * ELEVATION_UNIT,
  };
}

function isoOffset(dx: number, dy: number, dz = 0): Point2D {
  return { x: (dx - dy) * COS30, y: (dx + dy) * SIN30 - dz };
}

function pointsAttr(pts: readonly Point2D[]): string {
  return pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
}

function translatePoint(base: Point2D, delta: Point2D): Point2D {
  return { x: base.x + delta.x, y: base.y + delta.y };
}

function renderPrism(
  base: Point2D,
  halfW: number,
  halfD: number,
  height: number,
  colors: { top: string; left: string; right: string; stroke: string; accentEdge?: string },
): string {
  const bN = translatePoint(base, isoOffset(-halfW, -halfD, 0));
  const bE = translatePoint(base, isoOffset(halfW, -halfD, 0));
  const bS = translatePoint(base, isoOffset(halfW, halfD, 0));
  const bW = translatePoint(base, isoOffset(-halfW, halfD, 0));

  const tN = translatePoint(bN, { x: 0, y: -height });
  const tE = translatePoint(bE, { x: 0, y: -height });
  const tS = translatePoint(bS, { x: 0, y: -height });
  const tW = translatePoint(bW, { x: 0, y: -height });

  const accentRim = colors.accentEdge
    ? `<polyline points="${pointsAttr([tW, tS, tE])}" fill="none" stroke="${colors.accentEdge}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`
    : "";

  return [
    `<polygon points="${pointsAttr([tW, tS, bS, bW])}" fill="${colors.left}" stroke="${colors.stroke}" stroke-width="1"/>`,
    `<polygon points="${pointsAttr([tS, tE, bE, bS])}" fill="${colors.right}" stroke="${colors.stroke}" stroke-width="1"/>`,
    `<polygon points="${pointsAttr([tN, tE, tS, tW])}" fill="${colors.top}" stroke="${colors.stroke}" stroke-width="1"/>`,
    accentRim,
  ].join("");
}

function renderServerGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  return [0, 12, 24]
    .map((dz) => {
      const prism = renderPrism({ x: cx, y: cy - dz }, 24, 24, 9, {
        top: "#222d37",
        left: "#172028",
        right: "#10171d",
        stroke: "#334155",
        accentEdge: dz === 24 ? palette.primary : undefined,
      });
      const led = `<circle cx="${fmt(cx - 10)}" cy="${fmt(cy - dz + 11)}" r="2.2" fill="${palette.primary}"/>`;
      const slit = `<line x1="${fmt(cx - 3)}" y1="${fmt(cy - dz + 14)}" x2="${fmt(cx + 9)}" y2="${fmt(cy - dz + 8)}" stroke="${palette.text}" stroke-width="1.2" opacity="0.55"/>`;
      return `${prism}${led}${slit}`;
    })
    .join("");
}

function renderLaptopGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const base = renderPrism({ x: cx, y: cy + 2 }, 26, 20, 5, {
    top: "#24303a",
    left: "#172028",
    right: "#10171d",
    stroke: "#384654",
  });
  const sBL = translatePoint({ x: cx, y: cy - 3 }, isoOffset(-24, -18, 0));
  const sBR = translatePoint({ x: cx, y: cy - 3 }, isoOffset(24, -18, 0));
  const sTR = translatePoint(sBR, { x: -4, y: -28 });
  const sTL = translatePoint(sBL, { x: -4, y: -28 });
  const screenFrame = `<polygon points="${pointsAttr([sTL, sTR, sBR, sBL])}" fill="#0f172a" stroke="${palette.primary}" stroke-width="1.6"/>`;
  const screenGlow = `<line x1="${fmt((sTL.x + sBL.x) / 2 + 6)}" y1="${fmt((sTL.y + sBL.y) / 2)}" x2="${fmt((sTR.x + sBR.x) / 2 - 6)}" y2="${fmt((sTR.y + sBR.y) / 2)}" stroke="${palette.glow}" stroke-width="2" stroke-linecap="round" opacity="0.8"/>`;
  return `${base}${screenFrame}${screenGlow}`;
}

function renderDockerGlyph(center: Point2D, palette: AccentPalette): string {
  const { x: cx, y: cy } = center;
  const deck = renderPrism({ x: cx, y: cy + 2 }, 28, 22, 10, {
    top: "#1e293b",
    left: "#131c24",
    right: "#0d141a",
    stroke: "#334155",
    accentEdge: palette.primary,
  });
  const offsets = [
    isoOffset(-12, -6, 10),
    isoOffset(2, -6, 10),
    isoOffset(16, -6, 10),
    isoOffset(-5, 6, 10),
    isoOffset(9, 6, 10),
    isoOffset(2, -6, 21),
  ];
  const cubes = offsets.map((offset) =>
    renderPrism(translatePoint({ x: cx, y: cy + 2 }, offset), 6, 6, 9, {
      top: palette.primary,
      left: palette.soft,
      right: "#0f2930",
      stroke: "#0b0f12",
    }),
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
  const r = 18;
  const cyHex = cy - 14;
  const hexPts: Point2D[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    hexPts.push({ x: cx + Math.cos(angle) * r, y: cyHex + Math.sin(angle) * r });
  }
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
  const spokes = [
    { x: cx - 18, y: hubY - 10 },
    { x: cx + 18, y: hubY - 10 },
    { x: cx - 18, y: hubY + 10 },
    { x: cx + 18, y: hubY + 10 },
  ];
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

const GLYPH_RENDERERS: Readonly<Record<IsometricNodeKind, GlyphRenderer>> = {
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
};

function renderGlyph(kind: IsometricNodeKind, center: Point2D, palette: AccentPalette): string {
  return GLYPH_RENDERERS[kind](center, palette);
}

function evalQuadBezier(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

function approxQuadLength(p0: Point2D, p1: Point2D, p2: Point2D): number {
  let len = 0;
  let prev = p0;
  const segments = 12;
  for (let i = 1; i <= segments; i += 1) {
    const next = evalQuadBezier(p0, p1, p2, i / segments);
    len += Math.hypot(next.x - prev.x, next.y - prev.y);
    prev = next;
  }
  return Math.max(1, len);
}

function renderEdge(
  edge: IsometricEdge,
  index: number,
  nodeMap: ReadonlyMap<string, ProjectedNode>,
  timeSec: number,
  stepDurationSec: number,
): string {
  const fromNode = nodeMap.get(edge.from);
  const toNode = nodeMap.get(edge.to);
  if (!fromNode || !toNode) return "";

  const effectiveStep = Math.max(edge.step, fromNode.node.step, toNode.node.step);
  const reveal = computeStepReveal(timeSec, effectiveStep, stepDurationSec);
  const palette = ACCENT_PALETTE[edge.accent];

  const p0 = fromNode.topCenter;
  const p2 = toNode.topCenter;
  const dist = Math.max(1, Math.hypot(p2.x - p0.x, p2.y - p0.y));
  // Subtle upward arch so connectors clear node plinths cleanly
  const p1: Point2D = { x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2 - Math.min(44, dist * 0.14) };

  const pathD = `M ${fmt(p0.x)} ${fmt(p0.y)} Q ${fmt(p1.x)} ${fmt(p1.y)} ${fmt(p2.x)} ${fmt(p2.y)}`;
  const pathLen = approxQuadLength(p0, p1, p2);
  const dashAttr = edge.dashed
    ? `stroke-dasharray="7 6"`
    : `stroke-dasharray="${fmt(pathLen)}" stroke-dashoffset="${fmt(pathLen * (1 - reveal))}"`;

  const edgeIdAttr = escapeXml(`${edge.from}->${edge.to}`);
  const pulseStartSec = effectiveStep * stepDurationSec;
  const pulseCycle = (((timeSec - pulseStartSec) * 0.65 + index * 0.17) % 1 + 1) % 1;
  const pulseT = clamp(pulseCycle * Math.max(reveal, 0.01), 0, 1);
  const pulsePos = evalQuadBezier(p0, p1, p2, pulseT);

  const pulseSvg =
    reveal > 0.05
      ? [
          `<circle cx="${fmt(pulsePos.x)}" cy="${fmt(pulsePos.y)}" r="7.5" fill="${palette.primary}" opacity="${fmt(0.28 * reveal)}"/>`,
          `<circle data-pulse-edge="${edgeIdAttr}" cx="${fmt(pulsePos.x)}" cy="${fmt(pulsePos.y)}" r="3.4" fill="${palette.glow}" stroke="${TEXT_PRIMARY}" stroke-width="1" opacity="${fmt(reveal)}"/>`,
        ].join("")
      : "";

  const labelPos = evalQuadBezier(p0, p1, p2, 0.5);
  const labelSvg = edge.label
    ? (() => {
        const escaped = escapeXml(edge.label);
        const pillW = Math.max(46, edge.label.length * 7.4 + 18);
        return [
          `<g opacity="${fmt(reveal)}">`,
          `<rect x="${fmt(labelPos.x - pillW / 2)}" y="${fmt(labelPos.y - 11)}" width="${fmt(pillW)}" height="22" rx="11" fill="${CALLOUT_BG}" stroke="${palette.primary}" stroke-width="1" opacity="0.95"/>`,
          `<text x="${fmt(labelPos.x)}" y="${fmt(labelPos.y + 4)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="11.5" font-weight="600" fill="${palette.text}">${escaped}</text>`,
          `</g>`,
        ].join("");
      })()
    : "";

  return [
    `<g data-edge="${edgeIdAttr}" opacity="${fmt(reveal)}">`,
    `<path d="${pathD}" fill="none" stroke="${palette.primary}" stroke-width="5" stroke-linecap="round" opacity="0.16" ${dashAttr}/>`,
    `<path d="${pathD}" fill="none" stroke="${palette.primary}" stroke-width="2" stroke-linecap="round" ${dashAttr}/>`,
    pulseSvg,
    labelSvg,
    `</g>`,
  ].join("");
}

function renderNode(projected: ProjectedNode, timeSec: number, stepDurationSec: number): string {
  const { node, center, topCenter } = projected;
  const reveal = computeStepReveal(timeSec, node.step, stepDurationSec);
  const slideY = (1 - reveal) * 24;
  const palette = ACCENT_PALETTE[node.accent];

  const shadowPts = [
    translatePoint(center, isoOffset(-BLOCK_HALF_W - 6, -BLOCK_HALF_D - 6, -8)),
    translatePoint(center, isoOffset(BLOCK_HALF_W + 6, -BLOCK_HALF_D - 6, -8)),
    translatePoint(center, isoOffset(BLOCK_HALF_W + 6, BLOCK_HALF_D + 6, -8)),
    translatePoint(center, isoOffset(-BLOCK_HALF_W - 6, BLOCK_HALF_D + 6, -8)),
  ];

  const plinth = renderPrism(center, BLOCK_HALF_W, BLOCK_HALF_D, BLOCK_HEIGHT, {
    top: BLOCK_TOP,
    left: BLOCK_LEFT,
    right: BLOCK_RIGHT,
    stroke: BLOCK_STROKE,
    accentEdge: palette.primary,
  });

  const glyph = renderGlyph(node.kind, { x: topCenter.x, y: topCenter.y - 4 }, palette);
  const labelY = center.y + BLOCK_HALF_W * SIN30 + 26;
  const labelSvg = `<text x="${fmt(center.x)}" y="${fmt(labelY)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="15" font-weight="700" fill="${TEXT_PRIMARY}">${escapeXml(node.label)}</text>`;
  const sublabelSvg = node.sublabel
    ? `<text x="${fmt(center.x)}" y="${fmt(labelY + 18)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="12" font-weight="500" fill="${TEXT_MUTED}">${escapeXml(node.sublabel)}</text>`
    : "";
  const transformAttr = slideY > 0.01 ? ` transform="translate(0 ${fmt(slideY)})"` : "";

  return [
    `<g data-node-id="${escapeXml(node.id)}" data-step="${node.step}" opacity="${fmt(reveal)}"${transformAttr}>`,
    `<polygon points="${pointsAttr(shadowPts)}" fill="#05080a" opacity="0.58"/>`,
    plinth,
    glyph,
    labelSvg,
    sublabelSvg,
    `</g>`,
  ].join("");
}

function renderCallout(
  callout: IsometricCallout,
  index: number,
  nodeMap: ReadonlyMap<string, ProjectedNode>,
  sceneCenterX: number,
  timeSec: number,
  stepDurationSec: number,
): string {
  const target = nodeMap.get(callout.targetNodeId);
  if (!target) return "";

  const effectiveStep = Math.max(callout.step, target.node.step);
  const reveal = computeStepReveal(timeSec, effectiveStep, stepDurationSec);
  const slideY = (1 - reveal) * 14;
  const palette = ACCENT_PALETTE[callout.accent];

  const side = target.center.x >= sceneCenterX ? 1 : -1;
  const cardW = Math.max(120, Math.min(280, callout.text.length * 7.6 + 26));
  const cardH = 34;
  const anchorX = target.topCenter.x + side * 28;
  const anchorY = target.topCenter.y - 36;
  const cardX = side > 0 ? anchorX + 26 : anchorX - 26 - cardW;
  const cardY = anchorY - 40 - (index % 2) * 12;
  const leaderEndX = side > 0 ? cardX : cardX + cardW;
  const leaderEndY = cardY + cardH / 2;
  const transformAttr = slideY > 0.01 ? ` transform="translate(0 ${fmt(slideY)})"` : "";

  return [
    `<g data-callout-target="${escapeXml(callout.targetNodeId)}" data-step="${effectiveStep}" opacity="${fmt(reveal)}"${transformAttr}>`,
    `<line x1="${fmt(anchorX)}" y1="${fmt(anchorY)}" x2="${fmt(leaderEndX)}" y2="${fmt(leaderEndY)}" stroke="${palette.primary}" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.85"/>`,
    `<circle cx="${fmt(anchorX)}" cy="${fmt(anchorY)}" r="3" fill="${palette.primary}"/>`,
    `<rect x="${fmt(cardX)}" y="${fmt(cardY)}" width="${fmt(cardW)}" height="${fmt(cardH)}" rx="7" fill="${CALLOUT_BG}" stroke="${palette.primary}" stroke-width="1.3"/>`,
    `<text x="${fmt(cardX + 13)}" y="${fmt(cardY + 21)}" font-family="${FONT_SANS}" font-size="12.5" font-weight="600" fill="${palette.text}">${escapeXml(callout.text)}</text>`,
    `</g>`,
  ].join("");
}

export function renderIsometricDiagramSvg(spec: IsometricDiagram, timeSec: number): string {
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  const frameInset = Math.round(Math.min(spec.width, spec.height) * 0.022);
  const titleX = frameInset + 38;
  const eyebrowY = frameInset + 46;
  const titleY = spec.eyebrow ? eyebrowY + 38 : frameInset + 64;

  const rawNodes: ProjectedNode[] = spec.nodes.map((node) => {
    const center = projectIsoPoint(node.x, node.y, node.z);
    return {
      node,
      center,
      topCenter: { x: center.x, y: center.y - BLOCK_HEIGHT },
      depth: node.x + node.y + node.z * 0.01,
    };
  });

  // Compute scene bounding box in raw isometric space including plinth, labels, and callouts.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const item of rawNodes) {
    const labelHalfW = Math.max(BLOCK_HALF_W + 30, item.node.label.length * 4.8);
    minX = Math.min(minX, item.center.x - labelHalfW);
    maxX = Math.max(maxX, item.center.x + labelHalfW);
    minY = Math.min(minY, item.topCenter.y - 72);
    maxY = Math.max(maxY, item.center.y + 82);
  }

  if (spec.callouts.length > 0) {
    minX -= 120;
    maxX += 120;
    minY -= 64;
  }

  const rawW = Math.max(220, maxX - minX);
  const rawH = Math.max(180, maxY - minY);
  const rawCenterX = (minX + maxX) / 2;
  const rawCenterY = (minY + maxY) / 2;

  const safeTop = titleY + 34;
  const safeBottom = spec.height - frameInset - 36;
  const safeLeft = frameInset + 48;
  const safeRight = spec.width - frameInset - 48;
  const scale = clamp(
    Math.min(Math.max(200, safeRight - safeLeft) / rawW, Math.max(160, safeBottom - safeTop) / rawH),
    0.35,
    1.35,
  );
  const tx = (safeLeft + safeRight) / 2 - rawCenterX * scale;
  const ty = (safeTop + safeBottom) / 2 - rawCenterY * scale;

  const nodeMap = new Map<string, ProjectedNode>();
  for (const item of rawNodes) {
    nodeMap.set(item.node.id, item);
  }

  const sortedNodes = [...rawNodes].sort((a, b) => a.depth - b.depth);
  const edgesSvg = spec.edges
    .map((edge, idx) => renderEdge(edge, idx, nodeMap, safeTime, spec.stepDurationSec))
    .join("");
  const nodesSvg = sortedNodes
    .map((item) => renderNode(item, safeTime, spec.stepDurationSec))
    .join("");
  const calloutsSvg = spec.callouts
    .map((callout, idx) =>
      renderCallout(callout, idx, nodeMap, rawCenterX, safeTime, spec.stepDurationSec),
    )
    .join("");

  const eyebrowSvg = spec.eyebrow
    ? `<text x="${fmt(titleX)}" y="${fmt(eyebrowY)}" font-family="${FONT_SANS}" font-size="14" font-weight="600" letter-spacing="1.6" fill="#2dd4bf">${escapeXml(spec.eyebrow.toUpperCase())}</text>`
    : "";
  const titleSvg = `<text x="${fmt(titleX)}" y="${fmt(titleY)}" font-family="${FONT_SANS}" font-size="34" font-weight="700" fill="${TEXT_PRIMARY}">${escapeXml(spec.title)}</text>`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.width}" height="${spec.height}" viewBox="0 0 ${spec.width} ${spec.height}">`,
    `<rect width="${spec.width}" height="${spec.height}" fill="${CANVAS_BG}"/>`,
    `<rect x="${frameInset}" y="${frameInset}" width="${spec.width - frameInset * 2}" height="${spec.height - frameInset * 2}" rx="16" fill="none" stroke="${FRAME_STROKE}" stroke-width="1.5"/>`,
    eyebrowSvg,
    titleSvg,
    `<g transform="translate(${fmt(tx)} ${fmt(ty)}) scale(${fmt(scale)})">`,
    edgesSvg,
    nodesSvg,
    calloutsSvg,
    `</g>`,
    `</svg>`,
  ].join("");
}
