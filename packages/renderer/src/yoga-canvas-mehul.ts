import type { SKRSContext2D } from "@napi-rs/canvas";
import { asArray, asRecord, asString } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  clamp01,
  drawRoundedRect as drawRoundedRectRaw,
  drawTextLine,
  drawTrafficLights,
  easeOutCubic,
  fitFontSizeToWidth,
  measureLineWidth,
  resolveCanvasFonts,
  staggerAlpha,
  wrapTextCanvas,
} from "./yoga-canvas-primitives";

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

function resolveToneColor(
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

function drawWrappedLinesWithHighlight(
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

/**
 * 1. SocialPostCard — X/Twitter post or security advisory card with animated phrase highlight.
 */
export function drawSocialPostCard({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const author = asString(props.author) || "Update";
  const handle = asString(props.handle) || "@update";
  const verified = asBoolean(props.verified, true);
  const body = asString(props.body);
  const highlightPhrase = asString(props.highlightPhrase).trim();
  const highlightColor = asString(props.highlightColor) || `${theme.accent}44`;
  const date = asString(props.date);
  const likes = asString(props.likes);
  const reposts = asString(props.reposts);
  const views = asString(props.views);

  const pad = 36;
  const cardX = 20;
  const cardW = Math.max(220, width - cardX * 2);
  const innerW = cardW - pad * 2;
  const bodyFont = { family: displayFamily, size: 32, weight: 500 };
  const bodyLines = wrapTextCanvas(ctx, body, innerW, bodyFont).slice(0, 7);
  const lineH = 44;

  const headerH = 74;
  const bodyH = bodyLines.length * lineH;
  const footerH = date || likes || reposts || views ? 64 : 12;
  const cardH = pad + headerH + 22 + bodyH + 24 + footerH + 16;

  const p = easeOutCubic(clamp01(progress * 1.6));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 24);

  drawElevatedCard(ctx, cardX, 16, cardW, cardH, 22, {
    fill: "#10141F",
    stroke: "#262F42",
    strokeWidth: 1.5,
  });

  // Avatar circle with subtle gradient & monogram
  const avR = 30;
  const avCx = cardX + pad + avR;
  const avCy = 16 + pad + avR;
  ctx.save();
  const avGrad = ctx.createLinearGradient(avCx - avR, avCy - avR, avCx + avR, avCy + avR);
  avGrad.addColorStop(0, theme.accent);
  avGrad.addColorStop(1, theme.accent2 ?? theme.accent);
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
  ctx.fillStyle = avGrad;
  ctx.fill();
  ctx.restore();
  drawTextLine(
    ctx,
    author.slice(0, 2).toUpperCase(),
    avCx,
    avCy + 9,
    { family: displayFamily, size: 23, weight: 800 },
    "#0A0D14",
    "center",
  );

  // Author + Verified badge + Handle
  const nameX = avCx + avR + 18;
  const nameFont = { family: displayFamily, size: 28, weight: 700 };
  drawTextLine(ctx, author, nameX, avCy - 2, nameFont, theme.fg, "left");
  if (verified) {
    const badgeX = nameX + measureLineWidth(ctx, author, nameFont) + 18;
    const badgeY = avCy - 10;
    ctx.save();
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 11, 0, Math.PI * 2);
    ctx.fillStyle = "#1D9BF0";
    ctx.fill();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(badgeX - 5, badgeY);
    ctx.lineTo(badgeX - 1, badgeY + 4);
    ctx.lineTo(badgeX + 5, badgeY - 4);
    ctx.stroke();
    ctx.restore();
  }
  drawTextLine(
    ctx,
    handle,
    nameX,
    avCy + 28,
    { family: monoFamily, size: 21, weight: 500 },
    theme.muted,
    "left",
  );

  // Body + animated highlight sweep
  const hlProg = clamp01((progress - 0.2) * 2.3);
  const bodyStartY = 16 + pad + headerH + 34;
  drawWrappedLinesWithHighlight(
    ctx,
    bodyLines,
    cardX + pad,
    bodyStartY,
    lineH,
    bodyFont,
    "#F4F6FA",
    highlightPhrase ? [{ phrase: highlightPhrase, color: highlightColor, progress: hlProg }] : [],
  );

  // Footer divider + stats
  if (date || likes || reposts || views) {
    const divY = bodyStartY + bodyH + 10;
    ctx.save();
    ctx.strokeStyle = "#222A3B";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cardX + pad, divY);
    ctx.lineTo(cardX + cardW - pad, divY);
    ctx.stroke();
    ctx.restore();

    const metaParts = [
      date,
      reposts ? `↻ ${reposts}` : "",
      likes ? `♥ ${likes}` : "",
      views ? `${views} Views` : "",
    ].filter(Boolean);
    const footerStr = metaParts.join("  ·  ");
    const footerSize = fitFontSizeToWidth(ctx, footerStr, innerW, 20, 13, {
      family: monoFamily,
      weight: 500,
    });
    drawTextLine(
      ctx,
      footerStr,
      cardX + pad,
      divY + 38,
      { family: monoFamily, size: footerSize, weight: 500 },
      theme.muted,
      "left",
    );
  }

  ctx.restore();
  return cardH + 32;
}

