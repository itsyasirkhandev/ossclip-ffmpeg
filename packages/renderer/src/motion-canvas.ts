import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type Canvas, createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  applyMotionEase,
  createSeededRandom,
  defaultTheme,
  getElementProp,
  type MotionElement,
  type MotionElementKind,
  type MotionScene,
  type Theme,
} from "@clipyk/core";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { buildFfmpegRawPipeArgs, runFfmpegFramePipe } from "./ffmpeg-pipe-encoder";
import { encodeMonoWav16, synthesizeMotionSfx } from "./motion-sfx";
import { ensureCanvasFonts } from "./yoga-canvas-primitives";

export interface RenderMotionOptions {
  ffmpegPath?: string;
  alpha?: boolean;
  includeSfx?: boolean;
  preset?: string;
  crf?: number;
  theme?: Theme;
}

interface DrawState {
  readonly ctx: SKRSContext2D;
  readonly el: MotionElement;
  readonly timeSec: number;
  readonly sceneW: number;
  readonly sceneH: number;
  readonly theme: Theme;
  readonly repeatIdx: number;
  readonly repeatDt: number;
}

function propVal(
  s: DrawState,
  name: Parameters<typeof getElementProp>[1],
  fallback: number,
): number {
  return getElementProp(s.el, name, fallback, s.timeSec, s.repeatIdx, s.repeatDt);
}

function resolveColor(token: string | undefined, theme: Theme, fallback: string): string {
  if (!token) return fallback;
  const map: Readonly<Record<string, string>> = {
    accent: theme.accent,
    surface: theme.cardBg,
    text: theme.fg,
    muted: theme.muted,
    bg: theme.bg,
    danger: theme.danger,
    success: theme.success,
    border: theme.cardBorder,
  };
  return map[token] ?? token;
}

function roundedRectPath(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function formatCounterText(raw: string, value: number): string {
  if (!raw.includes("{}")) return raw;
  return raw.replaceAll("{}", Number.isInteger(value) ? String(value) : value.toFixed(1));
}

function alignStartX(align: MotionElement["align"], x: number, totalWidth: number): number {
  if (align === "left") return x;
  return align === "right" ? x - totalWidth : x - totalWidth / 2;
}

function drawTextGlyphs(
  s: DrawState,
  label: string,
  startX: number,
  y: number,
  tracking: number,
): void {
  const stagger = propVal(s, "stagger", 0);
  const rise = propVal(s, "rise", 0);
  if (stagger <= 0 && tracking === 0) {
    s.ctx.fillText(label, startX, y);
    return;
  }
  const chars = Array.from(label);
  const ldur = Math.max(0.05, propVal(s, "ldur", 0.5));
  const lstart = propVal(s, "lstart", propVal(s, "from", 0));
  const baseAlpha = s.ctx.globalAlpha;
  let cursorX = startX;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? "";
    const eased =
      stagger > 0
        ? applyMotionEase(
            s.el.lease,
            (s.timeSec - s.repeatIdx * s.repeatDt - (lstart + i * stagger)) / ldur,
          )
        : 1;
    s.ctx.globalAlpha = baseAlpha * Math.max(0, Math.min(1, eased));
    s.ctx.fillText(ch, cursorX, y + rise * (1 - eased));
    cursorX += s.ctx.measureText(ch).width + tracking;
  }
}

function drawTextElement(s: DrawState): void {
  const label = formatCounterText(s.el.text ?? "", propVal(s, "value", 0));
  if (!label) return;
  const { ctx, el, theme } = s;
  const size = propVal(s, "size", 64);
  const y = propVal(s, "y", 0);
  const tracking = propVal(s, "tracking", 0);
  const reveal = propVal(s, "reveal", 1);

  ctx.font = `${el.fontWeight ?? 700} ${size}px ${el.mono ? '"DejaVu Sans Mono", monospace' : 'Inter, "DejaVu Sans", sans-serif'}`;
  ctx.fillStyle = resolveColor(el.fill, theme, theme.fg);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  const charCount = tracking !== 0 ? Array.from(label).length : 0;
  const totalWidth = ctx.measureText(label).width + Math.max(0, charCount - 1) * tracking;
  const startX = alignStartX(el.align, propVal(s, "x", 0), totalWidth);

  ctx.save();
  if (reveal < 0.999) {
    ctx.beginPath();
    ctx.rect(startX - 8, y - size, (totalWidth + 16) * Math.max(0, reveal), size * 2);
    ctx.clip();
  }
  drawTextGlyphs(s, label, startX, y, tracking);
  ctx.restore();
}

