import type { Image, SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@ossclip/core/browser";
import { bulletMetrics, revealMetrics, revealRows } from "@ossclip/scenes/geometry";
import Yoga from "yoga-layout";
import {
  asArray,
  asBoolean,
  asRecord,
  asString,
  type ElementEdits,
  isHidden,
} from "./ffmpeg-scene-svg-utils";
import {
  Align,
  type CanvasFontSpec,
  clamp01,
  createYogaTextNode,
  Direction,
  drawMeasuredTextNode,
  drawMultilineTextCanvas,
  drawRoundedRect,
  drawTextLine,
  easeOutCubic,
  Edge,
  fitFontSizeToWidth,
  FlexDirection,
  getYogaRect,
  Gutter,
  Justify,
  measureLineWidth,
  resolveFontFamily,
  staggerAlpha,
  withEditTransform,
  withYogaTree,
} from "./yoga-canvas-primitives";

export interface YogaCanvasRenderContext {
  readonly ctx: SKRSContext2D;
  readonly props: Readonly<Record<string, unknown>>;
  readonly theme: Theme;
  readonly width: number;
  readonly height: number;
  readonly edits: ElementEdits;
  readonly image?: Image;
  readonly progress: number;
}

export function drawTitleCard({ ctx, props, theme, width, edits }: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const eyebrow = asString(props.eyebrow).trim();
  const emphasis = asString(props.emphasis).trim();
  const title = asString(props.title).trim();
  const sub = asString(props.sub).trim();
  const titleVisible =
    Boolean(title) && !(Boolean(emphasis) && emphasis.toLowerCase().includes(title.toLowerCase()));

  const innerW = Math.max(1, width - 80);
  const specs: {
    readonly id: string;
    readonly text: string;
    readonly font: CanvasFontSpec;
    readonly lineHeight: number;
    readonly fill: string;
  }[] = [
    ...(eyebrow && !isHidden(edits, "eyebrow")
      ? [
          {
            id: "eyebrow",
            text: eyebrow.toUpperCase(),
            font: { family: displayFamily, size: 34, weight: 700, letterSpacingEm: 0.35 },
            lineHeight: 1.2,
            fill: theme.muted,
          },
        ]
      : []),
    ...(emphasis && !isHidden(edits, "emphasis")
      ? [
          {
            id: "emphasis",
            text: emphasis,
            font: { family: displayFamily, size: 210, weight: 900 },
            lineHeight: 0.95,
            fill: theme.fg,
          },
        ]
      : []),
    ...(titleVisible && !isHidden(edits, "title")
      ? [
          {
            id: "title",
            text: title.toUpperCase(),
            font: { family: displayFamily, size: emphasis ? 64 : 96, weight: 900, letterSpacingEm: 0.02 },
            lineHeight: 1.05,
            fill: theme.fg,
          },
        ]
      : []),
    ...(sub && !isHidden(edits, "sub")
      ? [
          {
            id: "sub",
            text: sub,
            font: { family: displayFamily, size: 40, weight: 600 },
            lineHeight: 1.2,
            fill: theme.muted,
          },
        ]
      : []),
  ];

  if (specs.length === 0) return 0;

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);
    root.setPadding(Edge.Horizontal, 40);
    root.setGap(Gutter.Row, 28);

    const children = specs.map((spec) => {
      const measured = createYogaTextNode(ctx, spec.text, spec.font, spec.lineHeight);
      measured.node.setMaxWidth(innerW);
      root.insertChild(measured.node, root.getChildCount());
      return { spec, measured };
    });

    root.calculateLayout(width, undefined, Direction.LTR);
    for (const { spec, measured } of children) {
      drawMeasuredTextNode(ctx, {
        measured,
        edits,
        editId: spec.id,
        offsetX: 0,
        offsetY: 0,
        font: spec.font,
        lineHeight: spec.lineHeight,
        fill: spec.fill,
        align: "center",
      });
    }
    return root.getComputedHeight();
  });
}

