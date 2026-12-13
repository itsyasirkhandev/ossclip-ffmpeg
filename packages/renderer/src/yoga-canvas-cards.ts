import type { Image, SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@ossclip/core/browser";
import { chatBubbles, chatMetrics, bulletMetrics, flowMetrics, revealMetrics, revealRows } from "@ossclip/scenes/geometry";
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
  traceRoundedRect,
  withEditTransform,
  withYogaTree,
  wrapTextCanvas,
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

const TRAFFIC_LIGHTS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;
const SKELETON_WIDTHS = [0.9, 0.75, 0.85, 0.6, 0.8, 0.5] as const;

function staggerAlpha(progress: number, index: number, total: number): number {
  if (progress >= 0.999) return 1;
  const span = Math.max(1, total);
  const start = (index / (span + 1)) * 0.55;
  const local = clamp01((progress - start) / 0.35);
  return easeOutCubic(local);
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
    const totalH = root.getComputedHeight();

    for (const { spec, measured } of children) {
      const rect = getYogaRect(measured.node);
      const cx = width / 2;
      const cy = rect.top + rect.height / 2;
      withEditTransform(ctx, edits, spec.id, cx, cy, () => {
        drawMultilineTextCanvas(ctx, {
          lines: measured.getLines(),
          x: cx,
          y: rect.top,
          font: spec.font,
          lineHeight: spec.lineHeight,
          fill: spec.fill,
          align: "center",
        });
      });
    }

    return totalH;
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

    const showLabel = Boolean(label) && !isHidden(edits, "label");
    const labelMeasured = showLabel ? createYogaTextNode(ctx, label, labelFont, 1.15) : null;
    if (labelMeasured) {
      labelMeasured.node.setMaxWidth(innerW * 0.55);
      cardNode.insertChild(labelMeasured.node, cardNode.getChildCount());
    }

    const showValue = Boolean(value) && !isHidden(edits, "value");
    const valueMeasured = showValue ? createYogaTextNode(ctx, value, valueFont, 1.15) : null;
    if (valueMeasured) {
      cardNode.insertChild(valueMeasured.node, cardNode.getChildCount());
    }

    const showCaption = Boolean(caption) && !isHidden(edits, "caption");
    const capPillNode = showCaption ? Yoga.Node.create() : null;
    const capMeasured = showCaption ? createYogaTextNode(ctx, caption.toUpperCase(), capFont, 1.2) : null;
    if (capPillNode && capMeasured) {
      capPillNode.setMaxWidth(cardW);
      capPillNode.setPadding(Edge.Horizontal, 30);
      capPillNode.setPadding(Edge.Vertical, 16);
      capPillNode.setAlignItems(Align.Center);
      capPillNode.setJustifyContent(Justify.Center);
      capMeasured.node.setMaxWidth(Math.max(1, cardW - 60));
      capPillNode.insertChild(capMeasured.node, 0);
      root.insertChild(capPillNode, root.getChildCount());
    }

    root.calculateLayout(width, undefined, Direction.LTR);
    const cardRect = getYogaRect(cardNode);

    drawRoundedRect(
      ctx,
      cardRect.left,
      cardRect.top,
      cardRect.width,
      cardRect.height,
      theme.radiusPx,
      palette.card,
      palette.border,
      2,
    );

    if (labelMeasured) {
      const r = getYogaRect(labelMeasured.node, cardRect.left, cardRect.top);
      withEditTransform(ctx, edits, "label", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: labelMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: labelFont,
          lineHeight: 1.15,
          fill: palette.text,
          align: "left",
        });
      });
    }

    if (valueMeasured) {
      const r = getYogaRect(valueMeasured.node, cardRect.left, cardRect.top);
      withEditTransform(ctx, edits, "value", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: valueMeasured.getLines(),
          x: r.left + r.width,
          y: r.top,
          font: valueFont,
          lineHeight: 1.15,
          fill: palette.valueText,
          align: "right",
        });
      });
    }

    if (capPillNode && capMeasured) {
      const pillRect = getYogaRect(capPillNode);
      const textRect = getYogaRect(capMeasured.node, pillRect.left, pillRect.top);
      withEditTransform(
        ctx,
        edits,
        "caption",
        pillRect.left + pillRect.width / 2,
        pillRect.top + pillRect.height / 2,
        () => {
          drawRoundedRect(
            ctx,
            pillRect.left,
            pillRect.top,
            pillRect.width,
            pillRect.height,
            theme.radiusPx / 2,
            theme.cardBg,
            theme.cardBorder,
            2,
          );
          drawMultilineTextCanvas(ctx, {
            lines: capMeasured.getLines(),
            x: pillRect.left + pillRect.width / 2,
            y: textRect.top,
            font: capFont,
            lineHeight: 1.2,
            fill: theme.fg,
            align: "center",
          });
        },
      );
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

  const kickerSize = fitFontSizeToWidth(ctx, kickerUpper, innerW, 28, 16, {
    family: monoFamily,
    weight: 800,
    letterSpacingEm: 0.2,
  });
  const textSize = fitFontSizeToWidth(ctx, textUpper, innerW, 72, 34, {
    family: displayFamily,
    weight: 900,
  });
  const struckSize = fitFontSizeToWidth(ctx, struckStr, innerW, 34, 20, {
    family: displayFamily,
    weight: 800,
    letterSpacingEm: 0.04,
  });

  const kickerFont: CanvasFontSpec = { family: monoFamily, size: kickerSize, weight: 800, letterSpacingEm: 0.2 };
  const textFont: CanvasFontSpec = { family: displayFamily, size: textSize, weight: 900 };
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

    const kickerMeasured =
      kickerUpper && !isHidden(edits, "kicker") ? createYogaTextNode(ctx, kickerUpper, kickerFont, 1.2) : null;
    if (kickerMeasured) {
      kickerMeasured.node.setMaxWidth(innerW);
      cardNode.insertChild(kickerMeasured.node, cardNode.getChildCount());
    }

    const textMeasured =
      textUpper && !isHidden(edits, "text") ? createYogaTextNode(ctx, textUpper, textFont, 1.05) : null;
    if (textMeasured) {
      textMeasured.node.setMaxWidth(innerW);
      cardNode.insertChild(textMeasured.node, cardNode.getChildCount());
    }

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
    const cardRect = getYogaRect(cardNode);

    drawRoundedRect(
      ctx,
      cardRect.left,
      cardRect.top,
      cardRect.width,
      cardRect.height,
      theme.radiusPx,
      theme.cardBg,
      theme.accent,
      2.5,
    );

    if (kickerMeasured) {
      const r = getYogaRect(kickerMeasured.node, cardRect.left, cardRect.top);
      withEditTransform(ctx, edits, "kicker", r.left + innerW / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: kickerMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: kickerFont,
          lineHeight: 1.2,
          fill: theme.accent,
          align: "left",
        });
      });
    }

    if (textMeasured) {
      const r = getYogaRect(textMeasured.node, cardRect.left, cardRect.top);
      withEditTransform(ctx, edits, "text", r.left + innerW / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: textMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: textFont,
          lineHeight: 1.05,
          fill: theme.fg,
          align: "left",
        });
      });
    }

    if (struckDivider && struckMeasured) {
      const divRect = getYogaRect(struckDivider, cardRect.left, cardRect.top);
      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(divRect.left, divRect.top);
      ctx.lineTo(divRect.left + divRect.width, divRect.top);
      ctx.stroke();

      const r = getYogaRect(struckMeasured.node, cardRect.left, cardRect.top);
      const lines = struckMeasured.getLines();
      const lineStep = struckSize * 1.2;
      withEditTransform(ctx, edits, "struck", r.left + innerW / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines,
          x: r.left,
          y: r.top,
          font: struckFont,
          lineHeight: 1.2,
          fill: theme.muted,
          align: "left",
        });
        for (let i = 0; i < lines.length; i++) {
          const lineW = Math.min(innerW, measureLineWidth(ctx, lines[i] ?? "", struckFont));
          const barY = r.top + i * lineStep + lineStep / 2 - 2.5;
          drawRoundedRect(ctx, r.left, barY, lineW, 5, 2.5, theme.danger);
        }
      });
    }

    return root.getComputedHeight();
  });
}

