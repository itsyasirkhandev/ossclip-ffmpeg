import type { SKRSContext2D } from "@napi-rs/canvas";
import { asArray, asRecord, asString } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  clamp01,
  drawTextLine,
  easeOutCubic,
  fitFontSizeToWidth,
  measureLineWidth,
  resolveCanvasFonts,
  staggerAlpha,
  wrapTextCanvas,
} from "./yoga-canvas-primitives";
import {
  asBoolean,
  asNumber,
  drawCenteredFittedTitle,
  drawRoundedRect,
} from "./yoga-canvas-mehul-shared";

/**
 * Open-stage dimensional grouped bar chart (matches Mehul's benchmark bar charts).
 */
export function drawGroupedMetricChart({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const categories = asArray(props.categories)
    .map((c) => asString(c))
    .filter(Boolean);
  const series = asArray(props.series)
    .map((s) => asRecord(s))
    .filter((s): s is Record<string, unknown> => s !== null);
  const palette = [theme.accent, theme.accent2 ?? "#4F8BFF", theme.success];

  const cardW = Math.max(360, width);
  const cardH = 440;
  const padX = 28;

  if (title) {
    drawCenteredFittedTitle(ctx, title, cardW, cardW - padX * 2, 42, displayFamily, theme.fg, 32);
  }
  if (subtitle) {
    drawTextLine(
      ctx,
      subtitle,
      cardW / 2,
      72,
      { family: monoFamily, size: 18, weight: 500 },
      theme.muted,
      "center",
    );
  }

  const legendItems = series.map((s, si) => {
    const col = asString(s.color) || palette[si % palette.length]!;
    const name = asString(s.name);
    const w = 22 + measureLineWidth(ctx, name, { family: displayFamily, size: 20, weight: 700 });
    return { col, name, w };
  });
  const legendTotalW =
    legendItems.reduce((acc, item) => acc + item.w, 0) + Math.max(0, legendItems.length - 1) * 32;
  let lx = Math.max(padX, (cardW - legendTotalW) / 2);
  const ly = subtitle ? 104 : 84;
  legendItems.forEach((item) => {
    drawRoundedRect(ctx, lx, ly - 13, 14, 14, 4, { fill: item.col });
    drawTextLine(
      ctx,
      item.name,
      lx + 22,
      ly,
      { family: displayFamily, size: 20, weight: 700 },
      theme.fg,
      "left",
    );
    lx += item.w + 32;
  });

  const allVals = series.flatMap((s) => asArray(s.values).map((v) => asNumber(v, 0)));
  const maxVal = Math.max(1, ...allVals);
  const chartTop = ly + 44;
  const chartBottom = cardH - 58;
  const chartH = Math.max(90, chartBottom - chartTop);
  const nCats = Math.max(1, categories.length);
  const groupW = (cardW - padX * 2) / nCats;
  const barGap = 12;
  const innerGroupW = Math.min(groupW - 24, series.length * 72 + (series.length - 1) * barGap);
  const barW = Math.max(
    20,
    Math.floor((innerGroupW - barGap * (series.length - 1)) / Math.max(1, series.length)),
  );

  ctx.save();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 6]);
  for (const frac of [0.33, 0.66, 1]) {
    const gy = chartBottom - chartH * frac;
    ctx.beginPath();
    ctx.moveTo(padX, gy);
    ctx.lineTo(cardW - padX, gy);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = "#2A3347";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, chartBottom);
  ctx.lineTo(cardW - padX, chartBottom);
  ctx.stroke();
  ctx.restore();

  const suffix = asString(props.counterSuffix);
  categories.forEach((cat, ci) => {
    const gx = padX + ci * groupW + (groupW - innerGroupW) / 2;
    const eased = easeOutCubic(staggerAlpha(progress, ci, nCats));
    series.forEach((s, si) => {
      const vals = asArray(s.values).map((v) => asNumber(v, 0));
      const v = vals[ci] ?? 0;
      const col = asString(s.color) || palette[si % palette.length]!;
      const bh = Math.max(10, Math.round((v / maxVal) * chartH * eased));
      const bx = gx + si * (barW + barGap);
      const by = chartBottom - bh;
      const isPrimary = si === 0;

      ctx.save();
      if (isPrimary) {
        ctx.shadowColor = `${col}44`;
        ctx.shadowBlur = 18;
      }
      const barGrad = ctx.createLinearGradient(bx, by, bx, chartBottom);
      barGrad.addColorStop(0, col);
      barGrad.addColorStop(1, `${col}99`);
      ctx.fillStyle = barGrad;
      ctx.beginPath();
      ctx.roundRect(bx, by, barW, bh, [10, 10, 3, 3]);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
      ctx.fillRect(bx + 6, by + 1, Math.max(4, barW - 12), 2.5);
      ctx.restore();

      const valStr = Number.isInteger(v) ? String(v) : v.toFixed(1);
      drawTextLine(
        ctx,
        `${valStr}${suffix}`,
        bx + barW / 2,
        by - 12,
        { family: displayFamily, size: isPrimary ? 24 : 20, weight: 900 },
        isPrimary ? "#FFFFFF" : "#94A3B8",
        "center",
      );
    });
    const catSize = fitFontSizeToWidth(ctx, cat, groupW - 10, 20, 14, {
      family: displayFamily,
      weight: 700,
    });
    drawTextLine(
      ctx,
      cat,
      padX + ci * groupW + groupW / 2,
      chartBottom + 34,
      { family: displayFamily, size: catSize, weight: 700 },
      "#CBD5E1",
      "center",
    );
  });

  return cardH;
}