function particleMeta(s: DrawState, defaultCount: number, defaultSeed: number) {
  return {
    cx: propVal(s, "x", 0),
    cy: propVal(s, "y", 0),
    count: Math.max(1, Math.round(propVal(s, "n", defaultCount))),
    rand: createSeededRandom(propVal(s, "value", defaultSeed)),
  };
}

function drawBurst(s: DrawState): void {
  const age = s.timeSec - s.repeatIdx * s.repeatDt - propVal(s, "from", 0);
  const life = Math.max(0.05, propVal(s, "life", 0.7));
  if (age < 0 || age > life) return;
  const u = age / life;
  const { cx, cy, count, rand } = particleMeta(s, 18, 42);
  const reach = propVal(s, "reach", 180);
  const radius = propVal(s, "r", 6);
  const easedU = applyMotionEase("outcubic", u);
  s.ctx.fillStyle = resolveColor(s.el.fill, s.theme, s.theme.accent);
  s.ctx.globalAlpha *= 1 - u;
  for (let i = 0; i < count; i += 1) {
    const angle = rand() * Math.PI * 2;
    const dist = reach * (0.45 + 0.55 * rand()) * easedU;
    const sz = Math.max(0.5, radius * (0.6 + 0.7 * rand()) * (1 - u * 0.7));
    s.ctx.beginPath();
    s.ctx.arc(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, sz, 0, Math.PI * 2);
    s.ctx.fill();
  }
}

function drawRays(s: DrawState): void {
  const from = propVal(s, "from", 0);
  const to = propVal(s, "to", from + 0.5);
  const t = s.timeSec - s.repeatIdx * s.repeatDt;
  if (t < from || t > to) return;
  const u = (t - from) / Math.max(0.05, to - from);
  const { cx, cy, count, rand } = particleMeta(s, 12, 7);
  const inner = propVal(s, "inner", 80);
  const outer = propVal(s, "outer", 220);
  const len = propVal(s, "len", 60);
  const r0 = inner + (outer - inner) * applyMotionEase("outcubic", u);
  const r1 = r0 + len * (1 - u * 0.6);
  s.ctx.strokeStyle = resolveColor(s.el.fill ?? s.el.stroke, s.theme, s.theme.accent);
  s.ctx.lineWidth = propVal(s, "width", 4);
  s.ctx.lineCap = "round";
  s.ctx.globalAlpha *= 1 - u;
  s.ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    s.ctx.moveTo(cx + cos * r0, cy + sin * r0);
    s.ctx.lineTo(cx + cos * r1, cy + sin * r1);
  }
  s.ctx.stroke();
}

function fillAndStroke(s: DrawState, defaultFill: string, defaultStroke: string): void {
  if (s.el.fill !== "none") {
    s.ctx.fillStyle = resolveColor(s.el.fill, s.theme, defaultFill);
    s.ctx.fill();
  }
  if (s.el.stroke || s.el.strokeWidth) {
    s.ctx.strokeStyle = resolveColor(s.el.stroke, s.theme, defaultStroke);
    s.ctx.lineWidth = s.el.strokeWidth ?? 3;
    s.ctx.stroke();
  }
}

function traceArcPath(
  s: DrawState,
  defaultRadius: number,
  startAngle: number,
  endAngle: number,
): void {
  s.ctx.beginPath();
  s.ctx.arc(
    propVal(s, "x", 0),
    propVal(s, "y", 0),
    Math.max(0, propVal(s, "r", defaultRadius)),
    startAngle,
    endAngle,
  );
}

