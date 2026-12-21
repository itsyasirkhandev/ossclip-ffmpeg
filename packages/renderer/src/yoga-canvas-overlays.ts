import type { Image, SKRSContext2D } from "@napi-rs/canvas";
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
  drawHorizontalDivider,
  drawMeasuredTextGroup,
  drawMeasuredTextNode,
  drawPolygonPath,
  drawRoundedRect,
  drawTextLine,
  drawTrafficLights,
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
  withCenteredColumnYoga,
  withEditTransform,
  withPopTransform,
  withRiseTransform,
  withStaggeredEdit,
  withYogaTree,
  type YogaNode,
} from "./yoga-canvas-primitives";

const BADGE_TONE_COLOR: Readonly<Record<string, (theme: Theme) => string>> = {
  success: (theme) => theme.success,
  danger: (theme) => theme.danger,
  neutral: (theme) => theme.fg,
};

function badgeToneColor(tone: string, theme: Theme): string {
  return (BADGE_TONE_COLOR[tone] ?? ((t: Theme) => t.accent))(theme);
}

type IconPainter = (
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  x: number,
  y: number,
  color: string,
) => void;

const BADGE_ICON_PAINTERS: Readonly<Record<string, IconPainter>> = {
  nextjs: (ctx, cx, cy) => {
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
  },
  convex: (ctx, cx, _cy, _x, y, color) => {
    drawPolygonPath(
      ctx,
      [
        [cx, y],
        [cx + 16, y + 9],
        [cx + 16, y + 27],
        [cx, y + 36],
        [cx - 16, y + 27],
        [cx - 16, y + 9],
      ],
      undefined,
      color,
      2.4,
    );
    drawPolygonPath(
      ctx,
      [
        [cx, y + 8],
        [cx + 9, y + 13],
        [cx + 9, y + 23],
        [cx, y + 28],
        [cx - 9, y + 23],
        [cx - 9, y + 13],
      ],
      color,
    );
  },
  vercel: (ctx, cx, _cy, _x, y, color) => {
    drawPolygonPath(
      ctx,
      [
        [cx, y + 2],
        [cx + 17, y + 32],
        [cx - 17, y + 32],
      ],
      color,
    );
  },
  database: (ctx, cx, _cy, _x, y) => {
    ctx.beginPath();
    ctx.ellipse(cx, y + 7, 14, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 14, y + 7);
    ctx.lineTo(cx - 14, y + 27);
    ctx.ellipse(cx, y + 27, 14, 5, 0, Math.PI, 0, true);
    ctx.lineTo(cx + 14, y + 7);
    ctx.stroke();
  },
  server: (ctx, _cx, _cy, x, y, color) => {
    drawRoundedRect(ctx, x + 2, y + 3, 32, 12, 3, undefined, color, 2.4);
    drawRoundedRect(ctx, x + 2, y + 21, 32, 12, 3, undefined, color, 2.4);
  },
  cloud: (ctx, cx, _cy, _x, y) => {
    ctx.beginPath();
    ctx.arc(cx - 8, y + 20, 8, Math.PI * 0.5, Math.PI * 1.65);
    ctx.arc(cx + 2, y + 15, 9.5, Math.PI * 1.1, Math.PI * 1.92);
    ctx.arc(cx + 10, y + 21, 7, Math.PI * 1.5, Math.PI * 0.5);
    ctx.closePath();
    ctx.stroke();
  },
  code: (ctx, cx, _cy, _x, y) => {
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx + 6, y + 27);
    ctx.lineTo(cx + 14, y + 18);
    ctx.lineTo(cx + 6, y + 9);
    ctx.moveTo(cx - 6, y + 9);
    ctx.lineTo(cx - 14, y + 18);
    ctx.lineTo(cx - 6, y + 27);
    ctx.stroke();
  },
};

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
  const painter = BADGE_ICON_PAINTERS[icon];
  if (painter) {
    painter(ctx, cx, cy, x, y, color);
  } else {
    drawPolygonPath(
      ctx,
      [
        [cx, y + 2],
        [cx + 4, y + 12],
        [cx + 14, y + 16],
        [cx + 4, y + 20],
        [cx, y + 30],
        [cx - 4, y + 20],
        [cx - 14, y + 16],
        [cx - 4, y + 12],
      ],
      undefined,
      color,
      2.4,
    );
  }
  ctx.restore();
}

