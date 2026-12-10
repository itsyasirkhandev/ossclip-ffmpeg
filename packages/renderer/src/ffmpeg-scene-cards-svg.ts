import type { Theme } from "@ossclip/core/browser";
import { bulletMetrics, revealMetrics, revealRows } from "@ossclip/scenes/geometry";
import {
  asArray,
  asBoolean,
  asRecord,
  asString,
  CHAR_W_BOLD,
  CHAR_W_MONO,
  CHAR_W_UPPER,
  type ElementEdits,
  escapeXml,
  estimateTextWidth,
  fmt,
  isHidden,
  type RenderContext,
  type RenderedBlock,
  renderMultilineText,
  wrapText,
  wrapWithEdit,
} from "./ffmpeg-scene-svg-utils";

interface PositionedBlock {
  id: string;
  height: number;
  svg: (topY: number) => string;
}

function visibleWrappedLines(
  text: string,
  edits: ElementEdits,
  id: string,
  maxW: number,
  fontSize: number,
  charW: number,
  letterSpacingEm = 0,
): string[] {
  if (!text || isHidden(edits, id)) return [];
  return wrapText(text, maxW, fontSize, charW, letterSpacingEm);
}

function buildCenteredTextBlock(opts: {
  id: string;
  text: string;
  innerW: number;
  cx: number;
  fontSize: number;
  lineHeight: number;
  charW: number;
  fontFamily: string;
  fontWeight: number;
  fill: string;
  letterSpacingEm?: number;
}): PositionedBlock {
  const lines = wrapText(opts.text, opts.innerW, opts.fontSize, opts.charW, opts.letterSpacingEm);
  return {
    id: opts.id,
    height: lines.length * opts.fontSize * opts.lineHeight,
    svg: (topY) =>
      renderMultilineText({
        lines,
        x: opts.cx,
        y: topY,
        fontSize: opts.fontSize,
        lineHeight: opts.lineHeight,
        fontFamily: opts.fontFamily,
        fontWeight: opts.fontWeight,
        fill: opts.fill,
        anchor: "middle",
        letterSpacingEm: opts.letterSpacingEm,
      }),
  };
}

function stackCenteredBlocks(
  blocks: readonly PositionedBlock[],
  edits: ElementEdits,
  cx: number,
  gap: number,
): RenderedBlock {
  let y = 0;
  const parts: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    parts.push(wrapWithEdit(block.svg(y), edits, block.id, cx, y + block.height / 2));
    y += block.height + (i < blocks.length - 1 ? gap : 0);
  }
  return { body: parts.join(""), height: y };
}

function collectTitleBlocks(
  props: Readonly<Record<string, unknown>>,
  theme: Theme,
  innerW: number,
  cx: number,
  edits: ElementEdits,
): PositionedBlock[] {
  const eyebrow = asString(props.eyebrow).trim();
  const emphasis = asString(props.emphasis).trim();
  const title = asString(props.title).trim();
  const sub = asString(props.sub).trim();
  const titleVisible =
    Boolean(title) && !(Boolean(emphasis) && emphasis.toLowerCase().includes(title.toLowerCase()));

  const candidates = [
    { id: "eyebrow", show: Boolean(eyebrow), text: eyebrow.toUpperCase(), fontSize: 34, lineHeight: 1.2, charW: CHAR_W_UPPER, fontWeight: 700, fill: theme.muted, letterSpacingEm: 0.35 },
    { id: "emphasis", show: Boolean(emphasis), text: emphasis, fontSize: 210, lineHeight: 0.95, charW: CHAR_W_UPPER, fontWeight: 900, fill: theme.fg },
    { id: "title", show: titleVisible, text: title.toUpperCase(), fontSize: emphasis ? 64 : 96, lineHeight: 1.05, charW: CHAR_W_UPPER, fontWeight: 900, fill: theme.fg, letterSpacingEm: 0.02 },
    { id: "sub", show: Boolean(sub), text: sub, fontSize: 40, lineHeight: 1.2, charW: CHAR_W_BOLD, fontWeight: 600, fill: theme.muted },
  ];

  return candidates
    .filter((c) => c.show && !isHidden(edits, c.id))
    .map((c) => buildCenteredTextBlock({ ...c, innerW, cx, fontFamily: theme.fontDisplay }));
}

