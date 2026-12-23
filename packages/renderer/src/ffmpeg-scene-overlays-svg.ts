import type { Theme } from "@clipyk/core/browser";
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

export function renderEditableText(opts: {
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

export function renderTechBadge({
  props,
  theme,
  width,
  edits,
  screenshotDataUri,
}: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const icon = asString(props.icon) || "sparkles";
  const logoUrl = screenshotDataUri ?? asString(props.logoUrl).trim();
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

export function renderValidationChecklist({
  props,
  theme,
  width,
  edits,
}: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const status = asString(props.status).trim();
  const items = asArray(props.items);
  const cardW = Math.max(260, width);
  const padX = 36;
  const rowH = 74;
  const rowGap = 12;
  const headerH = 74;
  const totalH =
    30 + headerH + 18 + items.length * rowH + Math.max(0, items.length - 1) * rowGap + 30;

  const parts: string[] = [
    `<rect x="0" y="0" width="${fmt(cardW)}" height="${fmt(totalH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    `<line x1="${fmt(padX)}" y1="${fmt(30 + headerH - 6)}" x2="${fmt(cardW - padX)}" y2="${fmt(30 + headerH - 6)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="1"/>`,
  ];

  const showStatus = Boolean(status) && !isHidden(edits, "status");
  const pillW = showStatus ? Math.max(100, estimateTextWidth(status, 22, 0.62) + 28) : 0;

  if (title && !isHidden(edits, "title")) {
    const titleUpper = title.toUpperCase();
    const titleMaxW = Math.max(80, cardW - padX * 2 - (showStatus ? pillW + 18 : 0));
    const titleRawW = estimateTextWidth(titleUpper, 34, 0.68, 0.04);
    const titleFont =
      titleRawW > titleMaxW ? Math.max(16, Math.floor((34 * titleMaxW) / titleRawW)) : 34;
    const titleY = 36 + Math.round((34 - titleFont) * 0.45);
    const titleSvg = renderMultilineText({
      lines: [titleUpper],
      x: padX,
      y: titleY,
      fontSize: titleFont,
      lineHeight: 1.15,
      fontFamily: theme.fontDisplay,
      fontWeight: 900,
      fill: theme.fg,
      anchor: "start",
      letterSpacingEm: 0.04,
    });
    parts.push(
      wrapWithEdit(titleSvg, edits, "title", padX + Math.min(titleMaxW, titleRawW) / 2, 56),
    );
  }

  if (showStatus) {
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
    const color =
      state === "cross" ? theme.danger : state === "pending" ? theme.muted : theme.success;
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
        y:
          y +
          20 +
          Math.round(
            (32 -
              Math.min(
                32,
                Math.max(
                  18,
                  Math.floor(
                    (32 * Math.max(80, rowW - 92)) / Math.max(1, estimateTextWidth(text, 32, 0.62)),
                  ),
                ),
              )) *
              0.4,
          ),
        fontSize: Math.min(
          32,
          Math.max(
            18,
            Math.floor(
              (32 * Math.max(80, rowW - 92)) / Math.max(1, estimateTextWidth(text, 32, 0.62)),
            ),
          ),
        ),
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

function renderUploadBar(
  padX: number,
  barY: number,
  barW: number,
  pct: number,
  barColor: string,
): string {
  const fillW = Math.max(0, (barW * pct) / 100);
  const track = `<rect x="${fmt(padX)}" y="${fmt(barY)}" width="${fmt(barW)}" height="22" rx="11" ry="11" fill="rgba(255,255,255,0.08)"/>`;
  const fill =
    fillW > 0
      ? `<rect x="${fmt(padX)}" y="${fmt(barY)}" width="${fmt(fillW)}" height="22" rx="11" ry="11" fill="${escapeXml(barColor)}"/>`
      : "";
  return track + fill;
}

export function renderUploadProgress({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const status = asString(props.status).trim();
  const rawPct =
    typeof props.percent === "number" && Number.isFinite(props.percent) ? props.percent : 100;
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
