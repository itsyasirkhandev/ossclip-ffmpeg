import { type Canvas, createCanvas, type SKRSContext2D } from "@napi-rs/canvas";

export interface MeshGradientOrb {
  /** Hex or rgba color at the orb center. */
  readonly color: string;
  /** Normalized base X coordinate in [0..1]. */
  readonly x: number;
  /** Normalized base Y coordinate in [0..1]. */
  readonly y: number;
  /** Radius as a fraction of `Math.max(width, height)` (e.g. 0.45..0.85). */
  readonly radius: number;
  /** Horizontal Lissajous drift amplitude as a fraction of width (default: 0.08). */
  readonly driftX?: number;
  /** Vertical Lissajous drift amplitude as a fraction of height (default: 0.08). */
  readonly driftY?: number;
  /** Angular frequency multiplier in rad/s (default: 0.45). */
  readonly speed?: number;
  /** Starting phase offset in radians (default: 0). */
  readonly phase?: number;
  /** Peak orb opacity in [0..1] (default: 0.72). */
  readonly alpha?: number;
}

export interface MeshGradientPreset {
  readonly baseColor: string;
  readonly orbs: readonly MeshGradientOrb[];
}

export type MeshGradientPresetName =
  | "midnight-aurora"
  | "sunset-studio"
  | "emerald-glass"
  | "editorial-paper";

export const MESH_GRADIENT_PRESETS: Readonly<Record<MeshGradientPresetName, MeshGradientPreset>> = {
  "midnight-aurora": {
    baseColor: "#070B18",
    orbs: [
      {
        color: "#3B82F6",
        x: 0.18,
        y: 0.22,
        radius: 0.62,
        driftX: 0.09,
        driftY: 0.07,
        speed: 0.42,
        phase: 0.0,
        alpha: 0.68,
      },
      {
        color: "#A855F7",
        x: 0.82,
        y: 0.28,
        radius: 0.58,
        driftX: 0.08,
        driftY: 0.09,
        speed: 0.37,
        phase: 1.7,
        alpha: 0.62,
      },
      {
        color: "#06B6D4",
        x: 0.62,
        y: 0.78,
        radius: 0.65,
        driftX: 0.1,
        driftY: 0.06,
        speed: 0.48,
        phase: 3.1,
        alpha: 0.54,
      },
      {
        color: "#F43F5E",
        x: 0.22,
        y: 0.82,
        radius: 0.5,
        driftX: 0.07,
        driftY: 0.08,
        speed: 0.33,
        phase: 4.4,
        alpha: 0.44,
      },
    ],
  },
  "sunset-studio": {
    baseColor: "#140A12",
    orbs: [
      {
        color: "#F97316",
        x: 0.24,
        y: 0.25,
        radius: 0.64,
        driftX: 0.08,
        driftY: 0.06,
        speed: 0.4,
        phase: 0.2,
        alpha: 0.72,
      },
      {
        color: "#EC4899",
        x: 0.78,
        y: 0.32,
        radius: 0.6,
        driftX: 0.09,
        driftY: 0.08,
        speed: 0.36,
        phase: 1.9,
        alpha: 0.65,
      },
      {
        color: "#FACC15",
        x: 0.52,
        y: 0.76,
        radius: 0.54,
        driftX: 0.07,
        driftY: 0.07,
        speed: 0.46,
        phase: 3.4,
        alpha: 0.45,
      },
      {
        color: "#7C3AED",
        x: 0.15,
        y: 0.8,
        radius: 0.58,
        driftX: 0.06,
        driftY: 0.09,
        speed: 0.31,
        phase: 5.0,
        alpha: 0.52,
      },
    ],
  },
  "emerald-glass": {
    baseColor: "#041411",
    orbs: [
      {
        color: "#10B981",
        x: 0.22,
        y: 0.24,
        radius: 0.62,
        driftX: 0.08,
        driftY: 0.07,
        speed: 0.44,
        phase: 0.4,
        alpha: 0.68,
      },
      {
        color: "#14B8A6",
        x: 0.78,
        y: 0.35,
        radius: 0.58,
        driftX: 0.09,
        driftY: 0.08,
        speed: 0.38,
        phase: 2.1,
        alpha: 0.6,
      },
      {
        color: "#38BDF8",
        x: 0.58,
        y: 0.82,
        radius: 0.62,
        driftX: 0.08,
        driftY: 0.06,
        speed: 0.41,
        phase: 3.8,
        alpha: 0.52,
      },
    ],
  },
  "editorial-paper": {
    baseColor: "#F6F3EC",
    orbs: [
      {
        color: "#FDE68A",
        x: 0.2,
        y: 0.2,
        radius: 0.6,
        driftX: 0.07,
        driftY: 0.06,
        speed: 0.35,
        phase: 0.1,
        alpha: 0.55,
      },
      {
        color: "#FBCFE8",
        x: 0.82,
        y: 0.26,
        radius: 0.56,
        driftX: 0.08,
        driftY: 0.07,
        speed: 0.32,
        phase: 1.8,
        alpha: 0.5,
      },
      {
        color: "#BAE6FD",
        x: 0.5,
        y: 0.82,
        radius: 0.64,
        driftX: 0.07,
        driftY: 0.05,
        speed: 0.38,
        phase: 3.3,
        alpha: 0.48,
      },
    ],
  },
};

