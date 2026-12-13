import type { SKRSContext2D } from "@napi-rs/canvas";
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
  withEditTransform,
  withYogaTree,
} from "./yoga-canvas-primitives";

function badgeToneColor(tone: string, theme: Theme): string {
  if (tone === "success") return theme.success;
  if (tone === "danger") return theme.danger;
  if (tone === "neutral") return theme.fg;
  return theme.accent;
}

function drawPolygonPath(ctx: SKRSContext2D, pts: readonly (readonly [number, number])[], fill: boolean): void {
  const first = pts[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  for (let i = 1; i < pts.length; i++) {
    const pt = pts[i];
    if (pt) ctx.lineTo(pt[0], pt[1]);
  }
  ctx.closePath();
  if (fill) ctx.fill();
  else ctx.stroke();
}

function drawBadgeVectorIcon(ctx: SKRSContext2D, icon: string, cx: number, cy: number, color: string): void {
  const x = cx - 18;
  const y = cy - 18;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (icon === "nextjs") {
    ctx.beginPath();
    ctx.arc(cx, cy, 19, 0, Math.PI * 2);
    ctx.fillStyle = "#111116";
    ctx.fill();
    ctx.lineWidth = 2;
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
  } else if (icon === "convex") {
    drawPolygonPath(ctx, [[cx, y], [cx + 16, y + 9], [cx + 16, y + 27], [cx, y + 36], [cx - 16, y + 27], [cx - 16, y + 9]], false);
    drawPolygonPath(ctx, [[cx, y + 8], [cx + 9, y + 13], [cx + 9, y + 23], [cx, y + 28], [cx - 9, y + 23], [cx - 9, y + 13]], true);
  } else if (icon === "vercel") {
    drawPolygonPath(ctx, [[cx, y + 2], [cx + 17, y + 32], [cx - 17, y + 32]], true);
  } else if (icon === "database") {
    ctx.beginPath();
    ctx.ellipse(cx, y + 7, 14, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 14, y + 7);
    ctx.lineTo(cx - 14, y + 27);
    ctx.ellipse(cx, y + 27, 14, 5, 0, Math.PI, 0, true);
    ctx.lineTo(cx + 14, y + 7);
    ctx.stroke();
  } else if (icon === "server") {
    drawRoundedRect(ctx, x + 2, y + 3, 32, 12, 3, undefined, color, 2.4);
    drawRoundedRect(ctx, x + 2, y + 21, 32, 12, 3, undefined, color, 2.4);
  } else if (icon === "cloud") {
    ctx.beginPath();
    ctx.arc(cx - 8, y + 20, 8, Math.PI * 0.5, Math.PI * 1.65);
    ctx.arc(cx + 2, y + 15, 9.5, Math.PI * 1.1, Math.PI * 1.92);
    ctx.arc(cx + 10, y + 21, 7, Math.PI * 1.5, Math.PI * 0.5);
    ctx.closePath();
    ctx.stroke();
  } else if (icon === "code") {
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx + 6, y + 27);
    ctx.lineTo(cx + 14, y + 18);
    ctx.lineTo(cx + 6, y + 9);
    ctx.moveTo(cx - 6, y + 9);
    ctx.lineTo(cx - 14, y + 18);
    ctx.lineTo(cx - 6, y + 27);
    ctx.stroke();
  } else {
    drawPolygonPath(ctx, [[cx, y + 2], [cx + 4, y + 12], [cx + 14, y + 16], [cx + 4, y + 20], [cx, y + 30], [cx - 4, y + 20], [cx - 14, y + 16], [cx - 4, y + 12]], false);
  }
  ctx.restore();
}