/**
 * 2. BrowserDocCard — Browser window with URL bar & animated multi-color doc highlights.
 */
export function drawBrowserDocCard({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const url = asString(props.url) || "docs.example.com";
  const heading = asString(props.heading) || asString(props.title) || "Documentation";
  const body = asString(props.body);
  const light = asString(props.themeMode) !== "dark";
  const rawHighlights = asArray(props.highlights)
    .map((h) => asRecord(h))
    .filter((h): h is Record<string, unknown> => h !== null);
  const fallbackHighlight = asString(props.highlightPhrase).trim();

  const cardX = 16;
  const cardW = Math.max(220, width - cardX * 2);
  const pad = 34;
  const innerW = cardW - pad * 2;
  const chromeH = 60;

  // Auto-fit heading across up to 3 lines so long titles never silently drop words
  let headingSize = 35;
  let headingFont = { family: displayFamily, size: headingSize, weight: 800 };
  let headingLines = wrapTextCanvas(ctx, heading, innerW, headingFont);
  while (headingLines.length > 3 && headingSize > 22) {
    headingSize -= 2;
    headingFont = { family: displayFamily, size: headingSize, weight: 800 };
    headingLines = wrapTextCanvas(ctx, heading, innerW, headingFont);
  }
  headingLines = headingLines.slice(0, 3);
  const headingLineH = Math.round(headingSize * 1.26);

  const bodyFont = { family: displayFamily, size: 28, weight: 500 };
  const bodyLines = wrapTextCanvas(ctx, body, innerW, bodyFont).slice(0, 8);
  const bodyLineH = 42;
  const cardH =
    chromeH + 34 + headingLines.length * headingLineH + 18 + bodyLines.length * bodyLineH + 34;

  const p = easeOutCubic(clamp01(progress * 1.7));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 20);

  const bgFill = light ? "#F8FAFC" : "#10141F";
  const chromeFill = light ? "#EBEEF5" : "#181E2C";
  const strokeCol = light ? "#CBD5E1" : "#283145";
  const fgCol = light ? "#0F172A" : "#F4F6FA";
  const subCol = light ? "#334155" : "#D4D9E6";

  drawElevatedCard(ctx, cardX, 16, cardW, cardH, 20, {
    fill: bgFill,
    stroke: strokeCol,
    strokeWidth: 2,
    topHighlight: !light,
  });
  drawRoundedRect(ctx, cardX, 16, cardW, chromeH, [20, 20, 0, 0], { fill: chromeFill });
  drawTrafficLights(ctx, cardX + 26, 16 + chromeH / 2, 22, 7, ["#EF4444", "#F59E0B", "#10B981"]);

  // URL pill (strictly clear of traffic lights on the left)
  const urlX = cardX + 94;
  const urlW = Math.max(120, cardW - 114);
  drawRoundedRect(ctx, urlX, 16 + 12, urlW, 36, 10, {
    fill: light ? "#FFFFFF" : "#0B0E17",
    stroke: strokeCol,
    strokeWidth: 1,
  });
  const urlFont = { family: monoFamily, size: 16, weight: 500 };
  const maxUrlW = Math.max(60, urlW - 32);
  let displayUrl = url;
  if (measureLineWidth(ctx, displayUrl, urlFont) > maxUrlW) {
    while (displayUrl.length > 6 && measureLineWidth(ctx, `${displayUrl}…`, urlFont) > maxUrlW) {
      displayUrl = displayUrl.slice(0, -1);
    }
    displayUrl = `${displayUrl}…`;
  }
  drawTextLine(
    ctx,
    displayUrl,
    urlX + urlW / 2,
    16 + 36,
    urlFont,
    light ? "#475569" : "#94A3B8",
    "center",
  );

  // Heading
  let y = 16 + chromeH + 52;
  for (const hl of headingLines) {
    drawTextLine(ctx, hl, cardX + pad, y, headingFont, fgCol, "left");
    y += headingLineH;
  }
  y += 12;

  // Body with staggered highlighter sweeps (like Mehul's doc highlight sweeps)
  const mappedHl =
    rawHighlights.length > 0
      ? rawHighlights.map((h, i) => {
          const tone = asString(h.color) || "blue";
          const base =
            tone === "danger"
              ? "#FDA4AF"
              : tone === "success"
                ? "#86EFAC"
                : tone === "blue"
                  ? "#93C5FD"
                  : "#FDE047";
          return {
            phrase: asString(h.text),
            color: light ? `${base}99` : `${base}44`,
            progress: clamp01((progress - 0.16 - i * 0.14) * 2.4),
          };
        })
      : fallbackHighlight
        ? [
            {
              phrase: fallbackHighlight,
              color: light ? "#93C5FD99" : "#93C5FD44",
              progress: clamp01((progress - 0.18) * 2.4),
            },
          ]
        : [];

  drawWrappedLinesWithHighlight(
    ctx,
    bodyLines,
    cardX + pad,
    y,
    bodyLineH,
    bodyFont,
    subCol,
    mappedHl,
  );

  ctx.restore();
  return cardH + 32;
}

