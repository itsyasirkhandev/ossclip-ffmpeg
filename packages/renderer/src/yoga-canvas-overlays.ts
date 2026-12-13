import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@ossclip/core/browser";
import Yoga from "yoga-layout";
import { asArray, asRecord, asString, isHidden } from "./ffmpeg-scene-svg-utils";
import type { YogaCanvasRenderContext } from "./yoga-canvas-cards";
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
} from "./yoga-canvas-primitives";

function staggerAlpha(progress: number, index: number, total: number): number {
  if (progress >= 0.999) return 1;
  const span = Math.max(1, total);
  const start = (index / (span + 1)) * 0.55;
  return easeOutCubic(clamp01((progress - start) / 0.35));
}

function badgeToneColor(tone: string, theme: Theme): string {
  if (tone === "success") return theme.success;
  if (tone === "danger") return theme.danger;
  if (tone === "neutral") return theme.fg;
  return theme.accent;
}

function drawBadgeVectorIcon(
  ctx: SKRSContext2D,
  icon: string,
  cx: number,
  cy: number,
  color: string,
): void {
  const x = cx - 18;
  const y = cy - 18;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (icon) {
    case "nextjs": {
      ctx.beginPath();
      ctx.arc(cx, cy, 19, 0, Math.PI * 2);
      ctx.fillStyle = "#111116";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();

      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy - 8);
      ctx.lineTo(cx - 7, cy + 8);
      ctx.moveTo(cx - 7, cy - 8);
      ctx.lineTo(cx + 7, cy + 9);
      ctx.moveTo(cx + 7, cy - 8);
      ctx.lineTo(cx + 7, cy + 8);
      ctx.stroke();
      break;
    }
    case "convex": {
      const outer = [
        [cx, y],
        [cx + 16, y + 9],
        [cx + 16, y + 27],
        [cx, y + 36],
        [cx - 16, y + 27],
        [cx - 16, y + 9],
      ] as const;
      ctx.beginPath();
      ctx.moveTo(outer[0][0], outer[0][1]);
      for (let i = 1; i < outer.length; i++) ctx.lineTo(outer[i]![0], outer[i]![1]);
      ctx.closePath();
      ctx.stroke();

      const inner = [
        [cx, y + 8],
        [cx + 9, y + 13],
        [cx + 9, y + 23],
        [cx, y + 28],
        [cx - 9, y + 23],
        [cx - 9, y + 13],
      ] as const;
      ctx.beginPath();
      ctx.moveTo(inner[0][0], inner[0][1]);
      for (let i = 1; i < inner.length; i++) ctx.lineTo(inner[i]![0], inner[i]![1]);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "vercel": {
      ctx.beginPath();
      ctx.moveTo(cx, y + 2);
      ctx.lineTo(cx + 17, y + 32);
      ctx.lineTo(cx - 17, y + 32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "database": {
      ctx.beginPath();
      ctx.ellipse(cx, y + 7, 14, 5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 14, y + 7);
      ctx.lineTo(cx - 14, y + 27);
      ctx.ellipse(cx, y + 27, 14, 5, 0, Math.PI, 0, true);
      ctx.lineTo(cx + 14, y + 7);
      ctx.stroke();
      break;
    }
    case "server": {
      drawRoundedRect(ctx, x + 2, y + 3, 32, 12, 3, undefined, color, 2.4);
      drawRoundedRect(ctx, x + 2, y + 21, 32, 12, 3, undefined, color, 2.4);
      break;
    }
    case "cloud": {
      ctx.beginPath();
      ctx.arc(cx - 8, y + 20, 8, Math.PI * 0.5, Math.PI * 1.65);
      ctx.arc(cx + 2, y + 15, 9.5, Math.PI * 1.1, Math.PI * 1.92);
      ctx.arc(cx + 10, y + 21, 7, Math.PI * 1.5, Math.PI * 0.5);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case "code": {
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx + 6, y + 27);
      ctx.lineTo(cx + 14, y + 18);
      ctx.lineTo(cx + 6, y + 9);
      ctx.moveTo(cx - 6, y + 9);
      ctx.lineTo(cx - 14, y + 18);
      ctx.lineTo(cx - 6, y + 27);
      ctx.stroke();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.moveTo(cx, y + 2);
      ctx.lineTo(cx + 4, y + 12);
      ctx.lineTo(cx + 14, y + 16);
      ctx.lineTo(cx + 4, y + 20);
      ctx.lineTo(cx, y + 30);
      ctx.lineTo(cx - 4, y + 20);
      ctx.lineTo(cx - 14, y + 16);
      ctx.lineTo(cx - 4, y + 12);
      ctx.closePath();
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

export function drawTechBadge({
  ctx,
  props,
  theme,
  width,
  edits,
  image,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const icon = asString(props.icon) || "sparkles";
  const accent = badgeToneColor(asString(props.tone) || "accent", theme);
  const hasIcon = (Boolean(image) || icon !== "none") && !isHidden(edits, "icon");

  const titleFont: CanvasFontSpec = { family: displayFamily, size: 48, weight: 900 };
  const subFont: CanvasFontSpec = { family: monoFamily, size: 26, weight: 600 };

  return withYogaTree((root) => {
    root.setWidth(width);
    root.setFlexDirection(FlexDirection.Column);
    root.setAlignItems(Align.Center);

    const pillNode = Yoga.Node.create();
    pillNode.setMaxWidth(width);
    pillNode.setMinHeight(subtitle ? 132 : 114);
    pillNode.setFlexDirection(FlexDirection.Row);
    pillNode.setAlignItems(Align.Center);
    pillNode.setPadding(Edge.Horizontal, 28);
    pillNode.setPadding(Edge.Vertical, 20);
    pillNode.setGap(Gutter.Column, 24);
    root.insertChild(pillNode, 0);

    const iconNode = hasIcon ? Yoga.Node.create() : null;
    if (iconNode) {
      iconNode.setWidth(70);
      iconNode.setHeight(70);
      iconNode.setFlexShrink(0);
      pillNode.insertChild(iconNode, pillNode.getChildCount());
    }

    const textCol = Yoga.Node.create();
    textCol.setFlexDirection(FlexDirection.Column);
    textCol.setJustifyContent(Justify.Center);
    textCol.setGap(Gutter.Row, 4);
    pillNode.insertChild(textCol, pillNode.getChildCount());

    const titleMeasured = title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title, titleFont, 1.05) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(Math.max(80, width - (hasIcon ? 158 : 72)));
      textCol.insertChild(titleMeasured.node, textCol.getChildCount());
    }

    const subMeasured =
      subtitle && !isHidden(edits, "subtitle") ? createYogaTextNode(ctx, subtitle, subFont, 1.15) : null;
    if (subMeasured) {
      subMeasured.node.setMaxWidth(Math.max(80, width - (hasIcon ? 158 : 72)));
      textCol.insertChild(subMeasured.node, textCol.getChildCount());
    }

    root.calculateLayout(width, undefined, Direction.LTR);
    const pillRect = getYogaRect(pillNode);

    drawRoundedRect(
      ctx,
      pillRect.left,
      pillRect.top,
      pillRect.width,
      pillRect.height,
      theme.radiusPx,
      theme.cardBg,
      accent,
      2.5,
    );

    if (iconNode) {
      const ir = getYogaRect(iconNode, pillRect.left, pillRect.top);
      withEditTransform(ctx, edits, "icon", ir.left + 35, ir.top + 35, () => {
        drawRoundedRect(ctx, ir.left, ir.top, 70, 70, 16, "rgba(255,255,255,0.06)");
        if (image) {
          ctx.drawImage(image, ir.left + 12, ir.top + 12, 46, 46);
        } else {
          drawBadgeVectorIcon(ctx, icon, ir.left + 35, ir.top + 35, accent);
        }
      });
    }

    const textColRect = getYogaRect(textCol, pillRect.left, pillRect.top);
    if (titleMeasured) {
      const r = getYogaRect(titleMeasured.node, textColRect.left, textColRect.top);
      withEditTransform(ctx, edits, "title", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: titleMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: titleFont,
          lineHeight: 1.05,
          fill: theme.fg,
          align: "left",
        });
      });
    }

    if (subMeasured) {
      const r = getYogaRect(subMeasured.node, textColRect.left, textColRect.top);
      withEditTransform(ctx, edits, "subtitle", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: subMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: subFont,
          lineHeight: 1.15,
          fill: theme.muted,
          align: "left",
        });
      });
    }

    return root.getComputedHeight();
  });
}