type RevealMark = "none" | "cross" | "check";

export function drawStrikethroughReveal({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const rawLines = asArray(props.lines).map((item) => {
    const rec = asRecord(item);
    const mark: RevealMark = rec.mark === "cross" || rec.mark === "check" ? rec.mark : "none";
    return { text: asString(rec.text), struck: asBoolean(rec.struck, false), mark };
  });

  const fontSize = revealMetrics(
    rawLines.map((l) => (l.mark !== "none" ? `✗ ${l.text}` : l.text)),
    width,
    height,
  );
  const font: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 900 };
  const rowH = fontSize * 1.08;
  const gap = fontSize * 0.2;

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
    root.setGap(Gutter.Row, gap);

    const rowNodes = rows.map(() => {
      const n = Yoga.Node.create();
      n.setWidth(width);
      n.setHeight(rowH);
      root.insertChild(n, root.getChildCount());
      return n;
    });

    root.calculateLayout(width, undefined, Direction.LTR);

    rows.forEach((row, idx) => {
      const rect = getYogaRect(rowNodes[idx]!);
      const cx = width / 2;
      const cy = rect.top + rowH / 2;
      const alpha = staggerAlpha(progress, idx, rows.length);
      if (alpha <= 0) return;

      withEditTransform(ctx, edits, row.editId, cx, cy, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        const textFill = row.struck ? theme.muted : theme.fg;
        const baselineY = rect.top + fontSize * 0.8 + (rowH - fontSize) / 2;

        if (row.mark === "none") {
          drawTextLine(ctx, row.text, cx, baselineY, font, textFill, "center");
        } else {
          const markPrefix = row.mark === "cross" ? "✗ " : "✓ ";
          const markColor = row.mark === "cross" ? theme.danger : theme.success;
          const prefixW = measureLineWidth(ctx, markPrefix, font);
          const bodyW = measureLineWidth(ctx, row.text, font);
          const startX = cx - (prefixW + bodyW) / 2;
          drawTextLine(ctx, markPrefix, startX, baselineY, font, markColor, "left");
          drawTextLine(ctx, row.text, startX + prefixW, baselineY, font, textFill, "left");
        }

        if (row.struck) {
          const fullStr = row.mark === "none" ? row.text : `✗ ${row.text}`;
          const barW = Math.min(width, measureLineWidth(ctx, fullStr, font) * 1.04) * easeOutCubic(clamp01(progress * 1.25));
          const barH = fontSize * 0.11;
          const barRx = fontSize * 0.055;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate((-2 * Math.PI) / 180);
          drawRoundedRect(ctx, -barW / 2, -barH / 2, barW, barH, barRx, theme.danger);
          ctx.restore();
        }
        ctx.restore();
      });
    });

    return root.getComputedHeight();
  });
}

