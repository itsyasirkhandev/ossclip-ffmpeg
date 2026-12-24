import type { SceneComponentId, SceneCue, Theme } from "@clipyk/core/browser";
import { fitScale, flowMetrics, graphicSlotFor } from "@clipyk/scenes/geometry";
import {
  renderBulletList,
  renderRuleCard,
  renderStatCard,
  renderStrikethroughReveal,
  renderTitleCard,
} from "./ffmpeg-scene-cards-svg";
import {
  renderCodeCard,
  renderKeyShortcut,
  renderAnnotationSpotlight,
  renderMetricChart,
  renderSplitCompare,
} from "./ffmpeg-scene-overlays-extra-svg";
import {
  renderTechBadge,
  renderUploadProgress,
  renderValidationChecklist,
} from "./ffmpeg-scene-overlays-svg";
import {
  asArray,
  asBoolean,
  asRecord,
  asString,
  CHAR_W_BOLD,
  CHAR_W_MONO,
  CHAR_W_UPPER,
  compensateEdits,
  computeChatGeometry,
  type ElementEdits,
  escapeXml,
  estimateTextWidth,
  fmt,
  isHidden,
  type RenderContext,
  type RenderedBlock,
  renderMultilineText,
  roundedRectPath,
  wrapText,
  wrapWithEdit,
} from "./ffmpeg-scene-svg-utils";

const FLOW_CHAR_W = 0.74;
const FLOW_TRACKING_EM = 0.04;
const OVER_VIDEO_LAYOUTS = new Set<SceneCue["layout"]>(["lower-third", "full-bleed"]);
const TRAFFIC_LIGHTS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;
const SKELETON_WIDTHS = [0.9, 0.75, 0.85, 0.6, 0.8, 0.5] as const;

interface FlowNode {
  text: string;
  index: number;
  editId: string;
}

interface FlowMetricsSpec {
  allCount: number;
  emphasizeLast: boolean;
  fontSize: number;
  padX: number;
  chipH: number;
  arrowSize: number;
  width: number;
}

function renderFlowChip(opts: {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  emphasized: boolean;
  fontSize: number;
  theme: Theme;
}): string {
  const { x, y, w, h, text, emphasized, fontSize, theme } = opts;
  const palette = emphasized
    ? { bg: "#141B24", fg: theme.accent, border: theme.accent }
    : { bg: theme.cardBg, fg: theme.fg, border: theme.cardBorder };
  const rx = theme.radiusPx / 2;
  const baselineY = y + h / 2 + fontSize * 0.35;
  return [
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${escapeXml(palette.bg)}" stroke="${escapeXml(palette.border)}" stroke-width="2"/>`,
    `<text x="${fmt(x + w / 2)}" y="${fmt(baselineY)}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${fmt(fontSize)}" font-weight="900" fill="${escapeXml(palette.fg)}" text-anchor="middle" letter-spacing="${fmt(fontSize * FLOW_TRACKING_EM)}px">${escapeXml(text)}</text>`,
  ].join("");
}

function renderFlowRow(
  visibleNodes: readonly FlowNode[],
  spec: FlowMetricsSpec,
  theme: Theme,
  edits: ElementEdits,
): RenderedBlock {
  const arrowSlotW = spec.fontSize * 1.8;
  const chipWidths = visibleNodes.map(
    (n) => estimateTextWidth(n.text, spec.fontSize, FLOW_CHAR_W, FLOW_TRACKING_EM) + spec.padX * 2,
  );
  const totalW =
    chipWidths.reduce((sum, w) => sum + w, 0) + arrowSlotW * Math.max(0, visibleNodes.length - 1);
  const budgetW = Math.max(1, spec.width - 20);
  const fitK = totalW > budgetW ? budgetW / totalW : 1;
  let curX = (spec.width - totalW * fitK) / 2;
  const parts: string[] = [];

  for (let i = 0; i < visibleNodes.length; i++) {
    const node = visibleNodes[i]!;
    if (i > 0) {
      const aw = arrowSlotW * fitK;
      parts.push(
        `<text x="${fmt(curX + aw / 2)}" y="${fmt(spec.chipH / 2 + spec.arrowSize * 0.35)}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${fmt(spec.arrowSize * fitK)}" font-weight="700" fill="${escapeXml(theme.muted)}" text-anchor="middle">→</text>`,
      );
      curX += aw;
    }
    const cw = chipWidths[i]! * fitK;
    const chipSvg = renderFlowChip({
      x: curX,
      y: 0,
      w: cw,
      h: spec.chipH,
      text: node.text,
      emphasized: spec.emphasizeLast && node.index === spec.allCount - 1,
      fontSize: spec.fontSize * fitK,
      theme,
    });
    parts.push(wrapWithEdit(chipSvg, edits, node.editId, curX + cw / 2, spec.chipH / 2));
    curX += cw;
  }
  return { body: parts.join(""), height: spec.chipH + 4 };
}

