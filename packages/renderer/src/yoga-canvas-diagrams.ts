import type { SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@clipyk/core/browser";
import { flowMetrics } from "@clipyk/scenes/geometry";
import Yoga from "yoga-layout";
import {
  asArray,
  asBoolean,
  asRecord,
  asString,
  computeChatGeometry,
  type ElementEdits,
  isHidden,
} from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  Align,
  appendMeasuredText,
  type CanvasFontSpec,
  clamp01,
  type ComputedRect,
  createYogaTextNode,
  Direction,
  drawFramedTextBox,
  drawHorizontalDivider,
  drawMeasuredTextNode,
  drawMultilineTextCanvas,
  drawRoundedRect,
  drawTextLine,
  drawTrafficLights,
  Edge,
  FlexDirection,
  getYogaRect,
  Gutter,
  Justify,
  measureLineWidth,
  type MeasuredYogaText,
  resolveCanvasFonts,
  staggerAlpha,
  traceRoundedRect,
  withCenteredColumnYoga,
  withEditTransform,
  withPopTransform,
  withStaggeredEdit,
  withYogaTree,
  wrapTextCanvas,
  type YogaNode,
} from "./yoga-canvas-primitives";

function withStaggeredCardRect(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  editId: string,
  rect: ComputedRect,
  alpha: number,
  style: { readonly radius: number; readonly fill: string; readonly stroke: string },
  drawContent: () => void,
): void {
  withStaggeredEdit(
    ctx,
    edits,
    editId,
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
    alpha,
    () => {
      drawRoundedRect(
        ctx,
        rect.left,
        rect.top,
        rect.width,
        rect.height,
        style.radius,
        style.fill,
        style.stroke,
        2,
      );
      drawContent();
    },
  );
}

const TRAFFIC_LIGHTS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;
const SKELETON_WIDTHS = [0.9, 0.75, 0.85, 0.6, 0.8, 0.5] as const;

interface FlowItem {
  readonly kind: "chip" | "arrow";
  readonly node: YogaNode;
  readonly text: string;
  readonly editId?: string;
  readonly emphasized?: boolean;
  readonly stepIdx: number;
}

function buildFlowItems(
  root: YogaNode,
  visibleNodes: readonly {
    readonly text: string;
    readonly index: number;
    readonly editId: string;
  }[],
  chipWidths: readonly number[],
  fitK: number,
  mode: "row" | "stack",
  width: number,
  budgetW: number,
  chipH: number,
  arrowSlotW: number,
  arrowSize: number,
  fontSize: number,
  allNodesLen: number,
  emphasizeLast: boolean,
): FlowItem[] {
  const items: FlowItem[] = [];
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
      emphasized: emphasizeLast && vn.index === allNodesLen - 1,
      stepIdx: i,
    });
  });
  return items;
}

function drawFlowItem(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  item: FlowItem,
  scaledFont: CanvasFontSpec,
  arrowFont: CanvasFontSpec,
  alpha: number,
): void {
  if (alpha <= 0) return;
  const rect = getYogaRect(item.node);
  if (item.kind === "arrow") {
    ctx.save();
    ctx.globalAlpha *= alpha;
    drawTextLine(
      ctx,
      item.text,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2 + arrowFont.size * 0.35,
      arrowFont,
      theme.muted,
      "center",
    );
    ctx.restore();
    return;
  }
  const pal = item.emphasized
    ? { bg: "#141B24", fg: theme.accent, border: theme.accent }
    : { bg: theme.cardBg, fg: theme.fg, border: theme.cardBorder };
  withStaggeredCardRect(
    ctx,
    edits,
    item.editId ?? "",
    rect,
    alpha,
    { radius: theme.radiusPx / 2, fill: pal.bg, stroke: pal.border },
    () => {
      drawTextLine(
        ctx,
        item.text,
        rect.left + rect.width / 2,
        rect.top + rect.height / 2 + scaledFont.size * 0.35,
        scaledFont,
        pal.fg,
        "center",
      );
    },
  );
}

