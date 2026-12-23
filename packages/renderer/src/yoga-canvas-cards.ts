import type { Image, SKRSContext2D } from "@napi-rs/canvas";
import type { Theme } from "@clipyk/core/browser";
import { bulletMetrics, revealMetrics, revealRows } from "@clipyk/scenes/geometry";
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
  appendMeasuredText,
  type CanvasFontSpec,
  clamp01,
  type ComputedRect,
  createSpaceBetweenRow,
  Direction,
  drawFramedTextBox,
  drawHorizontalDivider,
  drawMeasuredTextGroup,
  drawMeasuredTextNode,
  drawMultilineTextCanvas,
  drawRoundedRect,
  drawTextLine,
  easeOutCubic,
  Edge,
  fitFontSizeToWidth,
  getYogaRect,
  measureLineWidth,
  type MeasuredYogaText,
  appendFixedRowNode,
  configureColumnCard,
  resolveCanvasFonts,
  staggerAlpha,
  withCenteredColumnYoga,
  withEditTransform,
  withPopTransform,
  withRiseTransform,
  withStaggeredEdit,
  type YogaNode,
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

interface TitleSpec {
  readonly id: string;
  readonly text: string;
  readonly font: CanvasFontSpec;
  readonly lineHeight: number;
  readonly fill: string;
}

function makeTitleSpec(
  id: string,
  text: string,
  font: CanvasFontSpec,
  lineHeight: number,
  fill: string,
  edits: ElementEdits,
): TitleSpec | null {
  if (!text || isHidden(edits, id)) return null;
  return { id, text, font, lineHeight, fill };
}

function fitLongestWordSize(
  ctx: SKRSContext2D,
  text: string,
  baseFont: CanvasFontSpec,
  maxWidth: number,
  minSize: number,
): number {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return baseFont.size;
  let size = baseFont.size;
  for (const word of words) {
    size = Math.min(size, fitFontSizeToWidth(ctx, word, maxWidth, size, minSize, baseFont));
  }
  return size;
}

function buildTitleSpecs(
  ctx: SKRSContext2D,
  props: Readonly<Record<string, unknown>>,
  theme: Theme,
  edits: ElementEdits,
  displayFamily: string,
  innerW: number,
): TitleSpec[] {
  const textOf = (key: string): string => asString(props[key]).trim();
  const emphasis = textOf("emphasis");
  const title = textOf("title");
  const hideTitle = Boolean(emphasis) && emphasis.toLowerCase().includes(title.toLowerCase());
  const emphasisBase: CanvasFontSpec = { family: displayFamily, size: 210, weight: 900 };
  const emphasisSize = emphasis ? fitLongestWordSize(ctx, emphasis, emphasisBase, innerW, 64) : 210;
  const titleText = hideTitle ? "" : title.toUpperCase();
  const titleBase: CanvasFontSpec = {
    family: displayFamily,
    size: emphasis ? 64 : 96,
    weight: 900,
    letterSpacingEm: 0.02,
  };
  const titleSize = titleText
    ? fitLongestWordSize(ctx, titleText, titleBase, innerW, 36)
    : titleBase.size;
  const raw: readonly (TitleSpec | null)[] = [
    makeTitleSpec(
      "eyebrow",
      textOf("eyebrow").toUpperCase(),
      { family: displayFamily, size: 34, weight: 700, letterSpacingEm: 0.35 },
      1.2,
      theme.muted,
      edits,
    ),
    makeTitleSpec(
      "emphasis",
      emphasis,
      { ...emphasisBase, size: emphasisSize },
      0.95,
      theme.fg,
      edits,
    ),
    makeTitleSpec("title", titleText, { ...titleBase, size: titleSize }, 1.05, theme.fg, edits),
    makeTitleSpec(
      "sub",
      textOf("sub"),
      { family: displayFamily, size: 40, weight: 600 },
      1.2,
      theme.muted,
      edits,
    ),
  ];
  return raw.filter((item): item is TitleSpec => item !== null);
}