export function drawTechBadge({
  ctx, props, theme, width, edits, image,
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
  const textMaxW = Math.max(80, width - (hasIcon ? 158 : 72));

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
    if (iconNode) { iconNode.setWidth(70); iconNode.setHeight(70); iconNode.setFlexShrink(0); pillNode.insertChild(iconNode, 0); }

    const textCol = Yoga.Node.create();
    textCol.setFlexDirection(FlexDirection.Column);
    textCol.setJustifyContent(Justify.Center);
    textCol.setGap(Gutter.Row, 4);
    pillNode.insertChild(textCol, pillNode.getChildCount());

    const titleMeasured = title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title, titleFont, 1.05) : null;
    if (titleMeasured) { titleMeasured.node.setMaxWidth(textMaxW); textCol.insertChild(titleMeasured.node, textCol.getChildCount()); }

    const subMeasured = subtitle && !isHidden(edits, "subtitle") ? createYogaTextNode(ctx, subtitle, subFont, 1.15) : null;
    if (subMeasured) { subMeasured.node.setMaxWidth(textMaxW); textCol.insertChild(subMeasured.node, textCol.getChildCount()); }

    root.calculateLayout(width, undefined, Direction.LTR);
    const pr = getYogaRect(pillNode);
    drawRoundedRect(ctx, pr.left, pr.top, pr.width, pr.height, theme.radiusPx, theme.cardBg, accent, 2.5);

    if (iconNode) {
      const ir = getYogaRect(iconNode, pr.left, pr.top);
      withEditTransform(ctx, edits, "icon", ir.left + 35, ir.top + 35, () => {
        drawRoundedRect(ctx, ir.left, ir.top, 70, 70, 16, "rgba(255,255,255,0.06)");
        if (image) ctx.drawImage(image, ir.left + 12, ir.top + 12, 46, 46);
        else drawBadgeVectorIcon(ctx, icon, ir.left + 35, ir.top + 35, accent);
      });
    }

    const tr = getYogaRect(textCol, pr.left, pr.top);
    drawMeasuredTextNode(ctx, { measured: titleMeasured, edits, editId: "title", offsetX: tr.left, offsetY: tr.top, font: titleFont, lineHeight: 1.05, fill: theme.fg, align: "left" });
    drawMeasuredTextNode(ctx, { measured: subMeasured, edits, editId: "subtitle", offsetX: tr.left, offsetY: tr.top, font: subFont, lineHeight: 1.15, fill: theme.muted, align: "left" });
    return root.getComputedHeight();
  });
}

export function drawValidationChecklist({
  ctx, props, theme, width, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const titleUpper = asString(props.title).trim().toUpperCase();
  const status = asString(props.status).trim();
  const cardW = Math.max(260, width);
  const padX = 36;
  const showStatus = Boolean(status) && !isHidden(edits, "status");
  const statusFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 800 };
  const pillW = showStatus ? Math.max(100, measureLineWidth(ctx, status, statusFont) + 28) : 0;
  const titleMaxW = Math.max(80, cardW - padX * 2 - (showStatus ? pillW + 18 : 0));
  const titleFont: CanvasFontSpec = {
    family: displayFamily,
    size: fitFontSizeToWidth(ctx, titleUpper, titleMaxW, 34, 16, { family: displayFamily, weight: 900, letterSpacingEm: 0.04 }),
    weight: 900,
    letterSpacingEm: 0.04,
  };

  const visibleItems = asArray(props.items)
    .map((raw, idx) => {
      const rec = asRecord(raw);
      return { editId: `item-${idx}`, text: asString(rec.text).trim(), state: asString(rec.state) || "check" };
    })
    .filter((item) => !isHidden(edits, item.editId));

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Vertical, 30);
    root.setGap(Gutter.Row, 12);

    const headerNode = Yoga.Node.create();
    headerNode.setFlexDirection(FlexDirection.Row);
    headerNode.setAlignItems(Align.Center);
    headerNode.setJustifyContent(Justify.SpaceBetween);
    headerNode.setHeight(52);
    headerNode.setMargin(Edge.Bottom, 6);
    root.insertChild(headerNode, 0);

    const titleMeasured = titleUpper && !isHidden(edits, "title") ? createYogaTextNode(ctx, titleUpper, titleFont, 1.15) : null;
    if (titleMeasured) { titleMeasured.node.setMaxWidth(titleMaxW); headerNode.insertChild(titleMeasured.node, 0); }

    const pillNode = showStatus ? Yoga.Node.create() : null;
    if (pillNode) { pillNode.setWidth(pillW); pillNode.setHeight(36); headerNode.insertChild(pillNode, headerNode.getChildCount()); }

    const dividerNode = Yoga.Node.create();
    dividerNode.setHeight(1);
    dividerNode.setMargin(Edge.Bottom, 6);
    root.insertChild(dividerNode, root.getChildCount());

    const rowNodes = visibleItems.map((item) => {
      const rowNode = Yoga.Node.create();
      rowNode.setHeight(74);
      root.insertChild(rowNode, root.getChildCount());
      return { ...item, node: rowNode };
    });

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    const hr = getYogaRect(headerNode);
    drawMeasuredTextNode(ctx, { measured: titleMeasured, edits, editId: "title", offsetX: hr.left, offsetY: hr.top, font: titleFont, lineHeight: 1.15, fill: theme.fg, align: "left" });

    if (pillNode) {
      const pr = getYogaRect(pillNode, hr.left, hr.top);
      withEditTransform(ctx, edits, "status", pr.left + pr.width / 2, pr.top + pr.height / 2, () => {
        drawRoundedRect(ctx, pr.left, pr.top, pr.width, pr.height, 18, theme.success);
        drawTextLine(ctx, status, pr.left + pr.width / 2, pr.top + 25, statusFont, theme.bg, "center");
      });
    }

    const dr = getYogaRect(dividerNode);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(dr.left, dr.top);
    ctx.lineTo(dr.left + dr.width, dr.top);
    ctx.stroke();

    const rowRx = Math.max(10, theme.radiusPx / 2);
    rowNodes.forEach((item, idx) => {
      const alpha = staggerAlpha(progress, idx, rowNodes.length);
      if (alpha <= 0) return;
      const rr = getYogaRect(item.node);
      const color = item.state === "cross" ? theme.danger : item.state === "pending" ? theme.muted : theme.success;
      const glyph = item.state === "cross" ? "✗" : item.state === "pending" ? "○" : "✓";
      const textSize = fitFontSizeToWidth(ctx, item.text, Math.max(80, rr.width - 92), 32, 18, { family: displayFamily, weight: 700 });
      withEditTransform(ctx, edits, item.editId, rr.left + rr.width / 2, rr.top + rr.height / 2, () => {
        ctx.save();
        ctx.globalAlpha *= alpha;
        drawRoundedRect(ctx, rr.left, rr.top, rr.width, rr.height, rowRx, "rgba(255,255,255,0.04)", theme.cardBorder, 1.5);
        const cy = rr.top + rr.height / 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(rr.left + 40, cy, 19, 0, Math.PI * 2);
        ctx.stroke();
        drawTextLine(ctx, glyph, rr.left + 40, cy + 8, { family: displayFamily, size: 22, weight: 900 }, color, "center");
        drawTextLine(ctx, item.text, rr.left + 76, cy + textSize * 0.36, { family: displayFamily, size: textSize, weight: 700 }, item.state === "cross" ? theme.muted : theme.fg, "left");
        ctx.restore();
      });
    });
    return totalH;
  });
}