function readFlowSpec(
  props: Readonly<Record<string, unknown>>,
  width: number,
  height: number,
  edits: ElementEdits,
) {
  const allNodes = asArray(props.nodes).map(asString);
  const emphasizeLast = asBoolean(props.emphasizeLast, true);
  const metrics = flowMetrics(allNodes, width, height);
  const visibleNodes = allNodes
    .map((text, index) => ({ text: text.toUpperCase(), index, editId: `node-${index}` }))
    .filter((node) => !isHidden(edits, node.editId));
  return {
    totalCount: allNodes.length,
    emphasizeLast,
    mode: metrics.mode,
    fontSize: metrics.fontSize,
    visibleNodes,
  };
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
  const { displayFamily } = resolveCanvasFonts(theme);
  const { totalCount, emphasizeLast, mode, fontSize, visibleNodes } = readFlowSpec(
    props,
    width,
    height,
    edits,
  );
  if (visibleNodes.length === 0) return 0;

  const padX = fontSize * 0.8;
  const chipH = fontSize + fontSize * 0.55 * 2;
  const arrowSize = fontSize * 1.15;
  const arrowSlotW = fontSize * 1.8;
  const chipFont: CanvasFontSpec = {
    family: displayFamily,
    size: fontSize,
    weight: 900,
    letterSpacingEm: 0.04,
  };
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

    const items = buildFlowItems(
      root,
      visibleNodes,
      chipWidths,
      fitK,
      mode,
      width,
      budgetW,
      chipH,
      arrowSlotW,
      arrowSize,
      fontSize,
      totalCount,
      emphasizeLast,
    );
    root.calculateLayout(width, undefined, Direction.LTR);
    for (const item of items) {
      drawFlowItem(
        ctx,
        edits,
        theme,
        item,
        scaledFont,
        arrowFont,
        staggerAlpha(progress, item.stepIdx, visibleNodes.length),
      );
    }
    return root.getComputedHeight() + (mode === "row" ? 4 : 0);
  });
}

function drawTerminalWindow(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  win: { readonly editId: string; readonly title: string },
  wrappedLines: readonly string[],
  node: YogaNode,
  headerH: number,
  titleFont: CanvasFontSpec,
  lineFont: CanvasFontSpec,
  lineH: number,
  lineGap: number,
  lineFontSize: number,
  alpha: number,
): void {
  const rect = getYogaRect(node);
  withStaggeredCardRect(
    ctx,
    edits,
    win.editId,
    rect,
    alpha,
    { radius: theme.radiusPx / 2, fill: theme.cardBg, stroke: theme.cardBorder },
    () => {
      drawTrafficLights(ctx, rect.left + 28, rect.top + headerH / 2, 26, 8, TRAFFIC_LIGHTS);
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
      drawHorizontalDivider(
        ctx,
        rect.left,
        rect.left + rect.width,
        rect.top + headerH + 1,
        theme.cardBorder,
        2,
      );
      wrappedLines.forEach((line, lIdx) => {
        drawTextLine(
          ctx,
          line,
          rect.left + 22,
          rect.top + headerH + 20 + lIdx * (lineH + lineGap) + lineFontSize * 0.8,
          lineFont,
          theme.fg,
          "left",
        );
      });
    },
  );
}

export function drawTerminalMock({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { monoFamily } = resolveCanvasFonts(theme);
  const { displayFamily } = resolveCanvasFonts(theme);
  const winW = Math.max(1, width - 60);
  const bodyMaxW = Math.max(1, winW - 44);
  const headerH = 56.8;
  const lineFontSize = 27;
  const lineH = lineFontSize * 1.2;
  const lineGap = 8;

  const lineFont: CanvasFontSpec = { family: monoFamily, size: lineFontSize, weight: 500 };
  const titleFont: CanvasFontSpec = { family: monoFamily, size: 24, weight: 600 };
  const fanFont: CanvasFontSpec = {
    family: displayFamily,
    size: 40,
    weight: 900,
    letterSpacingEm: 0.2,
  };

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

  return withCenteredColumnYoga(width, 22, (root) => {
    const winNodes = rawWindows.map((win) => {
      const wrappedLines = win.lines.flatMap((line) =>
        line.length === 0 ? [""] : wrapTextCanvas(ctx, line, bodyMaxW, lineFont),
      );
      const count = Math.max(1, wrappedLines.length);
      const node = Yoga.Node.create();
      node.setWidth(winW);
      node.setHeight(headerH + 2 + 36 + count * lineH + lineGap * Math.max(0, count - 1));
      root.insertChild(node, root.getChildCount());
      return { win, wrappedLines, node };
    });

    const fanMeasured = appendMeasuredText(
      root,
      ctx,
      fanOut ? `⌄ ${fanOut.toUpperCase()}` : "",
      fanFont,
      1.2,
      winW,
      !isHidden(edits, "fanOut"),
    );
    root.calculateLayout(width, undefined, Direction.LTR);
    const totalSteps = winNodes.length + (fanMeasured ? 1 : 0);

    winNodes.forEach(({ win, wrappedLines, node }, idx) => {
      drawTerminalWindow(
        ctx,
        edits,
        theme,
        win,
        wrappedLines,
        node,
        headerH,
        titleFont,
        lineFont,
        lineH,
        lineGap,
        lineFontSize,
        staggerAlpha(progress, idx, totalSteps),
      );
    });

    if (fanMeasured && staggerAlpha(progress, winNodes.length, totalSteps) > 0) {
      drawMeasuredTextNode(ctx, {
        measured: fanMeasured,
        edits,
        editId: "fanOut",
        offsetX: 0,
        offsetY: 0,
        font: fanFont,
        lineHeight: 1.2,
        fill: theme.fg,
        align: "center",
      });
    }
  });
}

interface ChatBubbleNode {
  readonly editId: string;
  readonly mine: boolean;
  readonly bubbleNode: YogaNode;
  readonly textMeasured: MeasuredYogaText;
}

function drawChatBubbleItem(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  entry: ChatBubbleNode,
  font: CanvasFontSpec,
  alpha: number,
): void {
  const rect = getYogaRect(entry.bubbleNode);
  const textRect = getYogaRect(entry.textMeasured.node, rect.left, rect.top);
  const radii: readonly [number, number, number, number] = entry.mine
    ? [28, 28, 8, 28]
    : [28, 28, 28, 8];
  withStaggeredEdit(
    ctx,
    edits,
    entry.editId,
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
    alpha,
    () => {
      drawFramedTextBox(
        ctx,
        rect,
        {
          radius: radii,
          fill: entry.mine ? "#141D26" : theme.cardBg,
          stroke: entry.mine ? theme.accent : theme.cardBorder,
          strokeWidth: 2,
        },
        {
          lines: entry.textMeasured.getLines(),
          x: textRect.left,
          y: textRect.top,
          font,
          lineHeight: 1.2,
          fill: theme.fg,
          align: "left",
        },
      );
    },
  );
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
  const { displayFamily } = resolveCanvasFonts(theme);
  const { bubbles, fontSize, padSide, maxBubbleW, padX } = computeChatGeometry(
    props,
    width,
    height,
  );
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

    const nodes: ChatBubbleNode[] = visible.map((b) => {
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
      return { editId: b.editId, mine, bubbleNode, textMeasured };
    });

    root.calculateLayout(width, undefined, Direction.LTR);
    nodes.forEach((entry, idx) => {
      drawChatBubbleItem(ctx, edits, theme, entry, font, staggerAlpha(progress, idx, nodes.length));
    });
    return root.getComputedHeight();
  });
}

