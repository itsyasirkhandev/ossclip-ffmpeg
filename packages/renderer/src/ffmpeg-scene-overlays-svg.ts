import type { Theme } from "@ossclip/core/browser";
import {
  asArray,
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

function badgeToneColor(tone: string, theme: Theme): string {
  if (tone === "success") return theme.success;
  if (tone === "danger") return theme.danger;
  if (tone === "neutral") return theme.fg;
  return theme.accent;
}

function renderBadgeIconSvg(icon: string, cx: number, cy: number, color: string): string {
  const c = escapeXml(color);
  const x = cx - 18;
  const y = cy - 18;
  switch (icon) {
    case "nextjs":
      return [
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="19" fill="#111116" stroke="${c}" stroke-width="2"/>`,
        `<path d="M${fmt(cx - 7)} ${fmt(cy - 8)}v16M${fmt(cx - 7)} ${fmt(cy - 8)}l14 17M${fmt(cx + 7)} ${fmt(cy - 8)}v16" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/>`,
      ].join("");
    case "convex":
      return [
        `<polygon points="${fmt(cx)},${fmt(y)} ${fmt(cx + 16)},${fmt(y + 9)} ${fmt(cx + 16)},${fmt(y + 27)} ${fmt(cx)},${fmt(y + 36)} ${fmt(cx - 16)},${fmt(y + 27)} ${fmt(cx - 16)},${fmt(y + 9)}" fill="none" stroke="${c}" stroke-width="2.4"/>`,
        `<polygon points="${fmt(cx)},${fmt(y + 8)} ${fmt(cx + 9)},${fmt(y + 13)} ${fmt(cx + 9)},${fmt(y + 23)} ${fmt(cx)},${fmt(y + 28)} ${fmt(cx - 9)},${fmt(y + 23)} ${fmt(cx - 9)},${fmt(y + 13)}" fill="${c}"/>`,
      ].join("");
    case "vercel":
      return `<polygon points="${fmt(cx)},${fmt(y + 2)} ${fmt(cx + 17)},${fmt(y + 32)} ${fmt(cx - 17)},${fmt(y + 32)}" fill="${c}"/>`;
    case "database":
      return [
        `<ellipse cx="${fmt(cx)}" cy="${fmt(y + 7)}" rx="14" ry="5" fill="none" stroke="${c}" stroke-width="2.4"/>`,
        `<path d="M${fmt(cx - 14)} ${fmt(y + 7)}v20c0 2.8 6.3 5 14 5s14-2.2 14-5V7" fill="none" stroke="${c}" stroke-width="2.4"/>`,
      ].join("");
    case "server":
      return [
        `<rect x="${fmt(x + 2)}" y="${fmt(y + 3)}" width="32" height="12" rx="3" fill="none" stroke="${c}" stroke-width="2.4"/>`,
        `<rect x="${fmt(x + 2)}" y="${fmt(y + 21)}" width="32" height="12" rx="3" fill="none" stroke="${c}" stroke-width="2.4"/>`,
      ].join("");
    case "cloud":
      return `<path d="M${fmt(cx + 8)} ${fmt(y + 28)}H${fmt(cx - 10)}a8 8 0 0 1-1-15.9A9.5 9.5 0 0 1 ${fmt(cx + 10)} ${fmt(y + 14)}a7 7 0 0 1-2 14Z" fill="none" stroke="${c}" stroke-width="2.4"/>`;
    case "code":
      return `<path d="M${fmt(cx + 6)} ${fmt(y + 27)}l8-9-8-9M${fmt(cx - 6)} ${fmt(y + 9)}l-8 9 8 9" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    default:
      return `<path d="M${fmt(cx)} ${fmt(y + 2)}l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" fill="none" stroke="${c}" stroke-width="2.4"/>`;
  }
}

function renderEditableText(opts: {
  text: string;
  editId: string;
  edits: RenderContext["edits"];
  x: number;
  y: number;
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  fontWeight: number;
  fill: string;
  charRatio: number;
  cyOffset: number;
}): string {
  if (!opts.text || isHidden(opts.edits, opts.editId)) return "";
  const w = estimateTextWidth(opts.text, opts.fontSize, opts.charRatio);
  const svg = renderMultilineText({
    lines: [opts.text],
    x: opts.x,
    y: opts.y,
    fontSize: opts.fontSize,
    lineHeight: opts.lineHeight,
    fontFamily: opts.fontFamily,
    fontWeight: opts.fontWeight,
    fill: opts.fill,
    anchor: "start",
  });
  return wrapWithEdit(svg, opts.edits, opts.editId, opts.x + w / 2, opts.y + opts.cyOffset);
}

function renderTechBadgeIcon(
  icon: string,
  logoUrl: string,
  iconBoxX: number,
  boxH: number,
  accent: string,
  edits: RenderContext["edits"],
): string {
  const iconBoxY = (boxH - 70) / 2;
  const inner = logoUrl
    ? `<image href="${escapeXml(logoUrl)}" x="${fmt(iconBoxX + 12)}" y="${fmt(iconBoxY + 12)}" width="46" height="46" preserveAspectRatio="xMidYMid meet"/>`
    : renderBadgeIconSvg(icon, iconBoxX + 35, iconBoxY + 35, accent);
  const badgeSvg = [
    `<rect x="${fmt(iconBoxX)}" y="${fmt(iconBoxY)}" width="70" height="70" rx="16" ry="16" fill="rgba(255,255,255,0.06)"/>`,
    inner,
  ].join("");
  return wrapWithEdit(badgeSvg, edits, "icon", iconBoxX + 35, iconBoxY + 35);
}

export function renderTechBadge({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const icon = asString(props.icon) || "sparkles";
  const logoUrl = asString(props.logoUrl).trim();
  const accent = badgeToneColor(asString(props.tone) || "accent", theme);

  const hasIcon = (Boolean(logoUrl) || icon !== "none") && !isHidden(edits, "icon");
  const textW = Math.max(
    estimateTextWidth(title, 48, 0.62),
    subtitle ? estimateTextWidth(subtitle, 26, 0.58) : 0,
  );
  const boxW = Math.min(width, (hasIcon ? 158 : 72) + textW + 24);
  const boxX = Math.max(0, (width - boxW) / 2);
  const boxH = subtitle ? 132 : 114;
  const textX = hasIcon ? boxX + 28 + 70 + 24 : boxX + 36;

  const parts = [
    `<rect x="${fmt(boxX)}" y="0" width="${fmt(boxW)}" height="${fmt(boxH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(accent)}" stroke-width="2.5"/>`,
    hasIcon ? renderTechBadgeIcon(icon, logoUrl, boxX + 28, boxH, accent, edits) : "",
    renderEditableText({
      text: title,
      editId: "title",
      edits,
      x: textX,
      y: subtitle ? 26 : 34,
      fontSize: 48,
      lineHeight: 1.05,
      fontFamily: theme.fontDisplay,
      fontWeight: 900,
      fill: theme.fg,
      charRatio: 0.62,
      cyOffset: 24,
    }),
    renderEditableText({
      text: subtitle,
      editId: "subtitle",
      edits,
      x: textX,
      y: 82,
      fontSize: 26,
      lineHeight: 1.15,
      fontFamily: theme.fontMono,
      fontWeight: 600,
      fill: theme.muted,
      charRatio: 0.58,
      cyOffset: 14,
    }),
  ];

  return { body: parts.join(""), height: boxH };
}

export function renderValidationChecklist({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const status = asString(props.status).trim();
  const items = asArray(props.items);
  const cardW = Math.max(260, width);
  const padX = 36;
  const rowH = 74;
  const rowGap = 12;
  const headerH = 74;
  const totalH = 30 + headerH + 18 + items.length * rowH + Math.max(0, items.length - 1) * rowGap + 30;

  const parts: string[] = [
    `<rect x="0" y="0" width="${fmt(cardW)}" height="${fmt(totalH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    `<line x1="${fmt(padX)}" y1="${fmt(30 + headerH - 6)}" x2="${fmt(cardW - padX)}" y2="${fmt(30 + headerH - 6)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="1"/>`,
  ];

  if (title && !isHidden(edits, "title")) {
    const titleSvg = renderMultilineText({
      lines: [title.toUpperCase()],
      x: padX,
      y: 36,
      fontSize: 34,
      lineHeight: 1.15,
      fontFamily: theme.fontDisplay,
      fontWeight: 900,
      fill: theme.fg,
      anchor: "start",
      letterSpacingEm: 0.04,
    });
    parts.push(wrapWithEdit(titleSvg, edits, "title", padX + estimateTextWidth(title, 34, 0.65) / 2, 56));
  }

  if (status && !isHidden(edits, "status")) {
    const pillW = Math.max(100, estimateTextWidth(status, 22, 0.62) + 28);
    const pillX = cardW - padX - pillW;
    const pillSvg = [
      `<rect x="${fmt(pillX)}" y="34" width="${fmt(pillW)}" height="36" rx="18" ry="18" fill="${escapeXml(theme.success)}"/>`,
      renderMultilineText({
        lines: [status],
        x: pillX + pillW / 2,
        y: 41,
        fontSize: 22,
        lineHeight: 1.1,
        fontFamily: theme.fontMono,
        fontWeight: 800,
        fill: theme.bg,
        anchor: "middle",
      }),
    ].join("");
    parts.push(wrapWithEdit(pillSvg, edits, "status", pillX + pillW / 2, 52));
  }

  let y = 30 + headerH + 14;
  items.forEach((raw, idx) => {
    const editId = `item-${idx}`;
    if (isHidden(edits, editId)) return;
    const rec = asRecord(raw);
    const text = asString(rec.text).trim();
    const state = asString(rec.state) || "check";
    const color = state === "cross" ? theme.danger : state === "pending" ? theme.muted : theme.success;
    const glyph = state === "cross" ? "✗" : state === "pending" ? "○" : "✓";
    const rowRx = Math.max(10, theme.radiusPx / 2);
    const rowW = cardW - padX * 2;
    const rowSvg = [
      `<rect x="${fmt(padX)}" y="${fmt(y)}" width="${fmt(rowW)}" height="${fmt(rowH)}" rx="${fmt(rowRx)}" ry="${fmt(rowRx)}" fill="rgba(255,255,255,0.04)" stroke="${escapeXml(theme.cardBorder)}" stroke-width="1.5"/>`,
      `<circle cx="${fmt(padX + 40)}" cy="${fmt(y + rowH / 2)}" r="19" fill="none" stroke="${escapeXml(color)}" stroke-width="2"/>`,
      renderMultilineText({
        lines: [glyph],
        x: padX + 40,
        y: y + 25,
        fontSize: 22,
        lineHeight: 1,
        fontFamily: theme.fontDisplay,
        fontWeight: 900,
        fill: color,
        anchor: "middle",
      }),
      renderMultilineText({
        lines: [text],
        x: padX + 76,
        y: y + 20,
        fontSize: 32,
        lineHeight: 1.1,
        fontFamily: theme.fontDisplay,
        fontWeight: 700,
        fill: state === "cross" ? theme.muted : theme.fg,
        anchor: "start",
      }),
    ].join("");
    parts.push(wrapWithEdit(rowSvg, edits, editId, padX + rowW / 2, y + rowH / 2));
    y += rowH + rowGap;
  });

  return { body: parts.join(""), height: totalH };
}

function renderUploadPercent(
  pct: number,
  cardW: number,
  padX: number,
  barColor: string,
  theme: RenderContext["theme"],
  edits: RenderContext["edits"],
): string {
  if (isHidden(edits, "percent")) return "";
  const pctSvg = renderMultilineText({
    lines: [`${pct}%`],
    x: cardW - padX,
    y: 30,
    fontSize: 44,
    lineHeight: 1.05,
    fontFamily: theme.fontMono,
    fontWeight: 900,
    fill: barColor,
    anchor: "end",
  });
  return wrapWithEdit(pctSvg, edits, "percent", cardW - padX - 48, 52);
}

function renderUploadBar(padX: number, barY: number, barW: number, pct: number, barColor: string): string {
  const fillW = Math.max(0, (barW * pct) / 100);
  const track = `<rect x="${fmt(padX)}" y="${fmt(barY)}" width="${fmt(barW)}" height="22" rx="11" ry="11" fill="rgba(255,255,255,0.08)"/>`;
  const fill = fillW > 0
    ? `<rect x="${fmt(padX)}" y="${fmt(barY)}" width="${fmt(fillW)}" height="22" rx="11" ry="11" fill="${escapeXml(barColor)}"/>`
    : "";
  return track + fill;
}

export function renderUploadProgress({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const status = asString(props.status).trim();
  const rawPct = typeof props.percent === "number" && Number.isFinite(props.percent) ? props.percent : 100;
  const pct = Math.max(0, Math.min(100, Math.round(rawPct)));
  const done = pct >= 100;
  const barColor = done ? theme.success : theme.accent;

  const cardW = Math.max(260, width);
  const padX = 34;
  const totalH = status ? 196 : 158;
  const barY = subtitle ? 114 : 96;
  const statusY = subtitle ? 152 : 134;

  const parts = [
    `<rect x="0" y="0" width="${fmt(cardW)}" height="${fmt(totalH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(done ? theme.success : theme.cardBorder)}" stroke-width="2"/>`,
    renderEditableText({
      text: title,
      editId: "title",
      edits,
      x: padX,
      y: 28,
      fontSize: 38,
      lineHeight: 1.1,
      fontFamily: theme.fontDisplay,
      fontWeight: 900,
      fill: theme.fg,
      charRatio: 0.6,
      cyOffset: 20,
    }),
    renderEditableText({
      text: subtitle,
      editId: "subtitle",
      edits,
      x: padX,
      y: 74,
      fontSize: 22,
      lineHeight: 1.15,
      fontFamily: theme.fontMono,
      fontWeight: 600,
      fill: theme.muted,
      charRatio: 0.58,
      cyOffset: 12,
    }),
    renderUploadPercent(pct, cardW, padX, barColor, theme, edits),
    renderUploadBar(padX, barY, cardW - padX * 2, pct, barColor),
    renderEditableText({
      text: status,
      editId: "status",
      edits,
      x: padX,
      y: statusY,
      fontSize: 22,
      lineHeight: 1.15,
      fontFamily: theme.fontMono,
      fontWeight: 700,
      fill: done ? theme.success : theme.muted,
      charRatio: 0.58,
      cyOffset: 12,
    }),
  ];

  return { body: parts.join(""), height: totalH };
}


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
