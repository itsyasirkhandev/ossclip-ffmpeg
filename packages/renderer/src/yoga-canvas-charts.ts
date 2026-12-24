import { drawGroupedMetricChart } from "./yoga-canvas-mehul-charts";
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@clipyk/core/browser";
import Yoga from "yoga-layout";
import { asArray, asRecord, asString, type ElementEdits, isHidden } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  Align,
  appendMeasuredText,
  type CanvasFontSpec,
  type ComputedRect,
  createCenteredTextColumn,
  createSpaceBetweenRow,
  Direction,
  drawCardFrame,
  drawMeasuredTextGroup,
  drawMeasuredTextNode,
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
  configureColumnCard,
  resolveCanvasFonts,
  staggerAlpha,
  traceRoundedRect,
  withCenteredColumnYoga,
  withEditTransform,
  withYogaTree,
  type YogaNode,
} from "./yoga-canvas-primitives";

interface ShortcutKeyItem {
  readonly kind: "key" | "plus";
  readonly text: string;
  readonly node: YogaNode;
}

function appendShortcutKeyNodes(
  ctx: SKRSContext2D,
  keysRow: YogaNode,
  keys: readonly string[],
  keyFont: CanvasFontSpec,
): ShortcutKeyItem[] {
  const keyItems: ShortcutKeyItem[] = [];
  keys.forEach((k, idx) => {
    if (idx > 0) {
      const plusNode = Yoga.Node.create();
      plusNode.setWidth(18);
      plusNode.setHeight(64);
      keysRow.insertChild(plusNode, keysRow.getChildCount());
      keyItems.push({ kind: "plus", text: "+", node: plusNode });
    }
    const keyNode = Yoga.Node.create();
    keyNode.setWidth(Math.max(64, measureLineWidth(ctx, k, keyFont) + 36));
    keyNode.setHeight(64);
    keysRow.insertChild(keyNode, keysRow.getChildCount());
    keyItems.push({ kind: "key", text: k, node: keyNode });
  });
  return keyItems;
}

function drawShortcutKeys(
  ctx: SKRSContext2D,
  keyItems: readonly ShortcutKeyItem[],
  kr: ComputedRect,
  keyFont: CanvasFontSpec,
  plusFont: CanvasFontSpec,
  theme: Theme,
): void {
  for (const item of keyItems) {
    const r = getYogaRect(item.node, kr.left, kr.top);
    if (item.kind === "plus") {
      drawTextLine(ctx, "+", r.left + r.width / 2, r.top + 42, plusFont, theme.muted, "center");
    } else {
      drawRoundedRect(
        ctx,
        r.left,
        r.top,
        r.width,
        r.height,
        14,
        "rgba(255,255,255,0.08)",
        theme.accent,
        2,
      );
      drawTextLine(
        ctx,
        item.text,
        r.left + r.width / 2,
        r.top + 43,
        keyFont,
        theme.accent,
        "center",
      );
    }
  }
}

function readKeyShortcutProps(props: Readonly<Record<string, unknown>>) {
  const keys = Array.isArray(props.keys)
    ? props.keys.map((k) => asString(k).trim()).filter(Boolean)
    : [];
  return { keys, label: asString(props.label).trim(), subtitle: asString(props.subtitle).trim() };
}

