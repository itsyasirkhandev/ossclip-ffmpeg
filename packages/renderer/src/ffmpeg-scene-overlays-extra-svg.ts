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
