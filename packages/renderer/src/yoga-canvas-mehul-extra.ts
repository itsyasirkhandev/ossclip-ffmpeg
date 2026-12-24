import type { SKRSContext2D } from "@napi-rs/canvas";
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
import { asBoolean, asNumber, drawElevatedCard, drawRoundedRect } from "./yoga-canvas-mehul";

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

function drawSyntaxHighlightedCode(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  font: { family: string; size: number; weight: number },
  baseColor: string,
  isCommentOrDiff: boolean,
): void {
  if (isCommentOrDiff || text.trimStart().startsWith("#") || text.trimStart().startsWith("//")) {
    const col =
      text.trimStart().startsWith("#") || text.trimStart().startsWith("//") ? "#6E7B91" : baseColor;
    drawTextLine(ctx, text, x, y, font, col, "left");
    return;
  }
  const tokens = text.split(/(\s+|"[^"]*"|'[^']*'|[(){}[\],;:=])/g).filter(Boolean);
  let cx = x;
  for (const tok of tokens) {
    let col = baseColor;
    if (CODE_KEYWORDS.has(tok)) {
      col = "#C084FC";
    } else if (
      (tok.startsWith('"') && tok.endsWith('"')) ||
      (tok.startsWith("'") && tok.endsWith("'"))
    ) {
      col = "#86EFAC";
    } else if (/^[\d.]+$/.test(tok) || /^TLSv[\d.]+$/i.test(tok) || /^X25519/i.test(tok)) {
      col = "#60A5FA";
    } else if (/^[(){}[\],;:=]$/.test(tok)) {
      col = "#94A3B8";
    }
    drawTextLine(ctx, tok, cx, y, font, col, "left");
    cx += measureLineWidth(ctx, tok, font);
  }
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

  const p = easeOutCubic(clamp01(progress * 1.6));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 18);

  drawElevatedCard(ctx, cardX, 14, cardW, cardH, 18, {
    fill: "#0D111A",
    stroke: "#262F42",
    strokeWidth: 1.5,
  });
  drawRoundedRect(ctx, cardX, 14, cardW, tabBarH, [18, 18, 0, 0], { fill: "#141A26" });
  drawTrafficLights(ctx, cardX + 24, 14 + tabBarH / 2, 19, 6, ["#EF4444", "#F59E0B", "#10B981"]);

  // Tabs (offset cleanly past traffic lights)
  let tx = cardX + 86;
  tabs.forEach((tab, idx) => {
    const isAct = idx === activeTab;
    const tw = Math.max(
      110,
      measureLineWidth(ctx, tab, { family: monoFamily, size: 19, weight: 600 }) + 32,
    );
    if (tx + tw > cardX + cardW - 12) return;
    if (isAct) {
      drawRoundedRect(ctx, tx, 14 + 8, tw, tabBarH - 8, [10, 10, 0, 0], { fill: "#0D111A" });
      ctx.fillStyle = theme.accent;
      ctx.fillRect(tx + 6, 14 + 8, tw - 12, 3);
    }
    drawTextLine(
      ctx,
      tab,
      tx + tw / 2,
      14 + 35,
      { family: monoFamily, size: 19, weight: isAct ? 700 : 500 },
      isAct ? theme.fg : theme.muted,
      "center",
    );
    tx += tw + 8;
  });

  // Code lines
  const gutterW = 54;
  const maxCodeW = Math.max(120, cardW - gutterW - 28);
  lines.forEach((line, i) => {
    const alpha = staggerAlpha(progress, i, Math.max(1, lines.length));
    const y = 14 + tabBarH + codePadY + i * lineH;
    const kind = asString(line.kind) || "plain";
    const num =
      typeof line.num === "number" || typeof line.num === "string"
        ? String(line.num)
        : String(i + 1);
    const text = asString(line.text);
    const fittedCodeSize = fitFontSizeToWidth(ctx, text, maxCodeW, 21, 13, {
      family: monoFamily,
      weight: 500,
    });
    const codeFont = { family: monoFamily, size: fittedCodeSize, weight: 500 };

    ctx.save();
    ctx.globalAlpha = kind === "dim" ? 0.34 * alpha : alpha;
    if (kind === "highlight") {
      ctx.fillStyle = `${theme.accent}24`;
      ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(cardX + 2, y - 4, 4, lineH - 2);
    } else if (kind === "added") {
      ctx.fillStyle = `${theme.success}1E`;
      ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
      ctx.fillStyle = theme.success;
      ctx.fillRect(cardX + 2, y - 4, 4, lineH - 2);
    } else if (kind === "removed") {
      ctx.fillStyle = `${theme.danger}20`;
      ctx.fillRect(cardX + 2, y - 4, cardW - 4, lineH - 2);
      ctx.fillStyle = theme.danger;
      ctx.fillRect(cardX + 2, y - 4, 4, lineH - 2);
    }
    drawTextLine(
      ctx,
      num,
      cardX + gutterW - 14,
      y + 26,
      { family: monoFamily, size: 19, weight: 500 },
      "#525E75",
      "right",
    );
    const color =
      kind === "added"
        ? theme.success
        : kind === "removed"
          ? theme.danger
          : kind === "highlight"
            ? "#FFFFFF"
            : "#DCE3F0";
    drawSyntaxHighlightedCode(
      ctx,
      text,
      cardX + gutterW + 10,
      y + 26,
      codeFont,
      color,
      kind === "added" || kind === "removed",
    );
    ctx.restore();
  });

  // Docked callout banner cleanly BELOW all code lines (never overlaps code, auto-fit width)
  if (calloutTitle) {
    const cx = cardX + 20;
    const cw = cardW - 40;
    const cy = 14 + tabBarH + codeSectionH + 4;
    const cp = easeOutCubic(clamp01((progress - 0.32) * 2.5));
    ctx.save();
    ctx.globalAlpha = cp;
    drawRoundedRect(ctx, cx, cy, cw, calloutH, 12, {
      fill: "#161C2A",
      stroke: theme.accent,
      strokeWidth: 2,
    });
    // Left accent indicator dot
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

  ctx.restore();
  return cardH + 28;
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

  const cardX = 20;
  const cardW = Math.max(240, width - cardX * 2);
  const thumbH = Math.round(cardW * 0.42);
  const p = easeOutCubic(clamp01(progress * 1.6));

  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 18);

  // Player preview card
  drawElevatedCard(ctx, cardX, 16, cardW, thumbH, 20, {
    fill: "#101521",
    stroke: "#283246",
    strokeWidth: 1.5,
  });

  // Red YouTube play button in center with soft glow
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

  // Scrubber bar + title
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

  // Chapters list
  chapters.forEach((ch, i) => {
    const a = staggerAlpha(progress, i, chapters.length);
    ctx.save();
    ctx.globalAlpha = a;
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
    const chMaxW = Math.max(100, cardW - (tStr ? 124 : 40));
    const chSize = fitFontSizeToWidth(ctx, label, chMaxW, 22, 14, {
      family: displayFamily,
      weight: 600,
    });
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

  // "Full video" pill button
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
    const ap = easeOutCubic(clamp01((progress - 0.3) * 2.2));
    ctx.save();
    ctx.globalAlpha = ap;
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

  // Auto-fitted eyebrow inside sleek matte pill (never clips left/right)
  if (eyebrow) {
    const eySize = fitFontSizeToWidth(ctx, eyebrow, maxW - 36, 24, 13, {
      family: monoFamily,
      weight: 700,
    });
    const eyFont = { family: monoFamily, size: eySize, weight: 700 };
    const pillW = Math.min(maxW, measureLineWidth(ctx, eyebrow, eyFont) + 34);
    const pillH = eySize + 20;
    const ep = easeOutCubic(clamp01(progress * 2.0));
    ctx.save();
    ctx.globalAlpha = ep;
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
    const a = staggerAlpha(progress, i, lines.length);
    const p = easeOutCubic(a);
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
    const sp = easeOutCubic(clamp01((progress - 0.18) * 2.2));
    ctx.save();
    ctx.globalAlpha = sp;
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

  const padX = 20;
  const tableW = Math.max(260, width - padX * 2);
  const labelW = Math.round(tableW * 0.52);
  const colW = Math.floor((tableW - labelW) / columns.length);
  const headerH = 74;
  const rowH = 66;
  let topY = 18;

  if (title) {
    const titleSize = fitFontSizeToWidth(ctx, title, tableW, 32, 18, {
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

  // Highlighted column subtle background fill (border drawn ON TOP after rows)
  columns.forEach((col, ci) => {
    if (!asBoolean(col.highlighted, false)) return;
    const cx = padX + labelW + ci * colW;
    drawRoundedRect(ctx, cx + 4, topY, colW - 8, totalH, 16, {
      fill: `${theme.accent}18`,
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

  // Rows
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
      const val = vals[ci] ?? "cross";
      const isHi = asBoolean(col.highlighted, false);
      const cx = padX + labelW + ci * colW + colW / 2;
      const cy = ry + rowH / 2;
      const r = 17;
      ctx.save();
      ctx.globalAlpha = isHi ? a : a * 0.75;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle =
        val === "check"
          ? `${theme.success}28`
          : val === "partial"
            ? `${theme.accent}28`
            : `${theme.danger}24`;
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
      ctx.restore();
    });
    ctx.restore();
  });

  // Crisp highlight border stroke drawn ON TOP of rows so vertical lines are unbroken
  columns.forEach((col, ci) => {
    if (!asBoolean(col.highlighted, false)) return;
    const cx = padX + labelW + ci * colW;
    ctx.save();
    ctx.shadowColor = `${theme.accent}66`;
    ctx.shadowBlur = 14;
    drawRoundedRect(ctx, cx + 4, topY, colW - 8, totalH, 16, {
      stroke: theme.accent,
      strokeWidth: 2.5,
    });
    ctx.restore();
  });

  return topY + totalH + 18;
}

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
    const titleSize = fitFontSizeToWidth(ctx, title, cardW - padX * 2, 32, 18, {
      family: displayFamily,
      weight: 800,
    });
    drawTextLine(
      ctx,
      title,
      cardW / 2,
      42,
      { family: displayFamily, size: titleSize, weight: 800 },
      theme.fg,
      "center",
    );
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

  // Centered Legend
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

  // Subtle horizontal baseline & faint guide lines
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

  categories.forEach((cat, ci) => {
    const gx = padX + ci * groupW + (groupW - innerGroupW) / 2;
    const catAlpha = staggerAlpha(progress, ci, nCats);
    const eased = easeOutCubic(catAlpha);
    series.forEach((s, si) => {
      const vals = asArray(s.values).map((v) => asNumber(v, 0));
      const v = vals[ci] ?? 0;
      const col = asString(s.color) || palette[si % palette.length]!;
      const bh = Math.max(10, Math.round((v / maxVal) * chartH * eased));
      const bx = gx + si * (barW + barGap);
      const by = chartBottom - bh;
      const isPrimary = si === 0;

      // Dimensional bar with subtle glow + vertical fade + crisp top bevel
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

      // Top highlight lip
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
      ctx.fillRect(bx + 6, by + 1, Math.max(4, barW - 12), 2.5);
      ctx.restore();

      const valStr = Number.isInteger(v) ? String(v) : v.toFixed(1);
      drawTextLine(
        ctx,
        `${valStr}${asString(props.counterSuffix)}`,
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