export function drawTitleCard({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily } = resolveCanvasFonts(theme);
  const innerW = Math.max(1, width - 80);
  const specs = buildTitleSpecs(ctx, props, theme, edits, displayFamily, innerW);
  if (specs.length === 0) return 0;
  return withCenteredColumnYoga(width, 28, (root) => {
    root.setPadding(Edge.Horizontal, 40);
    const items = specs.map((spec) => ({
      measured: appendMeasuredText(root, ctx, spec.text, spec.font, spec.lineHeight, innerW),
      editId: spec.id,
      font: spec.font,
      lineHeight: spec.lineHeight,
      fill: spec.fill,
      align: "center" as const,
    }));
    root.calculateLayout(width, undefined, Direction.LTR);
    items.forEach((item, idx) => {
      const alpha = staggerAlpha(progress, idx, items.length);
      withRiseTransform(ctx, alpha, idx === 0 ? 24 : 36, () => {
        drawMeasuredTextNode(ctx, { ...item, edits, offsetX: 0, offsetY: 0 });
      });
    });
  });
}

function drawStatCaptionPill(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  capPillNode: YogaNode | null,
  capMeasured: MeasuredYogaText | null,
  capFont: CanvasFontSpec,
  progress: number,
): void {
  if (!capPillNode || !capMeasured) return;
  const pr = getYogaRect(capPillNode);
  const tr = getYogaRect(capMeasured.node, pr.left, pr.top);
  withRiseTransform(ctx, progress, 24, () => {
    withEditTransform(ctx, edits, "caption", pr.left + pr.width / 2, pr.top + pr.height / 2, () => {
      drawFramedTextBox(
        ctx,
        pr,
        {
          radius: theme.radiusPx / 2,
          fill: theme.cardBg,
          stroke: theme.cardBorder,
          strokeWidth: 2,
        },
        {
          lines: capMeasured.getLines(),
          x: pr.left + pr.width / 2,
          y: tr.top,
          font: capFont,
          lineHeight: 1.2,
          fill: theme.fg,
          align: "center",
        },
      );
    });
  });
}

interface CardFramePaint {
  readonly root: YogaNode;
  readonly cardNode: YogaNode;
  readonly width: number;
  readonly radius: number;
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly items: Parameters<typeof drawMeasuredTextGroup>[4];
  readonly popProgress?: number;
}

function paintCardFrame(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  frame: CardFramePaint,
): ComputedRect {
  frame.root.calculateLayout(frame.width, undefined, Direction.LTR);
  const cr = getYogaRect(frame.cardNode);
  withPopTransform(
    ctx,
    cr.left + cr.width / 2,
    cr.top + cr.height / 2,
    frame.popProgress ?? 1,
    () => {
      drawRoundedRect(
        ctx,
        cr.left,
        cr.top,
        cr.width,
        cr.height,
        frame.radius,
        frame.fill,
        frame.stroke,
        frame.strokeWidth,
      );
      drawMeasuredTextGroup(ctx, edits, cr.left, cr.top, frame.items);
    },
  );
  return cr;
}

