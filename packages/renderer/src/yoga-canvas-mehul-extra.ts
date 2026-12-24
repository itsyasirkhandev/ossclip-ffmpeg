import { asArray, asRecord, asString } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  clamp01,
  drawCardFrame,
  drawTextLine,
  easeOutCubic,
  fitFontSizeToWidth,
  measureLineWidth,
  resolveCanvasFonts,
  staggerAlpha,
} from "./yoga-canvas-primitives";
import { asBoolean, asNumber, drawRoundedRect } from "./yoga-canvas-mehul";

/**
 * 5. IdeWalkthrough — Multi-tab dark IDE with line numbers, spotlighting & request callout.
 */
export function drawIdeWalkthrough({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const tabs = asArray(props.tabs)
    .map((t) => asString(t))
    .filter(Boolean);
  const activeTab = Math.max(0, Math.min(tabs.length - 1, asNumber(props.activeTab, 0)));
  const lines = asArray(props.lines)
    .map((l) => asRecord(l))
    .filter((l): l is Record<string, unknown> => l !== null)
    .slice(0, 12);
  const calloutTitle = asString(props.calloutTitle);
  const calloutSub = asString(props.calloutSub);

  const cardX = 16;
  const cardW = Math.max(240, width - cardX * 2);
  const tabBarH = 54;
  const lineH = 40;
  const codePadY = 24;
  const cardH = tabBarH + codePadY * 2 + lines.length * lineH + (calloutTitle ? 34 : 12);

  const p = easeOutCubic(clamp01(progress * 1.6));
  ctx.save();
  ctx.globalAlpha = p;

  drawRoundedRect(ctx, cardX, 16, cardW, cardH, 18, {
    fill: "#0E1117",
    stroke: "#262B36",
    strokeWidth: 2,
  });
  drawRoundedRect(ctx, cardX, 16, cardW, tabBarH, [18, 18, 0, 0], { fill: "#161B22" });

  // Tabs
  let tx = cardX + 18;
  tabs.forEach((tab, idx) => {
    const isAct = idx === activeTab;
    const tw = Math.max(
      120,
      measureLineWidth(ctx, tab, { family: monoFamily, size: 21, weight: 600 }) + 36,
    );
    if (isAct) {
      drawRoundedRect(ctx, tx, 16 + 8, tw, tabBarH - 8, [10, 10, 0, 0], { fill: "#0E1117" });
      ctx.fillStyle = theme.accent;
      ctx.fillRect(tx + 4, 16 + 8, tw - 8, 3);
    }
    drawTextLine(
      ctx,
      tab,
      tx + tw / 2,
      16 + 36,
      { family: monoFamily, size: 20, weight: isAct ? 700 : 500 },
      isAct ? theme.fg : theme.muted,
      "center",
    );
    tx += tw + 8;
  });

  // Code lines
  const gutterW = 58;
  const codeFont = { family: monoFamily, size: 22, weight: 500 };
  lines.forEach((line, i) => {
    const alpha = staggerAlpha(progress, i, Math.max(1, lines.length));
    const y = 16 + tabBarH + codePadY + i * lineH;
    const kind = asString(line.kind) || "plain";
    const num =
      typeof line.num === "number" || typeof line.num === "string"
        ? String(line.num)
        : String(i + 1);
    const text = asString(line.text);

    ctx.save();
    ctx.globalAlpha = kind === "dim" ? 0.35 * alpha : alpha;
    if (kind === "highlight") {
      ctx.fillStyle = `${theme.accent}28`;
      ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(cardX + 2, y - 4, 5, lineH - 2);
    } else if (kind === "added") {
      ctx.fillStyle = `${theme.success}22`;
      ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
    } else if (kind === "removed") {
      ctx.fillStyle = `${theme.danger}24`;
      ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
    }
    drawTextLine(ctx, num, cardX + gutterW - 14, y + 25, codeFont, "#58606E", "right");
    const color =
      kind === "added"
        ? theme.success
        : kind === "removed"
          ? theme.danger
          : kind === "highlight"
            ? "#FFFFFF"
            : "#D1D5DB";
    drawTextLine(ctx, text, cardX + gutterW + 12, y + 25, codeFont, color, "left");
    ctx.restore();
  });

  // Floating callout pill
  if (calloutTitle) {
    const cw = Math.min(340, cardW * 0.56);
    const ch = calloutSub ? 76 : 52;
    const cx = cardX + cardW - cw - 20;
    const cy = 16 + cardH - ch - 16;
    const cp = easeOutCubic(clamp01((progress - 0.35) * 2.5));
    ctx.save();
    ctx.globalAlpha = cp;
    drawRoundedRect(ctx, cx, cy, cw, ch, 14, {
      fill: "#181C26",
      stroke: theme.accent,
      strokeWidth: 2,
    });
    drawTextLine(
      ctx,
      calloutTitle,
      cx + 18,
      cy + 32,
      { family: monoFamily, size: 22, weight: 700 },
      theme.fg,
      "left",
    );
    if (calloutSub) {
      drawTextLine(
        ctx,
        calloutSub,
        cx + 18,
        cy + 58,
        { family: displayFamily, size: 18, weight: 500 },
        theme.muted,
        "left",
      );
    }
    ctx.restore();
  }

  ctx.restore();
  return cardH + 32;
}

/**
 * 6. LinkedVideoCard — YouTube player preview + chapter list + Full video pill + curved pointer arrow.
 */
export function drawLinkedVideoCard({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title) || "Full Deep-Dive Video";
  const duration = asString(props.duration) || "15:00";
  const ctaLabel = asString(props.ctaLabel) || "Full video";
  const showArrow = asBoolean(props.showArrow, true);
  const chapters = asArray(props.chapters)
    .map((c) => {
      if (typeof c === "string") {
        const m = c.trim().match(/^(\d{1,2}:\d{2})\s+(.+)$/);
        return m ? { time: m[1], label: m[2] } : { time: "", label: c.trim() };
      }
      return asRecord(c);
    })
    .filter((c): c is Record<string, unknown> => c !== null)
    .slice(0, 5);

  const cardX = 28;
  const cardW = Math.max(240, width - cardX * 2);
  const thumbH = Math.round(cardW * 0.44);
  const p = easeOutCubic(clamp01(progress * 1.6));

  ctx.save();
  ctx.globalAlpha = p;

  // Player preview card
  drawRoundedRect(ctx, cardX, 16, cardW, thumbH, 20, {
    fill: "#12141B",
    stroke: "#2A2F3C",
    strokeWidth: 2,
  });

  // Red YouTube play button in center
  const playW = 86;
  const playH = 60;
  const px = cardX + (cardW - playW) / 2;
  const py = 16 + (thumbH - playH) / 2 - 14;
  drawRoundedRect(ctx, px, py, playW, playH, 16, { fill: "#EF4444" });
  ctx.beginPath();
  ctx.moveTo(px + 34, py + 17);
  ctx.lineTo(px + 34, py + 43);
  ctx.lineTo(px + 58, py + 30);
  ctx.closePath();
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  // Scrubber bar + title
  const barY = 16 + thumbH - 44;
  drawRoundedRect(ctx, cardX + 20, barY, cardW - 40, 6, 3, { fill: "#2E3340" });
  drawRoundedRect(ctx, cardX + 20, barY, (cardW - 40) * 0.25, 6, 3, { fill: "#EF4444" });
  const maxTitleW = Math.max(120, cardW - 155);
  let thumbTitle = `▶  ${title}`;
  const thumbTitleSize = fitFontSizeToWidth(ctx, thumbTitle, maxTitleW, 21, 14, {
    family: displayFamily,
    weight: 700,
  });
  const thumbFont = { family: displayFamily, size: thumbTitleSize, weight: 700 };
  if (measureLineWidth(ctx, thumbTitle, thumbFont) > maxTitleW) {
    while (
      thumbTitle.length > 8 &&
      measureLineWidth(ctx, `${thumbTitle}…`, thumbFont) > maxTitleW
    ) {
      thumbTitle = thumbTitle.slice(0, -1);
    }
    thumbTitle = `${thumbTitle}…`;
  }
  drawTextLine(ctx, thumbTitle, cardX + 22, barY + 30, thumbFont, theme.fg, "left");
  drawTextLine(
    ctx,
    duration,
    cardX + cardW - 22,
    barY + 30,
    { family: monoFamily, size: 20, weight: 600 },
    theme.muted,
    "right",
  );

  let y = 16 + thumbH + 22;

  // Chapters list
  chapters.forEach((ch, i) => {
    const a = staggerAlpha(progress, i, chapters.length);
    ctx.save();
    ctx.globalAlpha = a;
    const tStr = asString(ch.time);
    const label = asString(ch.label);
    drawRoundedRect(ctx, cardX, y, cardW, 46, 10, {
      fill: "#13161E",
      stroke: "#232834",
      strokeWidth: 1,
    });
    if (tStr) {
      drawTextLine(
        ctx,
        tStr,
        cardX + 18,
        y + 30,
        { family: monoFamily, size: 20, weight: 700 },
        theme.accent,
        "left",
      );
    }
    drawTextLine(
      ctx,
      label,
      cardX + (tStr ? 104 : 20),
      y + 30,
      { family: displayFamily, size: 22, weight: 600 },
      theme.fg,
      "left",
    );
    ctx.restore();
    y += 54;
  });

  // "Full video" pill button
  y += 10;
  drawRoundedRect(ctx, cardX, y, cardW, 64, 16, {
    fill: "#171A22",
    stroke: "#343A48",
    strokeWidth: 2,
  });
  drawTextLine(
    ctx,
    `▶  ${ctaLabel}  ·  ${duration}`,
    cardX + 28,
    y + 40,
    { family: displayFamily, size: 26, weight: 700 },
    theme.fg,
    "left",
  );
  drawRoundedRect(ctx, cardX + cardW - 72, y + 14, 52, 36, 10, { fill: "#EF4444" });
  ctx.beginPath();
  ctx.moveTo(cardX + cardW - 51, y + 23);
  ctx.lineTo(cardX + cardW - 51, y + 41);
  ctx.lineTo(cardX + cardW - 36, y + 32);
  ctx.closePath();
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  y += 78;

  if (showArrow) {
    const ap = easeOutCubic(clamp01((progress - 0.3) * 2.2));
    ctx.save();
    ctx.globalAlpha = ap;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cardX + cardW * 0.28, y + 4);
    ctx.quadraticCurveTo(cardX + cardW * 0.16, y + 36, cardX + cardW * 0.12, y + 60);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cardX + cardW * 0.12 - 12, y + 48);
    ctx.lineTo(cardX + cardW * 0.12, y + 62);
    ctx.lineTo(cardX + cardW * 0.12 + 14, y + 50);
    ctx.stroke();
    ctx.restore();
    y += 74;
  }

  ctx.restore();
  return y + 12;
}