export function drawValidationChecklist({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const title = asString(props.title).trim();
  const status = asString(props.status).trim();
  const items = asArray(props.items);

  const cardW = Math.max(260, width);
  const padX = 36;
  const rowH = 74;
  const rowGap = 12;
  const showStatus = Boolean(status) && !isHidden(edits, "status");
  const statusFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 800 };
  const pillW = showStatus ? Math.max(100, measureLineWidth(ctx, status, statusFont) + 28) : 0;

  const titleUpper = title.toUpperCase();
  const titleMaxW = Math.max(80, cardW - padX * 2 - (showStatus ? pillW + 18 : 0));
  const titleSize = fitFontSizeToWidth(ctx, titleUpper, titleMaxW, 34, 16, {
    family: displayFamily,
    weight: 900,
    letterSpacingEm: 0.04,
  });
  const titleFont: CanvasFontSpec = {
    family: displayFamily,
    size: titleSize,
    weight: 900,
    letterSpacingEm: 0.04,
  };

  const visibleItems = items
    .map((raw, idx) => {
      const rec = asRecord(raw);
      return {
        editId: `item-${idx}`,
        text: asString(rec.text).trim(),
        state: asString(rec.state) || "check",
      };
    })
    .filter((item) => !isHidden(edits, item.editId));

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Vertical, 30);
    root.setGap(Gutter.Row, rowGap);

    const headerNode = Yoga.Node.create();
    headerNode.setFlexDirection(FlexDirection.Row);
    headerNode.setAlignItems(Align.Center);
    headerNode.setJustifyContent(Justify.SpaceBetween);
    headerNode.setHeight(52);
    headerNode.setMargin(Edge.Bottom, 6);
    root.insertChild(headerNode, root.getChildCount());

    const titleMeasured =
      titleUpper && !isHidden(edits, "title") ? createYogaTextNode(ctx, titleUpper, titleFont, 1.15) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(titleMaxW);
      headerNode.insertChild(titleMeasured.node, headerNode.getChildCount());
    }

    const pillNode = showStatus ? Yoga.Node.create() : null;
    if (pillNode) {
      pillNode.setWidth(pillW);
      pillNode.setHeight(36);
      headerNode.insertChild(pillNode, headerNode.getChildCount());
    }

    const dividerNode = Yoga.Node.create();
    dividerNode.setHeight(1);
    dividerNode.setMargin(Edge.Bottom, 6);
    root.insertChild(dividerNode, root.getChildCount());

    const rowNodes = visibleItems.map((item) => {
      const rowNode = Yoga.Node.create();
      rowNode.setHeight(rowH);
      rowNode.setFlexDirection(FlexDirection.Row);
      rowNode.setAlignItems(Align.Center);
      rowNode.setPadding(Edge.Horizontal, 20);
      rowNode.setGap(Gutter.Column, 16);
      root.insertChild(rowNode, root.getChildCount());
      return { ...item, node: rowNode };
    });

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();

    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    const headerRect = getYogaRect(headerNode);
    if (titleMeasured) {
      const tr = getYogaRect(titleMeasured.node, headerRect.left, headerRect.top);
      withEditTransform(ctx, edits, "title", tr.left + tr.width / 2, tr.top + tr.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: titleMeasured.getLines(),
          x: tr.left,
          y: tr.top,
          font: titleFont,
          lineHeight: 1.15,
          fill: theme.fg,
          align: "left",
        });
      });
    }

    if (pillNode) {
      const pr = getYogaRect(pillNode, headerRect.left, headerRect.top);
      withEditTransform(ctx, edits, "status", pr.left + pr.width / 2, pr.top + pr.height / 2, () => {
        drawRoundedRect(ctx, pr.left, pr.top, pr.width, pr.height, 18, theme.success);
        drawTextLine(ctx, status, pr.left + pr.width / 2, pr.top + 25, statusFont, theme.bg, "center");
      });
    }

    const divRect = getYogaRect(dividerNode);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(divRect.left, divRect.top);
    ctx.lineTo(divRect.left + divRect.width, divRect.top);
    ctx.stroke();

    const rowRx = Math.max(10, theme.radiusPx / 2);
    rowNodes.forEach((item, idx) => {
      const alpha = staggerAlpha(progress, idx, rowNodes.length);
      if (alpha <= 0) return;
      const rr = getYogaRect(item.node);
      const color =
        item.state === "cross" ? theme.danger : item.state === "pending" ? theme.muted : theme.success;
      const glyph = item.state === "cross" ? "✗" : item.state === "pending" ? "○" : "✓";
      const textMaxW = Math.max(80, rr.width - 92);
      const textSize = fitFontSizeToWidth(ctx, item.text, textMaxW, 32, 18, {
        family: displayFamily,
        weight: 700,
      });
      const textFont: CanvasFontSpec = { family: displayFamily, size: textSize, weight: 700 };
      const glyphFont: CanvasFontSpec = { family: displayFamily, size: 22, weight: 900 };

      withEditTransform(ctx, edits, item.editId, rr.left + rr.width / 2, rr.top + rr.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawRoundedRect(
          ctx,
          rr.left,
          rr.top,
          rr.width,
          rr.height,
          rowRx,
          "rgba(255,255,255,0.04)",
          theme.cardBorder,
          1.5,
        );

        const cx = rr.left + 40;
        const cy = rr.top + rr.height / 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 19, 0, Math.PI * 2);
        ctx.stroke();

        drawTextLine(ctx, glyph, cx, cy + 8, glyphFont, color, "center");
        drawTextLine(
          ctx,
          item.text,
          rr.left + 76,
          cy + textSize * 0.36,
          textFont,
          item.state === "cross" ? theme.muted : theme.fg,
          "left",
        );
        ctx.restore();
      });
    });

    return totalH;
  });
}