function renderFlowColumn(
  visibleNodes: readonly FlowNode[],
  spec: FlowMetricsSpec,
  theme: Theme,
  edits: ElementEdits,
): RenderedBlock {
  const gap = spec.fontSize * 0.45;
  const cx = spec.width / 2;
  const maxChipW = Math.max(1, spec.width - 20);
  const parts: string[] = [];
  let y = 0;

  for (let i = 0; i < visibleNodes.length; i++) {
    const node = visibleNodes[i]!;
    if (i > 0) {
      y += gap;
      parts.push(
        `<text x="${fmt(cx)}" y="${fmt(y + spec.arrowSize * 0.85)}" font-family="${escapeXml(theme.fontDisplay)}" font-size="${fmt(spec.arrowSize)}" font-weight="700" fill="${escapeXml(theme.muted)}" text-anchor="middle">↓</text>`,
      );
      y += spec.arrowSize + gap;
    }
    const cw = Math.min(
      maxChipW,
      estimateTextWidth(node.text, spec.fontSize, FLOW_CHAR_W, FLOW_TRACKING_EM) + spec.padX * 2,
    );
    const chipSvg = renderFlowChip({
      x: cx - cw / 2,
      y,
      w: cw,
      h: spec.chipH,
      text: node.text,
      emphasized: spec.emphasizeLast && node.index === spec.allCount - 1,
      fontSize: spec.fontSize,
      theme,
    });
    parts.push(wrapWithEdit(chipSvg, edits, node.editId, cx, y + spec.chipH / 2));
    y += spec.chipH;
  }
  return { body: parts.join(""), height: y };
}

function renderFlowDiagram({ props, theme, width, height, edits }: RenderContext): RenderedBlock {
  const allNodes = asArray(props.nodes).map(asString);
  const emphasizeLast = asBoolean(props.emphasizeLast, true);
  const { mode, fontSize } = flowMetrics(allNodes, width, height);
  const visibleNodes = allNodes
    .map((text, index) => ({ text: text.toUpperCase(), index, editId: `node-${index}` }))
    .filter((node) => !isHidden(edits, node.editId));

  if (visibleNodes.length === 0) return { body: "", height: 0 };
  const spec: FlowMetricsSpec = {
    allCount: allNodes.length,
    emphasizeLast,
    fontSize,
    padX: fontSize * 0.8,
    chipH: fontSize + fontSize * 0.55 * 2,
    arrowSize: fontSize * 1.15,
    width,
  };
  return mode === "row"
    ? renderFlowRow(visibleNodes, spec, theme, edits)
    : renderFlowColumn(visibleNodes, spec, theme, edits);
}

function renderTerminalWindow(
  win: { title: string; lines: readonly string[] },
  editId: string,
  y: number,
  winX: number,
  winW: number,
  bodyMaxW: number,
  theme: Theme,
  edits: ElementEdits,
): { svg: string; height: number } {
  const headerH = 56.8;
  const lineFont = 27;
  const lineH = lineFont * 1.2;
  const lineGap = 8;
  const rx = theme.radiusPx / 2;

  const wrappedLines = win.lines.flatMap((line) =>
    line.length === 0 ? [""] : wrapText(line, bodyMaxW, lineFont, CHAR_W_MONO),
  );
  const bodyLinesCount = Math.max(1, wrappedLines.length);
  const winH =
    headerH + 2 + 36 + bodyLinesCount * lineH + lineGap * Math.max(0, bodyLinesCount - 1);

  const dotsSvg = TRAFFIC_LIGHTS.map(
    (color, idx) =>
      `<circle cx="${fmt(winX + 28 + idx * 26)}" cy="${fmt(y + headerH / 2)}" r="8" fill="${color}"/>`,
  ).join("");
  const titleSvg = win.title
    ? `<text x="${fmt(winX + 108)}" y="${fmt(y + headerH / 2 + 24 * 0.35)}" font-family="${escapeXml(theme.fontMono)}" font-size="24" fill="${escapeXml(theme.muted)}">${escapeXml(win.title)}</text>`
    : "";
  const linesSvg = wrappedLines
    .map((line, idx) => {
      const ly = y + headerH + 2 + 18 + idx * (lineH + lineGap) + lineFont * 0.8;
      return `<text x="${fmt(winX + 22)}" y="${fmt(ly)}" font-family="${escapeXml(theme.fontMono)}" font-size="${lineFont}" fill="${escapeXml(theme.fg)}" xml:space="preserve">${escapeXml(line)}</text>`;
    })
    .join("");

  const winSvg = [
    `<rect x="${fmt(winX)}" y="${fmt(y)}" width="${fmt(winW)}" height="${fmt(winH)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    dotsSvg,
    titleSvg,
    `<line x1="${fmt(winX)}" y1="${fmt(y + headerH + 1)}" x2="${fmt(winX + winW)}" y2="${fmt(y + headerH + 1)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
    linesSvg,
  ].join("");

  return { svg: wrapWithEdit(winSvg, edits, editId, winX + winW / 2, y + winH / 2), height: winH };
}