export function drawFlowDiagram({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const allNodes = asArray(props.nodes).map(asString);
  const emphasizeLast = asBoolean(props.emphasizeLast, true);
  const { mode, fontSize } = flowMetrics(allNodes, width, height);

  const visibleNodes = allNodes
    .map((text, index) => ({ text: text.toUpperCase(), index, editId: `node-${index}` }))
    .filter((node) => !isHidden(edits, node.editId));

  if (visibleNodes.length === 0) return 0;

  const padX = fontSize * 0.8;
  const chipH = fontSize + fontSize * 0.55 * 2;
  const arrowSize = fontSize * 1.15;
  const arrowSlotW = fontSize * 1.8;
  const chipFont: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 900, letterSpacingEm: 0.04 };

  const chipWidths = visibleNodes.map((n) => measureLineWidth(ctx, n.text, chipFont) + padX * 2);
  const totalRowW =
    chipWidths.reduce((s, w) => s + w, 0) + arrowSlotW * Math.max(0, visibleNodes.length - 1);
  const budgetW = Math.max(1, width - 20);
  const fitK = mode === "row" && totalRowW > budgetW ? budgetW / totalRowW : 1;

  const scaledFont: CanvasFontSpec = {
    family: displayFamily,
    size: fontSize * fitK,
    weight: 900,
    letterSpacingEm: 0.04,
  };
  const arrowFont: CanvasFontSpec = { family: displayFamily, size: arrowSize * fitK, weight: 700 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(mode === "row" ? FlexDirection.Row : FlexDirection.Column);
    root.setAlignItems(Align.Center);
    root.setJustifyContent(Justify.Center);

    const items: {
      readonly kind: "chip" | "arrow";
      readonly node: YogaNode;
      readonly text: string;
      readonly editId?: string;
      readonly emphasized?: boolean;
      readonly stepIdx: number;
    }[] = [];

    for (let i = 0; i < visibleNodes.length; i++) {
      const vn = visibleNodes[i]!;
      if (i > 0) {
        const arrowNode = Yoga.Node.create();
        if (mode === "row") {
          arrowNode.setWidth(arrowSlotW * fitK);
          arrowNode.setHeight(chipH);
        } else {
          const gap = fontSize * 0.45;
          arrowNode.setWidth(width);
          arrowNode.setHeight(arrowSize + gap * 2);
        }
        root.insertChild(arrowNode, root.getChildCount());
        items.push({ kind: "arrow", node: arrowNode, text: mode === "row" ? "→" : "↓", stepIdx: i });
      }

      const chipNode = Yoga.Node.create();
      const cw = mode === "row" ? chipWidths[i]! * fitK : Math.min(budgetW, chipWidths[i]!);
      chipNode.setWidth(cw);
      chipNode.setHeight(chipH);
      root.insertChild(chipNode, root.getChildCount());
      items.push({
        kind: "chip",
        node: chipNode,
        text: vn.text,
        editId: vn.editId,
        emphasized: emphasizeLast && vn.index === allNodes.length - 1,
        stepIdx: i,
      });
    }

    root.calculateLayout(width, undefined, Direction.LTR);

    for (const item of items) {
      const rect = getYogaRect(item.node);
      const alpha = staggerAlpha(progress, item.stepIdx, visibleNodes.length);
      if (alpha <= 0) continue;

      if (item.kind === "arrow") {
        ctx.save();
        ctx.globalAlpha *= alpha;
        const baselineY = rect.top + rect.height / 2 + arrowFont.size * 0.35;
        drawTextLine(ctx, item.text, rect.left + rect.width / 2, baselineY, arrowFont, theme.muted, "center");
        ctx.restore();
      } else {
        const palette = item.emphasized
          ? { bg: "#141B24", fg: theme.accent, border: theme.accent }
          : { bg: theme.cardBg, fg: theme.fg, border: theme.cardBorder };
        const rx = theme.radiusPx / 2;
        withEditTransform(
          ctx,
          edits,
          item.editId ?? "",
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
          () => {
            ctx.save();
            ctx.globalAlpha *= alpha;
            drawRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, rx, palette.bg, palette.border, 2);
            const baselineY = rect.top + rect.height / 2 + scaledFont.size * 0.35;
            drawTextLine(ctx, item.text, rect.left + rect.width / 2, baselineY, scaledFont, palette.fg, "center");
            ctx.restore();
          },
        );
      }
    }

    return root.getComputedHeight() + (mode === "row" ? 4 : 0);
  });
}

