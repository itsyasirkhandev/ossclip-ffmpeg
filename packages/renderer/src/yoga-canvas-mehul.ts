import type { SKRSContext2D } from "@napi-rs/canvas";
import { asArray, asRecord, asString } from "./ffmpeg-scene-svg-utils";

export function asNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
export function asBoolean(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}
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
      return "#3B82F6";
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
  const cardX = 24;
  const cardW = Math.max(200, width - cardX * 2);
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
  ctx.translate(0, (1 - p) * 28);

  drawRoundedRect(ctx, cardX, 16, cardW, cardH, 22, {
    fill: "#111318",
    stroke: "#262A34",
    strokeWidth: 2,
  });

  // Avatar circle with monogram
  const avR = 30;
  const avCx = cardX + pad + avR;
  const avCy = 16 + pad + avR;
  ctx.save();
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
  ctx.fillStyle = theme.accent;
  ctx.fill();
  ctx.restore();
  drawTextLine(
    ctx,
    author.slice(0, 2).toUpperCase(),
    avCx,
    avCy + 9,
    { family: displayFamily, size: 24, weight: 800 },
    "#0B0B0E",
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
  const hlProg = clamp01((progress - 0.22) * 2.2);
  const bodyStartY = 16 + pad + headerH + 34;
  drawWrappedLinesWithHighlight(
    ctx,
    bodyLines,
    cardX + pad,
    bodyStartY,
    lineH,
    bodyFont,
    "#F4F4F7",
    highlightPhrase ? [{ phrase: highlightPhrase, color: highlightColor, progress: hlProg }] : [],
  );

  // Footer divider + stats
  if (date || likes || reposts || views) {
    const divY = bodyStartY + bodyH + 10;
    ctx.save();
    ctx.strokeStyle = "#232730";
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

  const cardX = 20;
  const cardW = Math.max(200, width - cardX * 2);
  const pad = 34;
  const innerW = cardW - pad * 2;
  const chromeH = 62;
  const headingFont = { family: displayFamily, size: 36, weight: 800 };
  const bodyFont = { family: displayFamily, size: 28, weight: 500 };
  const headingLines = wrapTextCanvas(ctx, heading, innerW, headingFont).slice(0, 2);
  const bodyLines = wrapTextCanvas(ctx, body, innerW, bodyFont).slice(0, 8);
  const bodyLineH = 42;
  const cardH = chromeH + 34 + headingLines.length * 46 + 18 + bodyLines.length * bodyLineH + 36;

  const p = easeOutCubic(clamp01(progress * 1.7));
  ctx.save();
  ctx.globalAlpha = p;

  const bgFill = light ? "#F8FAFC" : "#111318";
  const chromeFill = light ? "#ECEFF4" : "#1A1D24";
  const strokeCol = light ? "#CBD5E1" : "#282D38";
  const fgCol = light ? "#0F172A" : "#F4F4F7";
  const subCol = light ? "#334155" : "#D4D7DF";

  drawRoundedRect(ctx, cardX, 16, cardW, cardH, 20, {
    fill: bgFill,
    stroke: strokeCol,
    strokeWidth: 2,
  });
  drawRoundedRect(ctx, cardX, 16, cardW, chromeH, [20, 20, 0, 0], { fill: chromeFill });
  drawTrafficLights(ctx, cardX + 26, 16 + chromeH / 2, 22, 7, ["#EF4444", "#F59E0B", "#10B981"]);

  // URL pill (strictly clear of traffic lights on the left)
  const urlX = cardX + 94;
  const urlW = Math.max(120, cardW - 116);
  drawRoundedRect(ctx, urlX, 16 + 13, urlW, 36, 10, {
    fill: light ? "#FFFFFF" : "#0D0F14",
    stroke: strokeCol,
    strokeWidth: 1,
  });
  const urlFont = { family: monoFamily, size: 16, weight: 500 };
  const maxUrlW = Math.max(60, urlW - 28);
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
    16 + 37,
    urlFont,
    light ? "#475569" : "#94A3B8",
    "center",
  );

  // Heading
  let y = 16 + chromeH + 56;
  for (const hl of headingLines) {
    drawTextLine(ctx, hl, cardX + pad, y, headingFont, fgCol, "left");
    y += 46;
  }
  y += 14;

  // Body with staggered highlighter sweeps
  const mappedHl = rawHighlights.map((h, i) => {
    const tone = asString(h.color) || "accent";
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
      color: light ? `${base}AA` : `${base}44`,
      progress: clamp01((progress - 0.18 - i * 0.14) * 2.4),
    };
  });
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
 * 3. RadialGauge — Animated semicircular/ring dial for CVSS scores, tokens/s, hype meters.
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
  const animFrac = frac * easeOutCubic(clamp01(progress * 1.4));
  const curVal = min + (value - min) * easeOutCubic(clamp01(progress * 1.4));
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
    // Track ring
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = "#232732";
    ctx.lineWidth = 22;
    ctx.stroke();

    // Active arc
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * animFrac);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 22;
    ctx.lineCap = "round";
    ctx.stroke();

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

  // Semicircular gauge (CVSS 9.7 / Calm → AGI)
  const r = Math.min(200, width * 0.28);
  const cy = r + 100;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI, Math.PI * 2);
  ctx.strokeStyle = "#232732";
  ctx.lineWidth = 30;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI, Math.PI + Math.PI * animFrac);
  ctx.strokeStyle = activeColor;
  ctx.lineWidth = 30;
  ctx.lineCap = "round";
  ctx.stroke();

  // Indicator dot on arc
  const ang = Math.PI + Math.PI * animFrac;
  const dotX = cx + Math.cos(ang) * r;
  const dotY = cy + Math.sin(ang) * r;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 12, 0, Math.PI * 2);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  const maxW = Math.max(200, width - 48);
  const titleUpper = title.toUpperCase();
  const titleSize = fitFontSizeToWidth(ctx, titleUpper, maxW, 26, 16, {
    family: displayFamily,
    weight: 800,
  });
  drawTextLine(
    ctx,
    titleUpper,
    cx,
    cy - r - 38,
    { family: displayFamily, size: titleSize, weight: 800 },
    theme.fg,
    "center",
  );
  const centerText = unit ? unit : formattedVal;
  const centerSize = fitFontSizeToWidth(ctx, centerText, Math.min(maxW, r * 1.35), 76, 26, {
    family: displayFamily,
    weight: 900,
  });
  drawTextLine(
    ctx,
    centerText,
    cx,
    cy + 8,
    { family: displayFamily, size: centerSize, weight: 900 },
    theme.fg,
    "center",
  );
  drawTextLine(
    ctx,
    minLabel,
    cx - r,
    cy + 44,
    { family: monoFamily, size: 20, weight: 600 },
    theme.muted,
    "center",
  );
  drawTextLine(
    ctx,
    maxLabel,
    cx + r,
    cy + 44,
    { family: monoFamily, size: 20, weight: 600 },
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
      cy + 84,
      { family: displayFamily, size: subSize, weight: 600 },
      theme.muted,
      "center",
    );
  }
  ctx.restore();
  return cy + (subtitle ? 114 : 74);
}

