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
  staggerAlpha,
} from "./yoga-canvas-primitives";
import {
  asBoolean,
  asNumber,
  beginCardEntrance,
  drawCenteredFittedTitle,
  drawElevatedCard,
  drawRoundedRect,
  drawSyntaxHighlightedCode,
} from "./yoga-canvas-mehul-shared";

function drawIdeLineRail(
  ctx: SKRSContext2D,
  kind: string,
  cardX: number,
  y: number,
  cardW: number,
  lineH: number,
  theme: YogaCanvasRenderContext["theme"],
): void {
  const accentMap: Record<string, { bg: string; rail: string }> = {
    highlight: { bg: `${theme.accent}24`, rail: theme.accent },
    added: { bg: `${theme.success}1E`, rail: theme.success },
    removed: { bg: `${theme.danger}20`, rail: theme.danger },
  };
  const style = accentMap[kind];
  if (!style) return;
  ctx.fillStyle = style.bg;
  ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
  ctx.fillStyle = style.rail;
  ctx.fillRect(cardX + 2, y - 4, 4, lineH - 2);
}

function drawIdeCodeLine(
  ctx: SKRSContext2D,
  opts: {
    line: Record<string, unknown>;
    index: number;
    total: number;
    progress: number;
    cardX: number;
    cardW: number;
    y: number;
    lineH: number;
    gutterW: number;
    maxCodeW: number;
    monoFamily: string;
    theme: YogaCanvasRenderContext["theme"];
  },
): void {
  const {
    line,
    index,
    total,
    progress,
    cardX,
    cardW,
    y,
    lineH,
    gutterW,
    maxCodeW,
    monoFamily,
    theme,
  } = opts;
  const alpha = staggerAlpha(progress, index, Math.max(1, total));
  const kind = asString(line.kind) || "plain";
  const num =
    typeof line.num === "number" || typeof line.num === "string"
      ? String(line.num)
      : String(index + 1);
  const text = asString(line.text);
  const fittedSize = fitFontSizeToWidth(ctx, text, maxCodeW, 21, 13, {
    family: monoFamily,
    weight: 500,
  });
  const colorMap: Record<string, string> = {
    added: theme.success,
    removed: theme.danger,
    highlight: "#FFFFFF",
  };

  ctx.save();
  ctx.globalAlpha = kind === "dim" ? 0.34 * alpha : alpha;
  drawIdeLineRail(ctx, kind, cardX, y, cardW, lineH, theme);
  drawTextLine(
    ctx,
    num,
    cardX + gutterW - 14,
    y + 26,
    { family: monoFamily, size: 19, weight: 500 },
    "#525E75",
    "right",
  );
  drawSyntaxHighlightedCode(
    ctx,
    text,
    cardX + gutterW + 10,
    y + 26,
    { family: monoFamily, size: fittedSize, weight: 500 },
    colorMap[kind] ?? "#DCE3F0",
    kind === "added" || kind === "removed",
  );
  ctx.restore();
}

function drawIdeCallout(
  ctx: SKRSContext2D,
  opts: {
    cx: number;
    cy: number;
    cw: number;
    calloutH: number;
    calloutTitle: string;
    calloutSub: string;
    progress: number;
    displayFamily: string;
    monoFamily: string;
    theme: YogaCanvasRenderContext["theme"];
  },
): void {
  const {
    cx,
    cy,
    cw,
    calloutH,
    calloutTitle,
    calloutSub,
    progress,
    displayFamily,
    monoFamily,
    theme,
  } = opts;
  ctx.save();
  ctx.globalAlpha = easeOutCubic(clamp01((progress - 0.32) * 2.5));
  drawRoundedRect(ctx, cx, cy, cw, calloutH, 12, {
    fill: "#161C2A",
    stroke: theme.accent,
    strokeWidth: 2,
  });
  ctx.beginPath();
  ctx.arc(cx + 22, cy + (calloutSub ? 28 : calloutH / 2), 5, 0, Math.PI * 2);
  ctx.fillStyle = theme.accent;
  ctx.fill();

  const textMaxW = Math.max(120, cw - 52);
  const titleSize = fitFontSizeToWidth(ctx, calloutTitle, textMaxW, 21, 14, {
    family: monoFamily,
    weight: 700,
  });
  drawTextLine(
    ctx,
    calloutTitle,
    cx + 38,
    cy + (calloutSub ? 34 : calloutH / 2 + 7),
    { family: monoFamily, size: titleSize, weight: 700 },
    theme.fg,
    "left",
  );
  if (calloutSub) {
    const subSize = fitFontSizeToWidth(ctx, calloutSub, textMaxW, 18, 12, {
      family: displayFamily,
      weight: 500,
    });
    drawTextLine(
      ctx,
      calloutSub,
      cx + 38,
      cy + 62,
      { family: displayFamily, size: subSize, weight: 500 },
      "#B0BACB",
      "left",
    );
  }
  ctx.restore();
}