export function drawKeyShortcut({
  ctx,
  props,
  theme,
  width,
  edits,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const { keys, label, subtitle } = readKeyShortcutProps(props);
  const keyFont: CanvasFontSpec = { family: monoFamily, size: 32, weight: 900 };
  const plusFont: CanvasFontSpec = { family: displayFamily, size: 28, weight: 700 };
  const labelFont: CanvasFontSpec = { family: displayFamily, size: 38, weight: 900 };
  const subFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 600 };

  return withCenteredColumnYoga(width, 0, (root) => {
    const cardNode = Yoga.Node.create();
    cardNode.setMaxWidth(width);
    cardNode.setMinHeight(subtitle ? 124 : 112);
    cardNode.setFlexDirection(FlexDirection.Row);
    cardNode.setAlignItems(Align.Center);
    cardNode.setPadding(Edge.Horizontal, 30);
    cardNode.setPadding(Edge.Vertical, 24);
    cardNode.setGap(Gutter.Column, 24);
    root.insertChild(cardNode, 0);

    const keysRow = Yoga.Node.create();
    keysRow.setFlexDirection(FlexDirection.Row);
    keysRow.setAlignItems(Align.Center);
    keysRow.setGap(Gutter.Column, 6);
    cardNode.insertChild(keysRow, 0);
    const keyItems = appendShortcutKeyNodes(ctx, keysRow, keys, keyFont);

    const textCol = createCenteredTextColumn(4);
    cardNode.insertChild(textCol, 1);
    const labelMeasured = appendMeasuredText(
      textCol,
      ctx,
      label,
      labelFont,
      1.1,
      undefined,
      !isHidden(edits, "label"),
    );
    const subMeasured = appendMeasuredText(
      textCol,
      ctx,
      subtitle,
      subFont,
      1.15,
      undefined,
      !isHidden(edits, "subtitle"),
    );

    root.calculateLayout(width, undefined, Direction.LTR);
    const cr = getYogaRect(cardNode);
    drawRoundedRect(
      ctx,
      cr.left,
      cr.top,
      cr.width,
      cr.height,
      theme.radiusPx,
      theme.cardBg,
      theme.cardBorder,
      2,
    );
    drawShortcutKeys(
      ctx,
      keyItems,
      getYogaRect(keysRow, cr.left, cr.top),
      keyFont,
      plusFont,
      theme,
    );

    const colRect = getYogaRect(textCol, cr.left, cr.top);
    drawMeasuredTextGroup(ctx, edits, colRect.left, colRect.top, [
      {
        measured: labelMeasured,
        editId: "label",
        font: labelFont,
        lineHeight: 1.1,
        fill: theme.fg,
        align: "left",
      },
      {
        measured: subMeasured,
        editId: "subtitle",
        font: subFont,
        lineHeight: 1.15,
        fill: theme.muted,
        align: "left",
      },
    ]);
  });
}

interface SplitColumnSpec {
  readonly node: YogaNode;
  readonly heading: string;
  readonly editId: string;
  readonly items: readonly string[];
  readonly glyph: string;
  readonly accent: string;
  readonly bg: string;
  readonly border: string;
}

function drawSplitColumn(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  rowRect: ComputedRect,
  col: SplitColumnSpec,
  rows: number,
  progress: number,
  colTitleFont: CanvasFontSpec,
  itemFont: CanvasFontSpec,
  glyphFont: CanvasFontSpec,
): void {
  const cr = getYogaRect(col.node, rowRect.left, rowRect.top);
  drawRoundedRect(ctx, cr.left, cr.top, cr.width, cr.height, 12, col.bg, col.border, 1.5);
  if (!isHidden(edits, col.editId)) {
    withEditTransform(ctx, edits, col.editId, cr.left + cr.width / 2, cr.top + 30, () => {
      drawTextLine(
        ctx,
        col.heading.toUpperCase(),
        cr.left + 20,
        cr.top + 38,
        colTitleFont,
        col.accent,
        "left",
      );
    });
  }
  col.items.forEach((item, idx) => {
    const alpha = staggerAlpha(progress, idx, rows);
    if (alpha <= 0) return;
    const iy = cr.top + 56 + idx * 42 + 22;
    ctx.save();
    ctx.globalAlpha *= alpha;
    drawTextLine(ctx, col.glyph, cr.left + 28, iy, glyphFont, col.accent, "center");
    drawTextLine(ctx, item, cr.left + 48, iy, itemFont, theme.fg, "left");
    ctx.restore();
  });
}

