import { chatBubbles, chatMetrics, flowMetrics } from "@ossclip/scenes/geometry";
import Yoga from "yoga-layout";
import { asArray, asBoolean, asRecord, asString, isHidden } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  Align,
  type CanvasFontSpec,
  createYogaTextNode,
  Direction,
  drawMeasuredTextNode,
  drawMultilineTextCanvas,
  drawRoundedRect,
  drawTextLine,
  Edge,
  FlexDirection,
  getYogaRect,
  Gutter,
  Justify,
  measureLineWidth,
  resolveFontFamily,
  staggerAlpha,
  traceRoundedRect,
  withEditTransform,
  withYogaTree,
  wrapTextCanvas,
  type YogaNode,
} from "./yoga-canvas-primitives";

const TRAFFIC_LIGHTS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;
const SKELETON_WIDTHS = [0.9, 0.75, 0.85, 0.6, 0.8, 0.5] as const;

export function drawFlowDiagram({
  ctx, props, theme, width, height, edits, progress,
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
  const totalRowW = chipWidths.reduce((s, w) => s + w, 0) + arrowSlotW * Math.max(0, visibleNodes.length - 1);
  const budgetW = Math.max(1, width - 20);
  const fitK = mode === "row" && totalRowW > budgetW ? budgetW / totalRowW : 1;

  const scaledFont: CanvasFontSpec = { family: displayFamily, size: fontSize * fitK, weight: 900, letterSpacingEm: 0.04 };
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

    visibleNodes.forEach((vn, i) => {
      if (i > 0) {
        const arrowNode = Yoga.Node.create();
        arrowNode.setWidth(mode === "row" ? arrowSlotW * fitK : width);
        arrowNode.setHeight(mode === "row" ? chipH : arrowSize + fontSize * 0.9);
        root.insertChild(arrowNode, root.getChildCount());
        items.push({ kind: "arrow", node: arrowNode, text: mode === "row" ? "→" : "↓", stepIdx: i });
      }
      const chipNode = Yoga.Node.create();
      chipNode.setWidth(mode === "row" ? chipWidths[i]! * fitK : Math.min(budgetW, chipWidths[i]!));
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
    });

    root.calculateLayout(width, undefined, Direction.LTR);
    for (const item of items) {
      const alpha = staggerAlpha(progress, item.stepIdx, visibleNodes.length);
      if (alpha <= 0) continue;
      const rect = getYogaRect(item.node);
      if (item.kind === "arrow") {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawTextLine(ctx, item.text, rect.left + rect.width / 2, rect.top + rect.height / 2 + arrowFont.size * 0.35, arrowFont, theme.muted, "center");
        ctx.restore();
      } else {
        const pal = item.emphasized
          ? { bg: "#141B24", fg: theme.accent, border: theme.accent }
          : { bg: theme.cardBg, fg: theme.fg, border: theme.cardBorder };
        withEditTransform(ctx, edits, item.editId ?? "", rect.left + rect.width / 2, rect.top + rect.height / 2, () => {
          ctx.save();
          ctx.globalAlpha *= alpha;
          drawRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, theme.radiusPx / 2, pal.bg, pal.border, 2);
          drawTextLine(ctx, item.text, rect.left + rect.width / 2, rect.top + rect.height / 2 + scaledFont.size * 0.35, scaledFont, pal.fg, "center");
          ctx.restore();
        });
      }
    }
    return root.getComputedHeight() + (mode === "row" ? 4 : 0);
  });
}

