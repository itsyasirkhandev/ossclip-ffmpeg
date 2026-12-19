import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  applyMotionEase,
  createSeededRandom,
  defaultTheme,
  getElementProp,
  type MotionElement,
  type MotionScene,
  type Theme,
} from "@ossclip/core";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { buildFfmpegRawPipeArgs } from "./isometric-diagram-render";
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

function resolveColor(token: string | undefined, theme: Theme, fallback: string): string {
  if (!token) return fallback;
  switch (token) {
    case "accent":
      return theme.accent;
    case "surface":
      return theme.cardBg;
    case "text":
      return theme.fg;
    case "muted":
      return theme.muted;
    case "bg":
      return theme.bg;
    case "danger":
      return theme.danger;
    case "success":
      return theme.success;
    case "border":
      return theme.cardBorder;
    default:
      return token;
  }
}

function roundedRectPath(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function formatCounterText(raw: string, value: number): string {
  if (!raw.includes("{}")) return raw;
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return raw.replaceAll("{}", formatted);
}

function drawTextElement(
  ctx: SKRSContext2D,
  el: MotionElement,
  timeSec: number,
  theme: Theme,
  repeatIdx: number,
  repeatDt: number,
): void {
  const x = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
  const y = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
  const size = getElementProp(el, "size", 64, timeSec, repeatIdx, repeatDt);
  const tracking = getElementProp(el, "tracking", 0, timeSec, repeatIdx, repeatDt);
  const value = getElementProp(el, "value", 0, timeSec, repeatIdx, repeatDt);
  const stagger = getElementProp(el, "stagger", 0, timeSec, repeatIdx, repeatDt);
  const rise = getElementProp(el, "rise", 0, timeSec, repeatIdx, repeatDt);
  const ldur = Math.max(0.05, getElementProp(el, "ldur", 0.5, timeSec, repeatIdx, repeatDt));
  const from = getElementProp(el, "from", 0, timeSec, repeatIdx, repeatDt);
  const lstart = getElementProp(el, "lstart", from, timeSec, repeatIdx, repeatDt);
  const reveal = getElementProp(el, "reveal", 1, timeSec, repeatIdx, repeatDt);

  const label = formatCounterText(el.text ?? "", value);
  if (!label) return;

  const weight = el.fontWeight ?? 700;
  const family = el.mono ? '"DejaVu Sans Mono", monospace' : 'Inter, "DejaVu Sans", sans-serif';
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = resolveColor(el.fill, theme, theme.fg);
  ctx.textBaseline = "middle";

  const chars = Array.from(label);
  const totalWidth =
    ctx.measureText(label).width + Math.max(0, chars.length - 1) * tracking;
  const startX =
    el.align === "left" ? x : el.align === "right" ? x - totalWidth : x - totalWidth / 2;

  ctx.save();
  if (reveal < 0.999) {
    ctx.beginPath();
    ctx.rect(startX - 8, y - size, (totalWidth + 16) * Math.max(0, reveal), size * 2);
    ctx.clip();
  }

  let cursorX = startX;
  const baseAlpha = ctx.globalAlpha;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? "";
    const cw = ctx.measureText(ch).width;
    let dy = 0;
    let alpha = 1;
    if (stagger > 0) {
      const localT = (timeSec - repeatIdx * repeatDt - (lstart + i * stagger)) / ldur;
      const eased = applyMotionEase(el.lease, localT);
      dy = rise * (1 - eased);
      alpha = Math.max(0, Math.min(1, eased));
    }
    ctx.globalAlpha = baseAlpha * alpha;
    ctx.textAlign = "left";
    ctx.fillText(ch, cursorX, y + dy);
    cursorX += cw + tracking;
  }
  ctx.restore();
}