export function drawStatCard({
  ctx,
  props,
  theme,
  width,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily } = resolveCanvasFonts(theme);
  const stat = {
    cardW: Math.max(1, width - 60),
    inverted: asBoolean(props.inverted, false),
    label: asString(props.label).toUpperCase(),
    value: asString(props.value),
    caption: asString(props.caption).trim(),
  };
  const { cardW, inverted, label, value, caption } = stat;
  const innerW = Math.max(1, cardW - 104);

  const labelFont: CanvasFontSpec = {
    family: displayFamily,
    size: 42,
    weight: 800,
    letterSpacingEm: 0.06,
  };
  const valueFont: CanvasFontSpec = { family: displayFamily, size: 110, weight: 900 };
  const capFont: CanvasFontSpec = {
    family: displayFamily,
    size: 38,
    weight: 800,
    letterSpacingEm: 0.08,
  };
  const fill = inverted ? "#141B24" : theme.cardBg;
  const stroke = inverted ? theme.accent : theme.cardBorder;
  const valueFill = inverted ? theme.accent : theme.fg;

  return withCenteredColumnYoga(width, 30, (root) => {
    const cardNode = createSpaceBetweenRow(0);
    cardNode.setWidth(cardW);
    cardNode.setHeightAuto();
    cardNode.setPadding(Edge.Horizontal, 52);
    cardNode.setPadding(Edge.Vertical, 44);
    cardNode.setMinHeight(130);
    root.insertChild(cardNode, 0);

    const labelMeasured = appendMeasuredText(
      cardNode,
      ctx,
      label,
      labelFont,
      1.15,
      innerW * 0.55,
      !isHidden(edits, "label"),
    );
    const valueMeasured = appendMeasuredText(
      cardNode,
      ctx,
      value,
      valueFont,
      1.15,
      undefined,
      !isHidden(edits, "value"),
    );

    const showCaption = Boolean(caption) && !isHidden(edits, "caption");
    const capPillNode = showCaption ? Yoga.Node.create() : null;
    if (capPillNode) {
      capPillNode.setMaxWidth(cardW);
      capPillNode.setPadding(Edge.Horizontal, 30);
      capPillNode.setPadding(Edge.Vertical, 16);
      root.insertChild(capPillNode, root.getChildCount());
    }
    const capMeasured = capPillNode
      ? appendMeasuredText(
          capPillNode,
          ctx,
          caption.toUpperCase(),
          capFont,
          1.2,
          Math.max(1, cardW - 60),
        )
      : null;

    paintCardFrame(ctx, edits, {
      root,
      cardNode,
      width,
      radius: theme.radiusPx,
      fill,
      stroke,
      strokeWidth: 2,
      popProgress: staggerAlpha(progress, 0, 2),
      items: [
        {
          measured: labelMeasured,
          editId: "label",
          font: labelFont,
          lineHeight: 1.15,
          fill: theme.fg,
          align: "left",
        },
        {
          measured: valueMeasured,
          editId: "value",
          font: valueFont,
          lineHeight: 1.15,
          fill: valueFill,
          align: "right",
        },
      ],
    });
    drawStatCaptionPill(
      ctx,
      edits,
      theme,
      capPillNode,
      capMeasured,
      capFont,
      staggerAlpha(progress, 1, 2),
    );
  });
}

function drawStruckFooter(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  cr: ComputedRect,
  struckDivider: YogaNode | null,
  struckMeasured: MeasuredYogaText | null,
  struckFont: CanvasFontSpec,
  struckSize: number,
  innerW: number,
): void {
  if (!struckDivider || !struckMeasured) return;
  const dr = getYogaRect(struckDivider, cr.left, cr.top);
  drawHorizontalDivider(ctx, dr.left, dr.left + dr.width, dr.top, theme.cardBorder, 1);

  const r = getYogaRect(struckMeasured.node, cr.left, cr.top);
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
    lines.forEach((line, i) => {
      const lineW = Math.min(innerW, measureLineWidth(ctx, line, struckFont));
      drawRoundedRect(
        ctx,
        r.left,
        r.top + i * lineStep + lineStep / 2 - 2.5,
        lineW,
        5,
        2.5,
        theme.danger,
      );
    });
  });
}