export function drawSplitCompare({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title).trim();
  const leftTitle = asString(props.leftTitle).trim();
  const rightTitle = asString(props.rightTitle).trim();
  const leftItems = asArray(props.leftItems)
    .map((s) => asString(s).trim())
    .filter(Boolean);
  const rightItems = asArray(props.rightItems)
    .map((s) => asString(s).trim())
    .filter(Boolean);

  const cardW = Math.max(360, width);
  const padX = 32;
  const rows = Math.max(leftItems.length, rightItems.length, 1);
  const colH = 68 + rows * 42;
  const titleFont: CanvasFontSpec = { family: displayFamily, size: 34, weight: 900 };
  const colTitleFont: CanvasFontSpec = { family: displayFamily, size: 24, weight: 900 };
  const itemFont: CanvasFontSpec = { family: displayFamily, size: 26, weight: 700 };
  const glyphFont: CanvasFontSpec = { family: displayFamily, size: 26, weight: 900 };

  return withYogaTree((root) => {
    configureColumnCard(root, cardW, padX, 28, 18);

    const titleMeasured = appendMeasuredText(
      root,
      ctx,
      title,
      titleFont,
      1.1,
      cardW - padX * 2,
      !isHidden(edits, "title"),
    );
    if (titleMeasured) titleMeasured.node.setAlignSelf(Align.Center);

    const rowNode = Yoga.Node.create();
    rowNode.setFlexDirection(FlexDirection.Row);
    rowNode.setGap(Gutter.Column, 18);
    root.insertChild(rowNode, root.getChildCount());

    const leftCol = Yoga.Node.create();
    leftCol.setFlexGrow(1);
    leftCol.setFlexBasis(0);
    leftCol.setHeight(colH);
    const rightCol = Yoga.Node.create();
    rightCol.setFlexGrow(1);
    rightCol.setFlexBasis(0);
    rightCol.setHeight(colH);
    rowNode.insertChild(leftCol, 0);
    rowNode.insertChild(rightCol, 1);

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawCardFrame(ctx, cardW, totalH, theme);
    drawMeasuredTextNode(ctx, {
      measured: titleMeasured,
      edits,
      editId: "title",
      offsetX: 0,
      offsetY: 0,
      font: titleFont,
      lineHeight: 1.1,
      fill: theme.fg,
      align: "center",
    });

    const rowRect = getYogaRect(rowNode);
    const cols: readonly SplitColumnSpec[] = [
      {
        node: leftCol,
        heading: leftTitle,
        editId: "leftTitle",
        items: leftItems,
        glyph: "✗",
        accent: theme.danger,
        bg: "rgba(255, 92, 92, 0.08)",
        border: "rgba(255, 92, 92, 0.45)",
      },
      {
        node: rightCol,
        heading: rightTitle,
        editId: "rightTitle",
        items: rightItems,
        glyph: "✓",
        accent: theme.success,
        bg: "rgba(95, 191, 119, 0.08)",
        border: "rgba(95, 191, 119, 0.45)",
      },
    ];
    for (const col of cols) {
      drawSplitColumn(
        ctx,
        edits,
        theme,
        rowRect,
        col,
        rows,
        progress,
        colTitleFont,
        itemFont,
        glyphFont,
      );
    }
    return totalH;
  });
}

function drawSpotlightDimMask(
  ctx: SKRSContext2D,
  boxW: number,
  boxH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  reveal: number,
): void {
  const maskCanvas = createCanvas(Math.ceil(boxW), Math.ceil(boxH));
  const mctx = maskCanvas.getContext("2d");
  drawRoundedRect(mctx, 0, 0, boxW, boxH, 18, `rgba(0,0,0,${0.52 * reveal})`);
  mctx.save();
  mctx.globalCompositeOperation = "destination-out";
  traceRoundedRect(mctx, rx, ry, rw, rh, 16);
  mctx.fillStyle = "#000000";
  mctx.fill();
  mctx.restore();
  ctx.drawImage(maskCanvas, 0, 0);
}

function drawSpotlightShape(
  ctx: SKRSContext2D,
  opts: {
    variant: string;
    rx: number;
    ry: number;
    rw: number;
    rh: number;
    accent: string;
    reveal: number;
    edits: ElementEdits;
  },
): void {
  ctx.strokeStyle = opts.accent;
  ctx.lineCap = "round";
  if (opts.variant === "underline") {
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(opts.rx, opts.ry + opts.rh);
    ctx.lineTo(opts.rx + opts.rw * opts.reveal, opts.ry + opts.rh);
    ctx.stroke();
    return;
  }
  if (opts.variant === "arrow") {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(Math.max(24, opts.rx - 90), Math.max(24, opts.ry - 60));
    ctx.quadraticCurveTo(opts.rx - 20, opts.ry - 8, opts.rx + 10, opts.ry + 10);
    ctx.stroke();
    return;
  }
  withEditTransform(ctx, opts.edits, "target", opts.rx + opts.rw / 2, opts.ry + opts.rh / 2, () => {
    drawRoundedRect(ctx, opts.rx, opts.ry, opts.rw, opts.rh, 16, undefined, opts.accent, 6);
  });
}