export function renderTitleCard({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const innerW = Math.max(1, width - 80);
  const cx = width / 2;
  return stackCenteredBlocks(collectTitleBlocks(props, theme, innerW, cx, edits), edits, cx, 28);
}

function renderStatLabel(
  labelLines: readonly string[],
  labelH: number,
  cardX: number,
  cardH: number,
  innerW: number,
  theme: Theme,
  textFill: string,
  edits: ElementEdits,
): string {
  if (labelLines.length === 0) return "";
  const svg = renderMultilineText({
    lines: labelLines, x: cardX + 52, y: (cardH - labelH) / 2, fontSize: 42,
    lineHeight: 1.15, fontFamily: theme.fontDisplay, fontWeight: 800,
    fill: textFill, anchor: "start", letterSpacingEm: 0.06,
  });
  return wrapWithEdit(svg, edits, "label", cardX + 52 + innerW * 0.275, cardH / 2);
}

function renderStatValue(
  value: string,
  valueH: number,
  cardX: number,
  cardW: number,
  cardH: number,
  theme: Theme,
  textFill: string,
  edits: ElementEdits,
): string {
  if (!value || isHidden(edits, "value")) return "";
  const svg = renderMultilineText({
    lines: [value], x: cardX + cardW - 52, y: (cardH - valueH) / 2, fontSize: 110,
    lineHeight: 1.15, fontFamily: theme.fontDisplay, fontWeight: 900,
    fill: textFill, anchor: "end",
  });
  return wrapWithEdit(svg, edits, "value", cardX + cardW - 140, cardH / 2);
}

function renderStatCaption(
  caption: string,
  cardW: number,
  cardH: number,
  width: number,
  theme: Theme,
  edits: ElementEdits,
): { svg: string; totalH: number } {
  const capLines = visibleWrappedLines(caption.toUpperCase(), edits, "caption", Math.max(1, cardW - 60), 38, CHAR_W_UPPER, 0.08);
  if (capLines.length === 0) return { svg: "", totalH: cardH };

  const maxLineW = capLines.reduce((max, l) => Math.max(max, estimateTextWidth(l, 38, CHAR_W_UPPER, 0.08)), 0);
  const pillW = Math.min(cardW, maxLineW + 60);
  const pillH = capLines.length * 38 * 1.2 + 32;
  const pillY = cardH + 30;
  const pillX = (width - pillW) / 2;
  const capSvg = [
    `<rect x="${fmt(pillX)}" y="${fmt(pillY)}" width="${fmt(pillW)}" height="${fmt(pillH)}" rx="${fmt(theme.radiusPx / 2)}" ry="${fmt(theme.radiusPx / 2)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    renderMultilineText({
      lines: capLines, x: width / 2, y: pillY + 16, fontSize: 38, lineHeight: 1.2,
      fontFamily: theme.fontDisplay, fontWeight: 800, fill: theme.fg, anchor: "middle", letterSpacingEm: 0.08,
    }),
  ].join("");
  return { svg: wrapWithEdit(capSvg, edits, "caption", width / 2, pillY + pillH / 2), totalH: pillY + pillH };
}

export function renderStatCard({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const cardX = 30;
  const cardW = Math.max(1, width - 60);
  const innerW = Math.max(1, cardW - 104);
  const inverted = asBoolean(props.inverted, false);
  const label = asString(props.label).toUpperCase();
  const value = asString(props.value);
  const caption = asString(props.caption).trim();

  const labelLines = visibleWrappedLines(label, edits, "label", innerW * 0.55, 42, CHAR_W_UPPER, 0.06);
  const showValue = Boolean(value) && !isHidden(edits, "value");
  const labelH = labelLines.length * 42 * 1.15;
  const valueH = showValue ? 110 * 1.15 : 0;
  const cardH = 88 + Math.max(labelH, valueH, 42);
  const palette = inverted
    ? { card: "#141B24", text: theme.fg, valueText: theme.accent, border: theme.accent }
    : { card: theme.cardBg, text: theme.fg, valueText: theme.fg, border: theme.cardBorder };

  const cap = renderStatCaption(caption, cardW, cardH, width, theme, edits);
  const parts = [
    `<rect x="${fmt(cardX)}" y="0" width="${fmt(cardW)}" height="${fmt(cardH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(palette.card)}" stroke="${escapeXml(palette.border)}" stroke-width="2"/>`,
    renderStatLabel(labelLines, labelH, cardX, cardH, innerW, theme, palette.text, edits),
    renderStatValue(value, valueH, cardX, cardW, cardH, theme, palette.valueText, edits),
    cap.svg,
  ];
  return { body: parts.join(""), height: cap.totalH };
}

function renderRuleField(opts: {
  id: string;
  lines: readonly string[];
  height: number;
  x: number;
  y: number;
  innerW: number;
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  fontWeight: number;
  fill: string;
  letterSpacingEm?: number;
  edits: ElementEdits;
}): string {
  if (opts.lines.length === 0) return "";
  const svg = renderMultilineText({
    lines: opts.lines,
    x: opts.x,
    y: opts.y,
    fontSize: opts.fontSize,
    lineHeight: opts.lineHeight,
    fontFamily: opts.fontFamily,
    fontWeight: opts.fontWeight,
    fill: opts.fill,
    anchor: "start",
    letterSpacingEm: opts.letterSpacingEm,
  });
  return wrapWithEdit(svg, opts.edits, opts.id, opts.x + opts.innerW / 2, opts.y + opts.height / 2);
}

function renderRuleStruck(
  struck: string, cardW: number, cardH: number, width: number, theme: Theme, edits: ElementEdits,
): { svg: string; totalH: number } {
  const struckLines = visibleWrappedLines(struck.toUpperCase(), edits, "struck", cardW, 44, CHAR_W_UPPER, 0.04);
  if (struckLines.length === 0) return { svg: "", totalH: cardH };

  const lineStep = 44 * 1.2;
  const struckY = cardH + 26;
  const struckH = struckLines.length * lineStep;
  const struckTextSvg = renderMultilineText({
    lines: struckLines, x: width / 2, y: struckY, fontSize: 44, lineHeight: 1.2,
    fontFamily: theme.fontDisplay, fontWeight: 800, fill: theme.muted, anchor: "middle", letterSpacingEm: 0.04,
  });
  const strikeLinesSvg = struckLines
    .map((line, i) => {
      const lineW = Math.min(cardW, estimateTextWidth(line, 44, CHAR_W_UPPER, 0.04));
      const barY = struckY + i * lineStep + lineStep / 2 - 3;
      return `<rect x="${fmt(width / 2 - lineW / 2)}" y="${fmt(barY)}" width="${fmt(lineW)}" height="6" rx="3" fill="${escapeXml(theme.danger)}"/>`;
    })
    .join("");
  return {
    svg: wrapWithEdit(struckTextSvg + strikeLinesSvg, edits, "struck", width / 2, struckY + struckH / 2),
    totalH: struckY + struckH,
  };
}

export function renderRuleCard({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const cardX = 30;
  const cardW = Math.max(1, width - 60);
  const innerW = Math.max(1, cardW - 96);
  const kickerLines = visibleWrappedLines(asString(props.kicker).toUpperCase(), edits, "kicker", innerW, 30, CHAR_W_MONO, 0.28);
  const textLines = visibleWrappedLines(asString(props.text).toUpperCase(), edits, "text", innerW, 72, CHAR_W_UPPER);
  const kickerH = kickerLines.length * 30 * 1.2;
  const textH = textLines.length * 72 * 1.02;
  const gapInside = kickerLines.length > 0 && textLines.length > 0 ? 14 : 0;
  const cardH = 80 + kickerH + gapInside + textH;

  const struckBlock = renderRuleStruck(asString(props.struck).trim(), cardW, cardH, width, theme, edits);
  const parts = [
    `<rect x="${fmt(cardX)}" y="0" width="${fmt(cardW)}" height="${fmt(cardH)}" rx="${fmt(theme.radiusPx)}" ry="${fmt(theme.radiusPx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.accent)}" stroke-width="2.5"/>`,
    renderRuleField({
      id: "kicker", lines: kickerLines, height: kickerH, x: cardX + 48, y: 40, innerW,
      fontSize: 30, lineHeight: 1.2, fontFamily: theme.fontMono, fontWeight: 800,
      fill: theme.accent, letterSpacingEm: 0.28, edits,
    }),
    renderRuleField({
      id: "text", lines: textLines, height: textH, x: cardX + 48, y: 40 + kickerH + gapInside, innerW,
      fontSize: 72, lineHeight: 1.02, fontFamily: theme.fontDisplay, fontWeight: 900,
      fill: theme.fg, edits,
    }),
    struckBlock.svg,
  ];
  return { body: parts.join(""), height: struckBlock.totalH };
}

type RevealMark = "none" | "cross" | "check";

interface RevealRow {
  text: string;
  struck: boolean;
  mark: RevealMark;
  editId: string;
}

function parseRevealMark(value: unknown): RevealMark {
  return value === "cross" || value === "check" ? value : "none";
}

function buildRevealMarkPrefix(mark: RevealMark, theme: Theme): string {
  if (mark === "none") return "";
  const color = mark === "cross" ? theme.danger : theme.success;
  const glyph = mark === "cross" ? "✗ " : "✓ ";
  return `<tspan fill="${escapeXml(color)}">${glyph}</tspan>`;
}

function renderRevealStrikeBar(
  mark: RevealMark, upperText: string, y: number, rowH: number,
  fontSize: number, width: number, theme: Theme,
): string {
  const cx = width / 2;
  const fullStr = mark === "none" ? upperText : `✗ ${upperText}`;
  const barW = Math.min(width, estimateTextWidth(fullStr, fontSize, CHAR_W_UPPER) * 1.04);
  const barH = fontSize * 0.11;
  const barRx = fontSize * 0.055;
  const barCy = y + rowH / 2;
  return `<rect x="${fmt(cx - barW / 2)}" y="${fmt(barCy - barH / 2)}" width="${fmt(barW)}" height="${fmt(barH)}" rx="${fmt(barRx)}" ry="${fmt(barRx)}" fill="${escapeXml(theme.danger)}" transform="rotate(-2 ${fmt(cx)} ${fmt(barCy)})"/>`;
}

function renderRevealRow(
  row: RevealRow, y: number, rowH: number, fontSize: number,
  width: number, theme: Theme, edits: ElementEdits,
): string {
  const cx = width / 2;
  const upperText = row.text.toUpperCase();
  const textFill = row.struck ? theme.muted : theme.fg;
  const baselineY = y + fontSize * 0.8 + (rowH - fontSize) / 2;
  const markPrefix = buildRevealMarkPrefix(row.mark, theme);
  const textSvg = `<text x="${fmt(cx)}" y="${fmt(baselineY)}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${fmt(fontSize)}" font-weight="900" fill="${escapeXml(textFill)}" text-anchor="middle">${markPrefix}<tspan fill="${escapeXml(textFill)}">${escapeXml(upperText)}</tspan></text>`;
  const strikeSvg = row.struck
    ? renderRevealStrikeBar(row.mark, upperText, y, rowH, fontSize, width, theme)
    : "";
  return wrapWithEdit(textSvg + strikeSvg, edits, row.editId, cx, y + rowH / 2);
}

export function renderStrikethroughReveal({ props, theme, width, height, edits }: RenderContext): RenderedBlock {
  const rawLines = asArray(props.lines).map((item) => {
    const rec = asRecord(item);
    return { text: asString(rec.text), struck: asBoolean(rec.struck, false), mark: parseRevealMark(rec.mark) };
  });
  const fontSize = revealMetrics(
    rawLines.map((l) => (l.mark !== "none" ? `✗ ${l.text}` : l.text)),
    width,
    height,
  );
  const rows: RevealRow[] = rawLines.flatMap((line, lineIndex) => {
    if (isHidden(edits, `line-${lineIndex}`)) return [];
    return revealRows(line.text, fontSize, width).map((text, rowIdx) => ({
      text, struck: line.struck, mark: rowIdx === 0 ? line.mark : "none", editId: `line-${lineIndex}`,
    }));
  });

  const rowH = fontSize * 1.08;
  const gap = fontSize * 0.2;
  const parts: string[] = [];
  let y = 0;
  for (let i = 0; i < rows.length; i++) {
    parts.push(renderRevealRow(rows[i]!, y, rowH, fontSize, width, theme, edits));
    y += rowH + (i < rows.length - 1 ? gap : 0);
  }
  return { body: parts.join(""), height: y };
}

function renderBulletTitle(
  title: string, width: number, fontSize: number, theme: Theme, edits: ElementEdits,
): { svg: string; height: number } | null {
  const titleFont = fontSize * 0.36;
  const titleLines = visibleWrappedLines(title.toUpperCase(), edits, "title", width, titleFont, CHAR_W_UPPER, 0.28);
  if (titleLines.length === 0) return null;
  const titleH = titleLines.length * titleFont * 1.2;
  const titleSvg = renderMultilineText({
    lines: titleLines, x: 0, y: 0, fontSize: titleFont, lineHeight: 1.2,
    fontFamily: theme.fontDisplay, fontWeight: 700, fill: theme.muted, anchor: "start", letterSpacingEm: 0.28,
  });
  return { svg: wrapWithEdit(titleSvg, edits, "title", width / 2, titleH / 2), height: titleH };
}

export function renderBulletList({ props, theme, width, height, edits }: RenderContext): RenderedBlock {
  const title = asString(props.title).trim();
  const items = asArray(props.items).map(asString);
  const fontSize = bulletMetrics(items, width, height, Boolean(title), title);
  const gap = fontSize * 0.45;
  const parts: string[] = [];
  let y = 0;
  let renderedCount = 0;

  const titleBlock = renderBulletTitle(title, width, fontSize, theme, edits);
  if (titleBlock) {
    parts.push(titleBlock.svg);
    y += titleBlock.height;
    renderedCount++;
  }

  const bulletSize = fontSize * 0.75;
  const textX = bulletSize * 0.75 + fontSize * 0.35;
  const rowH = fontSize * 1.15;

  for (let i = 0; i < items.length; i++) {
    const editId = `item-${i}`;
    if (isHidden(edits, editId)) continue;
    if (renderedCount > 0) y += gap;
    renderedCount++;

    const baselineY = y + fontSize * 0.8 + (rowH - fontSize) / 2;
    const itemSvg = [
      `<text x="0" y="${fmt(baselineY)}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${fmt(bulletSize)}" font-weight="900" fill="${escapeXml(theme.accent)}">▸</text>`,
      `<text x="${fmt(textX)}" y="${fmt(baselineY)}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${fmt(fontSize)}" font-weight="900" fill="${escapeXml(theme.fg)}">${escapeXml(items[i]!.toUpperCase())}</text>`,
    ].join("");
    parts.push(wrapWithEdit(itemSvg, edits, editId, width / 2, y + rowH / 2));
    y += rowH;
  }

  return { body: parts.join(""), height: y };
}