export function drawRuleCard({ ctx, props, theme, width, edits }: YogaCanvasRenderContext): number {
  const { displayFamily, monoFamily } = resolveCanvasFonts(theme);
  const cardW = Math.max(1, width - 60);
  const innerW = Math.max(1, cardW - 88);

  const kickerStr = asString(props.kicker).toUpperCase();
  const textStr = asString(props.text).toUpperCase();
  const struckStr = asString(props.struck).trim().toUpperCase();

  const kickerFont: CanvasFontSpec = {
    family: monoFamily,
    size: fitFontSizeToWidth(ctx, kickerStr, innerW, 28, 16, {
      family: monoFamily,
      weight: 800,
      letterSpacingEm: 0.2,
    }),
    weight: 800,
    letterSpacingEm: 0.2,
  };
  const textFont: CanvasFontSpec = {
    family: displayFamily,
    size: fitFontSizeToWidth(ctx, textStr, innerW, 72, 34, { family: displayFamily, weight: 900 }),
    weight: 900,
  };
  const struckSize = fitFontSizeToWidth(ctx, struckStr, innerW, 34, 20, {
    family: displayFamily,
    weight: 800,
    letterSpacingEm: 0.04,
  });
  const struckFont: CanvasFontSpec = {
    family: displayFamily,
    size: struckSize,
    weight: 800,
    letterSpacingEm: 0.04,
  };

  return withCenteredColumnYoga(width, 0, (root) => {
    const cardNode = Yoga.Node.create();
    configureColumnCard(cardNode, cardW, 44, 36, 14);
    root.insertChild(cardNode, 0);

    const kickerMeasured = appendMeasuredText(
      cardNode,
      ctx,
      kickerStr,
      kickerFont,
      1.2,
      innerW,
      !isHidden(edits, "kicker"),
    );
    const textMeasured = appendMeasuredText(
      cardNode,
      ctx,
      textStr,
      textFont,
      1.05,
      innerW,
      !isHidden(edits, "text"),
    );

    const showStruck = Boolean(struckStr) && !isHidden(edits, "struck");
    const struckDivider = showStruck ? Yoga.Node.create() : null;
    if (struckDivider) {
      struckDivider.setHeight(1);
      struckDivider.setWidth(innerW);
      struckDivider.setMargin(Edge.Top, 6);
      cardNode.insertChild(struckDivider, cardNode.getChildCount());
    }
    const struckMeasured = showStruck
      ? appendMeasuredText(cardNode, ctx, struckStr, struckFont, 1.2, innerW)
      : null;

    const cr = paintCardFrame(ctx, edits, {
      root,
      cardNode,
      width,
      radius: theme.radiusPx,
      fill: theme.cardBg,
      stroke: theme.accent,
      strokeWidth: 2.5,
      items: [
        {
          measured: kickerMeasured,
          editId: "kicker",
          font: kickerFont,
          lineHeight: 1.2,
          fill: theme.accent,
          align: "left",
        },
        {
          measured: textMeasured,
          editId: "text",
          font: textFont,
          lineHeight: 1.05,
          fill: theme.fg,
          align: "left",
        },
      ],
    });
    drawStruckFooter(
      ctx,
      edits,
      theme,
      cr,
      struckDivider,
      struckMeasured,
      struckFont,
      struckSize,
      innerW,
    );
  });
}

type RevealMark = "none" | "cross" | "check";

interface RevealRowItem {
  readonly text: string;
  readonly struck: boolean;
  readonly mark: RevealMark;
  readonly editId: string;
}

function parseRevealLine(raw: unknown): {
  readonly text: string;
  readonly struck: boolean;
  readonly mark: RevealMark;
} {
  const rec = asRecord(raw);
  const rawMark = rec.mark;
  const mark: RevealMark = rawMark === "cross" || rawMark === "check" ? rawMark : "none";
  return { text: asString(rec.text), struck: asBoolean(rec.struck, false), mark };
}

function buildRevealRows(
  props: Readonly<Record<string, unknown>>,
  edits: ElementEdits,
  width: number,
  height: number,
): { readonly fontSize: number; readonly rows: readonly RevealRowItem[] } {
  const parsed = asArray(props.lines).map(parseRevealLine);
  const fontSize = revealMetrics(
    parsed.map((l) => (l.mark !== "none" ? `✗ ${l.text}` : l.text)),
    width,
    height,
  );
  const rows = parsed.flatMap((line, lineIndex) => {
    const editId = `line-${lineIndex}`;
    if (isHidden(edits, editId)) return [];
    return revealRows(line.text, fontSize, width).map((chunk, rowIdx) => ({
      text: chunk.toUpperCase(),
      struck: line.struck,
      mark: rowIdx === 0 ? line.mark : "none",
      editId,
    }));
  });
  return { fontSize, rows };
}