/**
 * 5. IdeWalkthrough — Multi-tab dark IDE with syntax highlighting, spotlighting & docked callout footer.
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

  const cardX = 14;
  const cardW = Math.max(260, width - cardX * 2);
  const tabBarH = 54;
  const lineH = 42;
  const codePadY = 20;
  const calloutH = calloutTitle ? (calloutSub ? 82 : 56) : 0;
  const codeSectionH = codePadY * 2 + lines.length * lineH;
  const cardH = tabBarH + codeSectionH + (calloutH > 0 ? calloutH + 22 : 8);

  beginCardEntrance(ctx, progress, 18);
  drawElevatedCard(ctx, cardX, 14, cardW, cardH, 18, {
    fill: "#0D111A",
    stroke: "#262F42",
    strokeWidth: 1.5,
  });
  drawRoundedRect(ctx, cardX, 14, cardW, tabBarH, [18, 18, 0, 0], { fill: "#141A26" });
  drawTrafficLights(ctx, cardX + 24, 14 + tabBarH / 2, 19, 6, ["#EF4444", "#F59E0B", "#10B981"]);

  let tx = cardX + 86;
  tabs.forEach((tab, idx) => {
    const isAct = idx === activeTab;
    const tw = Math.max(
      110,
      measureLineWidth(ctx, tab, { family: monoFamily, size: 19, weight: 600 }) + 32,
    );
    if (tx + tw > cardX + cardW - 12) return;
    if (isAct) {
      drawRoundedRect(ctx, tx, 22, tw, tabBarH - 8, [10, 10, 0, 0], { fill: "#0D111A" });
      ctx.fillStyle = theme.accent;
      ctx.fillRect(tx + 6, 22, tw - 12, 3);
    }
    drawTextLine(
      ctx,
      tab,
      tx + tw / 2,
      49,
      { family: monoFamily, size: 19, weight: isAct ? 700 : 500 },
      isAct ? theme.fg : theme.muted,
      "center",
    );
    tx += tw + 8;
  });

  const gutterW = 54;
  const maxCodeW = Math.max(120, cardW - gutterW - 28);
  lines.forEach((line, index) => {
    drawIdeCodeLine(ctx, {
      line,
      index,
      total: lines.length,
      progress,
      cardX,
      cardW,
      y: 14 + tabBarH + codePadY + index * lineH,
      lineH,
      gutterW,
      maxCodeW,
      monoFamily,
      theme,
    });
  });

  if (calloutTitle) {
    drawIdeCallout(ctx, {
      cx: cardX + 20,
      cy: 14 + tabBarH + codeSectionH + 4,
      cw: cardW - 40,
      calloutH,
      calloutTitle,
      calloutSub,
      progress,
      displayFamily,
      monoFamily,
      theme,
    });
  }

  ctx.restore();
  return cardH + 28;
}

function drawThumbnailCover(
  ctx: SKRSContext2D,
  image: Image,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const imgW = image.width || 1;
  const imgH = image.height || 1;
  const scale = Math.max(w / imgW, h / imgH);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const dx = x + (w - drawW) / 2;
  const dy = y + (h - drawH) / 2;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  ctx.drawImage(image, dx, dy, drawW, drawH);
  const scrim = ctx.createLinearGradient(x, y + h * 0.42, x, y + h);
  scrim.addColorStop(0, "rgba(8, 11, 18, 0.05)");
  scrim.addColorStop(0.6, "rgba(8, 11, 18, 0.65)");
  scrim.addColorStop(1, "rgba(8, 11, 18, 0.92)");
  ctx.fillStyle = scrim;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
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
  image,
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

  const cardX = 20;
  const cardW = Math.max(240, width - cardX * 2);
  const thumbH = Math.round(cardW * (image ? 0.52 : 0.42));

  beginCardEntrance(ctx, progress, 18);
  drawElevatedCard(ctx, cardX, 16, cardW, thumbH, 20, {
    fill: "#101521",
    stroke: "#283246",
    strokeWidth: 1.5,
  });
  if (image) {
    drawThumbnailCover(ctx, image, cardX, 16, cardW, thumbH, 20);
    drawRoundedRect(ctx, cardX, 16, cardW, thumbH, 20, {
      stroke: "#364156",
      strokeWidth: 1.5,
    });
  }

  const playW = 86;
  const playH = 60;
  const px = cardX + (cardW - playW) / 2;
  const py = 16 + (thumbH - playH) / 2 - 14;
  ctx.save();
  ctx.shadowColor = "rgba(239, 68, 68, 0.45)";
  ctx.shadowBlur = 24;
  drawRoundedRect(ctx, px, py, playW, playH, 16, { fill: "#EF4444" });
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(px + 34, py + 17);
  ctx.lineTo(px + 34, py + 43);
  ctx.lineTo(px + 58, py + 30);
  ctx.closePath();
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  const barY = 16 + thumbH - 44;
  drawRoundedRect(ctx, cardX + 20, barY, cardW - 40, 6, 3, { fill: "#283042" });
  drawRoundedRect(ctx, cardX + 20, barY, (cardW - 40) * 0.28, 6, 3, { fill: "#EF4444" });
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

  let y = 16 + thumbH + 20;
  chapters.forEach((ch, i) => {
    ctx.save();
    ctx.globalAlpha = staggerAlpha(progress, i, chapters.length);
    const tStr = asString(ch.time);
    const label = asString(ch.label);
    drawRoundedRect(ctx, cardX, y, cardW, 46, 12, {
      fill: "#121724",
      stroke: "#232B3D",
      strokeWidth: 1,
    });
    if (tStr) {
      drawTextLine(
        ctx,
        tStr,
        cardX + 18,
        y + 30,
        { family: monoFamily, size: 19, weight: 700 },
        theme.accent,
        "left",
      );
    }
    const chSize = fitFontSizeToWidth(
      ctx,
      label,
      Math.max(100, cardW - (tStr ? 124 : 40)),
      22,
      14,
      {
        family: displayFamily,
        weight: 600,
      },
    );
    drawTextLine(
      ctx,
      label,
      cardX + (tStr ? 104 : 20),
      y + 30,
      { family: displayFamily, size: chSize, weight: 600 },
      theme.fg,
      "left",
    );
    ctx.restore();
    y += 54;
  });

  y += 8;
  drawRoundedRect(ctx, cardX, y, cardW, 62, 16, {
    fill: "#161C2A",
    stroke: "#323C52",
    strokeWidth: 1.5,
  });
  drawTextLine(
    ctx,
    `▶  ${ctaLabel}  ·  ${duration}`,
    cardX + 26,
    y + 39,
    { family: displayFamily, size: 25, weight: 700 },
    theme.fg,
    "left",
  );
  drawRoundedRect(ctx, cardX + cardW - 70, y + 13, 50, 36, 10, { fill: "#EF4444" });
  ctx.beginPath();
  ctx.moveTo(cardX + cardW - 50, y + 22);
  ctx.lineTo(cardX + cardW - 50, y + 40);
  ctx.lineTo(cardX + cardW - 35, y + 31);
  ctx.closePath();
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  y += 76;

  if (showArrow) {
    ctx.save();
    ctx.globalAlpha = easeOutCubic(clamp01((progress - 0.3) * 2.2));
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cardX + cardW * 0.28, y + 4);
    ctx.quadraticCurveTo(cardX + cardW * 0.16, y + 34, cardX + cardW * 0.12, y + 56);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cardX + cardW * 0.12 - 12, y + 44);
    ctx.lineTo(cardX + cardW * 0.12, y + 58);
    ctx.lineTo(cardX + cardW * 0.12 + 14, y + 46);
    ctx.stroke();
    ctx.restore();
    y += 70;
  }

  ctx.restore();
  return y + 12;
}

/**
 * 7. KineticHeadline — Giant behind-speaker kinetic display typography positioned cleanly above speaker head.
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

  const maxW = Math.max(220, width - 48);
  let y = 26;

  if (eyebrow) {
    const eySize = fitFontSizeToWidth(ctx, eyebrow, maxW - 36, 24, 13, {
      family: monoFamily,
      weight: 700,
    });
    const eyFont = { family: monoFamily, size: eySize, weight: 700 };
    const pillW = Math.min(maxW, measureLineWidth(ctx, eyebrow, eyFont) + 34);
    const pillH = eySize + 20;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(clamp01(progress * 2.0));
    drawRoundedRect(ctx, (width - pillW) / 2, y - 4, pillW, pillH, pillH / 2, {
      fill: "rgba(20, 26, 40, 0.92)",
      stroke: "#2C364D",
      strokeWidth: 1.5,
    });
    drawTextLine(ctx, eyebrow, width / 2, y + eySize + 3, eyFont, "#CBD5E1", "center");
    ctx.restore();
    y += pillH + 18;
  }

  lines.forEach((line, i) => {
    const p = easeOutCubic(staggerAlpha(progress, i, lines.length));
    const fittedSize = fitFontSizeToWidth(ctx, line, maxW, 132, 34, {
      family: displayFamily,
      weight: 900,
    });
    const font = { family: displayFamily, size: fittedSize, weight: 900 };
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(0, (1 - p) * 24);
    ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    if (outline) {
      ctx.font = `${font.weight} ${font.size}px ${font.family}`;
      ctx.textAlign = "center";
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.strokeText(line, width / 2, y + fittedSize * 0.85);
    } else {
      drawTextLine(ctx, line, width / 2, y + fittedSize * 0.85, font, color, "center");
    }
    ctx.restore();
    y += Math.round(fittedSize * 0.96);
  });

  if (subtitle) {
    y += 14;
    const subSize = fitFontSizeToWidth(ctx, subtitle, maxW, 26, 15, {
      family: displayFamily,
      weight: 600,
    });
    ctx.save();
    ctx.globalAlpha = easeOutCubic(clamp01((progress - 0.18) * 2.2));
    drawTextLine(
      ctx,
      subtitle,
      width / 2,
      y + subSize,
      { family: displayFamily, size: subSize, weight: 600 },
      "#E2E8F0",
      "center",
    );
    ctx.restore();
    y += subSize + 14;
  }
  return y + 20;
}

function drawMatrixCell(
  ctx: SKRSContext2D,
  val: string,
  cx: number,
  cy: number,
  alpha: number,
  displayFamily: string,
  theme: YogaCanvasRenderContext["theme"],
): void {
  const cellStyles: Record<string, { fill: string; stroke: string; glyph: string }> = {
    check: { fill: `${theme.success}28`, stroke: theme.success, glyph: "✓" },
    partial: { fill: `${theme.accent}28`, stroke: theme.accent, glyph: "~" },
  };
  const style = cellStyles[val] ?? { fill: `${theme.danger}24`, stroke: theme.danger, glyph: "✕" };

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(cx, cy, 17, 0, Math.PI * 2);
  ctx.fillStyle = style.fill;
  ctx.fill();
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawTextLine(
    ctx,
    style.glyph,
    cx,
    cy + 8,
    { family: displayFamily, size: 22, weight: 800 },
    style.stroke,
    "center",
  );
  ctx.restore();
}

/**
 * 8. FeatureMatrix — Multi-column comparison checklist with spotlight-by-dimming & crisp highlight border.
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
    .map((c, ci) => (typeof c === "string" ? { name: c, highlighted: ci === 0 } : asRecord(c)))
    .filter((c): c is Record<string, unknown> => c !== null)
    .slice(0, 4);
  const rows = asArray(props.rows)
    .map((r) => asRecord(r))
    .filter((r): r is Record<string, unknown> => r !== null)
    .slice(0, 6);

  if (columns.length === 0 || rows.length === 0) return 0;

  const padX = 20;
  const tableW = Math.max(260, width - padX * 2);
  const labelW = Math.round(tableW * 0.52);
  const colW = Math.floor((tableW - labelW) / columns.length);
  const headerH = 74;
  const rowH = 66;
  let topY = 18;

  if (title) {
    drawCenteredFittedTitle(ctx, title, width, tableW, topY + 34, displayFamily, theme.fg, 32);
    topY += 56;
  }

  const totalH = headerH + rows.length * rowH + 16;
  columns.forEach((col, ci) => {
    if (!asBoolean(col.highlighted, false)) return;
    drawRoundedRect(ctx, padX + labelW + ci * colW + 4, topY, colW - 8, totalH, 16, {
      fill: `${theme.accent}18`,
    });
  });

  columns.forEach((col, ci) => {
    const cx = padX + labelW + ci * colW + colW / 2;
    const isHi = asBoolean(col.highlighted, false);
    const colName = asString(col.name);
    const colFontSize = fitFontSizeToWidth(ctx, colName, Math.max(60, colW - 20), 22, 13, {
      family: displayFamily,
      weight: 800,
    });
    ctx.save();
    ctx.globalAlpha = isHi ? 1 : 0.72;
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
    ctx.restore();
  });

  rows.forEach((row, ri) => {
    const ry = topY + headerH + ri * rowH;
    const a = staggerAlpha(progress, ri, rows.length);
    ctx.save();
    ctx.globalAlpha = a;
    drawRoundedRect(ctx, padX, ry + 4, tableW, rowH - 8, 12, {
      fill: "#111622",
      stroke: "#222A3C",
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
    columns.forEach((col, ci) => {
      const isHi = asBoolean(col.highlighted, false);
      drawMatrixCell(
        ctx,
        vals[ci] ?? "cross",
        padX + labelW + ci * colW + colW / 2,
        ry + rowH / 2,
        isHi ? a : a * 0.75,
        displayFamily,
        theme,
      );
    });
    ctx.restore();
  });

  columns.forEach((col, ci) => {
    if (!asBoolean(col.highlighted, false)) return;
    ctx.save();
    ctx.shadowColor = `${theme.accent}66`;
    ctx.shadowBlur = 14;
    drawRoundedRect(ctx, padX + labelW + ci * colW + 4, topY, colW - 8, totalH, 16, {
      stroke: theme.accent,
      strokeWidth: 2.5,
    });
    ctx.restore();
  });

  return topY + totalH + 18;
}