export function drawUploadProgress({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const status = asString(props.status).trim();
  const rawPct = typeof props.percent === "number" && Number.isFinite(props.percent) ? props.percent : 100;
  const targetPct = Math.max(0, Math.min(100, Math.round(rawPct)));
  const eased = progress >= 0.999 ? 1 : easeOutCubic(progress);
  const pct = Math.round(targetPct * eased);
  const done = pct >= 100;
  const barColor = done ? theme.success : theme.accent;

  const cardW = Math.max(260, width);
  const padX = 34;

  const titleFont: CanvasFontSpec = { family: displayFamily, size: 38, weight: 900 };
  const subFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 600 };
  const pctFont: CanvasFontSpec = { family: monoFamily, size: 44, weight: 900 };
  const statusFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 700 };

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Vertical, 28);
    root.setGap(Gutter.Row, 14);

    const topRow = Yoga.Node.create();
    topRow.setFlexDirection(FlexDirection.Row);
    topRow.setAlignItems(Align.FlexStart);
    topRow.setJustifyContent(Justify.SpaceBetween);
    root.insertChild(topRow, root.getChildCount());

    const titleCol = Yoga.Node.create();
    titleCol.setFlexDirection(FlexDirection.Column);
    titleCol.setGap(Gutter.Row, 4);
    titleCol.setFlexShrink(1);
    topRow.insertChild(titleCol, 0);

    const titleMeasured =
      title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title, titleFont, 1.1) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(Math.max(80, cardW - padX * 2 - 120));
      titleCol.insertChild(titleMeasured.node, titleCol.getChildCount());
    }

    const subMeasured =
      subtitle && !isHidden(edits, "subtitle") ? createYogaTextNode(ctx, subtitle, subFont, 1.15) : null;
    if (subMeasured) {
      subMeasured.node.setMaxWidth(Math.max(80, cardW - padX * 2 - 120));
      titleCol.insertChild(subMeasured.node, titleCol.getChildCount());
    }

    const showPct = !isHidden(edits, "percent");
    const pctMeasured = showPct ? createYogaTextNode(ctx, `${pct}%`, pctFont, 1.05) : null;
    if (pctMeasured) {
      topRow.insertChild(pctMeasured.node, topRow.getChildCount());
    }

    const barNode = Yoga.Node.create();
    barNode.setHeight(22);
    root.insertChild(barNode, root.getChildCount());

    const statusMeasured =
      status && !isHidden(edits, "status") ? createYogaTextNode(ctx, status, statusFont, 1.15) : null;
    if (statusMeasured) {
      statusMeasured.node.setMaxWidth(cardW - padX * 2);
      root.insertChild(statusMeasured.node, root.getChildCount());
    }

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();

    drawRoundedRect(
      ctx,
      0,
      0,
      cardW,
      totalH,
      theme.radiusPx,
      theme.cardBg,
      done ? theme.success : theme.cardBorder,
      2,
    );

    const topRect = getYogaRect(topRow);
    const colRect = getYogaRect(titleCol, topRect.left, topRect.top);

    if (titleMeasured) {
      const r = getYogaRect(titleMeasured.node, colRect.left, colRect.top);
      withEditTransform(ctx, edits, "title", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: titleMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: titleFont,
          lineHeight: 1.1,
          fill: theme.fg,
          align: "left",
        });
      });
    }

    if (subMeasured) {
      const r = getYogaRect(subMeasured.node, colRect.left, colRect.top);
      withEditTransform(ctx, edits, "subtitle", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: subMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: subFont,
          lineHeight: 1.15,
          fill: theme.muted,
          align: "left",
        });
      });
    }

    if (pctMeasured) {
      const r = getYogaRect(pctMeasured.node, topRect.left, topRect.top);
      withEditTransform(ctx, edits, "percent", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: [`${pct}%`],
          x: r.left + r.width,
          y: r.top,
          font: pctFont,
          lineHeight: 1.05,
          fill: barColor,
          align: "right",
        });
      });
    }

    const br = getYogaRect(barNode);
    drawRoundedRect(ctx, br.left, br.top, br.width, 22, 11, "rgba(255,255,255,0.08)");
    const fillW = Math.max(0, (br.width * pct) / 100);
    if (fillW > 0) {
      drawRoundedRect(ctx, br.left, br.top, fillW, 22, 11, barColor);
    }

    if (statusMeasured) {
      const r = getYogaRect(statusMeasured.node);
      withEditTransform(ctx, edits, "status", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: statusMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: statusFont,
          lineHeight: 1.15,
          fill: done ? theme.success : theme.muted,
          align: "left",
        });
      });
    }

    return totalH;
  });
}