function drawBadgeIconBox(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  iconNode: YogaNode | null,
  pr: ComputedRect,
  icon: string,
  accent: string,
  image?: Image,
): void {
  if (!iconNode) return;
  const ir = getYogaRect(iconNode, pr.left, pr.top);
  withEditTransform(ctx, edits, "icon", ir.left + 35, ir.top + 35, () => {
    drawRoundedRect(ctx, ir.left, ir.top, 70, 70, 16, "rgba(255,255,255,0.06)");
    if (image) ctx.drawImage(image, ir.left + 12, ir.top + 12, 46, 46);
    else drawBadgeVectorIcon(ctx, icon, ir.left + 35, ir.top + 35, accent);
  });
}

export function drawTechBadge({
  ctx,
  props,
  theme,
  width,
  edits,
  image,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const icon = asString(props.icon) || "sparkles";
  const accent = badgeToneColor(asString(props.tone) || "accent", theme);
  const hasIcon = (Boolean(image) || icon !== "none") && !isHidden(edits, "icon");
  const title = asString(props.title).trim();
  const subtitle = asString(props.subtitle).trim();

  const titleFont: CanvasFontSpec = { family: displayFamily, size: 48, weight: 900 };
  const subFont: CanvasFontSpec = { family: monoFamily, size: 26, weight: 600 };
  const textMaxW = Math.max(80, width - (hasIcon ? 158 : 72));

  return withCenteredColumnYoga(width, 0, (root) => {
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
      pillNode.insertChild(iconNode, 0);
    }

    const textCol = createCenteredTextColumn(4);
    pillNode.insertChild(textCol, pillNode.getChildCount());
    const titleMeasured = appendMeasuredText(
      textCol,
      ctx,
      title,
      titleFont,
      1.05,
      textMaxW,
      !isHidden(edits, "title"),
    );
    const subMeasured = appendMeasuredText(
      textCol,
      ctx,
      subtitle,
      subFont,
      1.15,
      textMaxW,
      !isHidden(edits, "subtitle"),
    );

    root.calculateLayout(width, undefined, Direction.LTR);
    const pr = getYogaRect(pillNode);
    const cardAlpha = staggerAlpha(progress, 0, 2);
    const subAlpha = staggerAlpha(progress, 1, 2);
    withPopTransform(ctx, pr.left + pr.width / 2, pr.top + pr.height / 2, cardAlpha, () => {
      drawRoundedRect(
        ctx,
        pr.left,
        pr.top,
        pr.width,
        pr.height,
        theme.radiusPx,
        theme.cardBg,
        accent,
        2.5,
      );
      drawBadgeIconBox(ctx, edits, iconNode, pr, icon, accent, image);

      const tr = getYogaRect(textCol, pr.left, pr.top);
      drawMeasuredTextNode(ctx, {
        measured: titleMeasured,
        editId: "title",
        font: titleFont,
        lineHeight: 1.05,
        fill: theme.fg,
        align: "left",
        edits,
        offsetX: tr.left,
        offsetY: tr.top,
      });
      withRiseTransform(ctx, subAlpha, 16, () => {
        drawMeasuredTextNode(ctx, {
          measured: subMeasured,
          editId: "subtitle",
          font: subFont,
          lineHeight: 1.15,
          fill: theme.muted,
          align: "left",
          edits,
          offsetX: tr.left,
          offsetY: tr.top,
        });
      });
    });
  });
}

