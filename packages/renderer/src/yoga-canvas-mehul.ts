import type { Image, SKRSContext2D } from "@napi-rs/canvas";
import { asArray, asRecord, asString } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  clamp01,
  drawTextLine,
  drawTrafficLights,
  easeOutCubic,
  fitFontSizeToWidth,
  measureLineWidth,
  resolveCanvasFonts,
  wrapTextCanvas,
} from "./yoga-canvas-primitives";
import {
  asBoolean,
  asNumber,
  beginCardEntrance,
  drawElevatedCard,
  drawRoundedRect,
  drawWrappedLinesWithHighlight,
  resolveToneColor,
} from "./yoga-canvas-mehul-shared";

function drawXLogoMark(ctx: SKRSContext2D, rightX: number, topY: number, size: number): void {
  ctx.save();
  ctx.translate(rightX - size, topY);
  const s = size / 24;
  ctx.scale(s, s);
  ctx.fillStyle = "#E7E9EA";
  ctx.beginPath();
  ctx.moveTo(18.244, 2.25);
  ctx.lineTo(21.552, 2.25);
  ctx.lineTo(14.325, 10.51);
  ctx.lineTo(22.827, 21.75);
  ctx.lineTo(16.17, 21.75);
  ctx.lineTo(10.956, 14.933);
  ctx.lineTo(4.99, 21.75);
  ctx.lineTo(1.68, 21.75);
  ctx.lineTo(9.41, 12.915);
  ctx.lineTo(1.254, 2.25);
  ctx.lineTo(8.08, 2.25);
  ctx.lineTo(12.793, 8.481);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#0D111A";
  ctx.beginPath();
  ctx.moveTo(17.083, 19.77);
  ctx.lineTo(18.916, 19.77);
  ctx.lineTo(7.084, 4.126);
  ctx.lineTo(5.117, 4.126);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSocialAvatar(
  ctx: SKRSContext2D,
  avCx: number,
  avCy: number,
  avR: number,
  author: string,
  displayFamily: string,
  theme: YogaCanvasRenderContext["theme"],
  image?: Image,
): void {
  if (image) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(avCx - avR, avCy - avR, avR * 2, avR * 2);
    ctx.drawImage(image, avCx - avR, avCy - avR, avR * 2, avR * 2);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
    ctx.strokeStyle = "#2F3542";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
    return;
  }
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
}

function drawSocialHeader(
  ctx: SKRSContext2D,
  opts: {
    cardX: number;
    pad: number;
    author: string;
    handle: string;
    verified: boolean;
    displayFamily: string;
    monoFamily: string;
    theme: YogaCanvasRenderContext["theme"];
    image?: Image;
  },
): void {
  const { cardX, pad, author, handle, verified, displayFamily, monoFamily, theme, image } = opts;
  const avR = 30;
  const avCx = cardX + pad + avR;
  const avCy = 16 + pad + avR;
  drawSocialAvatar(ctx, avCx, avCy, avR, author, displayFamily, theme, image);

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
}