export function drawTerminalMock({
  ctx, props, theme, width, edits, progress,
}: YogaCanvasRenderContext): number {
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const winW = Math.max(1, width - 60);
  const bodyMaxW = Math.max(1, winW - 44);
  const headerH = 56.8;
  const lineFontSize = 27;
  const lineH = lineFontSize * 1.2;
  const lineGap = 8;

  const lineFont: CanvasFontSpec = { family: monoFamily, size: lineFontSize, weight: 500 };
  const titleFont: CanvasFontSpec = { family: monoFamily, size: 24, weight: 600 };
  const fanFont: CanvasFontSpec = { family: displayFamily, size: 40, weight: 900, letterSpacingEm: 0.2 };

  const rawWindows = asArray(props.windows)
    .map((item, idx) => {
      const rec = asRecord(item);
      return { editId: `window-${idx}`, title: asString(rec.title), lines: asArray(rec.lines).map(asString) };
    })
    .filter((w) => !isHidden(edits, w.editId));
  const fanOut = asString(props.fanOut).trim();

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);
    root.setGap(Gutter.Row, 22);

    const winNodes = rawWindows.map((win) => {
      const wrappedLines = win.lines.flatMap((line) => (line.length === 0 ? [""] : wrapTextCanvas(ctx, line, bodyMaxW, lineFont)));
      const count = Math.max(1, wrappedLines.length);
      const node = Yoga.Node.create();
      node.setWidth(winW);
      node.setHeight(headerH + 2 + 36 + count * lineH + lineGap * Math.max(0, count - 1));
      root.insertChild(node, root.getChildCount());
      return { win, wrappedLines, node };
    });

    const fanMeasured = fanOut && !isHidden(edits, "fanOut") ? createYogaTextNode(ctx, `⌄ ${fanOut.toUpperCase()}`, fanFont, 1.2) : null;
    if (fanMeasured) { fanMeasured.node.setMaxWidth(winW); root.insertChild(fanMeasured.node, root.getChildCount()); }

    root.calculateLayout(width, undefined, Direction.LTR);
    const totalSteps = winNodes.length + (fanMeasured ? 1 : 0);

    winNodes.forEach(({ win, wrappedLines, node }, idx) => {
      const alpha = staggerAlpha(progress, idx, totalSteps);
      if (alpha <= 0) return;
      const rect = getYogaRect(node);
      withEditTransform(ctx, edits, win.editId, rect.left + rect.width / 2, rect.top + rect.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, theme.radiusPx / 2, theme.cardBg, theme.cardBorder, 2);
        TRAFFIC_LIGHTS.forEach((c, d) => {
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(rect.left + 28 + d * 26, rect.top + headerH / 2, 8, 0, Math.PI * 2);
          ctx.fill();
        });
        if (win.title) drawTextLine(ctx, win.title, rect.left + 108, rect.top + headerH / 2 + 24 * 0.35, titleFont, theme.muted, "left");
        ctx.strokeStyle = theme.cardBorder;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rect.left, rect.top + headerH + 1);
        ctx.lineTo(rect.left + rect.width, rect.top + headerH + 1);
        ctx.stroke();
        wrappedLines.forEach((line, lIdx) => {
          drawTextLine(ctx, line, rect.left + 22, rect.top + headerH + 20 + lIdx * (lineH + lineGap) + lineFontSize * 0.8, lineFont, theme.fg, "left");
        });
        ctx.restore();
      });
    });

    if (fanMeasured && staggerAlpha(progress, winNodes.length, totalSteps) > 0) {
      drawMeasuredTextNode(ctx, {
        measured: fanMeasured, edits, editId: "fanOut",
        offsetX: 0, offsetY: 0, font: fanFont, lineHeight: 1.2, fill: theme.fg, align: "center",
      });
    }
    return root.getComputedHeight();
  });
}

export function drawChatMock({
  ctx, props, theme, width, height, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const bubbles = chatBubbles(props);
  const fontSize = chatMetrics(bubbles.map((b) => b.text), { widthPx: width, heightPx: height });
  const padSide = 40;
  const maxBubbleW = Math.max(1, width - padSide * 2) * 0.82;
  const padX = fontSize * 0.85;
  const font: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 700 };

  const visible = bubbles.map((b, i) => ({ ...b, editId: `message-${i}` })).filter((b) => !isHidden(edits, b.editId));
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
      bubbleNode.setPadding(Edge.Vertical, fontSize * 0.6);
      bubbleNode.setAlignSelf(mine ? Align.FlexEnd : Align.FlexStart);
      const textMeasured = createYogaTextNode(ctx, b.text, font, 1.2);
      textMeasured.node.setMaxWidth(Math.max(1, maxBubbleW - padX * 2));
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
      withEditTransform(ctx, edits, b.editId, rect.left + rect.width / 2, rect.top + rect.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, radii, mine ? "#141D26" : theme.cardBg, mine ? theme.accent : theme.cardBorder, 2);
        drawMultilineTextCanvas(ctx, { lines: textMeasured.getLines(), x: textRect.left, y: textRect.top, font, lineHeight: 1.2, fill: theme.fg, align: "left" });
        ctx.restore();
      });
    });
    return root.getComputedHeight();
  });
}

export function drawScreenshotFrame({
  ctx, props, theme, width, edits, image,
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
          drawRoundedRect(ctx, frameX + 30, 30 + i * 36, barAreaW * ratio, 22, 6, i % 3 === 0 ? theme.cardBorder : "#22222B");
        });
      }
      drawRoundedRect(ctx, frameX, 0, frameW, frameH, rx, undefined, theme.cardBorder, 2);
    });
  }

  let totalH = frameH;
  if (label && !isHidden(edits, "label")) {
    const labelText = label.toUpperCase();
    const labelFont: CanvasFontSpec = { family: monoFamily, size: 28, weight: 800, letterSpacingEm: 0.08 };
    const badgeW = Math.min(width - 16, measureLineWidth(ctx, labelText, labelFont) + 44);
    const badgeH = 28 * 1.2 + 24;
    const badgeX = Math.min(width - badgeW, frameX + frameW + 8 - badgeW);
    const badgeY = frameH + 20 - badgeH;
    withEditTransform(ctx, edits, "label", badgeX + badgeW / 2, badgeY + badgeH / 2, () => {
      drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 10, theme.cardBg, theme.accent, 2);
      drawMultilineTextCanvas(ctx, { lines: [labelText], x: badgeX + badgeW / 2, y: badgeY + 12, font: labelFont, lineHeight: 1.2, fill: theme.accent, align: "center" });
    });
    totalH = Math.max(totalH, badgeY + badgeH);
  }
  return totalH;
}