function renderTerminalFanOut(
  fanOut: string,
  y: number,
  winW: number,
  width: number,
  theme: Theme,
  edits: ElementEdits,
): { svg: string; height: number } {
  const fanLines = wrapText(`⌄ ${fanOut.toUpperCase()}`, winW, 40, CHAR_W_UPPER, 0.2);
  const fanH = fanLines.length * 40 * 1.2;
  const fanSvg = renderMultilineText({
    lines: fanLines,
    x: width / 2,
    y,
    fontSize: 40,
    lineHeight: 1.2,
    fontFamily: theme.fontDisplay,
    fontWeight: 900,
    fill: theme.fg,
    anchor: "middle",
    letterSpacingEm: 0.2,
  });
  return { svg: wrapWithEdit(fanSvg, edits, "fanOut", width / 2, y + fanH / 2), height: fanH };
}

function renderTerminalMock({ props, theme, width, edits }: RenderContext): RenderedBlock {
  const winX = 30;
  const winW = Math.max(1, width - 60);
  const bodyMaxW = Math.max(1, winW - 44);
  const gap = 22;
  const rawWindows = asArray(props.windows).map((item) => {
    const rec = asRecord(item);
    return { title: asString(rec.title), lines: asArray(rec.lines).map(asString) };
  });

  const parts: string[] = [];
  let y = 0;
  let renderedCount = 0;

  for (let i = 0; i < rawWindows.length; i++) {
    const editId = `window-${i}`;
    if (isHidden(edits, editId)) continue;
    if (renderedCount > 0) y += gap;
    renderedCount++;
    const rendered = renderTerminalWindow(
      rawWindows[i]!,
      editId,
      y,
      winX,
      winW,
      bodyMaxW,
      theme,
      edits,
    );
    parts.push(rendered.svg);
    y += rendered.height;
  }

  const fanOut = asString(props.fanOut).trim();
  if (fanOut && !isHidden(edits, "fanOut")) {
    if (renderedCount > 0) y += gap;
    const fan = renderTerminalFanOut(fanOut, y, winW, width, theme, edits);
    parts.push(fan.svg);
    y += fan.height;
  }

  return { body: parts.join(""), height: y };
}

interface ChatLayout {
  padSide: number;
  innerW: number;
  maxBubbleW: number;
  padX: number;
  padY: number;
  maxTextW: number;
  fontSize: number;
}

function renderChatBubble(
  bubble: { from: string; text: string },
  editId: string,
  y: number,
  layout: ChatLayout,
  theme: Theme,
  edits: ElementEdits,
): { svg: string; height: number } {
  const mine = bubble.from === "user";
  const lines = wrapText(bubble.text, layout.maxTextW, layout.fontSize, CHAR_W_BOLD);
  const widest = lines.reduce(
    (max, line) => Math.max(max, estimateTextWidth(line, layout.fontSize, CHAR_W_BOLD)),
    0,
  );
  const bubbleW = Math.min(
    layout.maxBubbleW,
    Math.max(layout.fontSize * 1.5, widest + layout.padX * 2),
  );
  const bubbleH = lines.length * layout.fontSize * 1.2 + layout.padY * 2;
  const style = mine
    ? {
        fill: "#141D26",
        textFill: theme.fg,
        stroke: theme.accent,
        br: 8,
        bl: 28,
        bx: layout.padSide + layout.innerW - bubbleW,
      }
    : {
        fill: theme.cardBg,
        textFill: theme.fg,
        stroke: theme.cardBorder,
        br: 28,
        bl: 8,
        bx: layout.padSide,
      };

  const pathD = roundedRectPath(style.bx, y, bubbleW, bubbleH, 28, 28, style.br, style.bl);
  const bubbleSvg = [
    `<path d="${pathD}" fill="${escapeXml(style.fill)}" stroke="${escapeXml(style.stroke)}" stroke-width="2"/>`,
    renderMultilineText({
      lines,
      x: style.bx + layout.padX,
      y: y + layout.padY,
      fontSize: layout.fontSize,
      lineHeight: 1.2,
      fontFamily: theme.fontDisplay,
      fontWeight: 700,
      fill: style.textFill,
      anchor: "start",
    }),
  ].join("");
  return {
    svg: wrapWithEdit(bubbleSvg, edits, editId, style.bx + bubbleW / 2, y + bubbleH / 2),
    height: bubbleH,
  };
}