const ELEMENT_HANDLERS: Readonly<Record<MotionElementKind, (s: DrawState) => void>> = {
  text: drawTextElement,
  rect: (s) => {
    const cx = propVal(s, "x", 0);
    const cy = propVal(s, "y", 0);
    const w = propVal(s, "w", 120);
    const h = propVal(s, "h", 120);
    roundedRectPath(
      s.ctx,
      cx - w / 2,
      cy - h / 2,
      w * Math.max(0, propVal(s, "reveal", 1)),
      h,
      propVal(s, "radius", 0),
    );
    fillAndStroke(s, s.theme.cardBg, s.theme.accent);
  },
  circle: (s) => {
    traceArcPath(s, 50, 0, Math.PI * 2);
    fillAndStroke(s, s.theme.accent, s.theme.fg);
  },
  ring: (s) => {
    const startRad = ((propVal(s, "angle", 0) - 90) * Math.PI) / 180;
    s.ctx.strokeStyle = resolveColor(s.el.fill ?? s.el.stroke, s.theme, s.theme.accent);
    s.ctx.lineWidth = propVal(s, "width", 8);
    s.ctx.lineCap = "round";
    traceArcPath(s, 60, startRad, startRad + (propVal(s, "sweep", 360) * Math.PI) / 180);
    s.ctx.stroke();
  },
  line: (s) => {
    const x1 = propVal(s, "x", 0);
    const y1 = propVal(s, "y", 0);
    const draw = Math.max(0, Math.min(1, propVal(s, "draw", 1)));
    s.ctx.strokeStyle = resolveColor(s.el.fill ?? s.el.stroke, s.theme, s.theme.fg);
    s.ctx.lineWidth = propVal(s, "width", 4);
    s.ctx.lineCap = "round";
    s.ctx.beginPath();
    s.ctx.moveTo(x1, y1);
    s.ctx.lineTo(
      x1 + (propVal(s, "x2", x1 + 100) - x1) * draw,
      y1 + (propVal(s, "y2", y1) - y1) * draw,
    );
    s.ctx.stroke();
  },
  group: (s) => {
    s.ctx.translate(propVal(s, "x", 0), propVal(s, "y", 0));
    for (const child of s.el.children) {
      drawElement(s.ctx, child, s.timeSec, s.sceneW, s.sceneH, s.theme, s.repeatIdx, s.repeatDt);
    }
  },
  repeat: (s) => {
    const n = Math.max(1, Math.round(s.el.props.n ?? 1));
    const cols = Math.max(1, Math.round(s.el.props.cols ?? n));
    const dx = s.el.props.dx ?? 0;
    const dy = s.el.props.dy ?? 0;
    const dt = s.el.props.dt ?? 0;
    for (let k = 0; k < n; k += 1) {
      s.ctx.save();
      s.ctx.translate((k % cols) * dx, Math.floor(k / cols) * dy);
      for (const child of s.el.children) {
        drawElement(s.ctx, child, s.timeSec, s.sceneW, s.sceneH, s.theme, k, dt);
      }
      s.ctx.restore();
    }
  },
  burst: drawBurst,
  rays: drawRays,
};

function isWithinWindow(el: MotionElement, effTime: number): boolean {
  if (el.props.from !== undefined && effTime < el.props.from) return false;
  if (el.props.to !== undefined && effTime > el.props.to) return false;
  return true;
}

function applyElementTransform(s: DrawState): void {
  if (s.el.kind === "repeat") return;
  const scale = propVal(s, "scale", 1);
  const rotate = propVal(s, "rotate", 0);
  if (scale === 1 && rotate === 0) return;
  const isGroup = s.el.kind === "group";
  const px = propVal(s, "px", isGroup ? s.sceneW / 2 : propVal(s, "x", 0));
  const py = propVal(s, "py", isGroup ? s.sceneH / 2 : propVal(s, "y", 0));
  s.ctx.translate(px, py);
  s.ctx.rotate((rotate * Math.PI) / 180);
  s.ctx.scale(scale, scale);
  s.ctx.translate(-px, -py);
}

function drawElement(
  ctx: SKRSContext2D,
  el: MotionElement,
  timeSec: number,
  sceneW: number,
  sceneH: number,
  theme: Theme,
  repeatIdx = 0,
  repeatDt = 0,
): void {
  if (!isWithinWindow(el, timeSec - repeatIdx * repeatDt)) return;
  const s: DrawState = { ctx, el, timeSec, sceneW, sceneH, theme, repeatIdx, repeatDt };
  const opacity = Math.max(0, Math.min(1, propVal(s, "opacity", 1)));
  if (opacity <= 0.001) return;

  ctx.save();
  ctx.globalAlpha *= opacity;
  applyElementTransform(s);
  ELEMENT_HANDLERS[el.kind](s);
  ctx.restore();
}

export function drawMotionFrame(
  ctx: SKRSContext2D,
  scene: MotionScene,
  timeSec: number,
  theme: Theme = defaultTheme,
): void {
  const { width, height, bg } = scene.header;
  ctx.clearRect(0, 0, width, height);
  if (bg && bg !== "transparent") {
    ctx.fillStyle = resolveColor(bg, theme, theme.bg);
    ctx.fillRect(0, 0, width, height);
  }
  for (const el of scene.elements) {
    drawElement(ctx, el, timeSec, width, height, theme);
  }
}