function drawScreenshotPlaceholder(
  ctx: SKRSContext2D,
  theme: Theme,
  frameX: number,
  frameW: number,
): void {
  const barAreaW = Math.max(1, frameW - 60);
  SKELETON_WIDTHS.forEach((ratio, i) => {
    drawRoundedRect(
      ctx,
      frameX + 30,
      30 + i * 36,
      barAreaW * ratio,
      22,
      6,
      i % 3 === 0 ? theme.cardBorder : "#22222B",
    );
  });
}

export function drawScreenshotFrame({
  ctx,
  props,
  theme,
  width,
  edits,
  image,
  progress,
}: YogaCanvasRenderContext): number {
  const { monoFamily } = resolveCanvasFonts(theme);
  const frameW = Math.max(1, width * 0.94);
  const frameX = (width - frameW) / 2;
  const frameH = image ? Math.max(1, Math.round((frameW * 9) / 16)) : 420;
  const rx = theme.radiusPx / 2;
  const label = asString(props.label).trim();
  const drift = asBoolean(props.kenBurns, false) ? 1 + 0.08 * clamp01(progress) : 1;

  if (!isHidden(edits, "src")) {
    withPopTransform(ctx, frameX + frameW / 2, frameH / 2, staggerAlpha(progress, 0, 2), () => {
      withEditTransform(ctx, edits, "src", frameX + frameW / 2, frameH / 2, () => {
        drawRoundedRect(ctx, frameX, 0, frameW, frameH, rx, theme.cardBg);
        ctx.save();
        traceRoundedRect(ctx, frameX, 0, frameW, frameH, rx);
        ctx.clip();
        if (drift !== 1) {
          ctx.translate(frameX + frameW / 2, frameH / 2);
          ctx.scale(drift, drift);
          ctx.translate(-(frameX + frameW / 2), -frameH / 2);
        }
        if (image) {
          const scale = Math.max(
            frameW / Math.max(1, image.width),
            frameH / Math.max(1, image.height),
          );
          const dw = image.width * scale;
          const dh = image.height * scale;
          ctx.drawImage(image, frameX + (frameW - dw) / 2, (frameH - dh) / 2, dw, dh);
        } else {
          drawScreenshotPlaceholder(ctx, theme, frameX, frameW);
        }
        ctx.restore();
        drawRoundedRect(ctx, frameX, 0, frameW, frameH, rx, undefined, theme.cardBorder, 2);
      });
    });
  }

  if (!label || isHidden(edits, "label")) return frameH;
  const labelText = label.toUpperCase();
  const labelFont: CanvasFontSpec = {
    family: monoFamily,
    size: 28,
    weight: 800,
    letterSpacingEm: 0.08,
  };
  const badgeW = Math.min(width - 16, measureLineWidth(ctx, labelText, labelFont) + 44);
  const badgeH = 28 * 1.2 + 24;
  const badgeX = Math.min(width - badgeW, frameX + frameW + 8 - badgeW);
  const badgeY = frameH + 20 - badgeH;
  withPopTransform(
    ctx,
    badgeX + badgeW / 2,
    badgeY + badgeH / 2,
    staggerAlpha(progress, 1, 2),
    () => {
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
    },
  );
  return Math.max(frameH, badgeY + badgeH);
}