function renderChatMock({ props, theme, width, height, edits }: RenderContext): RenderedBlock {
  const { bubbles, ...layout } = computeChatGeometry(props, width, height);
  const gap = layout.fontSize * 0.5;
  const parts: string[] = [];
  let y = 0;
  let renderedCount = 0;

  for (let i = 0; i < bubbles.length; i++) {
    const editId = `message-${i}`;
    if (isHidden(edits, editId)) continue;
    if (renderedCount > 0) y += gap;
    renderedCount++;
    const rendered = renderChatBubble(bubbles[i]!, editId, y, layout, theme, edits);
    parts.push(rendered.svg);
    y += rendered.height;
  }

  return { body: parts.join(""), height: y };
}

function renderScreenshotImageContent(
  frameX: number,
  frameW: number,
  frameH: number,
  rx: number,
  theme: Theme,
  screenshotDataUri: string,
): string {
  return [
    `<defs><clipPath id="screenshot-frame-clip"><rect x="${fmt(frameX)}" y="0" width="${fmt(frameW)}" height="${fmt(frameH)}" rx="${fmt(rx)}" ry="${fmt(rx)}"/></clipPath></defs>`,
    `<rect x="${fmt(frameX)}" y="0" width="${fmt(frameW)}" height="${fmt(frameH)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${escapeXml(theme.cardBg)}"/>`,
    `<image href="${escapeXml(screenshotDataUri)}" x="${fmt(frameX)}" y="0" width="${fmt(frameW)}" height="${fmt(frameH)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#screenshot-frame-clip)"/>`,
    `<rect x="${fmt(frameX)}" y="0" width="${fmt(frameW)}" height="${fmt(frameH)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="none" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>`,
  ].join("");
}

function renderScreenshotSkeletonContent(
  frameX: number,
  frameW: number,
  frameH: number,
  rx: number,
  theme: Theme,
): string {
  const barAreaW = Math.max(1, frameW - 60);
  const bars = SKELETON_WIDTHS.map((ratio, i) => {
    const barW = barAreaW * ratio;
    const barY = 30 + i * (22 + 14);
    const barFill = i % 3 === 0 ? theme.cardBorder : "#22222B";
    return `<rect x="${fmt(frameX + 30)}" y="${fmt(barY)}" width="${fmt(barW)}" height="22" rx="6" ry="6" fill="${escapeXml(barFill)}"/>`;
  }).join("");
  return `<rect x="${fmt(frameX)}" y="0" width="${fmt(frameW)}" height="${fmt(frameH)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.cardBorder)}" stroke-width="2"/>${bars}`;
}

function renderScreenshotLabelBadge(
  label: string,
  frameX: number,
  frameW: number,
  frameH: number,
  width: number,
  theme: Theme,
  edits: ElementEdits,
): { svg: string; bottomY: number } {
  if (!label || isHidden(edits, "label")) return { svg: "", bottomY: frameH };
  const labelText = label.toUpperCase();
  const labelFont = 28;
  const textW = estimateTextWidth(labelText, labelFont, CHAR_W_MONO, 0.08);
  const badgeW = Math.min(width - 16, textW + 44);
  const badgeH = labelFont * 1.2 + 24;
  const badgeX = Math.min(width - badgeW, frameX + frameW + 8 - badgeW);
  const badgeY = frameH + 20 - badgeH;
  const badgeSvg = [
    `<rect x="${fmt(badgeX)}" y="${fmt(badgeY)}" width="${fmt(badgeW)}" height="${fmt(badgeH)}" rx="10" ry="10" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(theme.accent)}" stroke-width="2"/>`,
    renderMultilineText({
      lines: [labelText],
      x: badgeX + badgeW / 2,
      y: badgeY + 12,
      fontSize: labelFont,
      lineHeight: 1.2,
      fontFamily: theme.fontMono,
      fontWeight: 800,
      fill: theme.accent,
      anchor: "middle",
      letterSpacingEm: 0.08,
    }),
  ].join("");
  return {
    svg: wrapWithEdit(badgeSvg, edits, "label", badgeX + badgeW / 2, badgeY + badgeH / 2),
    bottomY: badgeY + badgeH,
  };
}