export function rasterizeMotionPng(
  scene: MotionScene,
  timeSec: number,
  theme: Theme = defaultTheme,
): Buffer {
  ensureCanvasFonts();
  const canvas = createCanvas(scene.header.width, scene.header.height);
  drawMotionFrame(canvas.getContext("2d"), scene, timeSec, theme);
  return canvas.toBuffer("image/png");
}

export function renderMotionContactSheetPng(
  scene: MotionScene,
  frames = 16,
  cols = 4,
  theme: Theme = defaultTheme,
): Buffer {
  ensureCanvasFonts();
  const count = Math.max(1, Math.min(64, Math.floor(frames)));
  const columns = Math.max(1, Math.min(count, Math.floor(cols)));
  const rows = Math.ceil(count / columns);
  const thumbW = 320;
  const thumbH = Math.max(120, Math.round((thumbW * scene.header.height) / scene.header.width));
  const pad = 12;

  const sheet = createCanvas(
    columns * thumbW + (columns + 1) * pad,
    rows * thumbH + (rows + 1) * pad,
  );
  const sctx = sheet.getContext("2d");
  sctx.fillStyle = "#111318";
  sctx.fillRect(0, 0, sheet.width, sheet.height);

  const frameCanvas = createCanvas(scene.header.width, scene.header.height);
  const fctx = frameCanvas.getContext("2d");
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0 : (i / (count - 1)) * scene.header.duration;
    drawMotionFrame(fctx, scene, t, theme);
    const dx = pad + (i % columns) * (thumbW + pad);
    const dy = pad + Math.floor(i / columns) * (thumbH + pad);
    sctx.fillStyle = "#1b1e26";
    sctx.fillRect(dx, dy, thumbW, thumbH);
    sctx.drawImage(frameCanvas, dx, dy, thumbW, thumbH);
    sctx.fillStyle = "rgba(0,0,0,0.65)";
    sctx.fillRect(dx + 6, dy + 6, 56, 22);
    sctx.fillStyle = "#e6edf3";
    sctx.font = '600 12px "DejaVu Sans Mono", monospace';
    sctx.textBaseline = "middle";
    sctx.textAlign = "left";
    sctx.fillText(`${t.toFixed(2)}s`, dx + 12, dy + 17);
  }
  return sheet.toBuffer("image/png");
}

function textStaggerEndSec(el: MotionElement, from: number): number {
  const stagger = el.props.stagger ?? 0;
  if (stagger <= 0 || !el.text) return Math.max(from, el.props.to ?? 0);
  const chars = Array.from(el.text).length;
  const lstart = el.props.lstart ?? from;
  const ldur = Math.max(0.05, el.props.ldur ?? 0.5);
  return lstart + Math.max(0, chars - 1) * stagger + ldur;
}

function intrinsicElementEndSec(el: MotionElement): number {
  const from = el.props.from ?? 0;
  if (el.kind === "text") return textStaggerEndSec(el, from);
  if (el.kind === "burst") return from + Math.max(0.05, el.props.life ?? 0.7);
  if (el.kind === "rays") return el.props.to ?? from + 0.5;
  return Math.max(from, el.props.to ?? 0);
}

function elementLastActiveSec(el: MotionElement, repeatShiftSec: number): number {
  let maxSec = intrinsicElementEndSec(el) + repeatShiftSec;
  for (const track of el.tracks) {
    const lastKey = track.keys[track.keys.length - 1];
    if (lastKey) maxSec = Math.max(maxSec, lastKey.time + repeatShiftSec);
  }
  const repeatExtra =
    el.kind === "repeat" ? Math.max(0, Math.round(el.props.n ?? 1) - 1) * (el.props.dt ?? 0) : 0;
  for (const child of el.children) {
    maxSec = Math.max(maxSec, elementLastActiveSec(child, repeatShiftSec + repeatExtra));
  }
  return maxSec;
}

/**
 * Compute how many leading frames of a `.motion` scene must be rendered before
 * all animations settle, plus the number of identical tail frames FFmpeg can
 * clone via `tpad=stop_mode=clone` with zero quality loss.
 */