function drawSocialFooter(
  ctx: SKRSContext2D,
  opts: {
    cardX: number;
    cardW: number;
    pad: number;
    innerW: number;
    divY: number;
    metaParts: readonly string[];
    monoFamily: string;
    mutedColor: string;
  },
): void {
  const { cardX, cardW, pad, innerW, divY, metaParts, monoFamily, mutedColor } = opts;
  ctx.save();
  ctx.strokeStyle = "#222A3B";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardX + pad, divY);
  ctx.lineTo(cardX + cardW - pad, divY);
  ctx.stroke();
  ctx.restore();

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
    mutedColor,
    "left",
  );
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
  image,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const author = asString(props.author) || "Update";
  const handle = asString(props.handle) || "@update";
  const verified = asBoolean(props.verified, true);
  const body = asString(props.body);
  const highlightPhrase = asString(props.highlightPhrase).trim();
  const highlightColor = asString(props.highlightColor) || `${theme.accent}44`;
  const metaParts = [
    asString(props.date),
    asString(props.reposts) ? `↻ ${asString(props.reposts)}` : "",
    asString(props.likes) ? `♥ ${asString(props.likes)}` : "",
    asString(props.views) ? `${asString(props.views)} Views` : "",
  ].filter(Boolean);

  const pad = 36;
  const cardX = 20;
  const cardW = Math.max(220, width - cardX * 2);
  const innerW = cardW - pad * 2;
  const bodyFont = { family: displayFamily, size: 32, weight: 500 };
  const bodyLines = wrapTextCanvas(ctx, body, innerW, bodyFont).slice(0, 7);
  const lineH = 44;
  const headerH = 74;
  const bodyH = bodyLines.length * lineH;
  const cardH = pad + headerH + 22 + bodyH + 24 + (metaParts.length > 0 ? 64 : 12) + 16;

  beginCardEntrance(ctx, progress, 24);
  drawElevatedCard(ctx, cardX, 16, cardW, cardH, 22, {
    fill: "#0D111A",
    stroke: "#2F3542",
    strokeWidth: 1.5,
  });
  drawSocialHeader(ctx, {
    cardX,
    pad,
    author,
    handle,
    verified,
    displayFamily,
    monoFamily,
    theme,
    image,
  });
  drawXLogoMark(ctx, cardX + cardW - pad, 16 + pad + 6, 30);

  const bodyStartY = 16 + pad + headerH + 34;
  const hl = highlightPhrase
    ? [
        {
          phrase: highlightPhrase,
          color: highlightColor,
          progress: clamp01((progress - 0.2) * 2.3),
        },
      ]
    : [];
  drawWrappedLinesWithHighlight(
    ctx,
    bodyLines,
    cardX + pad,
    bodyStartY,
    lineH,
    bodyFont,
    "#F4F6FA",
    hl,
  );

  if (metaParts.length > 0) {
    drawSocialFooter(ctx, {
      cardX,
      cardW,
      pad,
      innerW,
      divY: bodyStartY + bodyH + 10,
      metaParts,
      monoFamily,
      mutedColor: theme.muted,
    });
  }

  ctx.restore();
  return cardH + 32;
}

function fitHeadingLines(
  ctx: SKRSContext2D,
  heading: string,
  innerW: number,
  displayFamily: string,
): { lines: string[]; font: { family: string; size: number; weight: number }; lineH: number } {
  let size = 35;
  let font = { family: displayFamily, size, weight: 800 };
  let lines = wrapTextCanvas(ctx, heading, innerW, font);
  while (lines.length > 3 && size > 22) {
    size -= 2;
    font = { family: displayFamily, size, weight: 800 };
    lines = wrapTextCanvas(ctx, heading, innerW, font);
  }
  return { lines: lines.slice(0, 3), font, lineH: Math.round(size * 1.26) };
}