export function drawUploadProgress({
  ctx, props, theme, width, edits, progress,
}: YogaCanvasRenderContext): number {
  const displayFamily = resolveFontFamily(theme.fontDisplay);
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();
  const status = asString(props.status).trim();
  const rawPct = typeof props.percent === "number" && Number.isFinite(props.percent) ? props.percent : 100;
  const pct = Math.round(Math.max(0, Math.min(100, Math.round(rawPct))) * (progress >= 0.999 ? 1 : easeOutCubic(progress)));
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
    root.insertChild(topRow, 0);

    const titleCol = Yoga.Node.create();
    titleCol.setFlexDirection(FlexDirection.Column);
    titleCol.setGap(Gutter.Row, 4);
    titleCol.setFlexShrink(1);
    topRow.insertChild(titleCol, 0);

    const maxTitleW = Math.max(80, cardW - padX * 2 - 120);
    const titleMeasured = title && !isHidden(edits, "title") ? createYogaTextNode(ctx, title, titleFont, 1.1) : null;
    if (titleMeasured) { titleMeasured.node.setMaxWidth(maxTitleW); titleCol.insertChild(titleMeasured.node, 0); }

    const subMeasured = subtitle && !isHidden(edits, "subtitle") ? createYogaTextNode(ctx, subtitle, subFont, 1.15) : null;
    if (subMeasured) { subMeasured.node.setMaxWidth(maxTitleW); titleCol.insertChild(subMeasured.node, titleCol.getChildCount()); }

    const pctMeasured = !isHidden(edits, "percent") ? createYogaTextNode(ctx, `${pct}%`, pctFont, 1.05) : null;
    if (pctMeasured) topRow.insertChild(pctMeasured.node, 1);

    const barNode = Yoga.Node.create();
    barNode.setHeight(22);
    root.insertChild(barNode, 1);

    const statusMeasured = status && !isHidden(edits, "status") ? createYogaTextNode(ctx, status, statusFont, 1.15) : null;
    if (statusMeasured) { statusMeasured.node.setMaxWidth(cardW - padX * 2); root.insertChild(statusMeasured.node, 2); }

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, done ? theme.success : theme.cardBorder, 2);

    const tr = getYogaRect(topRow);
    const cr = getYogaRect(titleCol, tr.left, tr.top);
    drawMeasuredTextNode(ctx, { measured: titleMeasured, edits, editId: "title", offsetX: cr.left, offsetY: cr.top, font: titleFont, lineHeight: 1.1, fill: theme.fg, align: "left" });
    drawMeasuredTextNode(ctx, { measured: subMeasured, edits, editId: "subtitle", offsetX: cr.left, offsetY: cr.top, font: subFont, lineHeight: 1.15, fill: theme.muted, align: "left" });
    drawMeasuredTextNode(ctx, { measured: pctMeasured, edits, editId: "percent", offsetX: tr.left, offsetY: tr.top, font: pctFont, lineHeight: 1.05, fill: barColor, align: "right" });

    const br = getYogaRect(barNode);
    drawRoundedRect(ctx, br.left, br.top, br.width, 22, 11, "rgba(255,255,255,0.08)");
    if (pct > 0) drawRoundedRect(ctx, br.left, br.top, (br.width * pct) / 100, 22, 11, barColor);

    drawMeasuredTextNode(ctx, { measured: statusMeasured, edits, editId: "status", offsetX: 0, offsetY: 0, font: statusFont, lineHeight: 1.15, fill: done ? theme.success : theme.muted, align: "left" });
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
  ctx, props, theme, width, edits, progress,
}: YogaCanvasRenderContext): number {
  const monoFamily = resolveFontFamily(theme.fontMono, true);
  const title = asString(props.title).trim();
  const language = asString(props.language).trim();
  const hasHeader = Boolean(title || language);
  const cardW = Math.max(300, width);
  const padX = 30;
  const codeFont: CanvasFontSpec = { family: monoFamily, size: 26, weight: 600 };

  const visibleLines = asArray(props.lines)
    .map((raw, idx) => {
      const rec = asRecord(raw);
      return { editId: `line-${idx}`, text: asString(rec.text), kind: asString(rec.kind) || "plain" };
    })
    .filter((entry) => !isHidden(edits, entry.editId));

  return withYogaTree((root) => {
    root.setWidth(cardW);
    root.setFlexDirection(FlexDirection.Column);
    root.setPadding(Edge.Horizontal, padX);
    root.setPadding(Edge.Vertical, 24);
    root.setGap(Gutter.Row, 8);

    const headerNode = hasHeader ? Yoga.Node.create() : null;
    if (headerNode) { headerNode.setHeight(40); headerNode.setMargin(Edge.Bottom, 8); root.insertChild(headerNode, 0); }

    const lineNodes = visibleLines.map((entry) => {
      const n = Yoga.Node.create();
      n.setHeight(50);
      root.insertChild(n, root.getChildCount());
      return { ...entry, node: n };
    });

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawRoundedRect(ctx, 0, 0, cardW, totalH, theme.radiusPx, theme.cardBg, theme.cardBorder, 2);

    if (headerNode) {
      ["#FF5F56", "#FFBD2E", "#27C93F"].forEach((c, idx) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(padX + 6 + idx * 20, 38, 6, 0, Math.PI * 2);
        ctx.fill();
      });
      if (title && !isHidden(edits, "title")) {
        withEditTransform(ctx, edits, "title", padX + 120, 38, () => {
          drawTextLine(ctx, title, padX + 64, 45, { family: monoFamily, size: 22, weight: 700 }, theme.fg, "left");
        });
      }
      if (language && !isHidden(edits, "language")) {
        withEditTransform(ctx, edits, "language", cardW - padX - 24, 38, () => {
          drawTextLine(ctx, language.toUpperCase(), cardW - padX, 44, { family: monoFamily, size: 18, weight: 800 }, theme.accent, "right");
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
        if (colors.bg !== "transparent") drawRoundedRect(ctx, lr.left, lr.top, lr.width, lr.height, 10, colors.bg);
        drawTextLine(ctx, entry.text, lr.left + 14, lr.top + 35, codeFont, colors.fg, "left");
        ctx.restore();
      });
    });
    return totalH;
  });
}