/**
 * 7. KineticHeadline — Giant behind-speaker kinetic display typography (e.g. "MEAT PROXY").
 */
export function drawKineticHeadline({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const rawLines = asArray(props.lines)
    .map((l) => asString(l).trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 3);
  const titleFallback = asString(props.title).trim().toUpperCase();
  const lines = rawLines.length > 0 ? rawLines : titleFallback ? [titleFallback] : [];
  const subtitle = asString(props.subtitle).trim();
  const eyebrow = asString(props.eyebrow).trim().toUpperCase();
  const color = asString(props.color) || theme.accent;
  const outline = asBoolean(props.outline, false);

  if (lines.length === 0) return 0;

  let y = 28;
  if (eyebrow) {
    drawTextLine(
      ctx,
      eyebrow,
      width / 2,
      y,
      { family: monoFamily, size: 30, weight: 700 },
      theme.muted,
      "center",
    );
    y += 64;
  }

  const maxW = Math.max(200, width - 64);
  lines.forEach((line, i) => {
    const a = staggerAlpha(progress, i, lines.length);
    const p = easeOutCubic(a);
    const fittedSize = fitFontSizeToWidth(ctx, line, maxW, 180, 36, {
      family: displayFamily,
      weight: 900,
    });
    const font = { family: displayFamily, size: fittedSize, weight: 900 };
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(0, (1 - p) * 32);
    if (outline) {
      ctx.font = `${font.weight} ${font.size}px ${font.family}`;
      ctx.textAlign = "center";
      ctx.strokeStyle = color;
      ctx.lineWidth = 6;
      ctx.strokeText(line, width / 2, y + fittedSize * 0.85);
    } else {
      drawTextLine(ctx, line, width / 2, y + fittedSize * 0.85, font, color, "center");
    }
    ctx.restore();
    y += Math.round(fittedSize * 0.96);
  });

  if (subtitle) {
    y += 18;
    const subSize = fitFontSizeToWidth(ctx, subtitle, maxW, 28, 16, {
      family: displayFamily,
      weight: 600,
    });
    drawTextLine(
      ctx,
      subtitle,
      width / 2,
      y + subSize,
      { family: displayFamily, size: subSize, weight: 600 },
      theme.fg,
      "center",
    );
    y += subSize + 18;
  }
  return y + 40;
}

/**
 * 8. FeatureMatrix — Multi-column comparison checklist (e.g. Jev vs Gemini Decision 1).
 */
export function drawFeatureMatrix({
  ctx,
  props,
  theme,
  width,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title);
  const columns = asArray(props.columns)
    .map((c, ci) => {
      if (typeof c === "string") return { name: c, highlighted: ci === 0 };
      return asRecord(c);
    })
    .filter((c): c is Record<string, unknown> => c !== null)
    .slice(0, 4);
  const rows = asArray(props.rows)
    .map((r) => asRecord(r))
    .filter((r): r is Record<string, unknown> => r !== null)
    .slice(0, 6);

  if (columns.length === 0 || rows.length === 0) return 0;

  const padX = 28;
  const tableW = Math.max(260, width - padX * 2);
  const labelW = Math.round(tableW * 0.52);
  const colW = Math.floor((tableW - labelW) / columns.length);
  const headerH = 74;
  const rowH = 66;
  let topY = 20;

  if (title) {
    const titleSize = fitFontSizeToWidth(ctx, title, tableW, 34, 18, {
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
    topY += 56;
  }

  const totalH = headerH + rows.length * rowH + 16;

  // Highlighted column subtle background fill (border stroke drawn ON TOP after rows)
  columns.forEach((col, ci) => {
    if (!asBoolean(col.highlighted, false)) return;
    const cx = padX + labelW + ci * colW;
    drawRoundedRect(ctx, cx + 4, topY, colW - 8, totalH, 16, {
      fill: `${theme.accent}14`,
    });
  });

  // Column headers
  columns.forEach((col, ci) => {
    const cx = padX + labelW + ci * colW + colW / 2;
    const isHi = asBoolean(col.highlighted, false);
    const colName = asString(col.name);
    const colFontSize = fitFontSizeToWidth(ctx, colName, Math.max(60, colW - 20), 22, 13, {
      family: displayFamily,
      weight: 800,
    });
    drawTextLine(
      ctx,
      colName,
      cx,
      topY + 36,
      { family: displayFamily, size: colFontSize, weight: 800 },
      isHi ? theme.accent : theme.fg,
      "center",
    );
    const sub = asString(col.sublabel);
    if (sub) {
      drawTextLine(
        ctx,
        sub,
        cx,
        topY + 60,
        { family: monoFamily, size: 16, weight: 500 },
        theme.muted,
        "center",
      );
    }
  });

  // Rows
  rows.forEach((row, ri) => {
    const ry = topY + headerH + ri * rowH;
    const a = staggerAlpha(progress, ri, rows.length);
    ctx.save();
    ctx.globalAlpha = a;
    drawRoundedRect(ctx, padX, ry + 4, tableW, rowH - 8, 12, {
      fill: "#13161E",
      stroke: "#232834",
      strokeWidth: 1,
    });
    const rowLabel = asString(row.label);
    const rowLabelSize = fitFontSizeToWidth(ctx, rowLabel, Math.max(100, labelW - 32), 23, 14, {
      family: displayFamily,
      weight: 700,
    });
    drawTextLine(
      ctx,
      rowLabel,
      padX + 20,
      ry + rowH * 0.62,
      { family: displayFamily, size: rowLabelSize, weight: 700 },
      theme.fg,
      "left",
    );

    const vals = asArray(row.values ?? row.cells).map((v) => asString(v));
    columns.forEach((_, ci) => {
      const val = vals[ci] ?? "cross";
      const cx = padX + labelW + ci * colW + colW / 2;
      const cy = ry + rowH / 2;
      const r = 17;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle =
        val === "check"
          ? `${theme.success}26`
          : val === "partial"
            ? `${theme.accent}26`
            : `${theme.danger}22`;
      ctx.fill();
      ctx.strokeStyle =
        val === "check" ? theme.success : val === "partial" ? theme.accent : theme.danger;
      ctx.lineWidth = 2;
      ctx.stroke();

      drawTextLine(
        ctx,
        val === "check" ? "✓" : val === "partial" ? "~" : "✕",
        cx,
        cy + 8,
        { family: displayFamily, size: 22, weight: 800 },
        val === "check" ? theme.success : val === "partial" ? theme.accent : theme.danger,
        "center",
      );
    });
    ctx.restore();
  });

  // Crisp highlight border stroke drawn ON TOP of rows so vertical lines are unbroken
  columns.forEach((col, ci) => {
    if (!asBoolean(col.highlighted, false)) return;
    const cx = padX + labelW + ci * colW;
    drawRoundedRect(ctx, cx + 4, topY, colW - 8, totalH, 16, {
      stroke: theme.accent,
      strokeWidth: 2.5,
    });
  });

  return topY + totalH + 20;
}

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
  const eased = easeOutCubic(clamp01(progress * 1.4));
  const palette = [theme.accent, theme.accent2 ?? "#3B82F6", theme.success];

  const cardW = Math.max(360, width);
  const cardH = 440;
  const padX = 32;
  drawCardFrame(ctx, cardW, cardH, theme);

  if (title) {
    const titleSize = fitFontSizeToWidth(ctx, title, cardW - padX * 2, 30, 16, {
      family: displayFamily,
      weight: 800,
    });
    drawTextLine(
      ctx,
      title,
      padX,
      48,
      { family: displayFamily, size: titleSize, weight: 800 },
      theme.fg,
      "left",
    );
  }
  if (subtitle) {
    drawTextLine(
      ctx,
      subtitle,
      padX,
      76,
      { family: monoFamily, size: 18, weight: 500 },
      theme.muted,
      "left",
    );
  }

  // Legend
  let lx = padX;
  const ly = subtitle ? 106 : 86;
  series.forEach((s, si) => {
    const col = asString(s.color) || palette[si % palette.length]!;
    const name = asString(s.name);
    drawRoundedRect(ctx, lx, ly - 13, 14, 14, 4, { fill: col });
    drawTextLine(
      ctx,
      name,
      lx + 22,
      ly,
      { family: displayFamily, size: 20, weight: 700 },
      theme.fg,
      "left",
    );
    lx += measureLineWidth(ctx, name, { family: displayFamily, size: 20, weight: 700 }) + 44;
  });

  const allVals = series.flatMap((s) => asArray(s.values).map((v) => asNumber(v, 0)));
  const maxVal = Math.max(1, ...allVals);
  const chartTop = ly + 36;
  const chartBottom = cardH - 64;
  const chartH = Math.max(80, chartBottom - chartTop);
  const nCats = Math.max(1, categories.length);
  const groupW = (cardW - padX * 2) / nCats;
  const barGap = 10;
  const innerGroupW = Math.min(groupW - 24, series.length * 64 + (series.length - 1) * barGap);
  const barW = Math.max(
    18,
    Math.floor((innerGroupW - barGap * (series.length - 1)) / Math.max(1, series.length)),
  );

  categories.forEach((cat, ci) => {
    const gx = padX + ci * groupW + (groupW - innerGroupW) / 2;
    series.forEach((s, si) => {
      const vals = asArray(s.values).map((v) => asNumber(v, 0));
      const v = vals[ci] ?? 0;
      const col = asString(s.color) || palette[si % palette.length]!;
      const bh = Math.max(8, Math.round((v / maxVal) * chartH * eased));
      const bx = gx + si * (barW + barGap);
      const by = chartBottom - bh;
      drawRoundedRect(ctx, bx, by, barW, bh, [10, 10, 4, 4], { fill: col });
      const valStr = Number.isInteger(v) ? String(v) : v.toFixed(1);
      drawTextLine(
        ctx,
        `${valStr}${asString(props.counterSuffix)}`,
        bx + barW / 2,
        by - 10,
        { family: monoFamily, size: 20, weight: 800 },
        col,
        "center",
      );
    });
    drawTextLine(
      ctx,
      cat,
      padX + ci * groupW + groupW / 2,
      chartBottom + 32,
      { family: displayFamily, size: 20, weight: 700 },
      theme.muted,
      "center",
    );
  });

  return cardH;
}