export function drawTerminalMock({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const winW = Math.max(1, width - 60);
  const bodyMaxW = Math.max(1, winW - 44);
  const headerH = 56.8;
  const lineFontSize = 27;
  const lineH = lineFontSize * 1.2;
  const lineGap = 8;
  const rx = theme.radiusPx / 2;

  const lineFont: CanvasFontSpec = { family: monoFamily, size: lineFontSize, weight: 500 };
  const titleFont: CanvasFontSpec = { family: monoFamily, size: 24, weight: 600 };

  const rawWindows = asArray(props.windows)
    .map((item, idx) => {
      const rec = asRecord(item);
      return {
        editId: `window-${idx}`,
        title: asString(rec.title),
        lines: asArray(rec.lines).map(asString),
      };
    })
    .filter((w) => !isHidden(edits, w.editId));

  const fanOut = asString(props.fanOut).trim();
  const showFanOut = Boolean(fanOut) && !isHidden(edits, "fanOut");
  const fanFont: CanvasFontSpec = { family: displayFamily, size: 40, weight: 900, letterSpacingEm: 0.2 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);
    root.setGap(Gutter.Row, 22);

    const winNodes = rawWindows.map((win) => {
      const wrappedLines = win.lines.flatMap((line) =>
        line.length === 0 ? [""] : wrapTextCanvas(ctx, line, bodyMaxW, lineFont),
      );
      const count = Math.max(1, wrappedLines.length);
      const winH = headerH + 2 + 36 + count * lineH + lineGap * Math.max(0, count - 1);
      const node = Yoga.Node.create();
      node.setWidth(winW);
      node.setHeight(winH);
      root.insertChild(node, root.getChildCount());
      return { win, wrappedLines, node };
    });

    const fanMeasured = showFanOut ? createYogaTextNode(ctx, `⌄ ${fanOut.toUpperCase()}`, fanFont, 1.2) : null;
    if (fanMeasured) {
      fanMeasured.node.setMaxWidth(winW);
      root.insertChild(fanMeasured.node, root.getChildCount());
    }

    root.calculateLayout(width, undefined, Direction.LTR);

    const totalSteps = winNodes.length + (fanMeasured ? 1 : 0);
    winNodes.forEach(({ win, wrappedLines, node }, idx) => {
      const alpha = staggerAlpha(progress, idx, totalSteps);
      if (alpha <= 0) return;
      const rect = getYogaRect(node);
      withEditTransform(ctx, edits, win.editId, rect.left + rect.width / 2, rect.top + rect.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, rx, theme.cardBg, theme.cardBorder, 2);

        for (let d = 0; d < TRAFFIC_LIGHTS.length; d++) {
          ctx.fillStyle = TRAFFIC_LIGHTS[d]!;
          ctx.beginPath();
          ctx.arc(rect.left + 28 + d * 26, rect.top + headerH / 2, 8, 0, Math.PI * 2);
          ctx.fill();
        }

        if (win.title) {
          drawTextLine(
            ctx,
            win.title,
            rect.left + 108,
            rect.top + headerH / 2 + 24 * 0.35,
            titleFont,
            theme.muted,
            "left",
          );
        }

        ctx.strokeStyle = theme.cardBorder;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rect.left, rect.top + headerH + 1);
        ctx.lineTo(rect.left + rect.width, rect.top + headerH + 1);
        ctx.stroke();

        wrappedLines.forEach((line, lIdx) => {
          const ly = rect.top + headerH + 2 + 18 + lIdx * (lineH + lineGap) + lineFontSize * 0.8;
          drawTextLine(ctx, line, rect.left + 22, ly, lineFont, theme.fg, "left");
        });
        ctx.restore();
      });
    });

    if (fanMeasured) {
      const alpha = staggerAlpha(progress, winNodes.length, totalSteps);
      if (alpha > 0) {
        const rect = getYogaRect(fanMeasured.node);
        withEditTransform(ctx, edits, "fanOut", width / 2, rect.top + rect.height / 2, () => {
          ctx.save();
          ctx.globalAlpha *= alpha;
          drawMultilineTextCanvas(ctx, {
            lines: fanMeasured.getLines(),
            x: width / 2,
            y: rect.top,
            font: fanFont,
            lineHeight: 1.2,
            fill: theme.fg,
            align: "center",
          });
          ctx.restore();
        });
      }
    }

    return root.getComputedHeight();
  });
}