function drawSpotlightLabel(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  displayFamily: string,
  label: string,
  accent: string,
  boxW: number,
  cxPct: number,
  ry: number,
): void {
  if (!label || isHidden(edits, "label")) return;
  const labelFont: CanvasFontSpec = { family: displayFamily, size: 26, weight: 800 };
  const labelW = Math.max(140, measureLineWidth(ctx, label, labelFont) + 36);
  const lx = Math.max(labelW / 2, Math.min(boxW - labelW / 2, (cxPct / 100) * boxW));
  const ly = Math.max(44, ry - 18);
  withEditTransform(ctx, edits, "label", lx, ly - 12, () => {
    drawRoundedRect(ctx, lx - labelW / 2, ly - 34, labelW, 44, 22, theme.cardBg, accent, 2);
    drawTextLine(ctx, label, lx, ly - 3, labelFont, theme.fg, "center");
  });
}

export function drawAnnotationSpotlight({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily } = resolveCanvasFonts(theme);
  const variant = asString(props.variant) || "box";
  const label = asString(props.label).trim();
  const accent = asString(props.color).trim() || theme.accent;
  const boxW = Math.max(300, width);
  const boxH = Math.max(240, Math.round(height * 0.85));
  const tw = typeof props.targetW === "number" ? props.targetW : 44;
  const th = typeof props.targetH === "number" ? props.targetH : 24;
  const cx = typeof props.targetX === "number" ? props.targetX : 50;
  const cy = typeof props.targetY === "number" ? props.targetY : 50;
  const rx = (Math.max(2, Math.min(98 - tw, cx - tw / 2)) * boxW) / 100;
  const ry = (Math.max(2, Math.min(98 - th, cy - th / 2)) * boxH) / 100;
  const rw = (tw * boxW) / 100;
  const rh = (th * boxH) / 100;
  const reveal = progress >= 0.999 ? 1 : easeOutCubic(progress);

  if (props.dimBackground !== false) drawSpotlightDimMask(ctx, boxW, boxH, rx, ry, rw, rh, reveal);

  ctx.save();
  ctx.globalAlpha *= reveal;
  drawSpotlightShape(ctx, { variant, rx, ry, rw, rh, accent, reveal, edits });
  drawSpotlightLabel(ctx, edits, theme, displayFamily, label, accent, boxW, cx, ry);
  ctx.restore();
  return boxH;
}

interface MetricDatum {
  readonly label: string;
  readonly value: number;
}

function drawLineSeries(
  ctx: SKRSContext2D,
  items: readonly MetricDatum[],
  chartRect: ComputedRect,
  labelBaselineY: number,
  maxVal: number,
  eased: number,
  theme: Theme,
  axisFont: CanvasFontSpec,
): void {
  const stepX = items.length > 1 ? chartRect.width / (items.length - 1) : 0;
  const pts = items.map((d, i) => {
    const x =
      items.length === 1 ? chartRect.left + chartRect.width * 0.5 : chartRect.left + i * stepX;
    const h = (d.value / maxVal) * chartRect.height * eased;
    return { x, y: chartRect.top + chartRect.height - h, label: d.label };
  });
  ctx.save();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
  ctx.stroke();
  for (const pt of pts) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = theme.accent;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = theme.cardBg;
    ctx.stroke();
    drawTextLine(ctx, pt.label, pt.x, labelBaselineY, axisFont, theme.muted, "center");
  }
  ctx.restore();
}

function drawBarSeries(
  ctx: SKRSContext2D,
  items: readonly MetricDatum[],
  chartRect: ComputedRect,
  labelBaselineY: number,
  maxVal: number,
  eased: number,
  theme: Theme,
  axisFont: CanvasFontSpec,
): void {
  const gap = 16;
  const barW = Math.max(18, (chartRect.width - gap * (items.length - 1)) / items.length);
  items.forEach((d, i) => {
    const bx = chartRect.left + i * (barW + gap);
    const bh = Math.max(4, (d.value / maxVal) * chartRect.height * eased);
    drawRoundedRect(
      ctx,
      bx,
      chartRect.top + chartRect.height - bh,
      barW,
      bh,
      8,
      i === items.length - 1 ? theme.accent : "rgba(255,255,255,0.22)",
    );
    drawTextLine(ctx, d.label, bx + barW / 2, labelBaselineY, axisFont, theme.muted, "center");
  });
}