function truncateUrlToWidth(
  ctx: SKRSContext2D,
  url: string,
  maxUrlW: number,
  font: { family: string; size: number; weight: number },
): string {
  if (measureLineWidth(ctx, url, font) <= maxUrlW) return url;
  let out = url;
  while (out.length > 6 && measureLineWidth(ctx, `${out}…`, font) > maxUrlW) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

const BROWSER_HL_COLORS: Record<string, string> = {
  danger: "#FDA4AF",
  success: "#86EFAC",
  blue: "#93C5FD",
};

function resolveBrowserHighlights(
  props: Record<string, unknown>,
  light: boolean,
  progress: number,
): Array<{ phrase: string; color: string; progress: number }> {
  const raw = asArray(props.highlights)
    .map((h) => asRecord(h))
    .filter((h): h is Record<string, unknown> => h !== null);
  const alphaHex = light ? "99" : "44";
  if (raw.length > 0) {
    return raw.map((h, i) => {
      const base = BROWSER_HL_COLORS[asString(h.color) || "blue"] ?? "#FDE047";
      return {
        phrase: asString(h.text),
        color: `${base}${alphaHex}`,
        progress: clamp01((progress - 0.16 - i * 0.14) * 2.4),
      };
    });
  }
  const fallback = asString(props.highlightPhrase).trim();
  return fallback
    ? [
        {
          phrase: fallback,
          color: `#93C5FD${alphaHex}`,
          progress: clamp01((progress - 0.18) * 2.4),
        },
      ]
    : [];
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

  const cardX = 16;
  const cardW = Math.max(220, width - cardX * 2);
  const pad = 34;
  const innerW = cardW - pad * 2;
  const chromeH = 60;
  const fittedHeading = fitHeadingLines(ctx, heading, innerW, displayFamily);
  const bodyFont = { family: displayFamily, size: 28, weight: 500 };
  const bodyLines = wrapTextCanvas(ctx, body, innerW, bodyFont).slice(0, 8);
  const bodyLineH = 42;
  const cardH =
    chromeH +
    34 +
    fittedHeading.lines.length * fittedHeading.lineH +
    18 +
    bodyLines.length * bodyLineH +
    34;

  beginCardEntrance(ctx, progress, 20, 1.7);
  const strokeCol = light ? "#CBD5E1" : "#283145";
  drawElevatedCard(ctx, cardX, 16, cardW, cardH, 20, {
    fill: light ? "#F8FAFC" : "#10141F",
    stroke: strokeCol,
    strokeWidth: 2,
    topHighlight: !light,
  });
  drawRoundedRect(ctx, cardX, 16, cardW, chromeH, [20, 20, 0, 0], {
    fill: light ? "#EBEEF5" : "#181E2C",
  });
  drawTrafficLights(ctx, cardX + 26, 16 + chromeH / 2, 22, 7, ["#EF4444", "#F59E0B", "#10B981"]);

  const urlX = cardX + 94;
  const urlW = Math.max(120, cardW - 114);
  drawRoundedRect(ctx, urlX, 28, urlW, 36, 10, {
    fill: light ? "#FFFFFF" : "#0B0E17",
    stroke: strokeCol,
    strokeWidth: 1,
  });
  const urlFont = { family: monoFamily, size: 16, weight: 500 };
  const displayUrl = truncateUrlToWidth(ctx, url, Math.max(60, urlW - 32), urlFont);
  drawTextLine(
    ctx,
    displayUrl,
    urlX + urlW / 2,
    52,
    urlFont,
    light ? "#475569" : "#94A3B8",
    "center",
  );

  let y = 16 + chromeH + 52;
  const fgCol = light ? "#0F172A" : "#F4F6FA";
  for (const hl of fittedHeading.lines) {
    drawTextLine(ctx, hl, cardX + pad, y, fittedHeading.font, fgCol, "left");
    y += fittedHeading.lineH;
  }

  drawWrappedLinesWithHighlight(
    ctx,
    bodyLines,
    cardX + pad,
    y + 12,
    bodyLineH,
    bodyFont,
    light ? "#334155" : "#D4D9E6",
    resolveBrowserHighlights(props, light, progress),
  );

  ctx.restore();
  return cardH + 32;
}

function drawRingGauge(
  ctx: SKRSContext2D,
  opts: {
    cx: number;
    width: number;
    animFrac: number;
    activeColor: string;
    title: string;
    formattedVal: string;
    footer: string;
    displayFamily: string;
    monoFamily: string;
    theme: YogaCanvasRenderContext["theme"];
  },
): number {
  const {
    cx,
    width,
    animFrac,
    activeColor,
    title,
    formattedVal,
    footer,
    displayFamily,
    monoFamily,
    theme,
  } = opts;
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
  if (footer) {
    drawTextLine(
      ctx,
      footer,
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

function drawSemiGaugeDial(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  r: number,
  animFrac: number,
  activeColor: string,
  startColor: string,
): void {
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

  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI, Math.PI * 2);
  ctx.strokeStyle = "#1E2534";
  ctx.lineWidth = 28;
  ctx.lineCap = "round";
  ctx.stroke();

  const arcGrad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
  arcGrad.addColorStop(0, startColor);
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

  const ang = Math.PI + Math.PI * animFrac;
  ctx.save();
  ctx.shadowColor = "#FFFFFF";
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 11, 0, Math.PI * 2);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.restore();
}

/**
 * 3. RadialGauge — Open-stage semicircular/ring dial for CVSS scores, tokens/s, hype meters.
 */
function firstNonEmptyStr(
  props: Record<string, unknown>,
  keys: readonly string[],
  fallback = "",
): string {
  for (const key of keys) {
    const val = asString(props[key]);
    if (val) return val;
  }
  return fallback;
}

function parseGaugeOptions(props: Record<string, unknown>) {
  const value = asNumber(props.value, 9.7);
  const min = asNumber(props.min, 0);
  const max = Math.max(min + 0.001, asNumber(props.max, value > 10 ? 100 : 10));
  return {
    title: firstNonEmptyStr(props, ["title"], "SCORE"),
    value,
    min,
    max,
    unit: firstNonEmptyStr(props, ["unit", "verdict"]),
    subtitle: firstNonEmptyStr(props, ["subtitle", "caption"]),
    minLabel: firstNonEmptyStr(props, ["minLabel", "leftLabel"], String(min)),
    maxLabel: firstNonEmptyStr(props, ["maxLabel", "rightLabel"], String(max)),
    tone: firstNonEmptyStr(props, ["tone"], "accent"),
    style: firstNonEmptyStr(props, ["style"], "semi"),
    displayValue: asString(props.displayValue),
  };
}

function formatGaugeDisplay(
  value: number,
  curVal: number,
  displayValue: string,
  progress: number,
): string {
  if (displayValue && progress > 0.85) return displayValue;
  return Number.isInteger(value) ? String(Math.round(curVal)) : curVal.toFixed(1);
}

export function drawRadialGauge({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const g = parseGaugeOptions(props);
  const eased = easeOutCubic(clamp01(progress * 1.4));
  const animFrac = clamp01((g.value - g.min) / (g.max - g.min)) * eased;
  const formattedVal = formatGaugeDisplay(
    g.value,
    g.min + (g.value - g.min) * eased,
    g.displayValue,
    progress,
  );
  const activeColor = resolveToneColor(g.tone, theme);
  const cx = width / 2;

  if (g.style === "ring") {
    return drawRingGauge(ctx, {
      cx,
      width,
      animFrac,
      activeColor,
      title: g.title,
      formattedVal,
      footer: g.unit || g.subtitle,
      displayFamily,
      monoFamily,
      theme,
    });
  }

  const r = Math.min(210, width * 0.28);
  const cy = r + 102;
  const startCol = g.tone === "danger" ? "#F59E0B" : (theme.accent2 ?? activeColor);
  ctx.save();
  drawSemiGaugeDial(ctx, cx, cy, r, animFrac, activeColor, startCol);

  const maxW = Math.max(200, width - 48);
  const titleUpper = g.title.toUpperCase();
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

  const centerText = g.unit || formattedVal;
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
    g.minLabel,
    cx - r,
    cy + 46,
    { family: monoFamily, size: 19, weight: 600 },
    theme.muted,
    "center",
  );
  drawTextLine(
    ctx,
    g.maxLabel,
    cx + r,
    cy + 46,
    { family: monoFamily, size: 19, weight: 600 },
    activeColor,
    "center",
  );
  if (g.subtitle) {
    const subSize = fitFontSizeToWidth(ctx, g.subtitle, maxW, 24, 14, {
      family: displayFamily,
      weight: 600,
    });
    drawTextLine(
      ctx,
      g.subtitle,
      cx,
      cy + 86,
      { family: displayFamily, size: subSize, weight: 600 },
      theme.muted,
      "center",
    );
  }
  ctx.restore();
  return cy + (g.subtitle ? 116 : 76);
}
