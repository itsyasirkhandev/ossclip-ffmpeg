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

/**
 * Render a deterministic procedural warm light-leak overlay frame in straight RGBA32.
 * At progress 0 or 1, every pixel has alpha = 0 so transition boundaries stay seamless.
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

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (const lobe of lobes) {
        const dx = nx - (lobe.cx + drift);
        const dy = ny - lobe.cy;
        const falloff = Math.exp(-(dx * dx + dy * dy) / (2 * lobe.radius * lobe.radius));
        const contrib = falloff * lobe.weight * env;
        rSum += lobe.rgb[0] * contrib;
        gSum += lobe.rgb[1] * contrib;
        bSum += lobe.rgb[2] * contrib;
        aSum += contrib;
      }
      const alpha = Math.min(1, aSum);
      const idx = (y * width + x) * 4;
      out[idx] = Math.min(255, Math.round(rSum));
      out[idx + 1] = Math.min(255, Math.round(gSum));
      out[idx + 2] = Math.min(255, Math.round(bSum));
      out[idx + 3] = Math.round(alpha * 255);
    }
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