function formatCounterText(props: Readonly<Record<string, unknown>>, eased: number): string {
  const target = typeof props.counterTarget === "number" ? props.counterTarget : 0;
  const formattedTarget = (Math.round(target * eased * 100) / 100).toLocaleString("en-US", {
    maximumFractionDigits: Number.isInteger(target) ? 0 : 2,
  });
  return `${asString(props.counterPrefix)}${formattedTarget}${asString(props.counterSuffix)}`;
}

function parseMetricChartData(props: Readonly<Record<string, unknown>>, progress: number) {
  const eased = progress >= 0.999 ? 1 : easeOutCubic(progress);
  const items = asArray(props.data).map((entry) => {
    const rec = asRecord(entry);
    return { label: asString(rec.label), value: typeof rec.value === "number" ? rec.value : 0 };
  });
  return {
    titleUpper: asString(props.title).trim().toUpperCase(),
    chartType: asString(props.chartType) === "line" ? "line" : "bar",
    eased,
    counterText: formatCounterText(props, eased),
    items,
    maxVal: Math.max(1, ...items.map((item) => item.value)),
  } as const;
}

export function drawMetricChart(rc: YogaCanvasRenderContext): number {
  const { ctx, props, theme, width, edits, progress } = rc;
  if (
    asString(props.chartType) === "grouped-bar" ||
    (Array.isArray(props.series) && props.series.length > 0)
  ) {
    return drawGroupedMetricChart(rc);
  }
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const { titleUpper, chartType, eased, counterText, items, maxVal } = parseMetricChartData(
    props,
    progress,
  );

  const cardW = Math.max(360, width);
  const cardH = 320;
  const padX = 32;
  const showCounter = !isHidden(edits, "counterTarget");
  const counterFont: CanvasFontSpec = { family: displayFamily, size: 42, weight: 900 };
  const titleMaxW = Math.max(
    80,
    cardW - padX * 2 - (showCounter ? measureLineWidth(ctx, counterText, counterFont) + 18 : 0),
  );
  const titleFont: CanvasFontSpec = {
    family: displayFamily,
    size: fitFontSizeToWidth(ctx, titleUpper, titleMaxW, 26, 15, {
      family: displayFamily,
      weight: 800,
    }),
    weight: 800,
  };
  const axisFont: CanvasFontSpec = { family: monoFamily, size: 16, weight: 700 };

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setHeight(cardH);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Top, 26);
    root.setPadding(Edge.Bottom, 24);
    root.setJustifyContent(Justify.SpaceBetween);

    const headerNode = createSpaceBetweenRow(52);
    root.insertChild(headerNode, 0);

    const titleMeasured = appendMeasuredText(
      headerNode,
      ctx,
      titleUpper,
      titleFont,
      1.1,
      titleMaxW,
      !isHidden(edits, "title"),
    );
    const counterMeasured = appendMeasuredText(
      headerNode,
      ctx,
      counterText,
      counterFont,
      1.1,
      undefined,
      showCounter,
    );

    const chartAreaNode = Yoga.Node.create();
    chartAreaNode.setHeight(160);
    root.insertChild(chartAreaNode, 1);

    const labelsRowNode = Yoga.Node.create();
    labelsRowNode.setHeight(24);
    root.insertChild(labelsRowNode, 2);

    root.calculateLayout(cardW, cardH, Direction.LTR);
    drawCardFrame(ctx, cardW, cardH, theme);

    const hr = getYogaRect(headerNode);
    drawMeasuredTextGroup(ctx, edits, hr.left, hr.top, [
      {
        measured: titleMeasured,
        editId: "title",
        font: titleFont,
        lineHeight: 1.1,
        fill: theme.muted,
        align: "left",
      },
      {
        measured: counterMeasured,
        editId: "counterTarget",
        font: counterFont,
        lineHeight: 1.1,
        fill: theme.accent,
        align: "right",
      },
    ]);

    if (items.length === 0) return cardH;
    const chartRect = getYogaRect(chartAreaNode);
    const labelBaselineY = getYogaRect(labelsRowNode).top + 16;
    if (chartType === "line") {
      drawLineSeries(ctx, items, chartRect, labelBaselineY, maxVal, eased, theme, axisFont);
    } else {
      drawBarSeries(ctx, items, chartRect, labelBaselineY, maxVal, eased, theme, axisFont);
    }
    return cardH;
  });
}
