import type {
  IsometricCallout,
  IsometricDiagram,
  IsometricEdge,
  IsometricNode,
} from "../../core/src/isometric-diagram-schema";
import { escapeXml, fmt } from "./ffmpeg-scene-svg-utils";
import {
  ACCENT_PALETTE,
  GLYPH_RENDERERS,
  type IsoCamera,
  isoOffset,
  type Point2D,
  pointsAttr,
  renderPrism,
  translatePoint,
} from "./isometric-diagram-glyphs";

const ISO_GRID_STEP = 165;
export const BLOCK_HALF_W = 54;
export const BLOCK_HALF_D = 54;
export const BLOCK_HEIGHT = 28;
const ELEVATION_UNIT = 72;

export const CANVAS_BG = "#0b0f12";
export const FRAME_STROKE = "#161d22";
export const BLOCK_TOP = "#1c242c";
export const BLOCK_LEFT = "#141b21";
export const BLOCK_RIGHT = "#0e1318";
export const BLOCK_STROKE = "#27333e";
export const TEXT_PRIMARY = "#f8fafc";
export const TEXT_MUTED = "#94a3b8";
export const CALLOUT_BG = "#11181f";
export const FONT_SANS = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";

interface ProjectedNode {
  readonly node: IsometricNode;
  readonly index: number;
  readonly center: Point2D;
  readonly topCenter: Point2D;
  readonly depth: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function easeOutCubic(t: number): number {
  const clamped = clamp(t, 0, 1);
  return 1 - (1 - clamped) ** 3;
}

export function easeOutBack(t: number): number {
  const c = clamp(t, 0, 1);
  const s = 1.35;
  return 1 + (s + 1) * (c - 1) ** 3 + s * (c - 1) ** 2;
}

export function computeCamera(timeSec: number): IsoCamera {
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

export function computeStepReveal(timeSec: number, step: number, stepDurationSec: number): number {
  if (step <= 0) return 1;
  const startSec = step * stepDurationSec;
  if (timeSec <= startSec) return 0;
  const enterSec = Math.min(0.45, stepDurationSec * 0.65);
  return easeOutCubic((timeSec - startSec) / enterSec);
}

export function projectIsoPoint(x: number, y: number, z: number, cam: IsoCamera): Point2D {
  const rx = x * cam.cosYaw - y * cam.sinYaw;
  const ry = x * cam.sinYaw + y * cam.cosYaw;
  return {
    x: rx * ISO_GRID_STEP,
    y: ry * cam.sinPitch * ISO_GRID_STEP - z * ELEVATION_UNIT * cam.cosPitch,
  };
}

export function evalQuadBezier(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

function approxQuadLength(p0: Point2D, p1: Point2D, p2: Point2D): number {
  let len = 0;
  let prev = p0;
  for (let i = 1; i <= 12; i += 1) {
    const next = evalQuadBezier(p0, p1, p2, i / 12);
    len += Math.hypot(next.x - prev.x, next.y - prev.y);
    prev = next;
  }
  return Math.max(1, len);
}

function renderFloorGrid(
  minGx: number,
  maxGx: number,
  minGy: number,
  maxGy: number,
  cam: IsoCamera,
): string {
  const lines: string[] = [];
  const zFloor = -0.22;
  for (let gx = Math.floor(minGx) - 1; gx <= Math.ceil(maxGx) + 1; gx += 1) {
    const a = projectIsoPoint(gx, minGy - 1, zFloor, cam);
    const b = projectIsoPoint(gx, maxGy + 1, zFloor, cam);
    lines.push(
      `<line x1="${fmt(a.x)}" y1="${fmt(a.y)}" x2="${fmt(b.x)}" y2="${fmt(b.y)}" stroke="#1b2630" stroke-width="1" opacity="0.55"/>`,
    );
  }
  for (let gy = Math.floor(minGy) - 1; gy <= Math.ceil(maxGy) + 1; gy += 1) {
    const a = projectIsoPoint(minGx - 1, gy, zFloor, cam);
    const b = projectIsoPoint(maxGx + 1, gy, zFloor, cam);
    lines.push(
      `<line x1="${fmt(a.x)}" y1="${fmt(a.y)}" x2="${fmt(b.x)}" y2="${fmt(b.y)}" stroke="#1b2630" stroke-width="1" opacity="0.55"/>`,
    );
  }
  return `<g>${lines.join("")}</g>`;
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
  const p1: Point2D = { x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2 - Math.min(48, dist * 0.16) };

  const pathD = `M ${fmt(p0.x)} ${fmt(p0.y)} Q ${fmt(p1.x)} ${fmt(p1.y)} ${fmt(p2.x)} ${fmt(p2.y)}`;
  const pathLen = approxQuadLength(p0, p1, p2);
  const dashAttr = edge.dashed
    ? `stroke-dasharray="7 6"`
    : `stroke-dasharray="${fmt(pathLen)}" stroke-dashoffset="${fmt(pathLen * (1 - reveal))}"`;

  const edgeIdAttr = escapeXml(`${edge.from}->${edge.to}`);
  const pulseStartSec = effectiveStep * stepDurationSec;
  const baseCycle = ((((timeSec - pulseStartSec) * 0.68 + index * 0.17) % 1) + 1) % 1;

  const packets = [0, 0.33, 0.66].map((offset, k) => {
    const cycle = (baseCycle + offset) % 1;
    const t = clamp(cycle * Math.max(reveal, 0.01), 0, 1);
    const pos = evalQuadBezier(p0, p1, p2, t);
    const rCore = k === 0 ? 3.8 : k === 1 ? 2.8 : 2.1;
    const dataAttr = k === 0 ? ` data-pulse-edge="${edgeIdAttr}"` : "";
    return (
      `<circle cx="${fmt(pos.x)}" cy="${fmt(pos.y)}" r="${fmt(rCore * 2.2)}" fill="${palette.primary}" opacity="${fmt(0.24 * reveal)}"/>` +
      `<circle${dataAttr} cx="${fmt(pos.x)}" cy="${fmt(pos.y)}" r="${fmt(rCore)}" fill="${palette.glow}" stroke="${TEXT_PRIMARY}" stroke-width="0.9" opacity="${fmt(reveal)}"/>`
    );
  });

  const labelPos = evalQuadBezier(p0, p1, p2, 0.5);
  const labelSvg = edge.label
    ? (() => {
        const escaped = escapeXml(edge.label);
        const pillW = Math.max(46, edge.label.length * 7.4 + 18);
        return [
          `<g opacity="${fmt(reveal)}">`,
          `<rect x="${fmt(labelPos.x - pillW / 2)}" y="${fmt(labelPos.y - 11)}" width="${fmt(pillW)}" height="22" rx="11" fill="${CALLOUT_BG}" stroke="${palette.primary}" stroke-width="1.2" opacity="0.96"/>`,
          `<text x="${fmt(labelPos.x)}" y="${fmt(labelPos.y + 4)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="11.5" font-weight="600" fill="${palette.text}">${escaped}</text>`,
          `</g>`,
        ].join("");
      })()
    : "";

  return [
    `<g data-edge="${edgeIdAttr}" opacity="${fmt(reveal)}">`,
    `<path d="${pathD}" fill="none" stroke="${palette.primary}" stroke-width="6" stroke-linecap="round" opacity="0.18" ${dashAttr}/>`,
    `<path d="${pathD}" fill="none" stroke="${palette.primary}" stroke-width="2.2" stroke-linecap="round" ${dashAttr}/>`,
    reveal > 0.05 ? packets.join("") : "",
    labelSvg,
    `</g>`,
  ].join("");
}

function renderNode(
  projected: ProjectedNode,
  timeSec: number,
  stepDurationSec: number,
  activeStep: number,
  cam: IsoCamera,
): string {
  const { node, index, center, topCenter } = projected;
  const reveal = computeStepReveal(timeSec, node.step, stepDurationSec);
  const pop = node.step === 0 ? 1 : easeOutBack(reveal);
  const enterY = (1 - pop) * 26;
  const floatY = reveal > 0.2 ? Math.sin(timeSec * 1.1 + index * 1.15) * 1.2 * reveal : 0;
  const palette = ACCENT_PALETTE[node.accent];
  const isActive = node.step === activeStep && reveal > 0.4;

  const shadowPts = [
    translatePoint(center, isoOffset(-BLOCK_HALF_W - 7, -BLOCK_HALF_D - 7, -8, cam)),
    translatePoint(center, isoOffset(BLOCK_HALF_W + 7, -BLOCK_HALF_D - 7, -8, cam)),
    translatePoint(center, isoOffset(BLOCK_HALF_W + 7, BLOCK_HALF_D + 7, -8, cam)),
    translatePoint(center, isoOffset(-BLOCK_HALF_W - 7, BLOCK_HALF_D + 7, -8, cam)),
  ];

  const haloRing = isActive
    ? `<polygon points="${pointsAttr(shadowPts)}" fill="none" stroke="${palette.glow}" stroke-width="2" opacity="${fmt(0.4 + 0.2 * Math.sin(timeSec * 2.5))}"/>`
    : "";

  const plinth = renderPrism(center, BLOCK_HALF_W, BLOCK_HALF_D, BLOCK_HEIGHT, cam, {
    top: BLOCK_TOP,
    left: BLOCK_LEFT,
    right: BLOCK_RIGHT,
    stroke: isActive ? palette.primary : BLOCK_STROKE,
    accentEdge: palette.primary,
  });

  const glyph = GLYPH_RENDERERS[node.kind]({ x: topCenter.x, y: topCenter.y - 4 }, palette, cam);
  const labelY = center.y + BLOCK_HALF_W * cam.sinPitch + 26;
  const labelSvg = `<text x="${fmt(center.x)}" y="${fmt(labelY)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="15" font-weight="700" fill="${TEXT_PRIMARY}">${escapeXml(node.label)}</text>`;
  const sublabelSvg = node.sublabel
    ? `<text x="${fmt(center.x)}" y="${fmt(labelY + 18)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="12" font-weight="500" fill="${TEXT_MUTED}">${escapeXml(node.sublabel)}</text>`
    : "";
  const dy = enterY + floatY;
  const transformAttr = Math.abs(dy) > 0.01 ? ` transform="translate(0 ${fmt(dy)})"` : "";

  return [
    `<g data-node-id="${escapeXml(node.id)}" data-step="${node.step}" opacity="${fmt(reveal)}"${transformAttr}>`,
    `<polygon points="${pointsAttr(shadowPts)}" fill="#05080a" opacity="0.62"/>`,
    haloRing,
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

function computeSceneBounds(rawNodes: readonly ProjectedNode[], hasCallouts: boolean) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minGx = Number.POSITIVE_INFINITY;
  let maxGx = Number.NEGATIVE_INFINITY;
  let minGy = Number.POSITIVE_INFINITY;
  let maxGy = Number.NEGATIVE_INFINITY;

  for (const item of rawNodes) {
    const labelHalfW = Math.max(BLOCK_HALF_W + 30, item.node.label.length * 4.8);
    minX = Math.min(minX, item.center.x - labelHalfW);
    maxX = Math.max(maxX, item.center.x + labelHalfW);
    minY = Math.min(minY, item.topCenter.y - 72);
    maxY = Math.max(maxY, item.center.y + 82);
    minGx = Math.min(minGx, item.node.x);
    maxGx = Math.max(maxGx, item.node.x);
    minGy = Math.min(minGy, item.node.y);
    maxGy = Math.max(maxGy, item.node.y);
  }
  if (hasCallouts) {
    minX -= 120;
    maxX += 120;
    minY -= 64;
  }
  return { minX, maxX, minY, maxY, minGx, maxGx, minGy, maxGy };
}

export function renderIsometricDiagramSvg(spec: IsometricDiagram, timeSec: number): string {
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  const cam = computeCamera(safeTime);
  const frameInset = Math.round(Math.min(spec.width, spec.height) * 0.022);
  const titleX = frameInset + 38;
  const eyebrowY = frameInset + 46;
  const titleY = spec.eyebrow ? eyebrowY + 38 : frameInset + 64;

  const rawNodes: ProjectedNode[] = spec.nodes.map((node, index) => {
    const center = projectIsoPoint(node.x, node.y, node.z, cam);
    return {
      node,
      index,
      center,
      topCenter: { x: center.x, y: center.y - BLOCK_HEIGHT * cam.cosPitch },
      depth: node.x * cam.sinYaw + node.y * cam.cosYaw + node.z * 0.01,
    };
  });

  const bounds = computeSceneBounds(rawNodes, spec.callouts.length > 0);
  const rawW = Math.max(220, bounds.maxX - bounds.minX);
  const rawH = Math.max(180, bounds.maxY - bounds.minY);
  const rawCenterX = (bounds.minX + bounds.maxX) / 2;
  const rawCenterY = (bounds.minY + bounds.maxY) / 2;

  const safeTop = titleY + 34;
  const safeBottom = spec.height - frameInset - 36;
  const safeLeft = frameInset + 48;
  const safeRight = spec.width - frameInset - 48;
  const baseScale = clamp(
    Math.min(
      Math.max(200, safeRight - safeLeft) / rawW,
      Math.max(160, safeBottom - safeTop) / rawH,
    ),
    0.35,
    1.35,
  );
  const scale = baseScale * cam.zoom;
  const tx = (safeLeft + safeRight) / 2 - rawCenterX * scale;
  const ty = (safeTop + safeBottom) / 2 - rawCenterY * scale;

  const nodeMap = new Map<string, ProjectedNode>();
  for (const item of rawNodes) nodeMap.set(item.node.id, item);

  const activeStep = Math.floor(safeTime / Math.max(0.2, spec.stepDurationSec));
  const floorGrid = renderFloorGrid(bounds.minGx, bounds.maxGx, bounds.minGy, bounds.maxGy, cam);
  const sortedNodes = [...rawNodes].toSorted((a, b) => a.depth - b.depth);
  const edgesSvg = spec.edges
    .map((edge, idx) => renderEdge(edge, idx, nodeMap, safeTime, spec.stepDurationSec))
    .join("");
  const nodesSvg = sortedNodes
    .map((item) => renderNode(item, safeTime, spec.stepDurationSec, activeStep, cam))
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
    `<defs>`,
    `<radialGradient id="iso-ambient" cx="50%" cy="52%" r="55%"><stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.14"/><stop offset="55%" stop-color="#0f172a" stop-opacity="0.06"/><stop offset="100%" stop-color="#0b0f12" stop-opacity="0"/></radialGradient>`,
    `</defs>`,
    `<rect width="${spec.width}" height="${spec.height}" fill="${CANVAS_BG}"/>`,
    `<rect width="${spec.width}" height="${spec.height}" fill="url(#iso-ambient)"/>`,
    `<rect x="${frameInset}" y="${frameInset}" width="${spec.width - frameInset * 2}" height="${spec.height - frameInset * 2}" rx="16" fill="none" stroke="${FRAME_STROKE}" stroke-width="1.5"/>`,
    eyebrowSvg,
    titleSvg,
    `<g transform="translate(${fmt(tx)} ${fmt(ty)}) scale(${fmt(scale)})">`,
    floorGrid,
    edgesSvg,
    nodesSvg,
    calloutsSvg,
    `</g>`,
    `</svg>`,
  ].join("");
}
