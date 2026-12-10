import {
  asRecord,
  asString,
  escapeXml,
  estimateTextWidth,
  fmt,
  isHidden,
  type RenderContext,
  type RenderedBlock,
  renderMultilineText,
  wrapWithEdit,
} from "./ffmpeg-scene-svg-utils";
import { renderEditableText } from "./ffmpeg-scene-overlays-svg";

function codeLineColors(kind: string, theme: RenderContext["theme"]): { bg: string; fg: string } {
  if (kind === "added") return { bg: "rgba(95, 191, 119, 0.14)", fg: theme.success };
  if (kind === "removed") return { bg: "rgba(255, 92, 92, 0.14)", fg: theme.danger };
  if (kind === "highlight") return { bg: "rgba(255, 225, 77, 0.14)", fg: theme.accent };
  return { bg: "transparent", fg: theme.fg };
}

function renderCodeHeader(
  title: string,
  language: string,
  cardW: number,
  padX: number,
  theme: RenderContext["theme"],
  edits: RenderContext["edits"],
): string {
  const dots = [
    `<circle cx="${fmt(padX + 6)}" cy="38" r="6" fill="#FF5F56"/>`,
    `<circle cx="${fmt(padX + 26)}" cy="38" r="6" fill="#FFBD2E"/>`,
    `<circle cx="${fmt(padX + 46)}" cy="38" r="6" fill="#27C93F"/>`,
    `<line x1="${fmt(padX)}" y1="64" x2="${fmt(cardW - padX)}" y2="64" stroke="${escapeXml(theme.cardBorder)}" stroke-width="1"/>`,
  ].join("");
  const titleSvg = renderEditableText({
    text: title,
    editId: "title",
    edits,
    x: padX + 64,
    y: 26,
    fontSize: 22,
    lineHeight: 1.1,
    fontFamily: theme.fontMono,
    fontWeight: 700,
    fill: theme.fg,
    charRatio: 0.58,
    cyOffset: 12,
  });
  const langSvg =
    language && !isHidden(edits, "language")
      ? wrapWithEdit(
          renderMultilineText({
            lines: [language.toUpperCase()],
            x: cardW - padX,
            y: 28,
            fontSize: 18,
            lineHeight: 1.1,
            fontFamily: theme.fontMono,
            fontWeight: 800,
            fill: theme.accent,
            anchor: "end",
          }),
          edits,
          "language",
          cardW - padX - 24,
          38,
        )
      : "";
  return dots + titleSvg + langSvg;
}