/**
 * 3. RadialGauge — Open-stage semicircular/ring dial for CVSS scores, tokens/s, hype meters.
 */
export function drawRadialGauge({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title) || "SCORE";
  const value = asNumber(props.value, 9.7);
  const min = asNumber(props.min, 0);
  const defaultMax = value > 10 ? 100 : 10;
  const max = Math.max(min + 0.001, asNumber(props.max, defaultMax));
  const unit = asString(props.unit) || asString(props.verdict);
  const subtitle = asString(props.subtitle) || asString(props.caption);
  const minLabel = asString(props.minLabel) || asString(props.leftLabel) || String(min);
  const maxLabel = asString(props.maxLabel) || asString(props.rightLabel) || String(max);
  const tone = asString(props.tone) || "accent";
  const style = asString(props.style) || "semi";
  const displayValue = asString(props.displayValue);

  const frac = clamp01((value - min) / (max - min));
  const eased = easeOutCubic(clamp01(progress * 1.4));
  const animFrac = frac * eased;
  const curVal = min + (value - min) * eased;
  const formattedVal =
    displayValue && progress > 0.85
      ? displayValue
      : Number.isInteger(value)
        ? String(Math.round(curVal))
        : curVal.toFixed(1);

  const activeColor = resolveToneColor(tone, theme);
  const cx = width / 2;

  if (style === "ring") {
    const r = Math.min(180, width * 0.24);
    const cy = r + 72;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = "#1E2534";
    ctx.lineWidth = 22;
    ctx.stroke();

    ctx.save();
    ctx.shadowColor = activeColor;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * animFrac);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 22;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();

    drawTextLine(
      ctx,
      title,
      cx,
      cy - 54,
      { family: monoFamily, size: 22, weight: 600 },
      theme.muted,
      "center",
    );
    drawTextLine(
      ctx,
      formattedVal,
      cx,
      cy + 28,
      { family: displayFamily, size: 96, weight: 900 },
      theme.fg,
      "center",
    );
    if (unit || subtitle) {
      drawTextLine(
        ctx,
        unit || subtitle,
        cx,
        cy + 74,
        { family: monoFamily, size: 22, weight: 600 },
        activeColor,
        "center",
      );
    }
    ctx.restore();
    return cy + r + 52;
  }

  // Semicircular open-stage gauge (matches Mehul's CVSS / rating arc)
  const r = Math.min(210, width * 0.28);
  const cy = r + 102;
  ctx.save();

  // Subtle radial tick marks inside arc
  const ticks = 18;
  for (let i = 0; i <= ticks; i++) {
    const a = Math.PI + (Math.PI * i) / ticks;
    const isMajor = i % 3 === 0;
    const r0 = r - (isMajor ? 34 : 28);
    const r1 = r - 20;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.strokeStyle = i / ticks <= animFrac ? `${activeColor}88` : "#252D3F";
    ctx.lineWidth = isMajor ? 2.5 : 1.5;
    ctx.stroke();
  }

  // Track arc
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI, Math.PI * 2);
  ctx.strokeStyle = "#1E2534";
  ctx.lineWidth = 28;
  ctx.lineCap = "round";
  ctx.stroke();

  // Active gradient arc with subtle glow
  const arcGrad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
  arcGrad.addColorStop(0, tone === "danger" ? "#F59E0B" : (theme.accent2 ?? activeColor));
  arcGrad.addColorStop(1, activeColor);
  ctx.save();
  ctx.shadowColor = activeColor;
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI, Math.PI + Math.PI * animFrac);
  ctx.strokeStyle = arcGrad;
  ctx.lineWidth = 28;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  // Glowing white indicator tip
  const ang = Math.PI + Math.PI * animFrac;
  const dotX = cx + Math.cos(ang) * r;
  const dotY = cy + Math.sin(ang) * r;
  ctx.save();
  ctx.shadowColor = "#FFFFFF";
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 11, 0, Math.PI * 2);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.restore();

  const maxW = Math.max(200, width - 48);
  const titleUpper = title.toUpperCase();
  const titleSize = fitFontSizeToWidth(ctx, titleUpper, maxW, 24, 15, {
    family: monoFamily,
    weight: 700,
  });
  drawTextLine(
    ctx,
    titleUpper,
    cx,
    cy - r - 38,
    { family: monoFamily, size: titleSize, weight: 700 },
    theme.muted,
    "center",
  );
  const centerText = unit ? unit : formattedVal;
  const centerSize = fitFontSizeToWidth(ctx, centerText, Math.min(maxW, r * 1.32), 78, 26, {
    family: displayFamily,
    weight: 900,
  });
  drawTextLine(
    ctx,
    centerText,
    cx,
    cy + 6,
    { family: displayFamily, size: centerSize, weight: 900 },
    theme.fg,
    "center",
  );
  drawTextLine(
    ctx,
    minLabel,
    cx - r,
    cy + 46,
    { family: monoFamily, size: 19, weight: 600 },
    theme.muted,
    "center",
  );
  drawTextLine(
    ctx,
    maxLabel,
    cx + r,
    cy + 46,
    { family: monoFamily, size: 19, weight: 600 },
    activeColor,
    "center",
  );
  if (subtitle) {
    const subSize = fitFontSizeToWidth(ctx, subtitle, maxW, 24, 14, {
      family: displayFamily,
      weight: 600,
    });
    drawTextLine(
      ctx,
      subtitle,
      cx,
      cy + 86,
      { family: displayFamily, size: subSize, weight: 600 },
      theme.muted,
      "center",
    );
  }
  ctx.restore();
  return cy + (subtitle ? 116 : 76);
}