/**
 * 4. PodiumCompare — 3D monolith podiums or side-by-side subscription plan selector cards.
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

  let topY = 24;
  if (badgeText) {
    const bw = Math.min(300, width * 0.5);
    drawRoundedRect(ctx, (width - bw) / 2, topY, bw, 56, 28, {
      fill: "#151822",
      stroke: theme.accent,
      strokeWidth: 2,
    });
    drawTextLine(
      ctx,
      badgeText,
      width / 2,
      topY + 37,
      { family: displayFamily, size: 26, weight: 800 },
      theme.fg,
      "center",
    );
    topY += 78;
  }
  if (title) {
    drawTextLine(
      ctx,
      title,
      width / 2,
      topY + 36,
      { family: displayFamily, size: 36, weight: 800 },
      theme.fg,
      "center",
    );
    topY += 64;
  }

  const gap = 22;
  const sidePad = 36;
  const colW = Math.floor((width - sidePad * 2 - gap * (items.length - 1)) / items.length);
  const maxBarH = mode === "plans" ? 240 : 320;
  const baseY = topY + maxBarH + 40;

  items.forEach((item, i) => {
    const alpha = staggerAlpha(progress, i, items.length);
    const rise = easeOutCubic(alpha);
    const highlighted = asBoolean(item.highlighted, false);
    const ratio = mode === "plans" ? (highlighted ? 1.0 : 0.86) : asNumber(item.heightRatio, 0.72);
    const h = Math.round(maxBarH * clamp01(ratio) * rise);
    const x = sidePad + i * (colW + gap);
    const y = baseY - h;
    const fill = asString(item.color) || (highlighted ? theme.accent : "#181B24");
    const stroke = highlighted ? "#FFFFFF" : "#2D3240";
    const textCol = highlighted && fill === theme.accent ? "#0B0B0E" : theme.fg;

    ctx.save();
    ctx.globalAlpha = highlighted ? 1 : 0.55 + 0.45 * alpha;
    // 3D top bevel
    drawRoundedRect(ctx, x, y, colW, Math.max(40, h), 18, {
      fill,
      stroke,
      strokeWidth: highlighted ? 3 : 1.5,
    });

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
        { family: displayFamily, size: 78, weight: 900 },
        textCol,
        "center",
      );
      drawTextLine(
        ctx,
        name,
        x + colW / 2,
        y - 18,
        { family: displayFamily, size: 24, weight: 700 },
        highlighted ? theme.accent : theme.fg,
        "center",
      );
    } else {
      const nameFont = { family: displayFamily, size: 26, weight: 800 };
      const wrapped = wrapTextCanvas(ctx, name, colW - 24, nameFont).slice(0, 2);
      wrapped.forEach((wl, li) => {
        drawTextLine(ctx, wl, x + colW / 2, y + 54 + li * 32, nameFont, textCol, "center");
      });
      if (metric) {
        drawTextLine(
          ctx,
          metric,
          x + colW / 2,
          y + h - 42,
          { family: displayFamily, size: 38, weight: 900 },
          textCol,
          "center",
        );
      }
    }
    if (sublabel) {
      drawTextLine(
        ctx,
        sublabel,
        x + colW / 2,
        baseY + 34,
        { family: monoFamily, size: 19, weight: 500 },
        theme.muted,
        "center",
      );
    }
    ctx.restore();
  });

  return baseY + 56;
}