function codeLineColors(kind: string, theme: Theme): { readonly bg: string; readonly fg: string } {
  if (kind === "added") return { bg: "rgba(95, 191, 119, 0.14)", fg: theme.success };
  if (kind === "removed") return { bg: "rgba(255, 92, 92, 0.14)", fg: theme.danger };
  if (kind === "highlight") return { bg: "rgba(255, 225, 77, 0.14)", fg: theme.accent };
  return { bg: "transparent", fg: theme.fg };
}

export function drawCodeCard({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const title = asString(props.title).trim();
  const language = asString(props.language).trim();
  const lines = asArray(props.lines);
  const hasHeader = Boolean(title || language);
  const cardW = Math.max(300, width);
  const padX = 30;
  const lineH = 50;
  const lineGap = 8;

  const titleFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 700 };
  const langFont: CanvasFontSpec = { family: monoFamily, size: 18, weight: 800 };
  const codeFont: CanvasFontSpec = { family: monoFamily, size: 26, weight: 600 };

  const visibleLines = lines
    .map((raw, idx) => {
      const rec = asRecord(raw);
      return {
        editId: `line-${idx}`,
        text: asString(rec.text),
        kind: asString(rec.kind) || "plain",
      };
    })
    .filter((entry) => !isHidden(edits, entry.editId));

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Top, 24);
    root.setPadding(Edge.Bottom, 24);
    root.setGap(Gutter.Row, lineGap);

    const headerNode = hasHeader ? Yoga.Node.create() : null;
    if (headerNode) {
      headerNode.setHeight(40);
      headerNode.setFlexDirection(FlexDirection.Row);
      headerNode.setAlignItems(Align.Center);
      headerNode.setJustifyContent(Justify.SpaceBetween);
      headerNode.setMargin(Edge.Bottom, 8);
      root.insertChild(headerNode, root.getChildCount());
    }

    const lineNodes = visibleLines.map((entry) => {
      const n = Yoga.Node.create();
      n.setHeight(lineH);
      root.insertChild(n, root.getChildCount());
      return { ...entry, node: n };
    });

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();

    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    if (headerNode) {
      const dots = ["#FF5F56", "#FFBD2E", "#27C93F"] as const;
      dots.forEach((c, idx) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(padX + 6 + idx * 20, 38, 6, 0, Math.PI * 2);
        ctx.fill();
      });

      if (title && !isHidden(edits, "title")) {
        withEditTransform(ctx, edits, "title", padX + 120, 38, () => {
          drawTextLine(ctx, title, padX + 64, 45, titleFont, theme.fg, "left");
        });
      }

      if (language && !isHidden(edits, "language")) {
        withEditTransform(ctx, edits, "language", cardW - padX - 24, 38, () => {
          drawTextLine(ctx, language.toUpperCase(), cardW - padX, 44, langFont, theme.accent, "right");
        });
      }

      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, 64);
      ctx.lineTo(cardW - padX, 64);
      ctx.stroke();
    }

    lineNodes.forEach((entry, idx) => {
      const alpha = staggerAlpha(progress, idx, lineNodes.length);
      if (alpha <= 0) return;
      const lr = getYogaRect(entry.node);
      const colors = codeLineColors(entry.kind, theme);
      withEditTransform(ctx, edits, entry.editId, cardW / 2, lr.top + lr.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        if (colors.bg !== "transparent") {
          drawRoundedRect(ctx, lr.left, lr.top, lr.width, lr.height, 10, colors.bg);
        }
        drawTextLine(ctx, entry.text, lr.left + 14, lr.top + 35, codeFont, colors.fg, "left");
        ctx.restore();
      });
    });

    return totalH;
  });
}