export function drawStatCard({ ctx, props, theme, width, edits }: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const cardW = Math.max(1, width - 60);
  const innerW = Math.max(1, cardW - 104);
  const inverted = asBoolean(props.inverted, false);
  const label = asString(props.label).toUpperCase();
  const value = asString(props.value);
  const caption = asString(props.caption).trim();

  const labelFont: CanvasFontSpec = { family: displayFamily, size: 42, weight: 800, letterSpacingEm: 0.06 };
  const valueFont: CanvasFontSpec = { family: displayFamily, size: 110, weight: 900 };
  const capFont: CanvasFontSpec = { family: displayFamily, size: 38, weight: 800, letterSpacingEm: 0.08 };
  const palette = inverted
    ? { card: "#141B24", text: theme.fg, valueText: theme.accent, border: theme.accent }
    : { card: theme.cardBg, text: theme.fg, valueText: theme.fg, border: theme.cardBorder };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);
    root.setGap(Gutter.Row, 30);

    const cardNode = Yoga.Node.create();
    cardNode.setWidth(cardW);
    cardNode.setFlexDirection(FlexDirection.Row);
    cardNode.setAlignItems(Align.Center);
    cardNode.setJustifyContent(Justify.SpaceBetween);
    cardNode.setPadding(Edge.Horizontal, 52);
    cardNode.setPadding(Edge.Vertical, 44);
    cardNode.setMinHeight(130);
    root.insertChild(cardNode, 0);

    const labelMeasured = label && !isHidden(edits, "label") ? createYogaTextNode(ctx, label, labelFont, 1.15) : null;
    if (labelMeasured) {
      labelMeasured.node.setMaxWidth(innerW * 0.55);
      cardNode.insertChild(labelMeasured.node, cardNode.getChildCount());
    }

    const valueMeasured = value && !isHidden(edits, "value") ? createYogaTextNode(ctx, value, valueFont, 1.15) : null;
    if (valueMeasured) cardNode.insertChild(valueMeasured.node, cardNode.getChildCount());

    const showCaption = Boolean(caption) && !isHidden(edits, "caption");
    const capPillNode = showCaption ? Yoga.Node.create() : null;
    const capMeasured = showCaption ? createYogaTextNode(ctx, caption.toUpperCase(), capFont, 1.2) : null;
    if (capPillNode && capMeasured) {
      capPillNode.setMaxWidth(cardW);
      capPillNode.setPadding(Edge.Horizontal, 30);
      capPillNode.setPadding(Edge.Vertical, 16);
      capMeasured.node.setMaxWidth(Math.max(1, cardW - 60));
      capPillNode.insertChild(capMeasured.node, 0);
      root.insertChild(capPillNode, root.getChildCount());
    }

    root.calculateLayout(width, undefined, Direction.LTR);
    const cr = getYogaRect(cardNode);
    drawRoundedRect(ctx, cr.left, cr.top, cr.width, cr.height, theme.radiusPx, palette.card, palette.border, 2);

    drawMeasuredTextNode(ctx, {
      measured: labelMeasured, edits, editId: "label",
      offsetX: cr.left, offsetY: cr.top, font: labelFont, lineHeight: 1.15, fill: palette.text, align: "left",
    });
    drawMeasuredTextNode(ctx, {
      measured: valueMeasured, edits, editId: "value",
      offsetX: cr.left, offsetY: cr.top, font: valueFont, lineHeight: 1.15, fill: palette.valueText, align: "right",
    });

    if (capPillNode && capMeasured) {
      const pr = getYogaRect(capPillNode);
      const tr = getYogaRect(capMeasured.node, pr.left, pr.top);
      withEditTransform(ctx, edits, "caption", pr.left + pr.width / 2, pr.top + pr.height / 2, () => {
        drawRoundedRect(ctx, pr.left, pr.top, pr.width, pr.height, theme.radiusPx / 2, theme.cardBg, theme.cardBorder, 2);
        drawMultilineTextCanvas(ctx, {
          lines: capMeasured.getLines(), x: pr.left + pr.width / 2, y: tr.top,
          font: capFont, lineHeight: 1.2, fill: theme.fg, align: "center",
        });
      });
    }
    return root.getComputedHeight();
  });
}