function drawChecklistStatusPill(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  pillNode: YogaNode | null,
  hr: ComputedRect,
  status: string,
  statusFont: CanvasFontSpec,
): void {
  if (!pillNode) return;
  const pr = getYogaRect(pillNode, hr.left, hr.top);
  withEditTransform(ctx, edits, "status", pr.left + pr.width / 2, pr.top + pr.height / 2, () => {
    drawRoundedRect(ctx, pr.left, pr.top, pr.width, pr.height, 18, theme.success);
    drawTextLine(ctx, status, pr.left + pr.width / 2, pr.top + 25, statusFont, theme.bg, "center");
  });
}

function checklistStateStyle(
  state: string,
  theme: Theme,
): { readonly color: string; readonly glyph: string; readonly textColor: string } {
  if (state === "cross") return { color: theme.danger, glyph: "✗", textColor: theme.muted };
  if (state === "pending") return { color: theme.muted, glyph: "○", textColor: theme.fg };
  return { color: theme.success, glyph: "✓", textColor: theme.fg };
}

function drawChecklistRow(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  displayFamily: string,
  rowRx: number,
  item: {
    readonly editId: string;
    readonly text: string;
    readonly state: string;
    readonly node: YogaNode;
  },
  alpha: number,
): void {
  const rr = getYogaRect(item.node);
  const style = checklistStateStyle(item.state, theme);
  const textSize = fitFontSizeToWidth(ctx, item.text, Math.max(80, rr.width - 92), 32, 18, {
    family: displayFamily,
    weight: 700,
  });
  withStaggeredEdit(
    ctx,
    edits,
    item.editId,
    rr.left + rr.width / 2,
    rr.top + rr.height / 2,
    alpha,
    () => {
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
      const cy = rr.top + rr.height / 2;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rr.left + 40, cy, 19, 0, Math.PI * 2);
      ctx.stroke();
      drawTextLine(
        ctx,
        style.glyph,
        rr.left + 40,
        cy + 8,
        { family: displayFamily, size: 22, weight: 900 },
        style.color,
        "center",
      );
      drawTextLine(
        ctx,
        item.text,
        rr.left + 76,
        cy + textSize * 0.36,
        { family: displayFamily, size: textSize, weight: 700 },
        style.textColor,
        "left",
      );
    },
  );
}

function readChecklistItems(props: Readonly<Record<string, unknown>>, edits: ElementEdits) {
  return asArray(props.items)
    .map((raw, idx) => {
      const rec = asRecord(raw);
      return {
        editId: `item-${idx}`,
        text: asString(rec.text).trim(),
        state: asString(rec.state) || "check",
      };
    })
    .filter((item) => !isHidden(edits, item.editId));
}

export function drawValidationChecklist({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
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
    size: fitFontSizeToWidth(ctx, titleUpper, titleMaxW, 34, 16, {
      family: displayFamily,
      weight: 900,
      letterSpacingEm: 0.04,
    }),
    weight: 900,
    letterSpacingEm: 0.04,
  };
  const visibleItems = readChecklistItems(props, edits);

  return withYogaTree((root) => {
    configureColumnCard(root, cardW, padX, 30, 12);

    const headerNode = createSpaceBetweenRow(52);
    headerNode.setMargin(Edge.Bottom, 6);
    root.insertChild(headerNode, 0);

    const titleMeasured = appendMeasuredText(
      headerNode,
      ctx,
      titleUpper,
      titleFont,
      1.15,
      titleMaxW,
      !isHidden(edits, "title"),
    );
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
      rowNode.setHeight(74);
      root.insertChild(rowNode, root.getChildCount());
      return { ...item, node: rowNode };
    });

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawCardFrame(ctx, cardW, totalH, theme);

    const hr = getYogaRect(headerNode);
    drawMeasuredTextNode(ctx, {
      measured: titleMeasured,
      edits,
      editId: "title",
      offsetX: hr.left,
      offsetY: hr.top,
      font: titleFont,
      lineHeight: 1.15,
      fill: theme.fg,
      align: "left",
    });
    drawChecklistStatusPill(ctx, edits, theme, pillNode, hr, status, statusFont);

    const dr = getYogaRect(dividerNode);
    drawHorizontalDivider(ctx, dr.left, dr.left + dr.width, dr.top, theme.cardBorder, 1);

    const rowRx = Math.max(10, theme.radiusPx / 2);
    rowNodes.forEach((item, idx) => {
      drawChecklistRow(
        ctx,
        edits,
        theme,
        displayFamily,
        rowRx,
        item,
        staggerAlpha(progress, idx, rowNodes.length),
      );
    });
    return totalH;
  });
}