export function drawChatMock({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const bubbles = chatBubbles(props);
  const fontSize = chatMetrics(
    bubbles.map((b) => b.text),
    { widthPx: width, heightPx: height },
  );
  const padSide = 40;
  const innerW = Math.max(1, width - padSide * 2);
  const maxBubbleW = innerW * 0.82;
  const padX = fontSize * 0.85;
  const padY = fontSize * 0.6;
  const maxTextW = Math.max(1, maxBubbleW - padX * 2);
  const font: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 700 };

  const visible = bubbles
    .map((b, i) => ({ ...b, editId: `message-${i}` }))
    .filter((b) => !isHidden(edits, b.editId));

  if (visible.length === 0) return 0;

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padSide);
    root.setGap(Gutter.Row, fontSize * 0.5);

    const nodes = visible.map((b) => {
      const mine = b.from === "user";
      const bubbleNode = Yoga.Node.create();
      bubbleNode.setMaxWidth(maxBubbleW);
      bubbleNode.setMinWidth(fontSize * 1.5);
      bubbleNode.setPadding(Edge.Horizontal, padX);
      bubbleNode.setPadding(Edge.Vertical, padY);
      bubbleNode.setAlignSelf(mine ? Align.FlexEnd : Align.FlexStart);

      const textMeasured = createYogaTextNode(ctx, b.text, font, 1.2);
      textMeasured.node.setMaxWidth(maxTextW);
      bubbleNode.insertChild(textMeasured.node, 0);
      root.insertChild(bubbleNode, root.getChildCount());
      return { b, mine, bubbleNode, textMeasured };
    });

    root.calculateLayout(width, undefined, Direction.LTR);

    nodes.forEach(({ mine, b, bubbleNode, textMeasured }, idx) => {
      const alpha = staggerAlpha(progress, idx, nodes.length);
      if (alpha <= 0) return;
      const rect = getYogaRect(bubbleNode);
      const textRect = getYogaRect(textMeasured.node, rect.left, rect.top);
      const radii: readonly [number, number, number, number] = mine ? [28, 28, 8, 28] : [28, 28, 28, 8];
      const fill = mine ? "#141D26" : theme.cardBg;
      const stroke = mine ? theme.accent : theme.cardBorder;

      withEditTransform(ctx, edits, b.editId, rect.left + rect.width / 2, rect.top + rect.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, radii, fill, stroke, 2);
        drawMultilineTextCanvas(ctx, {
          lines: textMeasured.getLines(),
          x: textRect.left,
          y: textRect.top,
          font,
          lineHeight: 1.2,
          fill: theme.fg,
          align: "left",
        });
        ctx.restore();
      });
    });

    return root.getComputedHeight();
  });
}