function drawPodiumItemCard(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  colW: number,
  h: number,
  baseFill: string,
  stroke: string,
  highlighted: boolean,
): void {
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
  ctx.beginPath();
  ctx.roundRect(x, y, colW, h, 20);
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = highlighted ? 2.5 : 1.5;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = highlighted ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.1)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + 20, y + 2);
  ctx.lineTo(x + colW - 20, y + 2);
  ctx.stroke();
  ctx.restore();
}

function drawPodiumRankLabel(
  ctx: SKRSContext2D,
  name: string,
  rank: string,
  x: number,
  y: number,
  colW: number,
  h: number,
  textCol: string,
  nameCol: string,
  displayFamily: string,
): void {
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
    nameCol,
    "center",
  );
}

function drawPodiumPlanLabel(
  ctx: SKRSContext2D,
  name: string,
  metric: string,
  x: number,
  y: number,
  colW: number,
  h: number,
  textCol: string,
  displayFamily: string,
): void {
  const nameSize = fitFontSizeToWidth(ctx, name, colW - 28, 25, 16, {
    family: displayFamily,
    weight: 800,
  });
  const nameFont = { family: displayFamily, size: nameSize, weight: 800 };
  wrapTextCanvas(ctx, name, colW - 28, nameFont)
    .slice(0, 2)
    .forEach((wl, li) =>
      drawTextLine(ctx, wl, x + colW / 2, y + 54 + li * 32, nameFont, textCol, "center"),
    );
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

function resolvePodiumColumnMetrics(
  item: Record<string, unknown>,
  mode: string,
  maxBarH: number,
  alpha: number,
  theme: YogaCanvasRenderContext["theme"],
) {
  const highlighted = asBoolean(item.highlighted, false);
  const planRatio = highlighted ? 1.0 : 0.88;
  const ratio = mode === "plans" ? planRatio : asNumber(item.heightRatio, 0.72);
  const h = Math.max(48, Math.round(maxBarH * clamp01(ratio) * easeOutCubic(alpha)));
  const defaultFill = highlighted ? theme.accent : "#131826";
  const baseFill = asString(item.color) || defaultFill;
  const stroke = highlighted ? theme.accent : "#262F42";
  const textCol = highlighted && baseFill === theme.accent ? "#0A0D14" : theme.fg;
  return { highlighted, h, baseFill, stroke, textCol };
}

function formatPodiumRank(rank: unknown): string {
  return typeof rank === "number" || typeof rank === "string" ? String(rank) : "";
}

function drawPodiumColumn(
  ctx: SKRSContext2D,
  opts: {
    item: Record<string, unknown>;
    index: number;
    total: number;
    mode: string;
    sidePad: number;
    colW: number;
    gap: number;
    maxBarH: number;
    baseY: number;
    progress: number;
    displayFamily: string;
    monoFamily: string;
    theme: YogaCanvasRenderContext["theme"];
  },
): void {
  const {
    item,
    index,
    total,
    mode,
    sidePad,
    colW,
    gap,
    maxBarH,
    baseY,
    progress,
    displayFamily,
    monoFamily,
    theme,
  } = opts;
  const alpha = staggerAlpha(progress, index, total);
  const { highlighted, h, baseFill, stroke, textCol } = resolvePodiumColumnMetrics(
    item,
    mode,
    maxBarH,
    alpha,
    theme,
  );
  const x = sidePad + index * (colW + gap);
  const y = baseY - h;
  const name = asString(item.name);
  const rank = formatPodiumRank(item.rank);
  const sublabel = asString(item.sublabel);

  ctx.save();
  ctx.globalAlpha = highlighted ? 1 : 0.62 * alpha;
  drawPodiumItemCard(ctx, x, y, colW, h, baseFill, stroke, highlighted);
  if (mode === "podium" && rank) {
    drawPodiumRankLabel(
      ctx,
      name,
      rank,
      x,
      y,
      colW,
      h,
      textCol,
      highlighted ? theme.accent : theme.fg,
      displayFamily,
    );
  } else {
    drawPodiumPlanLabel(ctx, name, asString(item.metric), x, y, colW, h, textCol, displayFamily);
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
}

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
    drawCenteredFittedTitle(
      ctx,
      title,
      width,
      Math.max(200, width - 64),
      topY + 34,
      displayFamily,
      theme.fg,
      34,
    );
    topY += 62;
  }

  const gap = 22;
  const sidePad = 28;
  const colW = Math.floor((width - sidePad * 2 - gap * (items.length - 1)) / items.length);
  const maxBarH = mode === "plans" ? 236 : 310;
  const baseY = topY + maxBarH + 38;
  items.forEach((item, index) =>
    drawPodiumColumn(ctx, {
      item,
      index,
      total: items.length,
      mode,
      sidePad,
      colW,
      gap,
      maxBarH,
      baseY,
      progress,
      displayFamily,
      monoFamily,
      theme,
    }),
  );
  return baseY + 56;
}
