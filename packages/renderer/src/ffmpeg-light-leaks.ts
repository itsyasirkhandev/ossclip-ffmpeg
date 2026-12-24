export interface LightLeakWindow {
  startSec: number;
  endSec: number;
}

export interface LightLeakOptions {
  seed?: number;
  hueShiftDeg?: number;
  intensity?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(h * 6);
  const table: ReadonlyArray<[number, number, number]> = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const [r, g, b] = table[sector % 6] ?? [c, x, 0];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** Smooth organic envelope: 0 at progress <= 0 or >= 1, peaking at 1.0 near 0.5. */
export function computeLightLeakEnvelope(progress: number): number {
  if (progress <= 0 || progress >= 1) return 0;
  const s = Math.sin(Math.PI * progress);
  return Number((s * s).toFixed(4));
}

interface FlareLobe {
  cx: number;
  cy: number;
  radius: number;
  rgb: [number, number, number];
  weight: number;
}

function buildFlareLobes(seed: number, hueShiftDeg: number): FlareLobe[] {
  const rand = mulberry32(seed);
  const baseHues = [22, 38, 350, 12];
  return baseHues.map((baseHue) => ({
    cx: 0.15 + rand() * 0.7,
    cy: 0.1 + rand() * 0.8,
    radius: 0.35 + rand() * 0.4,
    rgb: hslToRgb(baseHue + hueShiftDeg, 0.92, 0.58),
    weight: 0.45 + rand() * 0.4,
  }));
}

interface PreparedLobeTables {
  readonly expX: Float64Array;
  readonly expY: Float64Array;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function buildSeparableLobeTables(
  lobes: readonly FlareLobe[],
  width: number,
  height: number,
  drift: number,
  env: number,
): PreparedLobeTables[] {
  const invW = 1 / width;
  const invH = 1 / height;
  return lobes.map((lobe) => {
    const invTwoR2 = -1 / (2 * lobe.radius * lobe.radius);
    const centerX = lobe.cx + drift;
    const expX = new Float64Array(width);
    for (let x = 0; x < width; x++) {
      const dx = x * invW - centerX;
      expX[x] = Math.exp(dx * dx * invTwoR2);
    }
    const expY = new Float64Array(height);
    const weightEnv = lobe.weight * env;
    for (let y = 0; y < height; y++) {
      const dy = y * invH - lobe.cy;
      expY[y] = Math.exp(dy * dy * invTwoR2) * weightEnv;
    }
    return { expX, expY, r: lobe.rgb[0], g: lobe.rgb[1], b: lobe.rgb[2] };
  });
}

function fillLightLeakRow(
  out: Uint8Array,
  rowOffset: number,
  width: number,
  l0: PreparedLobeTables,
  l1: PreparedLobeTables,
  l2: PreparedLobeTables,
  l3: PreparedLobeTables,
  y: number,
): void {
  const wy0 = l0.expY[y]!;
  const wy1 = l1.expY[y]!;
  const wy2 = l2.expY[y]!;
  const wy3 = l3.expY[y]!;

  const r0 = l0.r * wy0;
  const g0 = l0.g * wy0;
  const b0 = l0.b * wy0;
  const r1 = l1.r * wy1;
  const g1 = l1.g * wy1;
  const b1 = l1.b * wy1;
  const r2 = l2.r * wy2;
  const g2 = l2.g * wy2;
  const b2 = l2.b * wy2;
  const r3 = l3.r * wy3;
  const g3 = l3.g * wy3;
  const b3 = l3.b * wy3;

  const x0 = l0.expX;
  const x1 = l1.expX;
  const x2 = l2.expX;
  const x3 = l3.expX;

  let idx = rowOffset;
  for (let x = 0; x < width; x++) {
    const fx0 = x0[x]!;
    const fx1 = x1[x]!;
    const fx2 = x2[x]!;
    const fx3 = x3[x]!;

    const rSum = r0 * fx0 + r1 * fx1 + r2 * fx2 + r3 * fx3;
    const gSum = g0 * fx0 + g1 * fx1 + g2 * fx2 + g3 * fx3;
    const bSum = b0 * fx0 + b1 * fx1 + b2 * fx2 + b3 * fx3;
    const aSum = wy0 * fx0 + wy1 * fx1 + wy2 * fx2 + wy3 * fx3;

    out[idx] = rSum >= 254.5 ? 255 : (rSum + 0.5) | 0;
    out[idx + 1] = gSum >= 254.5 ? 255 : (gSum + 0.5) | 0;
    out[idx + 2] = bSum >= 254.5 ? 255 : (bSum + 0.5) | 0;
    out[idx + 3] = aSum >= 1 ? 255 : (aSum * 255 + 0.5) | 0;
    idx += 4;
  }
}

/**
 * Render a deterministic procedural warm light-leak overlay frame in straight RGBA32.
 * At progress 0 or 1, every pixel has alpha = 0 so transition boundaries stay seamless.
 *
 * Uses separable 1D Gaussian lookup tables (`exp(-(dx^2+dy^2)/2r^2) = expX[x] * expY[y]`)
 * so `Math.exp` runs O(W + H) times instead of O(W * H) per lobe with identical output.
 */
export function renderLightLeakFrameRgba(
  width: number,
  height: number,
  progress: number,
  opts: LightLeakOptions = {},
): Uint8Array {
  const out = new Uint8Array(Math.max(0, width * height * 4));
  const env = computeLightLeakEnvelope(progress) * (opts.intensity ?? 0.65);
  if (env <= 0 || width <= 0 || height <= 0) return out;

  const lobes = buildFlareLobes(opts.seed ?? 42, opts.hueShiftDeg ?? 0);
  const drift = (progress - 0.5) * 0.25;
  const tables = buildSeparableLobeTables(lobes, width, height, drift, env);
  const l0 = tables[0]!;
  const l1 = tables[1]!;
  const l2 = tables[2]!;
  const l3 = tables[3]!;
  const rowStride = width * 4;

  for (let y = 0; y < height; y++) {
    fillLightLeakRow(out, y * rowStride, width, l0, l1, l2, l3, y);
  }
  return out;
}

/**
 * Build a zero-temp-file FFmpeg filtergraph segment that applies a warm screen-blended
 * light-leak pulse during the specified transition windows `[startSec, endSec]`.
 */
export function buildLightLeakFilterSegment(
  inputLabel: string,
  outputLabel: string,
  windows: readonly LightLeakWindow[],
  opts: LightLeakOptions = {},
): string {
  const valid = windows.filter((w) => w.endSec > w.startSec);
  if (valid.length === 0) return `[${inputLabel}]null[${outputLabel}]`;
  const [r, g, b] = hslToRgb(28 + (opts.hueShiftDeg ?? 0), 0.92, 0.56);
  const hex = [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
  const opacity = Math.max(0.05, Math.min(0.85, opts.intensity ?? 0.45));
  const enableExpr = valid
    .map((w) => `between(t,${w.startSec.toFixed(3)},${w.endSec.toFixed(3)})`)
    .join("+");
  const flare = `${outputLabel}_ll`;
  const base = `${outputLabel}_base`;
  return [
    `[${inputLabel}]split=2[${base}][${flare}_ref]`,
    `[${flare}_ref]drawbox=x=0:y=0:w=iw:h=ih:color=0x${hex}@${opacity.toFixed(2)}:t=fill:enable='${enableExpr}',gblur=sigma=40[${flare}]`,
    `[${base}][${flare}]blend=all_mode=screen:all_opacity=${opacity.toFixed(2)}:enable='${enableExpr}'[${outputLabel}]`,
  ].join(";");
}
