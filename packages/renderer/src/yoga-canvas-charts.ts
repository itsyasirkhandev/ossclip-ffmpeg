import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@ossclip/core/browser";
import Yoga from "yoga-layout";
import { asArray, asRecord, asString, isHidden } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
import {
  Align,
  type CanvasFontSpec,
  createYogaTextNode,
  Direction,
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
  resolveFontFamily,
  staggerAlpha,
  traceRoundedRect,
  withEditTransform,
  withYogaTree,
  type YogaNode,
} from "./yoga-canvas-primitives";

export function drawKeyShortcut({
  ctx, props, theme, width, edits,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const keys = Array.isArray(props.keys) ? props.keys.map((k) => asString(k).trim()).filter(Boolean) : [];
  const label = asString(props.label).trim();
  const subtitle = asString(props.subtitle).trim();

  const keyFont: CanvasFontSpec = { family: monoFamily, size: 32, weight: 900 };
  const plusFont: CanvasFontSpec = { family: displayFamily, size: 28, weight: 700 };
  const labelFont: CanvasFontSpec = { family: displayFamily, size: 38, weight: 900 };
  const subFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 600 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);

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

    const keyItems: { readonly kind: "key" | "plus"; readonly text: string; readonly node: YogaNode }[] = [];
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

    const textCol = Yoga.Node.create();
    textCol.setFlexDirection(FlexDirection.Column);
    textCol.setJustifyContent(Justify.Center);
    textCol.setGap(Gutter.Row, 4);
    cardNode.insertChild(textCol, 1);

    const labelMeasured = label && !isHidden(edits, "label") ? createYogaTextNode(ctx, label, labelFont, 1.1) : null;
    if (labelMeasured) textCol.insertChild(labelMeasured.node, 0);

    const subMeasured = subtitle && !isHidden(edits, "subtitle") ? createYogaTextNode(ctx, subtitle, subFont, 1.15) : null;
    if (subMeasured) textCol.insertChild(subMeasured.node, textCol.getChildCount());

    root.calculateLayout(width, undefined, Direction.LTR);
    const cr = getYogaRect(cardNode);
    drawRoundedRect(ctx, cr.left, cr.top, cr.width, cr.height, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    const kr = getYogaRect(keysRow, cr.left, cr.top);
    for (const item of keyItems) {
      const r = getYogaRect(item.node, kr.left, kr.top);
      if (item.kind === "plus") {
        drawTextLine(ctx, "+", r.left + r.width / 2, r.top + 42, plusFont, theme.muted, "center");
      } else {
        drawRoundedRect(ctx, r.left, r.top, r.width, r.height, 14, "rgba(255,255,255,0.08)", theme.accent, 2);
        drawTextLine(ctx, item.text, r.left + r.width / 2, r.top + 43, keyFont, theme.accent, "center");
      }
    }

    const colRect = getYogaRect(textCol, cr.left, cr.top);
    drawMeasuredTextNode(ctx, { measured: labelMeasured, edits, editId: "label", offsetX: colRect.left, offsetY: colRect.top, font: labelFont, lineHeight: 1.1, fill: theme.fg, align: "left" });
    drawMeasuredTextNode(ctx, { measured: subMeasured, edits, editId: "subtitle", offsetX: colRect.left, offsetY: colRect.top, font: subFont, lineHeight: 1.15, fill: theme.muted, align: "left" });
    return root.getComputedHeight();
  });
}