function drawRevealRow(
  ctx: SKRSContext2D,
  edits: ElementEdits,
  theme: Theme,
  width: number,
  rowH: number,
  fontSize: number,
  font: CanvasFontSpec,
  progress: number,
  row: RevealRowItem,
  rect: ComputedRect,
  alpha: number,
): void {
  const cx = width / 2;
  const cy = rect.top + rowH / 2;
  withStaggeredEdit(ctx, edits, row.editId, cx, cy, alpha, () => {
    const textFill = row.struck ? theme.muted : theme.fg;
    const baselineY = rect.top + fontSize * 0.8 + (rowH - fontSize) / 2;
    if (row.mark === "none") {
      drawTextLine(ctx, row.text, cx, baselineY, font, textFill, "center");
    } else {
      const prefix = row.mark === "cross" ? "✗ " : "✓ ";
      const prefixW = measureLineWidth(ctx, prefix, font);
      const startX = cx - (prefixW + measureLineWidth(ctx, row.text, font)) / 2;
      drawTextLine(
        ctx,
        prefix,
        startX,
        baselineY,
        font,
        row.mark === "cross" ? theme.danger : theme.success,
        "left",
      );
      drawTextLine(ctx, row.text, startX + prefixW, baselineY, font, textFill, "left");
    }
    if (row.struck) {
      const fullStr = row.mark === "none" ? row.text : `✗ ${row.text}`;
      const barW =
        Math.min(width, measureLineWidth(ctx, fullStr, font) * 1.04) *
        easeOutCubic(clamp01(progress * 1.25));
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((-2 * Math.PI) / 180);
      drawRoundedRect(
        ctx,
        -barW / 2,
        -(fontSize * 0.11) / 2,
        barW,
        fontSize * 0.11,
        fontSize * 0.055,
        theme.danger,
      );
      ctx.restore();
    }
  });
}

export function drawStrikethroughReveal({
  ctx,
  props,
  theme,
  width,
  height,
  edits,
  progress,
}: YogaCanvasRenderContext): number {
  const { displayFamily } = resolveCanvasFonts(theme);
  const { fontSize, rows } = buildRevealRows(props, edits, width, height);
  if (rows.length === 0) return 0;

  const font: CanvasFontSpec = { family: displayFamily, size: fontSize, weight: 900 };
  const rowH = fontSize * 1.08;

  return withCenteredColumnYoga(width, fontSize * 0.2, (root) => {
    const rowNodes = rows.map(() => appendFixedRowNode(root, width, rowH));
    root.calculateLayout(width, undefined, Direction.LTR);
    rows.forEach((row, idx) => {
      const node = rowNodes[idx];
      if (!node) return;
      const alpha = staggerAlpha(progress, idx, rows.length);
      drawRevealRow(
        ctx,
        edits,
        theme,
        width,
        rowH,
        fontSize,
        font,
        progress,
        row,
        getYogaRect(node),
        alpha,
      );
    });
  });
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
  const { displayFamily } = resolveCanvasFonts(theme);
  const title = asString(props.title).trim();
  const items = asArray(props.items).map(asString);
  const fontSize = bulletMetrics(items, width, height, Boolean(title), title);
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

  return withCenteredColumnYoga(width, fontSize * 0.45, (root) => {
    root.setAlignItems(Align.FlexStart);
    const titleMeasured = appendMeasuredText(
      root,
      ctx,
      title.toUpperCase(),
      titleFont,
      1.2,
      width,
      !isHidden(edits, "title"),
    );

    const itemNodes = items
      .map((item, i) => ({ text: item.toUpperCase(), editId: `item-${i}` }))
      .filter((entry) => !isHidden(edits, entry.editId))
      .map((entry) => ({ ...entry, node: appendFixedRowNode(root, width, rowH) }));

    root.calculateLayout(width, undefined, Direction.LTR);
    drawMeasuredTextNode(ctx, {
      measured: titleMeasured,
      edits,
      editId: "title",
      offsetX: 0,
      offsetY: 0,
      font: titleFont,
      lineHeight: 1.2,
      fill: theme.muted,
      align: "left",
    });

    itemNodes.forEach((entry, idx) => {
      const alpha = staggerAlpha(progress, idx, itemNodes.length);
      const r = getYogaRect(entry.node);
      const baselineY = r.top + fontSize * 0.8 + (rowH - fontSize) / 2;
      withStaggeredEdit(ctx, edits, entry.editId, width / 2, r.top + rowH / 2, alpha, () => {
        drawTextLine(ctx, "▸", 0, baselineY, bulletFont, theme.accent, "left");
        drawTextLine(ctx, entry.text, textX, baselineY, itemFont, theme.fg, "left");
      });
    });
  });
}