export function drawRuleCard({ ctx, props, theme, width, edits }: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const cardW = Math.max(1, width - 60);
  const innerW = Math.max(1, cardW - 88);

  const kickerUpper = asString(props.kicker).toUpperCase();
  const textUpper = asString(props.text).toUpperCase();
  const struckStr = asString(props.struck).trim().toUpperCase();

  const kickerFont: CanvasFontSpec = {
    family: monoFamily,
    size: fitFontSizeToWidth(ctx, kickerUpper, innerW, 28, 16, { family: monoFamily, weight: 800, letterSpacingEm: 0.2 }),
    weight: 800,
    letterSpacingEm: 0.2,
  };
  const textFont: CanvasFontSpec = {
    family: displayFamily,
    size: fitFontSizeToWidth(ctx, textUpper, innerW, 72, 34, { family: displayFamily, weight: 900 }),
    weight: 900,
  };
  const struckSize = fitFontSizeToWidth(ctx, struckStr, innerW, 34, 20, { family: displayFamily, weight: 800, letterSpacingEm: 0.04 });
  const struckFont: CanvasFontSpec = { family: displayFamily, size: struckSize, weight: 800, letterSpacingEm: 0.04 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);

    const cardNode = Yoga.Node.create();
    cardNode.setWidth(cardW);
    cardNode.setFlexDirection(FlexDirection.Column);
    cardNode.setPadding(Edge.Horizontal, 44);
    cardNode.setPadding(Edge.Vertical, 36);
    cardNode.setGap(Gutter.Row, 14);
    root.insertChild(cardNode, 0);

    const kickerMeasured = kickerUpper && !isHidden(edits, "kicker") ? createYogaTextNode(ctx, kickerUpper, kickerFont, 1.2) : null;
    if (kickerMeasured) { kickerMeasured.node.setMaxWidth(innerW); cardNode.insertChild(kickerMeasured.node, cardNode.getChildCount()); }

    const textMeasured = textUpper && !isHidden(edits, "text") ? createYogaTextNode(ctx, textUpper, textFont, 1.05) : null;
    if (textMeasured) { textMeasured.node.setMaxWidth(innerW); cardNode.insertChild(textMeasured.node, cardNode.getChildCount()); }

    const showStruck = Boolean(struckStr) && !isHidden(edits, "struck");
    const struckDivider = showStruck ? Yoga.Node.create() : null;
    const struckMeasured = showStruck ? createYogaTextNode(ctx, struckStr, struckFont, 1.2) : null;
    if (struckDivider && struckMeasured) {
      struckDivider.setHeight(1);
      struckDivider.setWidth(innerW);
      struckDivider.setMargin(Edge.Top, 6);
      cardNode.insertChild(struckDivider, cardNode.getChildCount());
      struckMeasured.node.setMaxWidth(innerW);
      cardNode.insertChild(struckMeasured.node, cardNode.getChildCount());
    }

    root.calculateLayout(width, undefined, Direction.LTR);
    const cr = getYogaRect(cardNode);
    drawRoundedRect(ctx, cr.left, cr.top, cr.width, cr.height, theme.radiusPx, theme.cardBg, theme.accent, 2.5);

    drawMeasuredTextNode(ctx, {
      measured: kickerMeasured, edits, editId: "kicker",
      offsetX: cr.left, offsetY: cr.top, font: kickerFont, lineHeight: 1.2, fill: theme.accent, align: "left",
    });
    drawMeasuredTextNode(ctx, {
      measured: textMeasured, edits, editId: "text",
      offsetX: cr.left, offsetY: cr.top, font: textFont, lineHeight: 1.05, fill: theme.fg, align: "left",
    });

    if (struckDivider && struckMeasured) {
      const dr = getYogaRect(struckDivider, cr.left, cr.top);
      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dr.left, dr.top);
      ctx.lineTo(dr.left + dr.width, dr.top);
      ctx.stroke();

      const r = getYogaRect(struckMeasured.node, cr.left, cr.top);
      const lines = struckMeasured.getLines();
      const lineStep = struckSize * 1.2;
      withEditTransform(ctx, edits, "struck", r.left + innerW / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, { lines, x: r.left, y: r.top, font: struckFont, lineHeight: 1.2, fill: theme.muted, align: "left" });
        lines.forEach((line, i) => {
          const lineW = Math.min(innerW, measureLineWidth(ctx, line, struckFont));
          drawRoundedRect(ctx, r.left, r.top + i * lineStep + lineStep / 2 - 2.5, lineW, 5, 2.5, theme.danger);
        });
      });
    }
    return root.getComputedHeight();
  });
}

type RevealMark = "none" | "cross" | "check";