export function renderCodeCard({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const language = asString(props.language).trim();
  const lines = Array.isArray(props.lines) ? props.lines : [];
  const hasHeader = Boolean(title || language);
  const cardW = Math.max(300, width);
  const padX = 30;
  const lineH = 50;
  const lineGap = 8;
  const startY = hasHeader ? 80 : 24;
  const visibleCount = lines.filter((_, i) => !isHidden(edits, `line-${i}`)).length;
  const totalH = startY + Math.max(1, visibleCount) * (lineH + lineGap) + 18;

  const parts: string[] = [
    `<rect x="0" y="0" width="${fmt(cardW)}" height="${fmt(totalH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    hasHeader ? renderCodeHeader(title, language, cardW, padX, theme, edits) : "",
  ];

  let y = startY;
  lines.forEach((raw, idx) => {
    const editId = `line-${idx}`;
    if (isHidden(edits, editId)) return;
    const rec = asRecord(raw);
    const text = asString(rec.text);
    const colors = codeLineColors(asString(rec.kind) || "plain", theme);
    const rowW = cardW - padX * 2;
    const rowSvg = [
      `<rect x="${fmt(padX)}" y="${fmt(y)}" width="${fmt(rowW)}" height="${fmt(lineH)}" rx="10" ry="10" fill="${colors.bg}"/>`,
      renderMultilineText({
        lines: [text],
        x: padX + 14,
        y: y + 12,
        fontSize: 26,
        lineHeight: 1.2,
        fontFamily: theme.fontMono,
        fontWeight: 600,
        fill: colors.fg,
        anchor: "start",
      }),
    ].join("");
    parts.push(wrapWithEdit(rowSvg, edits, editId, cardW / 2, y + lineH / 2));
    y += lineH + lineGap;
  });

  return { body: parts.join(""), height: totalH };
}

export function renderKeyShortcut({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const keys = Array.isArray(props.keys) ? props.keys.map((k) => asString(k).trim()).filter(Boolean) : [];
  const label = asString(props.label).trim();
  const subtitle = asString(props.subtitle).trim();

  const keyWidths = keys.map((k) => Math.max(64, estimateTextWidth(k, 32, 0.62) + 36));
  const keysTotalW = keyWidths.reduce((s, w) => s + w, 0) + Math.max(0, keys.length - 1) * 30;
  const textW = Math.max(estimateTextWidth(label, 38, 0.6), subtitle ? estimateTextWidth(subtitle, 22, 0.58) : 0);
  const boxW = Math.min(width, 68 + keysTotalW + 24 + textW + 24);
  const boxX = Math.max(0, (width - boxW) / 2);
  const boxH = subtitle ? 124 : 112;
  const parts: string[] = [
    `<rect x="${fmt(boxX)}" y="0" width="${fmt(boxW)}" height="${fmt(boxH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
  ];

  let kx = boxX + 34;
  const ky = (boxH - 64) / 2;
  keys.forEach((k, i) => {
    if (i > 0) {
      parts.push(
        renderMultilineText({
          lines: ["+"],
          x: kx + 15,
          y: ky + 16,
          fontSize: 28,
          lineHeight: 1,
          fontFamily: theme.fontDisplay,
          fontWeight: 700,
          fill: theme.muted,
          anchor: "middle",
        }),
      );
      kx += 30;
    }
    const kw = keyWidths[i]!;
    parts.push(
      `<rect x="${fmt(kx)}" y="${fmt(ky)}" width="${fmt(kw)}" height="64" rx="14" ry="14" fill="rgba(255,255,255,0.08)" stroke="${escapeXml(theme.accent)}" stroke-width="2"/>`,
      renderMultilineText({
        lines: [k],
        x: kx + kw / 2,
        y: ky + 16,
        fontSize: 32,
        lineHeight: 1,
        fontFamily: theme.fontMono,
        fontWeight: 900,
        fill: theme.accent,
        anchor: "middle",
      }),
    );
    kx += kw;
  });

  const textX = kx + 24;
  parts.push(
    renderEditableText({
      text: label,
      editId: "label",
      edits,
      x: textX,
      y: subtitle ? 26 : 36,
      fontSize: 38,
      lineHeight: 1.1,
      fontFamily: theme.fontDisplay,
      fontWeight: 900,
      fill: theme.fg,
      charRatio: 0.6,
      cyOffset: 18,
    }),
    renderEditableText({
      text: subtitle,
      editId: "subtitle",
      edits,
      x: textX,
      y: 74,
      fontSize: 22,
      lineHeight: 1.15,
      fontFamily: theme.fontMono,
      fontWeight: 600,
      fill: theme.muted,
      charRatio: 0.58,
      cyOffset: 12,
    }),
  );

  return { body: parts.join(""), height: boxH };
}

function renderCompareColumn(opts: {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  editId: string;
  items: string[];
  glyph: string;
  accent: string;
  bg: string;
  border: string;
  theme: RenderContext["theme"];
  edits: RenderContext["edits"];
}): string {
  const parts: string[] = [
    `<rect x="${fmt(opts.x)}" y="${fmt(opts.y)}" width="${fmt(opts.w)}" height="${fmt(opts.h)}" rx="12" ry="12" fill="${opts.bg}" stroke="${opts.border}" stroke-width="1.5"/>`,
    renderEditableText({
      text: opts.title.toUpperCase(),
      editId: opts.editId,
      edits: opts.edits,
      x: opts.x + 20,
      y: opts.y + 18,
      fontSize: 24,
      lineHeight: 1.1,
      fontFamily: opts.theme.fontDisplay,
      fontWeight: 900,
      fill: opts.accent,
      charRatio: 0.62,
      cyOffset: 12,
    }),
  ];
  opts.items.forEach((item, idx) => {
    const iy = opts.y + 56 + idx * 42;
    parts.push(
      renderMultilineText({
        lines: [opts.glyph],
        x: opts.x + 28,
        y: iy,
        fontSize: 26,
        lineHeight: 1.1,
        fontFamily: opts.theme.fontDisplay,
        fontWeight: 900,
        fill: opts.accent,
        anchor: "middle",
      }),
      renderMultilineText({
        lines: [item],
        x: opts.x + 48,
        y: iy,
        fontSize: 26,
        lineHeight: 1.1,
        fontFamily: opts.theme.fontDisplay,
        fontWeight: 700,
        fill: opts.theme.fg,
        anchor: "start",
      }),
    );
  });
  return parts.join("");
}

export function renderSplitCompare({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const leftTitle = asString(props.leftTitle).trim();
  const rightTitle = asString(props.rightTitle).trim();
  const leftItems = Array.isArray(props.leftItems) ? props.leftItems.map((s) => asString(s).trim()).filter(Boolean) : [];
  const rightItems = Array.isArray(props.rightItems) ? props.rightItems.map((s) => asString(s).trim()).filter(Boolean) : [];

  const cardW = Math.max(360, width);
  const padX = 32;
  const colGap = 18;
  const colW = (cardW - padX * 2 - colGap) / 2;
  const rows = Math.max(leftItems.length, rightItems.length, 1);
  const colH = 68 + rows * 42;
  const colY = title ? 84 : 28;
  const totalH = colY + colH + 28;

  const titleSvg =
    title && !isHidden(edits, "title")
      ? wrapWithEdit(
          renderMultilineText({
            lines: [title],
            x: cardW / 2,
            y: 28,
            fontSize: 34,
            lineHeight: 1.1,
            fontFamily: theme.fontDisplay,
            fontWeight: 900,
            fill: theme.fg,
            anchor: "middle",
          }),
          edits,
          "title",
          cardW / 2,
          44,
        )
      : "";

  const parts = [
    `<rect x="0" y="0" width="${fmt(cardW)}" height="${fmt(totalH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    titleSvg,
    renderCompareColumn({
      x: padX,
      y: colY,
      w: colW,
      h: colH,
      title: leftTitle,
      editId: "leftTitle",
      items: leftItems,
      glyph: "✗",
      accent: theme.danger,
      bg: "rgba(255, 92, 92, 0.08)",
      border: "rgba(255, 92, 92, 0.45)",
      theme,
      edits,
    }),
    renderCompareColumn({
      x: padX + colW + colGap,
      y: colY,
      w: colW,
      h: colH,
      title: rightTitle,
      editId: "rightTitle",
      items: rightItems,
      glyph: "✓",
      accent: theme.success,
      bg: "rgba(95, 191, 119, 0.08)",
      border: "rgba(95, 191, 119, 0.45)",
      theme,
      edits,
    }),
  ];

  return { body: parts.join(""), height: totalH };
}

export function renderAnnotationSpotlight({ props, theme, width, height, edits }: RenderContext): RenderedBlock {
  const variant = asString(props.variant) || "box";
  const label = asString(props.label).trim();
  const accent = asString(props.color).trim() || theme.accent;
  const cx = typeof props.targetX === "number" ? props.targetX : 50;
  const cy = typeof props.targetY === "number" ? props.targetY : 50;
  const tw = typeof props.targetW === "number" ? props.targetW : 44;
  const th = typeof props.targetH === "number" ? props.targetH : 24;
  const boxW = Math.max(300, width);
  const boxH = Math.max(240, Math.round(height * 0.85));
  const rx = (Math.max(2, Math.min(98 - tw, cx - tw / 2)) / 100) * boxW;
  const ry = (Math.max(2, Math.min(98 - th, cy - th / 2)) / 100) * boxH;
  const rw = (tw / 100) * boxW;
  const rh = (th / 100) * boxH;
  const dim = props.dimBackground !== false;

  const parts: string[] = [];
  if (dim) {
    parts.push(
      `<defs><mask id="spot-mask"><rect x="0" y="0" width="${fmt(boxW)}" height="${fmt(boxH)}" fill="white"/><rect x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(rh)}" rx="16" ry="16" fill="black"/></mask></defs>`,
      `<rect x="0" y="0" width="${fmt(boxW)}" height="${fmt(boxH)}" rx="18" fill="rgba(0,0,0,0.52)" mask="url(#spot-mask)"/>`,
    );
  }
  if (variant === "underline") {
    parts.push(`<line x1="${fmt(rx)}" y1="${fmt(ry + rh)}" x2="${fmt(rx + rw)}" y2="${fmt(ry + rh)}" stroke="${escapeXml(accent)}" stroke-width="8" stroke-linecap="round"/>`);
  } else if (variant === "arrow") {
    parts.push(`<path d="M ${fmt(Math.max(24, rx - 90))} ${fmt(Math.max(24, ry - 60))} Q ${fmt(rx - 20)} ${fmt(ry - 8)}, ${fmt(rx + 10)} ${fmt(ry + 10)}" fill="none" stroke="${escapeXml(accent)}" stroke-width="7" stroke-linecap="round"/>`);
  } else {
    parts.push(
      wrapWithEdit(
        `<rect x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(rh)}" rx="16" ry="16" fill="none" stroke="${escapeXml(accent)}" stroke-width="6"/>`,
        edits,
        "target",
        rx + rw / 2,
        ry + rh / 2,
      ),
    );
  }
  if (label && !isHidden(edits, "label")) {
    const labelW = Math.max(140, estimateTextWidth(label, 26, 0.62) + 36);
    const lx = Math.max(labelW / 2, Math.min(boxW - labelW / 2, (cx / 100) * boxW));
    const ly = Math.max(44, ry - 18);
    const pill = [
      `<rect x="${fmt(lx - labelW / 2)}" y="${fmt(ly - 34)}" width="${fmt(labelW)}" height="44" rx="22" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(accent)}" stroke-width="2"/>`,
      renderMultilineText({
        lines: [label],
        x: lx,
        y: ly - 22,
        fontSize: 26,
        lineHeight: 1.1,
        fontFamily: theme.fontDisplay,
        fontWeight: 800,
        fill: theme.fg,
        anchor: "middle",
      }),
    ].join("");
    parts.push(wrapWithEdit(pill, edits, "label", lx, ly - 12));
  }
  return { body: parts.join(""), height: boxH };
}

