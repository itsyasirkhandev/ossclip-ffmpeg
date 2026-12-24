export interface Point2D {
  readonly x: number;
  readonly y: number;
}

interface PolySegment {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly len: number;
  readonly cumStart: number;
}

interface SampledPath {
  readonly segments: readonly PolySegment[];
  readonly totalLength: number;
  readonly closed: boolean;
}

interface PathCursor {
  readonly tokens: readonly string[];
  idx: number;
  cx: number;
  cy: number;
  sx: number;
  sy: number;
  lastCtrlX: number;
  lastCtrlY: number;
  lastCmd: string;
  cum: number;
  closed: boolean;
  readonly segments: PolySegment[];
  readonly curveSteps: number;
}

const TOKEN_RE = /([a-zA-Z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;

function nextNum(c: PathCursor): number {
  return Number(c.tokens[c.idx++] ?? 0);
}

function pushLine(c: PathCursor, nx: number, ny: number): void {
  const len = Math.hypot(nx - c.cx, ny - c.cy);
  if (len > 1e-6) {
    c.segments.push({ x0: c.cx, y0: c.cy, x1: nx, y1: ny, len, cumStart: c.cum });
    c.cum += len;
  }
  c.cx = nx;
  c.cy = ny;
}

function traceCurveSteps(
  c: PathCursor,
  ctrlX: number,
  ctrlY: number,
  evalAt: (t: number, mt: number) => readonly [number, number],
): void {
  for (let i = 1; i <= c.curveSteps; i += 1) {
    const t = i / c.curveSteps;
    const [x, y] = evalAt(t, 1 - t);
    pushLine(c, x, y);
  }
  c.lastCtrlX = ctrlX;
  c.lastCtrlY = ctrlY;
}

function sampleCubic(
  c: PathCursor,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  const x0 = c.cx;
  const y0 = c.cy;
  traceCurveSteps(c, x2, y2, (t, mt) => [
    mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
    mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
  ]);
}

function sampleQuad(c: PathCursor, x1: number, y1: number, x2: number, y2: number): void {
  const x0 = c.cx;
  const y0 = c.cy;
  traceCurveSteps(c, x1, y1, (t, mt) => [
    mt * mt * x0 + 2 * mt * t * x1 + t * t * x2,
    mt * mt * y0 + 2 * mt * t * y1 + t * t * y2,
  ]);
}

function vecAngle(ux: number, uy: number, vx: number, vy: number): number {
  const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  const val = Math.acos(Math.max(-1, Math.min(1, len > 0 ? (ux * vx + uy * vy) / len : 1)));
  return ux * vy - uy * vx < 0 ? -val : val;
}

function computeArcGeometry(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rxIn: number,
  ryIn: number,
  cosPhi: number,
  sinPhi: number,
  largeArc: boolean,
  sweep: boolean,
): { rx: number; ry: number; cx: number; cy: number; theta1: number; dTheta: number } {
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;
  const lambda = (x1p * x1p) / (rxIn * rxIn) + (y1p * y1p) / (ryIn * ryIn);
  const scale = lambda > 1 ? Math.sqrt(lambda) : 1;
  const rx = rxIn * scale;
  const ry = ryIn * scale;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const num = Math.max(0, rx * rx * ry * ry - den);
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(den > 0 ? num / den : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;
  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep && dTheta < 0) dTheta += Math.PI * 2;
  return { rx, ry, cx, cy, theta1, dTheta };
}

function sampleEllipticalArc(c: PathCursor, rel: boolean): void {
  const rxIn = Math.abs(nextNum(c));
  const ryIn = Math.abs(nextNum(c));
  const phi = (nextNum(c) * Math.PI) / 180;
  const largeArc = nextNum(c) !== 0;
  const sweep = nextNum(c) !== 0;
  const [x2, y2] = readCoord(c, rel);
  if (rxIn < 1e-6 || ryIn < 1e-6) {
    pushLine(c, x2, y2);
    return;
  }
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const g = computeArcGeometry(c.cx, c.cy, x2, y2, rxIn, ryIn, cosPhi, sinPhi, largeArc, sweep);
  traceCurveSteps(c, x2, y2, (t) => {
    const th = g.theta1 + g.dTheta * t;
    return [
      cosPhi * g.rx * Math.cos(th) - sinPhi * g.ry * Math.sin(th) + g.cx,
      sinPhi * g.rx * Math.cos(th) + cosPhi * g.ry * Math.sin(th) + g.cy,
    ];
  });
}

function readCoord(c: PathCursor, rel: boolean): readonly [number, number] {
  return [nextNum(c) + (rel ? c.cx : 0), nextNum(c) + (rel ? c.cy : 0)];
}

function reflectControl(c: PathCursor, matchA: string, matchB: string): readonly [number, number] {
  const prev = c.lastCmd.toUpperCase();
  if (prev === matchA || prev === matchB) {
    return [2 * c.cx - c.lastCtrlX, 2 * c.cy - c.lastCtrlY];
  }
  return [c.cx, c.cy];
}

function executeMove(c: PathCursor, rel: boolean): string {
  const [nx, ny] = readCoord(c, rel);
  c.cx = nx;
  c.cy = ny;
  c.sx = nx;
  c.sy = ny;
  c.lastCtrlX = nx;
  c.lastCtrlY = ny;
  return rel ? "l" : "L";
}

function applyLineStep(c: PathCursor, upper: string, rel: boolean): boolean {
  if (upper === "L") {
    const [nx, ny] = readCoord(c, rel);
    pushLine(c, nx, ny);
    return true;
  }
  if (upper === "H") {
    pushLine(c, nextNum(c) + (rel ? c.cx : 0), c.cy);
    return true;
  }
  if (upper === "V") {
    pushLine(c, c.cx, nextNum(c) + (rel ? c.cy : 0));
    return true;
  }
  if (upper === "Z") {
    pushLine(c, c.sx, c.sy);
    c.closed = true;
    return true;
  }
  return false;
}

function executeLineOrMove(c: PathCursor, upper: string, rel: boolean): string | undefined {
  if (upper === "M") return executeMove(c, rel);
  if (!applyLineStep(c, upper, rel)) return undefined;
  c.lastCtrlX = c.cx;
  c.lastCtrlY = c.cy;
  return rel ? upper.toLowerCase() : upper;
}

function executeCurve(c: PathCursor, upper: string, rel: boolean): boolean {
  if (upper === "C" || upper === "S") {
    const [x1, y1] = upper === "C" ? readCoord(c, rel) : reflectControl(c, "C", "S");
    const [x2, y2] = readCoord(c, rel);
    const [x3, y3] = readCoord(c, rel);
    sampleCubic(c, x1, y1, x2, y2, x3, y3);
    return true;
  }
  if (upper === "Q" || upper === "T") {
    const [x1, y1] = upper === "Q" ? readCoord(c, rel) : reflectControl(c, "Q", "T");
    const [x2, y2] = readCoord(c, rel);
    sampleQuad(c, x1, y1, x2, y2);
    return true;
  }
  if (upper === "A") {
    sampleEllipticalArc(c, rel);
    return true;
  }
  return false;
}

function sampleSvgPath(d: string, curveSteps = 20): SampledPath {
  const tokens: string[] = [];
  for (const m of d.matchAll(TOKEN_RE)) {
    if (m[0]) tokens.push(m[0]);
  }
  const c: PathCursor = {
    tokens,
    idx: 0,
    cx: 0,
    cy: 0,
    sx: 0,
    sy: 0,
    lastCtrlX: 0,
    lastCtrlY: 0,
    lastCmd: "",
    cum: 0,
    closed: false,
    segments: [],
    curveSteps,
  };
  let cmd = "";
  while (c.idx < c.tokens.length) {
    const tok = c.tokens[c.idx]!;
    if (/^[a-zA-Z]$/.test(tok)) {
      cmd = tok;
      c.idx += 1;
    }
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    const nextCmd = executeLineOrMove(c, upper, rel);
    if (nextCmd !== undefined) {
      cmd = nextCmd;
    } else if (!executeCurve(c, upper, rel)) {
      c.idx += 1;
    }
    c.lastCmd = cmd;
  }
  return { segments: c.segments, totalLength: c.cum, closed: c.closed };
}

function locateSegment(sampled: SampledPath, length: number): { seg: PolySegment; t: number } {
  const clamped = Math.max(0, Math.min(sampled.totalLength, length));
  for (const seg of sampled.segments) {
    if (clamped <= seg.cumStart + seg.len) {
      return { seg, t: seg.len > 0 ? (clamped - seg.cumStart) / seg.len : 0 };
    }
  }
  const last = sampled.segments[sampled.segments.length - 1]!;
  return { seg: last, t: 1 };
}

/** Compute the total arc length of an SVG path string. */
export function getPathLength(d: string): number {
  return sampleSvgPath(d).totalLength;
}

/** Sample the 2D coordinate at `length` along an SVG path. */
export function getPointAtLength(d: string, length: number): Point2D {
  const sampled = sampleSvgPath(d);
  if (sampled.segments.length === 0) return { x: 0, y: 0 };
  const { seg, t } = locateSegment(sampled, length);
  return { x: seg.x0 + (seg.x1 - seg.x0) * t, y: seg.y0 + (seg.y1 - seg.y0) * t };
}

/** Sample the unit tangent vector at `length` along an SVG path. */
export function getTangentAtLength(d: string, length: number): Point2D {
  const sampled = sampleSvgPath(d);
  if (sampled.segments.length === 0) return { x: 1, y: 0 };
  const { seg } = locateSegment(sampled, length);
  return { x: (seg.x1 - seg.x0) / seg.len, y: (seg.y1 - seg.y0) / seg.len };
}

/** Compute stroke-dash reveal parameters for animating an SVG/Skia path from `0` to `1`. */
export function evolvePath(
  progress: number,
  d: string,
): {
  readonly strokeDasharray: string;
  readonly strokeDashoffset: number;
  readonly length: number;
} {
  const length = getPathLength(d);
  const p = Math.max(0, Math.min(1, progress));
  return { strokeDasharray: `${length} ${length}`, strokeDashoffset: length * (1 - p), length };
}

function pointsToPath(points: readonly Point2D[], closed: boolean): string {
  if (points.length === 0) return "";
  const parts = [`M ${points[0]!.x.toFixed(2)} ${points[0]!.y.toFixed(2)}`];
  for (let i = 1; i < points.length; i += 1) {
    parts.push(`L ${points[i]!.x.toFixed(2)} ${points[i]!.y.toFixed(2)}`);
  }
  if (closed) parts.push("Z");
  return parts.join(" ");
}

function resamplePoints(sampled: SampledPath, count: number): Point2D[] {
  if (sampled.segments.length === 0) return [];
  const out: Point2D[] = [];
  const denom = Math.max(1, count - 1);
  for (let i = 0; i < count; i += 1) {
    const { seg, t } = locateSegment(sampled, (sampled.totalLength * i) / denom);
    out.push({ x: seg.x0 + (seg.x1 - seg.x0) * t, y: seg.y0 + (seg.y1 - seg.y0) * t });
  }
  return out;
}

/** Trim an SVG path to `[0, length]` and return a new path string. */
export function cutPath(d: string, length: number, samples = 64): string {
  const sampled = sampleSvgPath(d);
  if (sampled.segments.length === 0 || length <= 0) return "";
  const clamped = Math.min(sampled.totalLength, length);
  const pts: Point2D[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const { seg, t } = locateSegment(sampled, (clamped * i) / samples);
    pts.push({ x: seg.x0 + (seg.x1 - seg.x0) * t, y: seg.y0 + (seg.y1 - seg.y0) * t });
  }
  return pointsToPath(pts, false);
}

/** Morph smoothly between two arbitrary SVG paths at `progress` in `[0, 1]`. */
function signedArea(pts: readonly Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function interpolatePath(
  progress: number,
  fromD: string,
  toD: string,
  samples = 96,
): string {
  const a = sampleSvgPath(fromD);
  const b = sampleSvgPath(toD);
  const p = Math.max(0, Math.min(1, progress));
  const ptsA = resamplePoints(a, samples);
  const ptsB = resamplePoints(b, samples);
  if (a.closed && b.closed && signedArea(ptsA) * signedArea(ptsB) < 0) {
    ptsB.reverse();
  }
  const count = Math.min(ptsA.length, ptsB.length);
  const blended = Array.from({ length: count }, (_, i) => ({
    x: ptsA[i]!.x + (ptsB[i]!.x - ptsA[i]!.x) * p,
    y: ptsA[i]!.y + (ptsB[i]!.y - ptsA[i]!.y) * p,
  }));
  return pointsToPath(blended, a.closed && b.closed);
}

/** Warp every sampled vertex of an SVG path using a custom transform function. */
export function warpPath(d: string, fn: (pt: Point2D) => Point2D, samples = 96): string {
  const sampled = sampleSvgPath(d);
  return pointsToPath(resamplePoints(sampled, samples).map(fn), sampled.closed);
}

// --- Procedural Vector Shapes (@remotion/shapes parity) ---

export interface VectorShape {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly transformOrigin: string;
}

function makeCenteredShape(path: string, width: number, height: number): VectorShape {
  return { path, width, height, transformOrigin: `${width / 2}px ${height / 2}px` };
}

export function makeCircle(opts: { readonly radius: number }): VectorShape {
  const r = Math.max(0.5, opts.radius);
  return makeCenteredShape(
    `M ${r} 0 A ${r} ${r} 0 1 1 ${r} ${2 * r} A ${r} ${r} 0 1 1 ${r} 0 Z`,
    2 * r,
    2 * r,
  );
}

export function makeRect(opts: {
  readonly width: number;
  readonly height: number;
  readonly cornerRadius?: number;
}): VectorShape {
  const w = Math.max(1, opts.width);
  const h = Math.max(1, opts.height);
  const r = Math.max(0, Math.min(opts.cornerRadius ?? 0, w / 2, h / 2));
  const d =
    r <= 0
      ? `M 0 0 L ${w} 0 L ${w} ${h} L 0 ${h} Z`
      : `M ${r} 0 L ${w - r} 0 Q ${w} 0 ${w} ${r} L ${w} ${h - r} Q ${w} ${h} ${w - r} ${h} L ${r} ${h} Q 0 ${h} 0 ${h - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
  return makeCenteredShape(d, w, h);
}

export function makePolygon(opts: {
  readonly points: number;
  readonly radius: number;
}): VectorShape {
  const n = Math.max(3, Math.round(opts.points));
  const r = Math.max(1, opts.radius);
  const pts = Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / n;
    return { x: r + Math.cos(a) * r, y: r + Math.sin(a) * r };
  });
  return makeCenteredShape(pointsToPath(pts, true), 2 * r, 2 * r);
}

export function makeTriangle(opts: {
  readonly length: number;
  readonly direction?: "up" | "down" | "left" | "right";
}): VectorShape {
  const s = Math.max(1, opts.length);
  const h = (s * Math.sqrt(3)) / 2;
  const dir = opts.direction ?? "up";
  if (dir === "down") return makeCenteredShape(`M 0 0 L ${s} 0 L ${s / 2} ${h.toFixed(2)} Z`, s, h);
  if (dir === "left")
    return makeCenteredShape(`M 0 ${s / 2} L ${h.toFixed(2)} 0 L ${h.toFixed(2)} ${s} Z`, h, s);
  if (dir === "right")
    return makeCenteredShape(`M ${h.toFixed(2)} ${s / 2} L 0 0 L 0 ${s} Z`, h, s);
  return makeCenteredShape(`M ${s / 2} 0 L ${s} ${h.toFixed(2)} L 0 ${h.toFixed(2)} Z`, s, h);
}

export function makeStar(opts: {
  readonly points: number;
  readonly innerRadius: number;
  readonly outerRadius: number;
}): VectorShape {
  const n = Math.max(3, Math.round(opts.points));
  const rOut = Math.max(1, opts.outerRadius);
  const rIn = Math.max(0.5, opts.innerRadius);
  const pts = Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    return { x: rOut + Math.cos(a) * r, y: rOut + Math.sin(a) * r };
  });
  return makeCenteredShape(pointsToPath(pts, true), 2 * rOut, 2 * rOut);
}

export function makePie(opts: {
  readonly radius: number;
  readonly progress: number;
  readonly counterClockwise?: boolean;
}): VectorShape {
  const r = Math.max(1, opts.radius);
  const p = Math.max(0, Math.min(1, opts.progress));
  if (p >= 0.9999) return makeCircle({ radius: r });
  if (p <= 0.0001) return makeCenteredShape(`M ${r} ${r}`, 2 * r, 2 * r);
  const angle = p * Math.PI * 2 * (opts.counterClockwise ? -1 : 1) - Math.PI / 2;
  const x = r + Math.cos(angle) * r;
  const y = r + Math.sin(angle) * r;
  const d = `M ${r} ${r} L ${r} 0 A ${r} ${r} 0 ${p > 0.5 ? 1 : 0} ${opts.counterClockwise ? 0 : 1} ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  return makeCenteredShape(d, 2 * r, 2 * r);
}