export function computeMotionFrameSchedule(scene: MotionScene): {
  totalFrames: number;
  activeFrames: number;
  holdTailFrames: number;
} {
  const totalFrames = Math.max(1, Math.ceil(scene.header.duration * scene.header.fps));
  let maxActiveSec = 0;
  for (const el of scene.elements) {
    maxActiveSec = Math.max(maxActiveSec, elementLastActiveSec(el, 0));
  }
  // Render through one frame past maxActiveSec so disappearing burst/rays/to-windows settle cleanly.
  const activeFrames = Math.min(totalFrames, Math.ceil(maxActiveSec * scene.header.fps) + 2);
  return {
    totalFrames,
    activeFrames,
    holdTailFrames: Math.max(0, totalFrames - activeFrames),
  };
}

function buildFfmpegMotionArgs(
  scene: MotionScene,
  outPath: string,
  opts: RenderMotionOptions,
  holdTailFrames: number,
  sfxWavPath?: string,
): string[] {
  const { width, height, fps } = scene.header;
  if (opts.alpha) {
    const args = [
      "-y",
      "-f",
      "rawvideo",
      "-vcodec",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${width}x${height}`,
      "-r",
      String(fps),
      "-i",
      "pipe:0",
    ];
    if (sfxWavPath) args.push("-i", sfxWavPath);
    if (holdTailFrames > 0) {
      args.push("-vf", `format=yuva444p10le,tpad=stop_mode=clone:stop=${holdTailFrames}`);
    }
    args.push(
      "-c:v",
      "prores_ks",
      "-profile:v",
      "4444",
      "-pix_fmt",
      "yuva444p10le",
      "-qscale:v",
      "9",
      "-alpha_bits",
      "8",
      "-mbs_per_slice",
      "8",
      "-vendor",
      "apl0",
    );
    if (sfxWavPath) args.push("-c:a", "pcm_s16le", "-shortest");
    args.push(outPath);
    return args;
  }
  const base = buildFfmpegRawPipeArgs(
    width,
    height,
    fps,
    outPath,
    opts.preset,
    opts.crf,
    holdTailFrames,
  );
  if (!sfxWavPath) return base;
  const insertAt = base.indexOf("pipe:0") + 1;
  return [
    ...base.slice(0, insertAt),
    "-i",
    sfxWavPath,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    ...base.slice(insertAt),
  ];
}

function captureMotionFrameBuffer(
  canvas: Canvas,
  ctx: SKRSContext2D,
  width: number,
  height: number,
  useStraightAlpha: boolean,
): Buffer {
  if (useStraightAlpha) {
    const data = ctx.getImageData(0, 0, width, height).data;
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return canvas.data();
}

export async function renderMotionVideo(
  scene: MotionScene,
  outPath: string,
  opts: RenderMotionOptions = {},
): Promise<string> {
  ensureCanvasFonts();
  const absOut = resolve(outPath);
  await mkdir(dirname(absOut), { recursive: true });

  const hasSfx = (opts.includeSfx ?? true) && scene.sfx.length > 0;
  const tempWavPath = hasSfx ? join(dirname(absOut), `.motion-sfx-${Date.now()}.wav`) : undefined;
  if (tempWavPath) {
    await writeFile(
      tempWavPath,
      encodeMonoWav16(synthesizeMotionSfx(scene.sfx, scene.header.duration)),
    );
  }

  const ffmpegBin = opts.ffmpegPath ?? resolveFfmpegBin();
  const schedule = computeMotionFrameSchedule(scene);
  const args = buildFfmpegMotionArgs(scene, absOut, opts, schedule.holdTailFrames, tempWavPath);
  const canvas = createCanvas(scene.header.width, scene.header.height);
  const ctx = canvas.getContext("2d");
  const theme = opts.theme ?? defaultTheme;
  const useStraightAlpha = opts.alpha === true || scene.header.bg === "transparent";

  try {
    await runFfmpegFramePipe({
      ffmpegBin,
      args,
      totalFrames: schedule.activeFrames,
      renderFrame: (frameIdx) => {
        drawMotionFrame(ctx, scene, frameIdx / scene.header.fps, theme);
        return captureMotionFrameBuffer(
          canvas,
          ctx,
          scene.header.width,
          scene.header.height,
          useStraightAlpha,
        );
      },
    });
  } finally {
    if (tempWavPath) await unlink(tempWavPath).catch(() => undefined);
  }
  return absOut;
}