export function drawScreenshotFrame({
  ctx,
  props,
  theme,
  width,
  edits,
  image,
}: YogaCanvasRenderContext): number {
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const frameW = Math.max(1, width * 0.94);
  const frameX = (width - frameW) / 2;
  const frameH = image ? Math.max(1, Math.round((frameW * 9) / 16)) : 420;
  const rx = theme.radiusPx / 2;
  const label = asString(props.label).trim();

  if (!isHidden(edits, "src")) {
    withEditTransform(ctx, edits, "src", frameX + frameW / 2, frameH / 2, () => {
      drawRoundedRect(ctx, frameX, 0, frameW, frameH, rx, theme.cardBg);
      if (image) {
        ctx.save();
        traceRoundedRect(ctx, frameX, 0, frameW, frameH, rx);
        ctx.clip();
        const scale = Math.max(frameW / Math.max(1, image.width), frameH / Math.max(1, image.height));
        const dw = image.width * scale;
        const dh = image.height * scale;
        ctx.drawImage(image, frameX + (frameW - dw) / 2, (frameH - dh) / 2, dw, dh);
        ctx.restore();
      } else {
        const barAreaW = Math.max(1, frameW - 60);
        SKELETON_WIDTHS.forEach((ratio, i) => {
          const barW = barAreaW * ratio;
          const barY = 30 + i * (22 + 14);
          const barFill = i % 3 === 0 ? theme.cardBorder : "#22222B";
          drawRoundedRect(ctx, frameX + 30, barY, barW, 22, 6, barFill);
        });
      }
      drawRoundedRect(ctx, frameX, 0, frameW, frameH, rx, undefined, theme.cardBorder, 2);
    });
  }

  let totalH = frameH;
  if (label && !isHidden(edits, "label")) {
    const labelText = label.toUpperCase();
    const labelFont: CanvasFontSpec = { family: monoFamily, size: 28, weight: 800, letterSpacingEm: 0.08 };
    const textW = measureLineWidth(ctx, labelText, labelFont);
    const badgeW = Math.min(width - 16, textW + 44);
    const badgeH = 28 * 1.2 + 24;
    const badgeX = Math.min(width - badgeW, frameX + frameW + 8 - badgeW);
    const badgeY = frameH + 20 - badgeH;
    withEditTransform(ctx, edits, "label", badgeX + badgeW / 2, badgeY + badgeH / 2, () => {
      drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 10, theme.cardBg, theme.accent, 2);
      drawMultilineTextCanvas(ctx, {
        lines: [labelText],
        x: badgeX + badgeW / 2,
        y: badgeY + 12,
        font: labelFont,
        lineHeight: 1.2,
        fill: theme.accent,
        align: "center",
      });
    });
    totalH = Math.max(totalH, badgeY + badgeH);
  }

  return totalH;
}