function drawBurst(
  ctx: SKRSContext2D,
  el: MotionElement,
  timeSec: number,
  theme: Theme,
  repeatIdx: number,
  repeatDt: number,
): void {
  const from = getElementProp(el, "from", 0, timeSec, repeatIdx, repeatDt);
  const life = Math.max(0.05, getElementProp(el, "life", 0.7, timeSec, repeatIdx, repeatDt));
  const age = timeSec - repeatIdx * repeatDt - from;
  if (age < 0 || age > life) return;

  const u = age / life;
  const cx = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
  const cy = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
  const count = Math.max(1, Math.round(getElementProp(el, "n", 18, timeSec, repeatIdx, repeatDt)));
  const reach = getElementProp(el, "reach", 180, timeSec, repeatIdx, repeatDt);
  const radius = getElementProp(el, "r", 6, timeSec, repeatIdx, repeatDt);
  const seed = getElementProp(el, "value", 42, timeSec, repeatIdx, repeatDt);
  const rand = createSeededRandom(seed);

  ctx.fillStyle = resolveColor(el.fill, theme, theme.accent);
  const baseAlpha = ctx.globalAlpha;
  for (let i = 0; i < count; i += 1) {
    const angle = rand() * Math.PI * 2;
    const dist = reach * (0.45 + 0.55 * rand()) * applyMotionEase("outcubic", u);
    const size = radius * (0.6 + 0.7 * rand()) * (1 - u * 0.7);
    ctx.globalAlpha = baseAlpha * (1 - u);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, Math.max(0.5, size), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = baseAlpha;
}

function drawRays(
  ctx: SKRSContext2D,
  el: MotionElement,
  timeSec: number,
  theme: Theme,
  repeatIdx: number,
  repeatDt: number,
): void {
  const from = getElementProp(el, "from", 0, timeSec, repeatIdx, repeatDt);
  const to = getElementProp(el, "to", from + 0.5, timeSec, repeatIdx, repeatDt);
  const t = timeSec - repeatIdx * repeatDt;
  if (t < from || t > to) return;

  const u = (t - from) / Math.max(0.05, to - from);
  const cx = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
  const cy = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
  const count = Math.max(1, Math.round(getElementProp(el, "n", 12, timeSec, repeatIdx, repeatDt)));
  const inner = getElementProp(el, "inner", 80, timeSec, repeatIdx, repeatDt);
  const outer = getElementProp(el, "outer", 220, timeSec, repeatIdx, repeatDt);
  const len = getElementProp(el, "len", 60, timeSec, repeatIdx, repeatDt);
  const width = getElementProp(el, "width", 4, timeSec, repeatIdx, repeatDt);
  const seed = getElementProp(el, "value", 7, timeSec, repeatIdx, repeatDt);
  const rand = createSeededRandom(seed);

  ctx.strokeStyle = resolveColor(el.fill ?? el.stroke, theme, theme.accent);
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  const baseAlpha = ctx.globalAlpha;
  ctx.globalAlpha = baseAlpha * (1 - u);

  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const r0 = inner + (outer - inner) * applyMotionEase("outcubic", u);
    const r1 = r0 + len * (1 - u * 0.6);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.stroke();
  }
  ctx.globalAlpha = baseAlpha;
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
  const from = el.props.from;
  const to = el.props.to;
  const effTime = timeSec - repeatIdx * repeatDt;
  if (from !== undefined && effTime < from) return;
  if (to !== undefined && effTime > to) return;

  const opacity = Math.max(0, Math.min(1, getElementProp(el, "opacity", 1, timeSec, repeatIdx, repeatDt)));
  if (opacity <= 0.001) return;

  if (el.kind === "repeat") {
    const n = Math.max(1, Math.round(el.props.n ?? 1));
    const cols = Math.max(1, Math.round(el.props.cols ?? n));
    const dx = el.props.dx ?? 0;
    const dy = el.props.dy ?? 0;
    const dt = el.props.dt ?? 0;
    for (let k = 0; k < n; k += 1) {
      ctx.save();
      ctx.translate((k % cols) * dx, Math.floor(k / cols) * dy);
      for (const child of el.children) {
        drawElement(ctx, child, timeSec, sceneW, sceneH, theme, k, dt);
      }
      ctx.restore();
    }
    return;
  }

  const scale = getElementProp(el, "scale", 1, timeSec, repeatIdx, repeatDt);
  const rotate = getElementProp(el, "rotate", 0, timeSec, repeatIdx, repeatDt);
  const px = getElementProp(el, "px", el.kind === "group" ? sceneW / 2 : getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt), timeSec, repeatIdx, repeatDt);
  const py = getElementProp(el, "py", el.kind === "group" ? sceneH / 2 : getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt), timeSec, repeatIdx, repeatDt);

  ctx.save();
  ctx.globalAlpha *= opacity;

  if (el.kind === "group") {
    const gx = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
    const gy = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
    ctx.translate(gx + px, gy + py);
    ctx.rotate((rotate * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.translate(-px, -py);
    for (const child of el.children) {
      drawElement(ctx, child, timeSec, sceneW, sceneH, theme, repeatIdx, repeatDt);
    }
    ctx.restore();
    return;
  }

  if (scale !== 1 || rotate !== 0) {
    ctx.translate(px, py);
    ctx.rotate((rotate * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.translate(-px, -py);
  }

  switch (el.kind) {
    case "text":
      drawTextElement(ctx, el, timeSec, theme, repeatIdx, repeatDt);
      break;
    case "rect": {
      const cx = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
      const cy = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
      const w = getElementProp(el, "w", 120, timeSec, repeatIdx, repeatDt);
      const h = getElementProp(el, "h", 120, timeSec, repeatIdx, repeatDt);
      const radius = getElementProp(el, "radius", 0, timeSec, repeatIdx, repeatDt);
      const reveal = getElementProp(el, "reveal", 1, timeSec, repeatIdx, repeatDt);
      roundedRectPath(ctx, cx - w / 2, cy - h / 2, w * Math.max(0, reveal), h, radius);
      if (el.fill !== "none") {
        ctx.fillStyle = resolveColor(el.fill, theme, theme.cardBg);
        ctx.fill();
      }
      if (el.stroke || el.strokeWidth) {
        ctx.strokeStyle = resolveColor(el.stroke, theme, theme.accent);
        ctx.lineWidth = el.strokeWidth ?? 3;
        ctx.stroke();
      }
      break;
    }
    case "circle": {
      const cx = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
      const cy = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
      const r = Math.max(0, getElementProp(el, "r", 50, timeSec, repeatIdx, repeatDt));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      if (el.fill !== "none") {
        ctx.fillStyle = resolveColor(el.fill, theme, theme.accent);
        ctx.fill();
      }
      if (el.stroke || el.strokeWidth) {
        ctx.strokeStyle = resolveColor(el.stroke, theme, theme.fg);
        ctx.lineWidth = el.strokeWidth ?? 3;
        ctx.stroke();
      }
      break;
    }
    case "ring": {
      const cx = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
      const cy = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
      const r = Math.max(0, getElementProp(el, "r", 60, timeSec, repeatIdx, repeatDt));
      const width = getElementProp(el, "width", 8, timeSec, repeatIdx, repeatDt);
      const angle = getElementProp(el, "angle", 0, timeSec, repeatIdx, repeatDt);
      const sweep = getElementProp(el, "sweep", 360, timeSec, repeatIdx, repeatDt);
      const startRad = ((angle - 90) * Math.PI) / 180;
      const endRad = startRad + (sweep * Math.PI) / 180;
      ctx.strokeStyle = resolveColor(el.fill ?? el.stroke, theme, theme.accent);
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(cx, cy, r, startRad, endRad);
      ctx.stroke();
      break;
    }
    case "line": {
      const x1 = getElementProp(el, "x", 0, timeSec, repeatIdx, repeatDt);
      const y1 = getElementProp(el, "y", 0, timeSec, repeatIdx, repeatDt);
      const x2 = getElementProp(el, "x2", x1 + 100, timeSec, repeatIdx, repeatDt);
      const y2 = getElementProp(el, "y2", y1, timeSec, repeatIdx, repeatDt);
      const width = getElementProp(el, "width", 4, timeSec, repeatIdx, repeatDt);
      const draw = Math.max(0, Math.min(1, getElementProp(el, "draw", 1, timeSec, repeatIdx, repeatDt)));
      ctx.strokeStyle = resolveColor(el.fill ?? el.stroke, theme, theme.fg);
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + (x2 - x1) * draw, y1 + (y2 - y1) * draw);
      ctx.stroke();
      break;
    }
    case "burst":
      drawBurst(ctx, el, timeSec, theme, repeatIdx, repeatDt);
      break;
    case "rays":
      drawRays(ctx, el, timeSec, theme, repeatIdx, repeatDt);
      break;
    default: {
      const _exhaustive: never = el.kind;
      throw new Error(`Unsupported motion element kind: ${String(_exhaustive)}`);
    }
  }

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
  const ctx = canvas.getContext("2d");
  drawMotionFrame(ctx, scene, timeSec, theme);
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
    const col = i % columns;
    const row = Math.floor(i / columns);
    const dx = pad + col * (thumbW + pad);
    const dy = pad + row * (thumbH + pad);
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

function buildFfmpegMotionArgs(
  scene: MotionScene,
  outPath: string,
  opts: RenderMotionOptions,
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
    args.push("-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le");
    if (sfxWavPath) args.push("-c:a", "pcm_s16le", "-shortest");
    args.push(outPath);
    return args;
  }

  const base = buildFfmpegRawPipeArgs(width, height, fps, outPath, opts.preset, opts.crf);
  if (!sfxWavPath) return base;
  // Insert audio input right after pipe:0 and mux AAC audio.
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

export async function renderMotionVideo(
  scene: MotionScene,
  outPath: string,
  opts: RenderMotionOptions = {},
): Promise<string> {
  ensureCanvasFonts();
  const absOut = resolve(outPath);
  await mkdir(dirname(absOut), { recursive: true });

  const hasSfx = (opts.includeSfx ?? true) && scene.sfx.length > 0;
  let tempWavPath: string | undefined;
  if (hasSfx) {
    tempWavPath = join(dirname(absOut), `.motion-sfx-${Date.now()}.wav`);
    const pcm = synthesizeMotionSfx(scene.sfx, scene.header.duration);
    await writeFile(tempWavPath, encodeMonoWav16(pcm));
  }

  const ffmpegBin = opts.ffmpegPath ?? resolveFfmpegBin();
  const args = buildFfmpegMotionArgs(scene, absOut, opts, tempWavPath);
  const child = spawn(ffmpegBin, args, { stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  const canvas = createCanvas(scene.header.width, scene.header.height);
  const ctx = canvas.getContext("2d");
  const totalFrames = Math.max(1, Math.ceil(scene.header.duration * scene.header.fps));
  const theme = opts.theme ?? defaultTheme;

  try {
    for (let f = 0; f < totalFrames; f += 1) {
      const t = f / scene.header.fps;
      drawMotionFrame(ctx, scene, t, theme);
      const rgba = Buffer.from(ctx.getImageData(0, 0, scene.header.width, scene.header.height).data);
      if (!child.stdin.write(rgba)) {
        await once(child.stdin, "drain");
      }
    }
    child.stdin.end();

    await new Promise<void>((resolveExit, rejectExit) => {
      child.on("error", (err) => rejectExit(new Error(`${ffmpegBin} failed: ${err.message}`)));
      child.on("close", (code) => {
        if (code !== 0) {
          rejectExit(new Error(`${ffmpegBin} exited with code ${code ?? "null"}:\n${stderr.slice(-2000)}`));
        } else {
          resolveExit();
        }
      });
    });
  } finally {
    if (tempWavPath) {
      await unlink(tempWavPath).catch(() => undefined);
    }
  }

  return absOut;
}