/**
 * 4. PodiumCompare — 3D monolith podiums or side-by-side spotlight comparison cards.
 */
export function drawPodiumCompare({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title);
  const mode = asString(props.mode) || "podium";
  const badgeText = asString(props.badgeText);
  const items = asArray(props.items)
    .map((x) => asRecord(x))
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, 4);

  if (items.length === 0) return 0;

  let topY = 20;
  if (badgeText) {
    const bw = Math.min(320, width * 0.52);
    drawRoundedRect(ctx, (width - bw) / 2, topY, bw, 50, 25, {
      fill: "#141A28",
      stroke: theme.accent,
      strokeWidth: 1.5,
    });
    drawTextLine(
      ctx,
      badgeText,
      width / 2,
      topY + 33,
      { family: displayFamily, size: 22, weight: 800 },
      theme.fg,
      "center",
    );
    topY += 72;
  }
  if (title) {
    const titleSize = fitFontSizeToWidth(ctx, title, Math.max(200, width - 64), 34, 18, {
      family: displayFamily,
      weight: 800,
    });
    drawTextLine(
      ctx,
      title,
      width / 2,
      topY + 34,
      { family: displayFamily, size: titleSize, weight: 800 },
      theme.fg,
      "center",
    );
    topY += 62;
  }

  const gap = 22;
  const sidePad = 28;
  const colW = Math.floor((width - sidePad * 2 - gap * (items.length - 1)) / items.length);
  const maxBarH = mode === "plans" ? 236 : 310;
  const baseY = topY + maxBarH + 38;

  items.forEach((item, i) => {
    const alpha = staggerAlpha(progress, i, items.length);
    const rise = easeOutCubic(alpha);
    const highlighted = asBoolean(item.highlighted, false);
    const ratio = mode === "plans" ? (highlighted ? 1.0 : 0.88) : asNumber(item.heightRatio, 0.72);
    const h = Math.max(48, Math.round(maxBarH * clamp01(ratio) * rise));
    const x = sidePad + i * (colW + gap);
    const y = baseY - h;
    const baseFill = asString(item.color) || (highlighted ? theme.accent : "#131826");
    const stroke = highlighted ? theme.accent : "#262F42";
    const isLightFill = highlighted && baseFill === theme.accent;
    const textCol = isLightFill ? "#0A0D14" : theme.fg;

    ctx.save();
    ctx.globalAlpha = highlighted ? 1 : 0.62 * alpha;

    // Subtle elevation & vertical depth gradient
    ctx.save();
    if (highlighted) {
      ctx.shadowColor = `${baseFill}55`;
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 8;
    }
    const cardGrad = ctx.createLinearGradient(x, y, x, y + h);
    cardGrad.addColorStop(0, baseFill);
    cardGrad.addColorStop(1, highlighted ? baseFill : "#0E121D");
    ctx.fillStyle = cardGrad;
    drawRoundedRect(ctx, x, y, colW, h, 20, {
      stroke,
      strokeWidth: highlighted ? 2.5 : 1.5,
    });
    ctx.beginPath();
    ctx.roundRect(x, y, colW, h, 20);
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = highlighted ? 2.5 : 1.5;
    ctx.stroke();
    ctx.restore();

    // Top inner highlight bevel
    ctx.save();
    ctx.strokeStyle = highlighted ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.1)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 20, y + 2);
    ctx.lineTo(x + colW - 20, y + 2);
    ctx.stroke();
    ctx.restore();

    const name = asString(item.name);
    const rank =
      typeof item.rank === "number" || typeof item.rank === "string" ? String(item.rank) : "";
    const metric = asString(item.metric);
    const sublabel = asString(item.sublabel);

    if (mode === "podium" && rank) {
      drawTextLine(
        ctx,
        rank,
        x + colW / 2,
        y + Math.min(h * 0.56, 130),
        { family: displayFamily, size: 76, weight: 900 },
        textCol,
        "center",
      );
      const nameSize = fitFontSizeToWidth(ctx, name, colW - 16, 24, 14, {
        family: displayFamily,
        weight: 700,
      });
      drawTextLine(
        ctx,
        name,
        x + colW / 2,
        y - 18,
        { family: displayFamily, size: nameSize, weight: 700 },
        highlighted ? theme.accent : theme.fg,
        "center",
      );
    } else {
      const nameSize = fitFontSizeToWidth(ctx, name, colW - 28, 25, 16, {
        family: displayFamily,
        weight: 800,
      });
      const nameFont = { family: displayFamily, size: nameSize, weight: 800 };
      const wrapped = wrapTextCanvas(ctx, name, colW - 28, nameFont).slice(0, 2);
      wrapped.forEach((wl, li) => {
        drawTextLine(ctx, wl, x + colW / 2, y + 54 + li * 32, nameFont, textCol, "center");
      });
      if (metric) {
        const metricSize = fitFontSizeToWidth(ctx, metric, colW - 28, 44, 22, {
          family: displayFamily,
          weight: 900,
        });
        drawTextLine(
          ctx,
          metric,
          x + colW / 2,
          y + h - 42,
          { family: displayFamily, size: metricSize, weight: 900 },
          textCol,
          "center",
        );
      }
    }
    if (sublabel) {
      const subSize = fitFontSizeToWidth(ctx, sublabel, colW - 12, 19, 13, {
        family: monoFamily,
        weight: 500,
      });
      drawTextLine(
        ctx,
        sublabel,
        x + colW / 2,
        baseY + 34,
        { family: monoFamily, size: subSize, weight: 500 },
        highlighted ? theme.fg : theme.muted,
        "center",
      );
    }
    ctx.restore();
  });

  return baseY + 56;
}