export function drawStrikethroughReveal({
  ctx, props, theme, width, height, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const rawLines = asArray(props.lines).map((item) => {
    const rec = asRecord(item);
    const mark: RevealMark = rec.mark === "cross" || rec.mark === "check" ? rec.mark : "none";
    return { text: asString(rec.text), struck: asBoolean(rec.struck, false), mark };
  });

  const fontSize = revealMetrics(rawLines.map((l) => (l.mark !== "none" ? `✗ ${l.text}` : l.text)), width, height);
  const font: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 900 };
  const rowH = fontSize * 1.08;

  const rows = rawLines.flatMap((line, lineIndex) => {
    if (isHidden(edits, `line-${lineIndex}`)) return [];
    return revealRows(line.text, fontSize, width).map((text, rowIdx) => ({
      text: text.toUpperCase(),
      struck: line.struck,
      mark: (rowIdx === 0 ? line.mark : "none") as RevealMark,
      editId: `line-${lineIndex}`,
    }));
  });
  if (rows.length === 0) return 0;

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);
    root.setGap(Gutter.Row, fontSize * 0.2);

    const rowNodes = rows.map(() => {
      const n = Yoga.Node.create();
      n.setWidth(width);
      n.setHeight(rowH);
      root.insertChild(n, root.getChildCount());
      return n;
    });
    root.calculateLayout(width, undefined, Direction.LTR);

    rows.forEach((row, idx) => {
      const alpha = staggerAlpha(progress, idx, rows.length);
      if (alpha <= 0) return;
      const rect = getYogaRect(rowNodes[idx]!);
      const cx = width / 2;
      const cy = rect.top + rowH / 2;
      withEditTransform(ctx, edits, row.editId, cx, cy, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        const textFill = row.struck ? theme.muted : theme.fg;
        const baselineY = rect.top + fontSize * 0.8 + (rowH - fontSize) / 2;
        if (row.mark === "none") {
          drawTextLine(ctx, row.text, cx, baselineY, font, textFill, "center");
        } else {
          const prefix = row.mark === "cross" ? "✗ " : "✓ ";
          const prefixW = measureLineWidth(ctx, prefix, font);
          const startX = cx - (prefixW + measureLineWidth(ctx, row.text, font)) / 2;
          drawTextLine(ctx, prefix, startX, baselineY, font, row.mark === "cross" ? theme.danger : theme.success, "left");
          drawTextLine(ctx, row.text, startX + prefixW, baselineY, font, textFill, "left");
        }
        if (row.struck) {
          const fullStr = row.mark === "none" ? row.text : `✗ ${row.text}`;
          const barW = Math.min(width, measureLineWidth(ctx, fullStr, font) * 1.04) * easeOutCubic(clamp01(progress * 1.25));
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate((-2 * Math.PI) / 180);
          drawRoundedRect(ctx, -barW / 2, -(fontSize * 0.11) / 2, barW, fontSize * 0.11, fontSize * 0.055, theme.danger);
          ctx.restore();
        }
        ctx.restore();
      });
    });
    return root.getComputedHeight();
  });
}

export function drawBulletList({
  ctx, props, theme, width, height, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const title = asString(props.title).trim();
  const items = asArray(props.items).map(asString);
  const fontSize = bulletMetrics(items, width, height, Boolean(title), title);
  const bulletSize = fontSize * 0.75;
  const textX = bulletSize * 0.75 + fontSize * 0.35;
  const rowH = fontSize * 1.15;

  const titleFont: CanvasFontSpec = { family: displayFamily, size: fontSize * 0.36, weight: 700, letterSpacingEm: 0.28 };
  const itemFont: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 900 };
  const bulletFont: CanvasFontSpec = { family: displayFamily, size: bulletSize, weight: 900 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.FlexStart);
    root.setGap(Gutter.Row, fontSize * 0.45);

    const titleMeasured = title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title.toUpperCase(), titleFont, 1.2) : null;
    if (titleMeasured) { titleMeasured.node.setMaxWidth(width); root.insertChild(titleMeasured.node, root.getChildCount()); }

    const itemNodes = items
      .map((item, i) => ({ text: item.toUpperCase(), editId: `item-${i}` }))
      .filter((entry) => !isHidden(edits, entry.editId))
      .map((entry) => {
        const n = Yoga.Node.create();
        n.setWidth(width);
        n.setHeight(rowH);
        root.insertChild(n, root.getChildCount());
        return { ...entry, node: n };
      });

    root.calculateLayout(width, undefined, Direction.LTR);
    drawMeasuredTextNode(ctx, {
      measured: titleMeasured, edits, editId: "title",
      offsetX: 0, offsetY: 0, font: titleFont, lineHeight: 1.2, fill: theme.muted, align: "left",
    });

    itemNodes.forEach((entry, idx) => {
      const alpha = staggerAlpha(progress, idx, itemNodes.length);
      if (alpha <= 0) return;
      const r = getYogaRect(entry.node);
      const baselineY = r.top + fontSize * 0.8 + (rowH - fontSize) / 2;
      withEditTransform(ctx, edits, entry.editId, width / 2, r.top + rowH / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawTextLine(ctx, "▸", 0, baselineY, bulletFont, theme.accent, "left");
        drawTextLine(ctx, entry.text, textX, baselineY, itemFont, theme.fg, "left");
        ctx.restore();
      });
    });
    return root.getComputedHeight();
  });
}