function renderScreenshotFrame({
  props,
  theme,
  width,
  edits,
  screenshotDataUri,
}: RenderContext): RenderedBlock {
  const frameW = Math.max(1, width * 0.94);
  const frameX = (width - frameW) / 2;
  const frameH = screenshotDataUri ? Math.max(1, Math.round((frameW * 9) / 16)) : 420;
  const rx = theme.radiusPx / 2;
  const parts: string[] = [];

  if (!isHidden(edits, "src")) {
    const content = screenshotDataUri
      ? renderScreenshotImageContent(frameX, frameW, frameH, rx, theme, screenshotDataUri)
      : renderScreenshotSkeletonContent(frameX, frameW, frameH, rx, theme);
    parts.push(wrapWithEdit(content, edits, "src", frameX + frameW / 2, frameH / 2));
  }

  const badge = renderScreenshotLabelBadge(
    asString(props.label).trim(),
    frameX,
    frameW,
    frameH,
    width,
    theme,
    edits,
  );
  parts.push(badge.svg);
  return { body: parts.join(""), height: Math.max(frameH, badge.bottomY) };
}

type ComponentRenderer = (ctx: RenderContext) => RenderedBlock;

const COMPONENT_RENDERERS: Readonly<Record<SceneComponentId, ComponentRenderer>> = {
  TitleCard: renderTitleCard,
  StatCard: renderStatCard,
  RuleCard: renderRuleCard,
  StrikethroughReveal: renderStrikethroughReveal,
  FlowDiagram: renderFlowDiagram,
  TerminalMock: renderTerminalMock,
  ChatMock: renderChatMock,
  ScreenshotFrame: renderScreenshotFrame,
  BulletList: renderBulletList,
  IsometricDiagram: ({ height }) => ({ body: "", height }),
  TechBadge: renderTechBadge,
  ValidationChecklist: renderValidationChecklist,
  UploadProgress: renderUploadProgress,
  CodeCard: renderCodeCard,
  KeyShortcut: renderKeyShortcut,
  SplitCompare: renderSplitCompare,
  AnnotationSpotlight: renderAnnotationSpotlight,
  MetricChart: renderMetricChart,
  SocialPostCard: ({ height }) => ({ body: "", height }),
  BrowserDocCard: ({ height }) => ({ body: "", height }),
  RadialGauge: ({ height }) => ({ body: "", height }),
  LinkedVideoCard: ({ height }) => ({ body: "", height }),
  IdeWalkthrough: ({ height }) => ({ body: "", height }),
  FeatureMatrix: ({ height }) => ({ body: "", height }),
  KineticHeadline: ({ height }) => ({ body: "", height }),
  PodiumCompare: ({ height }) => ({ body: "", height }),
};

export function renderSceneGraphicSvg(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  screenshotDataUri?: string,
): string | null {
  if (cue.kind === "plain" || !cue.component || !cue.props) return null;

  const slot = graphicSlotFor(cue, frame);
  const slotW = Math.max(1, Math.round(slot.w * frame.width));
  const slotH = Math.max(1, Math.round(slot.h * frame.height));
  const pad = OVER_VIDEO_LAYOUTS.has(cue.layout) ? Math.min(24, Math.round(slotH * 0.12)) : 0;
  const contentW = Math.max(1, slotW - pad * 2);
  const contentH = Math.max(1, slotH - pad * 2);
  const scale = fitScale(cue.component, cue.props, { widthPx: contentW, heightPx: contentH });
  const layoutW = contentW / scale;
  const layoutH = contentH / scale;
  const edits = compensateEdits(cue.elements, scale);

  const renderer = COMPONENT_RENDERERS[cue.component];
  const rendered = renderer({
    props: cue.props,
    theme,
    width: layoutW,
    height: layoutH,
    edits,
    screenshotDataUri,
  });
  // Clamp scale when wrapped SVG content exceeds the slot height so the SVG
  // viewBox never clips top/bottom text (e.g. TitleCard eyebrow on landscape).
  const effectiveScale =
    rendered.height > 0 && rendered.height * scale > contentH
      ? (contentH * 0.96) / rendered.height
      : scale;
  const groupTransform = `translate(${fmt(slotW / 2)} ${fmt(slotH / 2)}) scale(${fmt(effectiveScale)}) translate(${fmt(-layoutW / 2)} ${fmt(-rendered.height / 2)})`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${slotW}" height="${slotH}" viewBox="0 0 ${slotW} ${slotH}">`,
    `<g transform="${groupTransform}">${rendered.body}</g>`,
    `</svg>`,
  ].join("");
}