export function drawBulletList({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const title = asString(props.title).trim();
  const items = asArray(props.items).map(asString);
  const fontSize = bulletMetrics(items, width, height, Boolean(title), title);
  const gap = fontSize * 0.45;
  const bulletSize = fontSize * 0.75;
  const textX = bulletSize * 0.75 + fontSize * 0.35;
  const rowH = fontSize * 1.15;

  const titleFont: CanvasFontSpec = {
    family: displayFamily,
    size: fontSize * 0.36,
    weight: 700,
    letterSpacingEm: 0.28,
  };
  const itemFont: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 900 };
  const bulletFont: CanvasFontSpec = { family: displayFamily, size: bulletSize, weight: 900 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.FlexStart);
    root.setGap(Gutter.Row, gap);

    const showTitle = Boolean(title) && !isHidden(edits, "title");
    const titleMeasured = showTitle ? createYogaTextNode(ctx, title.toUpperCase(), titleFont, 1.2) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(width);
      root.insertChild(titleMeasured.node, root.getChildCount());
    }

    const visibleItems = items
      .map((item, i) => ({ text: item.toUpperCase(), editId: `item-${i}` }))
      .filter((entry) => !isHidden(edits, entry.editId));

    const itemNodes = visibleItems.map((entry) => {
      const n = Yoga.Node.create();
      n.setWidth(width);
      n.setHeight(rowH);
      root.insertChild(n, root.getChildCount());
      return { ...entry, node: n };
    });

    root.calculateLayout(width, undefined, Direction.LTR);

    if (titleMeasured) {
      const r = getYogaRect(titleMeasured.node);
      withEditTransform(ctx, edits, "title", width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: titleMeasured.getLines(),
          x: 0,
          y: r.top,
          font: titleFont,
          lineHeight: 1.2,
          fill: theme.muted,
          align: "left",
        });
      });
    }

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