export interface DrawMeshGradientOptions {
  /** Built-in palette preset (default: "midnight-aurora"). */
  readonly preset?: MeshGradientPresetName;
  /** Custom base background color (overrides preset). */
  readonly baseColor?: string;
  /** Custom orbs (overrides preset). */
  readonly orbs?: readonly MeshGradientOrb[];
  /** Optional audio beat energy in [0..1] that gently expands orb radius & glow. */
  readonly beatEnergy?: number;
  /** Blend mode for orbs: "screen" for dark themes (default), "multiply" for light themes. */
  readonly blendMode?: "screen" | "lighter" | "source-over" | "multiply";
}

interface MeshScratchEntry {
  readonly canvas: Canvas;
  readonly ctx: SKRSContext2D;
}

const MESH_SCRATCH_POOL = new Map<string, MeshScratchEntry>();
const MAX_MESH_SCRATCH_POOL = 4;
const MESH_DOWNSCALE_THRESHOLD_PX = 480 * 270;
const MESH_DOWNSCALE_DIVISOR = 4;

function getMeshScratchCanvas(sw: number, sh: number): MeshScratchEntry {
  const key = `${sw}x${sh}`;
  const existing = MESH_SCRATCH_POOL.get(key);
  if (existing) return existing;
  if (MESH_SCRATCH_POOL.size >= MAX_MESH_SCRATCH_POOL) {
    const oldest = MESH_SCRATCH_POOL.keys().next().value;
    if (oldest !== undefined) MESH_SCRATCH_POOL.delete(oldest);
  }
  const canvas = createCanvas(sw, sh);
  const entry: MeshScratchEntry = { canvas, ctx: canvas.getContext("2d") };
  MESH_SCRATCH_POOL.set(key, entry);
  return entry;
}

function drawMeshOrb(
  ctx: SKRSContext2D,
  orb: MeshGradientOrb,
  width: number,
  height: number,
  timeSec: number,
  beatScale: number,
): void {
  const speed = orb.speed ?? 0.45;
  const phase = orb.phase ?? 0;
  const driftX = orb.driftX ?? 0.08;
  const driftY = orb.driftY ?? 0.08;

  const cx = (orb.x + Math.sin(timeSec * speed + phase) * driftX) * width;
  const cy = (orb.y + Math.cos(timeSec * speed * 0.83 + phase * 1.3) * driftY) * height;
  const r = orb.radius * Math.max(width, height) * beatScale;

  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  grad.addColorStop(0, orb.color);
  grad.addColorStop(0.55, orb.color);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  ctx.save();
  ctx.globalAlpha *= orb.alpha ?? 0.72;
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function renderMeshDirect(
  ctx: SKRSContext2D,
  width: number,
  height: number,
  timeSec: number,
  baseColor: string,
  orbs: readonly MeshGradientOrb[],
  beatScale: number,
  blendMode: NonNullable<DrawMeshGradientOptions["blendMode"]>,
): void {
  ctx.save();
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = blendMode;
  for (const orb of orbs) {
    drawMeshOrb(ctx, orb, width, height, timeSec, beatScale);
  }
  ctx.restore();
}

/**
 * Render an animated multi-orb Skia mesh gradient backdrop with smooth Lissajous
 * drift and optional audio-beat expansion—no WebGL or headless browser required.
 *
 * For large canvases (>= 480x270), renders low-frequency radial orbs at 1/4
 * resolution on a pooled scratch surface and upscales smoothly (> 51 dB PSNR)
 * to cut per-frame radial gradient fill work by 16x.
 */
export function drawMeshGradient(
  ctx: SKRSContext2D,
  width: number,
  height: number,
  timeSec: number,
  opts: DrawMeshGradientOptions = {},
): void {
  const presetName = opts.preset ?? "midnight-aurora";
  const preset = MESH_GRADIENT_PRESETS[presetName];
  const baseColor = opts.baseColor ?? preset.baseColor;
  const orbs = opts.orbs ?? preset.orbs;
  const beatEnergy = Math.max(0, Math.min(1, opts.beatEnergy ?? 0));
  const beatScale = 1 + beatEnergy * 0.14;
  const blendMode = opts.blendMode ?? (presetName === "editorial-paper" ? "source-over" : "screen");

  if (width * height >= MESH_DOWNSCALE_THRESHOLD_PX) {
    const sw = Math.max(2, Math.ceil(width / MESH_DOWNSCALE_DIVISOR));
    const sh = Math.max(2, Math.ceil(height / MESH_DOWNSCALE_DIVISOR));
    const scratch = getMeshScratchCanvas(sw, sh);
    renderMeshDirect(scratch.ctx, sw, sh, timeSec, baseColor, orbs, beatScale, blendMode);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(scratch.canvas, 0, 0, width, height);
    ctx.restore();
    return;
  }

  renderMeshDirect(ctx, width, height, timeSec, baseColor, orbs, beatScale, blendMode);
}