export function renderMetricChart({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const chartType = asString(props.chartType) === "line" ? "line" : "bar";
  const target = typeof props.counterTarget === "number" ? props.counterTarget : 0;
  const roundedTarget = Math.round(target * 100) / 100;
  const formattedTarget = Number.isInteger(roundedTarget)
    ? roundedTarget.toLocaleString("en-US")
    : roundedTarget.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const counterText = `${asString(props.counterPrefix)}${formattedTarget}${asString(props.counterSuffix)}`;
  const rawData = Array.isArray(props.data) ? props.data : [];
  const items = rawData.map((d) => {
    const r = asRecord(d);
    return { label: asString(r.label), value: typeof r.value === "number" ? r.value : 0 };
  });
  const maxVal = Math.max(1, ...items.map((d) => d.value));

  const cardW = Math.max(360, width);
  const cardH = 320;
  const padX = 32;
  const chartTop = 104;
  const chartH = 160;
  const chartW = cardW - padX * 2;

  const showCounter = !isHidden(edits, "counterTarget");
  const counterFont = 42;
  const counterW = showCounter ? estimateTextWidth(counterText, counterFont, 0.66) : 0;
  const titleMaxW = Math.max(80, chartW - (showCounter ? counterW + 18 : 0));
  const titleUpper = title.toUpperCase();
  const titleRawW = estimateTextWidth(titleUpper, 26, 0.66);
  const titleFont = titleRawW > titleMaxW ? Math.max(15, Math.floor((26 * titleMaxW) / titleRawW)) : 26;

  const parts: string[] = [
    `<rect x="0" y="0" width="${fmt(cardW)}" height="${fmt(cardH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    renderEditableText({
      text: titleUpper,
      editId: "title",
      edits,
      x: padX,
      y: 36 + Math.round((26 - titleFont) * 0.4),
      fontSize: titleFont,
      lineHeight: 1.1,
      fontFamily: theme.fontDisplay,
      fontWeight: 800,
      fill: theme.muted,
      charRatio: 0.62,
      cyOffset: 14,
    }),
  ];

  if (showCounter) {
    parts.push(
      wrapWithEdit(
        renderMultilineText({
          lines: [counterText],
          x: cardW - padX,
          y: 26,
          fontSize: counterFont,
          lineHeight: 1.1,
          fontFamily: theme.fontDisplay,
          fontWeight: 900,
          fill: theme.accent,
          anchor: "end",
        }),
        edits,
        "counterTarget",
        cardW - padX - counterW / 2,
        48,
      ),
    );
  }

  if (chartType === "line" && items.length > 0) {
    const pts = items.map((d, i) => {
      const x = items.length === 1 ? padX + chartW / 2 : padX + (i / (items.length - 1)) * chartW;
      const y = chartTop + chartH - (d.value / maxVal) * chartH;
      return { x, y, label: d.label };
    });
    parts.push(
      `<polyline fill="none" stroke="${escapeXml(theme.accent)}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" points="${pts.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(" ")}"/>`,
    );
    for (const pt of pts) {
      parts.push(
        `<circle cx="${fmt(pt.x)}" cy="${fmt(pt.y)}" r="7" fill="${escapeXml(theme.accent)}" stroke="${escapeXml(theme.cardBg)}" stroke-width="3"/>`,
        renderMultilineText({
          lines: [pt.label],
          x: pt.x,
          y: chartTop + chartH + 14,
          fontSize: 16,
          lineHeight: 1.1,
          fontFamily: theme.fontMono,
          fontWeight: 700,
          fill: theme.muted,
          anchor: "middle",
        }),
      );
    }
  } else if (items.length > 0) {
    const gap = 16;
    const barW = Math.max(18, (chartW - gap * (items.length - 1)) / items.length);
    items.forEach((d, i) => {
      const bx = padX + i * (barW + gap);
      const bh = Math.max(4, (d.value / maxVal) * chartH);
      const by = chartTop + chartH - bh;
      const fill = i === items.length - 1 ? theme.accent : "rgba(255,255,255,0.22)";
      parts.push(
        `<rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(barW)}" height="${fmt(bh)}" rx="8" fill="${escapeXml(fill)}"/>`,
        renderMultilineText({
          lines: [d.label],
          x: bx + barW / 2,
          y: chartTop + chartH + 14,
          fontSize: 16,
          lineHeight: 1.1,
          fontFamily: theme.fontMono,
          fontWeight: 700,
          fill: theme.muted,
          anchor: "middle",
        }),
      );
    });
  }

  return { body: parts.join(""), height: cardH };
}
