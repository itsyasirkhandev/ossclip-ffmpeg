import fs from "node:fs";
import { GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import { ensureCanvasFonts } from "./yoga-canvas-primitives";

/** Curated semantic font stacks guaranteed to resolve cleanly across Linux/macOS. */
export const CLIPYK_FONTS = {
  sans: '"DM Sans", "Inter", "DejaVu Sans", sans-serif',
  serif: '"Cormorant Garamond", "Caladea", Georgia, serif',
  display: '"Bebas Neue", "Anton", "DM Sans", sans-serif',
  arabic: '"Noto Naskh Arabic", "Noto Sans Arabic", "DM Sans", sans-serif',
  mono: '"JetBrains Mono", "DejaVu Sans Mono", monospace',
} as const;

let extraFontsRegistered = false;

const FONT_SEARCH_PATHS: ReadonlyArray<{ path: string; family: string }> = [
  {
    path: "/usr/share/fonts/truetype/google-fonts/DMSans-VariableFont_opsz,wght.ttf",
    family: "DM Sans",
  },
  { path: "/usr/share/fonts/truetype/google-fonts/BebasNeue-Regular.ttf", family: "Bebas Neue" },
  { path: "/usr/share/fonts/truetype/google-fonts/Anton-Regular.ttf", family: "Anton" },
  {
    path: "/usr/share/fonts/truetype/google-fonts/CormorantGaramond-VariableFont_wght.ttf",
    family: "Cormorant Garamond",
  },
  { path: "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf", family: "Noto Sans Arabic" },
  {
    path: "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf",
    family: "Noto Naskh Arabic",
  },
];

/** Register clipyk's curated sans/serif/display/Arabic font set once idempotently. */
export function registerClipykFonts(): void {
  ensureCanvasFonts();
  if (extraFontsRegistered) return;
  extraFontsRegistered = true;
  for (const entry of FONT_SEARCH_PATHS) {
    if (!fs.existsSync(entry.path)) continue;
    try {
      GlobalFonts.registerFromPath(entry.path, entry.family);
    } catch {
      // Ignore duplicate or unsupported platform font files
    }
  }
}

export type SupportedVectorEmoji =
  | "😭"
  | "😂"
  | "🤣"
  | "🔥"
  | "💀"
  | "❤️"
  | "✨"
  | "⚡"
  | "👀"
  | "📍"
  | "💯"
  | "😮";

const EMOJI_LIST: readonly SupportedVectorEmoji[] = [
  "😭",
  "😂",
  "🤣",
  "🔥",
  "💀",
  "❤️",
  "✨",
  "⚡",
  "👀",
  "📍",
  "💯",
  "😮",
];

function drawFaceTears(ctx: SKRSContext2D, emoji: "😭" | "😂" | "🤣" | "😮", r: number): void {
  if (emoji === "😭") {
    ctx.fillStyle = "#38bdf8";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * r * 0.38, -r * 0.04);
      ctx.quadraticCurveTo(side * r * 0.72, r * 0.28, side * r * 0.66, r * 0.92);
      ctx.quadraticCurveTo(side * r * 0.48, r * 1.0, side * r * 0.34, r * 0.85);
      ctx.quadraticCurveTo(side * r * 0.32, r * 0.3, side * r * 0.26, -r * 0.02);
      ctx.closePath();
      ctx.fill();
    }
  } else if (emoji === "😂" || emoji === "🤣") {
    ctx.fillStyle = "#38bdf8";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * r * 0.78, r * 0.08, r * 0.24, r * 0.14, side * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawFaceFeatures(ctx: SKRSContext2D, emoji: "😭" | "😂" | "🤣" | "😮", r: number): void {
  if (emoji === "😮") {
    ctx.fillStyle = "#3d2200";
    ctx.beginPath();
    ctx.arc(-r * 0.32, -r * 0.18, r * 0.13, 0, Math.PI * 2);
    ctx.arc(r * 0.32, -r * 0.18, r * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#5c1a1b";
    ctx.beginPath();
    ctx.ellipse(0, r * 0.32, r * 0.22, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.strokeStyle = "#3d2200";
  ctx.lineWidth = Math.max(2, r * 0.13);
  ctx.lineCap = "round";
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * r * 0.52, -r * 0.26);
    ctx.quadraticCurveTo(side * r * 0.34, -r * 0.44, side * r * 0.16, -r * 0.16);
    ctx.stroke();
  }
  ctx.fillStyle = "#5c1a1b";
  ctx.beginPath();
  ctx.ellipse(0, r * 0.32, r * 0.33, r * 0.26, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ff7888";
  ctx.beginPath();
  ctx.ellipse(0, r * 0.44, r * 0.2, r * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawFaceEmoji(
  ctx: SKRSContext2D,
  emoji: "😭" | "😂" | "🤣" | "😮",
  r: number,
  t: number,
): void {
  const wobble = emoji === "🤣" ? -0.28 + Math.sin(t * 5) * 0.07 : Math.sin(t * 4.5) * 0.06;
  ctx.rotate(wobble);

  const glow = ctx.createRadialGradient(0, 0, r * 0.35, 0, 0, r * 1.45);
  glow.addColorStop(0, "rgba(255, 204, 51, 0.34)");
  glow.addColorStop(1, "rgba(255, 204, 51, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  const fg = ctx.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.1, 0, 0, r);
  fg.addColorStop(0, "#ffe875");
  fg.addColorStop(0.7, "#ffbd24");
  fg.addColorStop(1, "#e0850f");
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#8a4b00";
  ctx.lineWidth = Math.max(1.5, r * 0.08);
  ctx.stroke();

  drawFaceTears(ctx, emoji, r);
  drawFaceFeatures(ctx, emoji, r);
}

function drawFlameEmoji(ctx: SKRSContext2D, r: number): void {
  const outer = ctx.createLinearGradient(0, -r, 0, r);
  outer.addColorStop(0, "#fbbf24");
  outer.addColorStop(0.5, "#f97316");
  outer.addColorStop(1, "#dc2626");
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.bezierCurveTo(r * 0.9, -r * 0.2, r * 0.9, r * 0.85, 0, r);
  ctx.bezierCurveTo(-r * 0.9, r * 0.85, -r * 0.9, -r * 0.2, 0, -r);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#fef08a";
  ctx.beginPath();
  ctx.ellipse(0, r * 0.35, r * 0.34, r * 0.44, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawSymbolEmoji(
  ctx: SKRSContext2D,
  emoji: Exclude<SupportedVectorEmoji, "😭" | "😂" | "🤣" | "😮">,
  r: number,
  size: number,
): void {
  if (emoji === "🔥") {
    drawFlameEmoji(ctx, r);
    return;
  }
  if (emoji === "📍") {
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.moveTo(0, r);
    ctx.bezierCurveTo(-r * 0.85, r * 0.2, -r * 0.85, -r * 0.85, 0, -r * 0.95);
    ctx.bezierCurveTo(r * 0.85, -r * 0.85, r * 0.85, r * 0.2, 0, r);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, -r * 0.28, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  if (emoji === "⚡") {
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.moveTo(r * 0.15, -r);
    ctx.lineTo(-r * 0.65, r * 0.1);
    ctx.lineTo(-r * 0.05, r * 0.1);
    ctx.lineTo(-r * 0.2, r);
    ctx.lineTo(r * 0.65, -r * 0.12);
    ctx.lineTo(r * 0.05, -r * 0.12);
    ctx.closePath();
    ctx.fill();
    return;
  }
  if (emoji === "✨") {
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.closePath();
    ctx.fill();
    return;
  }
  if (emoji === "❤️") {
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.moveTo(0, r * 0.85);
    ctx.bezierCurveTo(-r * 1.1, r * 0.15, -r * 0.95, -r * 0.85, 0, -r * 0.3);
    ctx.bezierCurveTo(r * 0.95, -r * 0.85, r * 1.1, r * 0.15, 0, r * 0.85);
    ctx.closePath();
    ctx.fill();
    return;
  }

  ctx.fillStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0f172a";
  ctx.font = `700 ${Math.round(size * 0.46)}px ${CLIPYK_FONTS.sans}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(emoji === "💯" ? "100" : emoji, 0, 1);
}

/** Draw crisp, high-craft vector emojis directly onto a Skia canvas. */
export function drawVectorEmoji(
  ctx: SKRSContext2D,
  emoji: SupportedVectorEmoji,
  cx: number,
  cy: number,
  size: number,
  t = 0,
): void {
  const r = size * 0.48;
  ctx.save();
  ctx.translate(cx, cy);
  if (emoji === "😭" || emoji === "😂" || emoji === "🤣" || emoji === "😮") {
    drawFaceEmoji(ctx, emoji, r, t);
  } else {
    drawSymbolEmoji(ctx, emoji, r, size);
  }
  ctx.restore();
}

export type RichTextRun =
  | { kind: "text"; text: string }
  | { kind: "emoji"; emoji: SupportedVectorEmoji };

function matchEmojiAt(input: string, cursor: number): SupportedVectorEmoji | null {
  for (const candidate of EMOJI_LIST) {
    if (input.startsWith(candidate, cursor)) return candidate;
  }
  return null;
}

/** Split a string into plain text runs and supported vector emoji runs. */
export function parseRichTextRuns(input: string): RichTextRun[] {
  const runs: RichTextRun[] = [];
  let cursor = 0;
  let buffer = "";

  while (cursor < input.length) {
    const matched = matchEmojiAt(input, cursor);
    if (matched) {
      if (buffer.length > 0) {
        runs.push({ kind: "text", text: buffer });
        buffer = "";
      }
      runs.push({ kind: "emoji", emoji: matched });
      cursor += matched.length;
    } else {
      buffer += input[cursor]!;
      cursor++;
    }
  }

  if (buffer.length > 0) runs.push({ kind: "text", text: buffer });
  return runs;
}

export interface DrawRichTextOptions {
  font: string;
  color: string;
  emojiSize: number;
  align?: "left" | "center" | "right";
  shadowColor?: string;
  shadowOffsetY?: number;
  timeSec?: number;
}

/** Measure total pixel width of a string containing inline vector emojis. */
export function measureRichTextWidth(
  ctx: SKRSContext2D,
  text: string,
  font: string,
  emojiSize: number,
): number {
  ctx.save();
  ctx.font = font;
  let total = 0;
  for (const run of parseRichTextRuns(text)) {
    total += run.kind === "text" ? ctx.measureText(run.text).width : emojiSize * 1.15;
  }
  ctx.restore();
  return total;
}

function alignedStartX(x: number, totalWidth: number, align: "left" | "center" | "right"): number {
  if (align === "center") return x - totalWidth / 2;
  if (align === "right") return x - totalWidth;
  return x;
}

function drawTextRun(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  opts: DrawRichTextOptions,
): number {
  if (opts.shadowColor) {
    ctx.fillStyle = opts.shadowColor;
    ctx.fillText(text, x + 2, y + (opts.shadowOffsetY ?? 3));
  }
  ctx.fillStyle = opts.color;
  ctx.fillText(text, x, y);
  return ctx.measureText(text).width;
}

/** Draw text with crisp inline vector emojis aligned cleanly on the vertical middle. */
export function drawTextWithEmojis(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  opts: DrawRichTextOptions,
): number {
  const runs = parseRichTextRuns(text);
  const totalWidth = measureRichTextWidth(ctx, text, opts.font, opts.emojiSize);
  let curX = alignedStartX(x, totalWidth, opts.align ?? "left");

  ctx.save();
  ctx.font = opts.font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  for (const run of runs) {
    if (run.kind === "text") {
      curX += drawTextRun(ctx, run.text, curX, y, opts);
    } else {
      const slot = opts.emojiSize * 1.15;
      drawVectorEmoji(ctx, run.emoji, curX + slot / 2, y, opts.emojiSize, opts.timeSec ?? 0);
      curX += slot;
    }
  }

  ctx.restore();
  return totalWidth;
}