export function drawSplitCompare({
  ctx, props, theme, width, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const title = asString(props.title).trim();
  const leftTitle = asString(props.leftTitle).trim();
  const rightTitle = asString(props.rightTitle).trim();
  const leftItems = asArray(props.leftItems).map((s) => asString(s).trim()).filter(Boolean);
  const rightItems = asArray(props.rightItems).map((s) => asString(s).trim()).filter(Boolean);

  const cardW = Math.max(360, width);
  const padX = 32;
  const rows = Math.max(leftItems.length, rightItems.length, 1);
  const colH = 68 + rows * 42;
  const titleFont: CanvasFontSpec = { family: displayFamily, size: 34, weight: 900 };
  const colTitleFont: CanvasFontSpec = { family: displayFamily, size: 24, weight: 900 };
  const itemFont: CanvasFontSpec = { family: displayFamily, size: 26, weight: 700 };
  const glyphFont: CanvasFontSpec = { family: displayFamily, size: 26, weight: 900 };

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Vertical, 28);
    root.setGap(Gutter.Row, 18);

    const titleMeasured = title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title, titleFont, 1.1) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(cardW - padX * 2);
      titleMeasured.node.setAlignSelf(Align.Center);
      root.insertChild(titleMeasured.node, 0);
    }

    const rowNode = Yoga.Node.create();
    rowNode.setFlexDirection(FlexDirection.Row);
    rowNode.setGap(Gutter.Column, 18);
    root.insertChild(rowNode, root.getChildCount());

    const leftCol = Yoga.Node.create();
    leftCol.setFlexGrow(1); leftCol.setFlexBasis(0); leftCol.setHeight(colH);
    const rightCol = Yoga.Node.create();
    rightCol.setFlexGrow(1); rightCol.setFlexBasis(0); rightCol.setHeight(colH);
    rowNode.insertChild(leftCol, 0);
    rowNode.insertChild(rightCol, 1);

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    drawMeasuredTextNode(ctx, { measured: titleMeasured, edits, editId: "title", offsetX: 0, offsetY: 0, font: titleFont, lineHeight: 1.1, fill: theme.fg, align: "center" });

    const rowRect = getYogaRect(rowNode);
    const cols = [
      { node: leftCol, heading: leftTitle, editId: "leftTitle", items: leftItems, glyph: "✗", accent: theme.danger, bg: "rgba(255, 92, 92, 0.08)", border: "rgba(255, 92, 92, 0.45)" },
      { node: rightCol, heading: rightTitle, editId: "rightTitle", items: rightItems, glyph: "✓", accent: theme.success, bg: "rgba(95, 191, 119, 0.08)", border: "rgba(95, 191, 119, 0.45)" },
    ] as const;

    for (const col of cols) {
      const cr = getYogaRect(col.node, rowRect.left, rowRect.top);
      drawRoundedRect(ctx, cr.left, cr.top, cr.width, cr.height, 12, col.bg, col.border, 1.5);
      if (!isHidden(edits, col.editId)) {
        withEditTransform(ctx, edits, col.editId, cr.left + cr.width / 2, cr.top + 30, () => {
          drawTextLine(ctx, col.heading.toUpperCase(), cr.left + 20, cr.top + 38, colTitleFont, col.accent, "left");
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
    return totalH;
  });
}

function drawSpotlightDimMask(ctx: SKRSContext2D, boxW: number, boxH: number, rx: number, ry: number, rw: number, rh: number, reveal: number): void {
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
  opts: { variant: string; rx: number; ry: number; rw: number; rh: number; accent: string; reveal: number; edits: YogaCanvasRenderContext["edits"] },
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

export function drawAnnotationSpotlight({
  ctx, props, theme, width, height, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const variant = asString(props.variant) || "box";
  const label = asString(props.label).trim();
  const accent = asString(props.color).trim() || theme.accent;
  const cxPct = typeof props.targetX === "number" ? props.targetX : 50;
  const cyPct = typeof props.targetY === "number" ? props.targetY : 50;
  const tw = typeof props.targetW === "number" ? props.targetW : 44;
  const th = typeof props.targetH === "number" ? props.targetH : 24;
  const boxW = Math.max(300, width);
  const boxH = Math.max(240, Math.round(height * 0.85));
  const rx = (Math.max(2, Math.min(98 - tw, cxPct - tw / 2)) / 100) * boxW;
  const ry = (Math.max(2, Math.min(98 - th, cyPct - th / 2)) / 100) * boxH;
  const rw = (tw / 100) * boxW;
  const rh = (th / 100) * boxH;
  const reveal = progress >= 0.999 ? 1 : easeOutCubic(progress);

  if (props.dimBackground !== false) drawSpotlightDimMask(ctx, boxW, boxH, rx, ry, rw, rh, reveal);

  ctx.save();
  ctx.globalAlpha *= reveal;
  drawSpotlightShape(ctx, { variant, rx, ry, rw, rh, accent, reveal, edits });

  if (label && !isHidden(edits, "label")) {
    const labelFont: CanvasFontSpec = { family: displayFamily, size: 26, weight: 800 };
    const labelW = Math.max(140, measureLineWidth(ctx, label, labelFont) + 36);
    const lx = Math.max(labelW / 2, Math.min(boxW - labelW / 2, (cxPct / 100) * boxW));
    const ly = Math.max(44, ry - 18);
    withEditTransform(ctx, edits, "label", lx, ly - 12, () => {
      drawRoundedRect(ctx, lx - labelW / 2, ly - 34, labelW, 44, 22, theme.cardBg, accent, 2);
      drawTextLine(ctx, label, lx, ly - 3, labelFont, theme.fg, "center");
    });
  }
  ctx.restore();
  return boxH;
}

export function drawMetricChart({
  ctx, props, theme, width, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const titleUpper = asString(props.title).trim().toUpperCase();
  const chartType = asString(props.chartType) === "line" ? "line" : "bar";
  const target = typeof props.counterTarget === "number" ? props.counterTarget : 0;
  const eased = progress >= 0.999 ? 1 : easeOutCubic(progress);
  const formattedTarget = (Math.round(target * eased * 100) / 100).toLocaleString("en-US", {
    maximumFractionDigits: Number.isInteger(target) ? 0 : 2,
  });
  const counterText = `${asString(props.counterPrefix)}${formattedTarget}${asString(props.counterSuffix)}`;
  const items = asArray(props.data).map((d) => {
    const r = asRecord(d);
    return { label: asString(r.label), value: typeof r.value === "number" ? r.value : 0 };
  });
  const maxVal = Math.max(1, ...items.map((d) => d.value));

  const cardW = Math.max(360, width);
  const cardH = 320;
  const padX = 32;
  const showCounter = !isHidden(edits, "counterTarget");
  const counterFont: CanvasFontSpec = { family: displayFamily, size: 42, weight: 900 };
  const titleMaxW = Math.max(80, cardW - padX * 2 - (showCounter ? measureLineWidth(ctx, counterText, counterFont) + 18 : 0));
  const titleFont: CanvasFontSpec = {
    family: displayFamily,
    size: fitFontSizeToWidth(ctx, titleUpper, titleMaxW, 26, 15, { family: displayFamily, weight: 800 }),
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

    const headerNode = Yoga.Node.create();
    headerNode.setFlexDirection(FlexDirection.Row);
    headerNode.setAlignItems(Align.Center);
    headerNode.setJustifyContent(Justify.SpaceBetween);
    headerNode.setHeight(52);
    root.insertChild(headerNode, 0);

    const titleMeasured = titleUpper && !isHidden(edits, "title") ? createYogaTextNode(ctx, titleUpper, titleFont, 1.1) : null;
    if (titleMeasured) { titleMeasured.node.setMaxWidth(titleMaxW); headerNode.insertChild(titleMeasured.node, 0); }

    const counterMeasured = showCounter ? createYogaTextNode(ctx, counterText, counterFont, 1.1) : null;
    if (counterMeasured) headerNode.insertChild(counterMeasured.node, headerNode.getChildCount());

    const chartAreaNode = Yoga.Node.create();
    chartAreaNode.setHeight(160);
    root.insertChild(chartAreaNode, 1);

    const labelsRowNode = Yoga.Node.create();
    labelsRowNode.setHeight(24);
    root.insertChild(labelsRowNode, 2);

    root.calculateLayout(cardW, cardH, Direction.LTR);
    drawRoundedRect(ctx, 0, 0, cardW, cardH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    const hr = getYogaRect(headerNode);
    drawMeasuredTextNode(ctx, { measured: titleMeasured, edits, editId: "title", offsetX: hr.left, offsetY: hr.top, font: titleFont, lineHeight: 1.1, fill: theme.muted, align: "left" });
    drawMeasuredTextNode(ctx, { measured: counterMeasured, edits, editId: "counterTarget", offsetX: hr.left, offsetY: hr.top, font: counterFont, lineHeight: 1.1, fill: theme.accent, align: "right" });

    if (items.length === 0) return cardH;
    const chartRect = getYogaRect(chartAreaNode);
    const labelBaselineY = getYogaRect(labelsRowNode).top + 16;

    if (chartType === "line") {
      const denom = Math.max(1, items.length - 1);
      const pts = items.map((d, i) => ({
        x: items.length === 1 ? chartRect.left + chartRect.width / 2 : chartRect.left + (i / denom) * chartRect.width,
        y: chartRect.top + chartRect.height - (d.value / maxVal) * chartRect.height * eased,
        label: d.label,
      }));
      ctx.save();
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.stroke();
      for (const pt of pts) {
        ctx.beginPath(); ctx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = theme.accent; ctx.fill();
        ctx.lineWidth = 3; ctx.strokeStyle = theme.cardBg; ctx.stroke();
        drawTextLine(ctx, pt.label, pt.x, labelBaselineY, axisFont, theme.muted, "center");
      }
      ctx.restore();
      return cardH;
    }

    const gap = 16;
    const barW = Math.max(18, (chartRect.width - gap * (items.length - 1)) / items.length);
    items.forEach((d, i) => {
      const bx = chartRect.left + i * (barW + gap);
      const bh = Math.max(4, (d.value / maxVal) * chartRect.height * eased);
      drawRoundedRect(ctx, bx, chartRect.top + chartRect.height - bh, barW, bh, 8, i === items.length - 1 ? theme.accent : "rgba(255,255,255,0.22)");
      drawTextLine(ctx, d.label, bx + barW / 2, labelBaselineY, axisFont, theme.muted, "center");
    });
    return cardH;
  });
}