export function drawKeyShortcut({
  ctx,
  props,
  theme,
  width,
  edits,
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
      const kw = Math.max(64, measureLineWidth(ctx, k, keyFont) + 36);
      const keyNode = Yoga.Node.create();
      keyNode.setWidth(kw);
      keyNode.setHeight(64);
      keysRow.insertChild(keyNode, keysRow.getChildCount());
      keyItems.push({ kind: "key", text: k, node: keyNode });
    });

    const textCol = Yoga.Node.create();
    textCol.setFlexDirection(FlexDirection.Column);
    textCol.setJustifyContent(Justify.Center);
    textCol.setGap(Gutter.Row, 4);
    cardNode.insertChild(textCol, 1);

    const labelMeasured =
      label && !isHidden(edits, "label") ? createYogaTextNode(ctx, label, labelFont, 1.1) : null;
    if (labelMeasured) {
      textCol.insertChild(labelMeasured.node, textCol.getChildCount());
    }

    const subMeasured =
      subtitle && !isHidden(edits, "subtitle") ? createYogaTextNode(ctx, subtitle, subFont, 1.15) : null;
    if (subMeasured) {
      textCol.insertChild(subMeasured.node, textCol.getChildCount());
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
      theme.cardBorder,
      2,
    );

    const keysRect = getYogaRect(keysRow, cardRect.left, cardRect.top);
    for (const item of keyItems) {
      const r = getYogaRect(item.node, keysRect.left, keysRect.top);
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
        drawTextLine(ctx, item.text, r.left + r.width / 2, r.top + 43, keyFont, theme.accent, "center");
      }
    }

    const colRect = getYogaRect(textCol, cardRect.left, cardRect.top);
    if (labelMeasured) {
      const r = getYogaRect(labelMeasured.node, colRect.left, colRect.top);
      withEditTransform(ctx, edits, "label", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: labelMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: labelFont,
          lineHeight: 1.1,
          fill: theme.fg,
          align: "left",
        });
      });
    }

    if (subMeasured) {
      const r = getYogaRect(subMeasured.node, colRect.left, colRect.top);
      withEditTransform(ctx, edits, "subtitle", r.left + r.width / 2, r.top + r.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: subMeasured.getLines(),
          x: r.left,
          y: r.top,
          font: subFont,
          lineHeight: 1.15,
          fill: theme.muted,
          align: "left",
        });
      });
    }

    return root.getComputedHeight();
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
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const title = asString(props.title).trim();
  const leftTitle = asString(props.leftTitle).trim();
  const rightTitle = asString(props.rightTitle).trim();
  const leftItems = asArray(props.leftItems).map((s) => asString(s).trim()).filter(Boolean);
  const rightItems = asArray(props.rightItems).map((s) => asString(s).trim()).filter(Boolean);

  const cardW = Math.max(360, width);
  const padX = 32;
  const colGap = 18;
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

    const titleMeasured =
      title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title, titleFont, 1.1) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(cardW - padX * 2);
      titleMeasured.node.setAlignSelf(Align.Center);
      root.insertChild(titleMeasured.node, root.getChildCount());
    }

    const rowNode = Yoga.Node.create();
    rowNode.setFlexDirection(FlexDirection.Row);
    rowNode.setGap(Gutter.Column, colGap);
    root.insertChild(rowNode, root.getChildCount());

    const leftCol = Yoga.Node.create();
    leftCol.setFlexGrow(1);
    leftCol.setFlexBasis(0);
    leftCol.setHeight(colH);
    rowNode.insertChild(leftCol, 0);

    const rightCol = Yoga.Node.create();
    rightCol.setFlexGrow(1);
    rightCol.setFlexBasis(0);
    rightCol.setHeight(colH);
    rowNode.insertChild(rightCol, 1);

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();

    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    if (titleMeasured) {
      const tr = getYogaRect(titleMeasured.node);
      withEditTransform(ctx, edits, "title", cardW / 2, tr.top + tr.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: titleMeasured.getLines(),
          x: cardW / 2,
          y: tr.top,
          font: titleFont,
          lineHeight: 1.1,
          fill: theme.fg,
          align: "center",
        });
      });
    }

    const rowRect = getYogaRect(rowNode);
    const cols = [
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

export function drawAnnotationSpotlight({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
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
  const dim = props.dimBackground !== false;
  const reveal = progress >= 0.999 ? 1 : easeOutCubic(progress);

  if (dim) {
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

  ctx.save();
  ctx.globalAlpha *= reveal;
  ctx.strokeStyle = accent;
  ctx.lineCap = "round";
  if (variant === "underline") {
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(rx, ry + rh);
    ctx.lineTo(rx + rw * reveal, ry + rh);
    ctx.stroke();
  } else if (variant === "arrow") {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(Math.max(24, rx - 90), Math.max(24, ry - 60));
    ctx.quadraticCurveTo(rx - 20, ry - 8, rx + 10, ry + 10);
    ctx.stroke();
  } else {
    withEditTransform(ctx, edits, "target", rx + rw / 2, ry + rh / 2, () => {
      drawRoundedRect(ctx, rx, ry, rw, rh, 16, undefined, accent, 6);
    });
  }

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
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const titleUpper = asString(props.title).trim().toUpperCase();
  const chartType = asString(props.chartType) === "line" ? "line" : "bar";
  const target = typeof props.counterTarget === "number" ? props.counterTarget : 0;
  const eased = progress >= 0.999 ? 1 : easeOutCubic(progress);
  const currentCounter = target * eased;
  const decimals = Number.isInteger(target) ? 0 : 2;
  const formattedTarget = (Math.round(currentCounter * 100) / 100).toLocaleString("en-US", {
    maximumFractionDigits: decimals,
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
  const chartW = cardW - padX * 2;
  const showCounter = !isHidden(edits, "counterTarget");

  const counterFont: CanvasFontSpec = { family: displayFamily, size: 42, weight: 900 };
  const counterW = showCounter ? measureLineWidth(ctx, counterText, counterFont) : 0;
  const titleMaxW = Math.max(80, chartW - (showCounter ? counterW + 18 : 0));
  const titleSize = fitFontSizeToWidth(ctx, titleUpper, titleMaxW, 26, 15, {
    family: displayFamily,
    weight: 800,
  });
  const titleFont: CanvasFontSpec = { family: displayFamily, size: titleSize, weight: 800 };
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

    const titleMeasured =
      titleUpper && !isHidden(edits, "title") ? createYogaTextNode(ctx, titleUpper, titleFont, 1.1) : null;
    if (titleMeasured) {
      titleMeasured.node.setMaxWidth(titleMaxW);
      headerNode.insertChild(titleMeasured.node, headerNode.getChildCount());
    }

    const counterMeasured = showCounter ? createYogaTextNode(ctx, counterText, counterFont, 1.1) : null;
    if (counterMeasured) {
      headerNode.insertChild(counterMeasured.node, headerNode.getChildCount());
    }

    const chartAreaNode = Yoga.Node.create();
    chartAreaNode.setHeight(160);
    root.insertChild(chartAreaNode, 1);

    const labelsRowNode = Yoga.Node.create();
    labelsRowNode.setHeight(24);
    root.insertChild(labelsRowNode, 2);

    root.calculateLayout(cardW, cardH, Direction.LTR);

    drawRoundedRect(ctx, 0, 0, cardW, cardH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    const hr = getYogaRect(headerNode);
    if (titleMeasured) {
      const tr = getYogaRect(titleMeasured.node, hr.left, hr.top);
      withEditTransform(ctx, edits, "title", tr.left + tr.width / 2, tr.top + tr.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: titleMeasured.getLines(),
          x: tr.left,
          y: tr.top,
          font: titleFont,
          lineHeight: 1.1,
          fill: theme.muted,
          align: "left",
        });
      });
    }

    if (counterMeasured) {
      const cr = getYogaRect(counterMeasured.node, hr.left, hr.top);
      withEditTransform(ctx, edits, "counterTarget", cr.left + cr.width / 2, cr.top + cr.height / 2, () => {
        drawMultilineTextCanvas(ctx, {
          lines: [counterText],
          x: cr.left + cr.width,
          y: cr.top,
          font: counterFont,
          lineHeight: 1.1,
          fill: theme.accent,
          align: "right",
        });
      });
    }

    if (items.length === 0) return cardH;

    const chartRect = getYogaRect(chartAreaNode);
    const labelRect = getYogaRect(labelsRowNode);
    const labelBaselineY = labelRect.top + 16;

    if (chartType === "line") {
      const denom = Math.max(1, items.length - 1);
      const pts = items.map((d, i) => ({
        x: items.length === 1 ? chartRect.left + chartRect.width / 2 : chartRect.left + (i / denom) * chartRect.width,
        y: chartRect.top + chartRect.height - ((d.value / maxVal) * chartRect.height) * eased,
        label: d.label,
      }));
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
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
      return cardH;
    }

    const gap = 16;
    const barW = Math.max(18, (chartRect.width - gap * (items.length - 1)) / items.length);
    items.forEach((d, i) => {
      const bx = chartRect.left + i * (barW + gap);
      const bh = Math.max(4, (d.value / maxVal) * chartRect.height * eased);
      const by = chartRect.top + chartRect.height - bh;
      const fill = i === items.length - 1 ? theme.accent : "rgba(255,255,255,0.22)";
      drawRoundedRect(ctx, bx, by, barW, bh, 8, fill);
      drawTextLine(ctx, d.label, bx + barW / 2, labelBaselineY, axisFont, theme.muted, "center");
    });

    return cardH;
  });
}