function drawUploadBar(ctx: SKRSContext2D, barNode: YogaNode, pct: number, barColor: string): void {
  const br = getYogaRect(barNode);
  drawRoundedRect(ctx, br.left, br.top, br.width, 22, 11, "rgba(255,255,255,0.08)");
  if (pct > 0) drawRoundedRect(ctx, br.left, br.top, (br.width * pct) / 100, 22, 11, barColor);
}

function readUploadMeta(props: Readonly<Record<string, unknown>>, progress: number, theme: Theme) {
  const rawPct =
    typeof props.percent === "number" && Number.isFinite(props.percent) ? props.percent : 100;
  const pct = Math.round(
    Math.max(0, Math.min(100, Math.round(rawPct))) *
      (progress >= 0.999 ? 1 : easeOutCubic(progress)),
  );
  const done = pct >= 100;
  return {
    title: asString(props.title).trim(),
    subtitle: asString(props.subtitle).trim(),
    status: asString(props.status).trim(),
    pct,
    done,
    barColor: done ? theme.success : theme.accent,
  };
}

export function drawUploadProgress({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const { title, subtitle, status, pct, done, barColor } = readUploadMeta(props, progress, theme);
  const cardW = Math.max(260, width);
  const padX = 34;
  const titleFont: CanvasFontSpec = { family: displayFamily, size: 38, weight: 900 };
  const subFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 600 };
  const pctFont: CanvasFontSpec = { family: monoFamily, size: 44, weight: 900 };
  const statusFont: CanvasFontSpec = { family: monoFamily, size: 22, weight: 700 };

  return withYogaTree((root) => {
    configureColumnCard(root, cardW, padX, 28, 14);

    const topRow = Yoga.Node.create();
    topRow.setFlexDirection(FlexDirection.Row);
    topRow.setAlignItems(Align.FlexStart);
    topRow.setJustifyContent(Justify.SpaceBetween);
    root.insertChild(topRow, 0);

    const titleCol = createCenteredTextColumn(4);
    titleCol.setFlexShrink(1);
    topRow.insertChild(titleCol, 0);

    const maxTitleW = Math.max(80, cardW - padX * 2 - 120);
    const titleMeasured = appendMeasuredText(
      titleCol,
      ctx,
      title,
      titleFont,
      1.1,
      maxTitleW,
      !isHidden(edits, "title"),
    );
    const subMeasured = appendMeasuredText(
      titleCol,
      ctx,
      subtitle,
      subFont,
      1.15,
      maxTitleW,
      !isHidden(edits, "subtitle"),
    );
    const pctMeasured = appendMeasuredText(
      topRow,
      ctx,
      `${pct}%`,
      pctFont,
      1.05,
      undefined,
      !isHidden(edits, "percent"),
    );

    const barNode = Yoga.Node.create();
    barNode.setHeight(22);
    root.insertChild(barNode, 1);

    const statusMeasured = appendMeasuredText(
      root,
      ctx,
      status,
      statusFont,
      1.15,
      cardW - padX * 2,
      !isHidden(edits, "status"),
    );

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawCardFrame(ctx, cardW, totalH, theme, done ? theme.success : theme.cardBorder);

    const tr = getYogaRect(topRow);
    const cr = getYogaRect(titleCol, tr.left, tr.top);
    drawMeasuredTextGroup(ctx, edits, cr.left, cr.top, [
      {
        measured: titleMeasured,
        editId: "title",
        font: titleFont,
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
    drawMeasuredTextNode(ctx, {
      measured: pctMeasured,
      edits,
      editId: "percent",
      offsetX: tr.left,
      offsetY: tr.top,
      font: pctFont,
      lineHeight: 1.05,
      fill: barColor,
      align: "right",
    });
    drawUploadBar(ctx, barNode, pct, barColor);
    drawMeasuredTextNode(ctx, {
      measured: statusMeasured,
      edits,
      editId: "status",
      offsetX: 0,
      offsetY: 0,
      font: statusFont,
      lineHeight: 1.15,
      fill: done ? theme.success : theme.muted,
      align: "left",
    });
    return totalH;
  });
}

const CODE_LINE_COLORS: Readonly<
  Record<string, (theme: Theme) => { readonly bg: string; readonly fg: string }>
> = {
  added: (theme) => ({ bg: "rgba(95, 191, 119, 0.14)", fg: theme.success }),
  removed: (theme) => ({ bg: "rgba(255, 92, 92, 0.14)", fg: theme.danger }),
  highlight: (theme) => ({ bg: "rgba(255, 225, 77, 0.14)", fg: theme.accent }),
};

function codeLineColors(kind: string, theme: Theme): { readonly bg: string; readonly fg: string } {
  return (CODE_LINE_COLORS[kind] ?? ((t: Theme) => ({ bg: "transparent", fg: t.fg })))(theme);
}

export function drawCodeCard({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { monoFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title).trim();
  const language = asString(props.language).trim();
  const hasHeader = Boolean(title || language);
  const cardW = Math.max(300, width);
  const padX = 30;
  const codeFont: CanvasFontSpec = { family: monoFamily, size: 26, weight: 600 };

  const visibleLines = asArray(props.lines)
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
    configureColumnCard(root, cardW, padX, 24, 8);

    const headerNode = hasHeader ? Yoga.Node.create() : null;
    if (headerNode) {
      headerNode.setHeight(40);
      headerNode.setMargin(Edge.Bottom, 8);
      root.insertChild(headerNode, 0);
    }

    const lineNodes = visibleLines.map((entry) => {
      const n = Yoga.Node.create();
      n.setHeight(50);
      root.insertChild(n, root.getChildCount());
      return { ...entry, node: n };
    });

    root.calculateLayout(cardW, undefined, Direction.LTR);
    const totalH = root.getComputedHeight();
    drawCardFrame(ctx, cardW, totalH, theme);

    if (headerNode) {
      drawTrafficLights(ctx, padX + 6, 38, 20, 6, ["#FF5F56", "#FFBD2E", "#27C93F"]);
      if (title && !isHidden(edits, "title")) {
        withEditTransform(ctx, edits, "title", padX + 120, 38, () => {
          drawTextLine(
            ctx,
            title,
            padX + 64,
            45,
            { family: monoFamily, size: 22, weight: 700 },
            theme.fg,
            "left",
          );
        });
      }
      if (language && !isHidden(edits, "language")) {
        withEditTransform(ctx, edits, "language", cardW - padX - 24, 38, () => {
          drawTextLine(
            ctx,
            language.toUpperCase(),
            cardW - padX,
            44,
            { family: monoFamily, size: 18, weight: 800 },
            theme.accent,
            "right",
          );
        });
      }
      drawHorizontalDivider(ctx, padX, cardW - padX, 64, theme.cardBorder, 1);
    }

    lineNodes.forEach((entry, idx) => {
      const alpha = staggerAlpha(progress, idx, lineNodes.length);
      const lr = getYogaRect(entry.node);
      const colors = codeLineColors(entry.kind, theme);
      withStaggeredEdit(ctx, edits, entry.editId, cardW / 2, lr.top + lr.height / 2, alpha, () => {
        if (colors.bg !== "transparent")
          drawRoundedRect(ctx, lr.left, lr.top, lr.width, lr.height, 10, colors.bg);
        drawTextLine(ctx, entry.text, lr.left + 14, lr.top + 35, codeFont, colors.fg, "left");
      });
    });
    return totalH;
  });
}
