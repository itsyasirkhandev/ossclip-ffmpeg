import type { SKRSContext2D } from "@napi-rs/canvas";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  clamp01,
  drawRoundedRect as drawRoundedRectRaw,
  drawTextLine,
  easeOutCubic,
  fitFontSizeToWidth,
  measureLineWidth,
} from "./yoga-canvas-primitives";

const CODE_KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "import",
  "from",
  "export",
  "async",
  "await",
  "if",
  "else",
  "for",
  "while",
  "new",
  "sudo",
  "ssl_protocols",
  "ssl_ecdh_curve",
]);

export function asNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function asBoolean(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

export function drawRoundedRect(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | readonly [number, number, number, number],
  opts: { fill?: string; stroke?: string; strokeWidth?: number } = {},
): void {
  drawRoundedRectRaw(ctx, x, y, w, h, r, opts.fill, opts.stroke, opts.strokeWidth ?? 2);
}

export function drawElevatedCard(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  opts: { fill?: string; stroke?: string; strokeWidth?: number; topHighlight?: boolean } = {},
): void {
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, x, y, w, h, r, {
    fill: opts.fill ?? "#111622",
    stroke: opts.stroke ?? "#252D3F",
    strokeWidth: opts.strokeWidth ?? 1.5,
  });
  ctx.restore();

  if (opts.topHighlight !== false) {
    ctx.save();
    const rim = ctx.createLinearGradient(x + r, y + 1, x + w - r, y + 1);
    rim.addColorStop(0, "rgba(255,255,255,0)");
    rim.addColorStop(0.5, "rgba(255,255,255,0.12)");
    rim.addColorStop(1, "rgba(255,255,255,0)");
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + r, y + 1);
    ctx.lineTo(x + w - r, y + 1);
    ctx.stroke();
    ctx.restore();
  }
}

export function beginCardEntrance(
  ctx: SKRSContext2D,
  progress: number,
  offsetY: number,
  speed = 1.6,
): void {
  const p = easeOutCubic(clamp01(progress * speed));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * offsetY);
}

export function drawCenteredFittedTitle(
  ctx: SKRSContext2D,
  title: string,
  width: number,
  maxWidth: number,
  y: number,
  displayFamily: string,
  fg: string,
  maxFontSize: number,
): void {
  const titleSize = fitFontSizeToWidth(ctx, title, maxWidth, maxFontSize, 18, {
    family: displayFamily,
    weight: 800,
  });
  drawTextLine(
    ctx,
    title,
    width / 2,
    y,
    { family: displayFamily, size: titleSize, weight: 800 },
    fg,
    "center",
  );
}

export function resolveToneColor(
  tone: string,
  theme: YogaCanvasRenderContext["theme"],
  fallback?: string,
): string {
  switch (tone) {
    case "danger":
      return theme.danger;
    case "success":
      return theme.success;
    case "blue":
      return "#4F8BFF";
    case "accent":
      return theme.accent;
    default:
      return fallback ?? theme.accent;
  }
}

export function drawWrappedLinesWithHighlight(
  ctx: SKRSContext2D,
  lines: readonly string[],
  x: number,
  startY: number,
  lineHeightPx: number,
  font: { family: string; size: number; weight: number },
  fgColor: string,
  highlights: readonly { phrase: string; color: string; progress: number }[],
): number {
  let y = startY;
  for (const line of lines) {
    const lowerLine = line.toLowerCase();
    for (const hl of highlights) {
      if (!hl.phrase || hl.progress <= 0.01) continue;
      const idx = lowerLine.indexOf(hl.phrase.toLowerCase());
      if (idx === -1) continue;
      const before = line.slice(0, idx);
      const match = line.slice(idx, idx + hl.phrase.length);
      const bx = x + measureLineWidth(ctx, before, font);
      const bw = measureLineWidth(ctx, match, font) * easeOutCubic(clamp01(hl.progress));
      drawRoundedRect(ctx, bx - 6, y - font.size * 0.88, bw + 12, font.size * 1.18, 6, {
        fill: hl.color,
      });
    }
    drawTextLine(ctx, line, x, y, font, fgColor, "left");
    y += lineHeightPx;
  }
  return y;
}

function isQuotedToken(tok: string): boolean {
  return (tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"));
}

function resolveCodeTokenColor(tok: string, baseColor: string): string {
  if (CODE_KEYWORDS.has(tok)) return "#C084FC";
  if (isQuotedToken(tok)) return "#86EFAC";
  if (/^(?:[\d.]+|TLSv[\d.]+|X25519.*)$/i.test(tok)) return "#60A5FA";
  if (/^[(){}[\],;:=]$/.test(tok)) return "#94A3B8";
  return baseColor;
}

export function drawSyntaxHighlightedCode(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  font: { family: string; size: number; weight: number },
  baseColor: string,
  isCommentOrDiff: boolean,
): void {
  const trimmed = text.trimStart();
  const isComment = trimmed.startsWith("#") || trimmed.startsWith("//");
  if (isCommentOrDiff || isComment) {
    drawTextLine(ctx, text, x, y, font, isComment ? "#6E7B91" : baseColor, "left");
    return;
  }
  const tokens = text.split(/(\s+|"[^"]*"|'[^']*'|[(){}[\],;:=])/g).filter(Boolean);
  let cx = x;
  for (const tok of tokens) {
    drawTextLine(ctx, tok, cx, y, font, resolveCodeTokenColor(tok, baseColor), "left");
    cx += measureLineWidth(ctx, tok, font);
  }
}
