import type { SKRSContext2D } from "@napi-rs/canvas";
import Yoga from "yoga-layout";
import type {
  IsometricAccent,
  IsometricDiagram,
  IsometricHudChip,
  IsometricNode,
} from "../../core/src/isometric-diagram-schema";
import { FONT_SANS } from "./isometric-diagram-svg";
import {
  getAccentRgb,
  drawPhoneHandsetArc,
  drawStoryCaller,
  drawStoryDatabase,
  drawStoryDecisionModel,
  drawStoryPaperStack,
  drawStoryServerStack,
  mixRgb,
  rgbaRgb,
} from "./isometric-story-actors";
import { type ComputedRect, withYogaTree } from "./yoga-canvas-primitives";

/**
 * Exact closed-form layout equivalent of a horizontal Yoga row with
 * `paddingHorizontal: 12`, `alignItems: center`, a `14x14` icon, and a
 * `marginLeft: 8, flexGrow: 1, height: 18` label — zero per-frame Yoga allocations.
 */
function computeIconRowLayout(
  w: number,
  h: number,
): {
  readonly iconRect: ComputedRect;
  readonly labelRect: ComputedRect;
} {
  const iconLeft = 12;
  const iconSize = 14;
  const labelLeft = iconLeft + iconSize + 8;
  return {
    iconRect: {
      left: iconLeft,
      top: (h - iconSize) / 2,
      width: iconSize,
      height: iconSize,
    },
    labelRect: {
      left: labelLeft,
      top: (h - 18) / 2,
      width: Math.max(0, w - labelLeft - 12),
      height: 18,
    },
  };
}

interface ConfidenceCardLayout {
  readonly trL: ComputedRect;
  readonly pctL: ComputedRect;
  readonly pillL: ComputedRect;
  readonly lblL: ComputedRect;
  readonly trkL: ComputedRect;
}

const CONFIDENCE_LAYOUT_CACHE = new Map<string, ConfidenceCardLayout>();

function getConfidenceCardLayout(
  width: number,
  height: number,
  reached: number,
): ConfidenceCardLayout {
  const key = `${width}x${height}:${reached}`;
  const cached = CONFIDENCE_LAYOUT_CACHE.get(key);
  if (cached) return cached;

  const computed = withYogaTree((root) => {
    root.setWidth(width);
    root.setHeight(height);
    root.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
    root.setPadding(Yoga.EDGE_HORIZONTAL, 20);
    root.setPadding(Yoga.EDGE_VERTICAL, 16);

    const topRow = Yoga.Node.create();
    topRow.setWidthPercent(100);
    topRow.setHeight(54);
    topRow.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    topRow.setJustifyContent(Yoga.JUSTIFY_SPACE_BETWEEN);
    topRow.setAlignItems(Yoga.ALIGN_FLEX_START);
    root.insertChild(topRow, 0);

    const pctBox = Yoga.Node.create();
    pctBox.setWidth(130);
    pctBox.setHeight(52);
    topRow.insertChild(pctBox, 0);

    const pillBox = Yoga.Node.create();
    pillBox.setWidth(reached > 0.5 ? 114 : 106);
    pillBox.setHeight(32);
    topRow.insertChild(pillBox, 1);

    const spacer = Yoga.Node.create();
    spacer.setFlexGrow(1);
    root.insertChild(spacer, 1);

    const labelsRow = Yoga.Node.create();
    labelsRow.setWidthPercent(100);
    labelsRow.setHeight(22);
    labelsRow.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    labelsRow.setJustifyContent(Yoga.JUSTIFY_SPACE_BETWEEN);
    labelsRow.setAlignItems(Yoga.ALIGN_CENTER);
    root.insertChild(labelsRow, 2);

    const trackBox = Yoga.Node.create();
    trackBox.setWidthPercent(100);
    trackBox.setHeight(24);
    trackBox.setMargin(Yoga.EDGE_TOP, 8);
    root.insertChild(trackBox, 3);

    root.calculateLayout(width, height, Yoga.DIRECTION_LTR);

    return {
      trL: topRow.getComputedLayout(),
      pctL: pctBox.getComputedLayout(),
      pillL: pillBox.getComputedLayout(),
      lblL: labelsRow.getComputedLayout(),
      trkL: trackBox.getComputedLayout(),
    };
  });

  if (CONFIDENCE_LAYOUT_CACHE.size >= 32) {
    CONFIDENCE_LAYOUT_CACHE.clear();
  }
  CONFIDENCE_LAYOUT_CACHE.set(key, computed);
  return computed;
}

function drawBubbleIcon(
  ctx: SKRSContext2D,
  ix: number,
  iy: number,
  icon: "dots" | "user" | "bot",
  active: boolean,
): void {
  const col = active ? "#93c5fd" : "#8b95ab";
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = 1.4;

  if (icon === "user") {
    ctx.beginPath();
    ctx.arc(ix, iy - 3, 2.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix, iy + 5, 4.8, Math.PI, 0, false);
    ctx.stroke();
    return;
  }

  ctx.beginPath();
  ctx.roundRect(ix - 5, iy - 4, 10, 8, 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(ix - 2, iy, 1, 0, Math.PI * 2);
  ctx.arc(ix + 2, iy, 1, 0, Math.PI * 2);
  ctx.fill();
}

export function drawChatBubbleYoga(
  ctx: SKRSContext2D,
  anchorX: number,
  anchorY: number,
  text: string,
  icon: "dots" | "user" | "bot",
): void {
  ctx.save();
  ctx.font = `500 13px ${FONT_SANS}`;
  const textW = text ? ctx.measureText(text).width : 24;
  const targetW = Math.max(84, Math.ceil(textW + 52));
  const targetH = 34;

  const { iconRect: il, labelRect: tl } = computeIconRowLayout(targetW, targetH);
  const bx = anchorX - targetW / 2;
  const by = anchorY - targetH / 2;
  const active = text !== "..." && text.length > 0;

  ctx.fillStyle = active ? "rgba(22, 26, 38, 0.95)" : "rgba(18, 21, 30, 0.9)";
  ctx.strokeStyle = active ? "rgba(79, 141, 249, 0.45)" : "rgba(58, 63, 79, 0.75)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(bx, by, targetW, targetH, 8);
  ctx.fill();
  ctx.stroke();

  drawBubbleIcon(ctx, bx + il.left + il.width / 2, by + il.top + il.height / 2, icon, active);

  if (text) {
    ctx.fillStyle = text === "..." ? "#8b95ab" : "#e2e8f0";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(text, bx + tl.left, by + targetH / 2 + 0.5);
  }
  ctx.restore();
}

function drawHudChipIcon(
  ctx: SKRSContext2D,
  icon: IsometricHudChip["icon"],
  ix: number,
  iy: number,
  fg: string,
): void {
  ctx.strokeStyle = fg;
  ctx.fillStyle = fg;
  ctx.lineWidth = 1.4;

  if (icon === "doc") {
    ctx.beginPath();
    ctx.roundRect(ix - 5, iy - 6, 10, 12, 1.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ix - 2.5, iy - 2);
    ctx.lineTo(ix + 2.5, iy - 2);
    ctx.moveTo(ix - 2.5, iy + 1.5);
    ctx.lineTo(ix + 2.5, iy + 1.5);
    ctx.stroke();
    return;
  }

  if (icon === "code") {
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("<>", ix, iy + 0.5);
    return;
  }

  ctx.beginPath();
  ctx.roundRect(ix - 4.5, iy - 1, 9, 7, 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(ix, iy - 2, 3, Math.PI, 0, false);
  ctx.stroke();
}

export function drawHudChipYoga(
  ctx: SKRSContext2D,
  chip: IsometricHudChip,
  active: number,
): { x: number; y: number; w: number; h: number } {
  ctx.save();
  const labelFont = chip.icon === "code" ? `500 12.5px monospace` : `500 12.5px ${FONT_SANS}`;
  ctx.font = labelFont;
  const w = Math.max(114, Math.ceil(ctx.measureText(chip.label).width + 48));
  const h = 34;

  try {
    const { iconRect: il, labelRect: ll } = computeIconRowLayout(w, h);
    const fg = mixRgb([156, 163, 175], [224, 236, 255], active);
    if (active > 0.1) {
      ctx.shadowColor = rgbaRgb(getAccentRgb("blue"), 0.3 * active);
      ctx.shadowBlur = 12;
    }

    ctx.fillStyle = mixRgb([18, 20, 28], [22, 34, 60], active);
    ctx.strokeStyle = mixRgb([48, 54, 72], getAccentRgb("blue"), active);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(chip.x, chip.y, w, h, 8);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    drawHudChipIcon(
      ctx,
      chip.icon,
      chip.x + il.left + il.width / 2,
      chip.y + il.top + il.height / 2,
      fg,
    );

    ctx.font = labelFont;
    ctx.fillStyle = fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(chip.label, chip.x + ll.left, chip.y + h / 2 + 0.5);

    return { x: chip.x, y: chip.y, w, h };
  } finally {
    ctx.restore();
  }
}

function drawConfidencePill(
  ctx: SKRSContext2D,
  px: number,
  py: number,
  pw: number,
  ph: number,
  reached: number,
  targetLabel: string,
): void {
  ctx.fillStyle = mixRgb([30, 34, 46], [59, 130, 246], reached);
  ctx.strokeStyle = mixRgb([55, 62, 82], [96, 165, 250], reached);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 8);
  ctx.fill();
  ctx.stroke();

  const pix = px + 15;
  const piy = py + ph / 2;
  ctx.strokeStyle = reached > 0.5 ? "#ffffff" : "#94a3b8";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (reached > 0.5) {
    ctx.moveTo(pix - 4, piy);
    ctx.lineTo(pix - 1, piy + 3);
    ctx.lineTo(pix + 4.5, piy - 3.5);
  } else {
    ctx.arc(pix, piy, 4.5, 0, Math.PI * 2);
  }
  ctx.stroke();

  ctx.font = `500 12.5px ${FONT_SANS}`;
  ctx.fillStyle = reached > 0.5 ? "#ffffff" : "#cbd5e1";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(targetLabel, px + 28, piy + 0.5);
}

function drawConfidenceTrack(
  ctx: SKRSContext2D,
  tx: number,
  ty: number,
  tw: number,
  th: number,
  value: number,
  thresholdPct: number,
  reached: number,
): void {
  ctx.fillStyle = "rgba(20, 23, 33, 0.9)";
  ctx.strokeStyle = "rgba(65, 72, 92, 0.8)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(tx, ty, tw, th, 6);
  ctx.fill();
  ctx.stroke();

  const fillFrac = Math.max(0, Math.min(1, value / 100));
  if (fillFrac > 0.005) {
    const fillW = Math.max(8, tw * fillFrac);
    ctx.fillStyle = mixRgb([110, 118, 138], [59, 130, 246], reached);
    ctx.beginPath();
    ctx.roundRect(tx + 2, ty + 2, Math.min(fillW, tw - 4), th - 4, 4);
    ctx.fill();
  }

  const threshX = tx + tw * (thresholdPct / 100);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.75)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(threshX, ty - 3);
  ctx.lineTo(threshX, ty + th + 3);
  ctx.stroke();
}

export function drawConfidenceCardYoga(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  value: number,
): void {
  const meter = spec.story?.confidenceMeter;
  if (!meter) return;

  const reached = value >= meter.thresholdPct ? 1 : 0;
  const cardX = meter.x ?? spec.width * 0.45;
  const cardY = meter.y ?? spec.height - meter.height - 22;
  const { trL, pctL, pillL, lblL, trkL } = getConfidenceCardLayout(
    meter.width,
    meter.height,
    reached,
  );

  ctx.save();
  const grad = ctx.createLinearGradient(cardX, cardY, cardX, cardY + meter.height);
  grad.addColorStop(0, "rgba(26, 29, 40, 0.92)");
  grad.addColorStop(1, "rgba(18, 20, 29, 0.95)");

  ctx.fillStyle = grad;
  ctx.strokeStyle = reached > 0.5 ? "rgba(59, 130, 246, 0.4)" : "rgba(54, 60, 78, 0.7)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, meter.width, meter.height, 14);
  ctx.fill();
  ctx.stroke();

  ctx.font = `500 44px ${FONT_SANS}`;
  ctx.fillStyle = "#f1f5f9";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(
    `${Math.round(value)}%`,
    cardX + trL.left + pctL.left,
    cardY + trL.top + pctL.top + pctL.height / 2,
  );

  drawConfidencePill(
    ctx,
    cardX + trL.left + pillL.left,
    cardY + trL.top + pillL.top,
    pillL.width,
    pillL.height,
    reached,
    meter.targetLabel,
  );

  ctx.font = `500 12.5px ${FONT_SANS}`;
  ctx.fillStyle = "#94a3b8";
  ctx.textAlign = "left";
  ctx.fillText(meter.label, cardX + lblL.left, cardY + lblL.top + lblL.height / 2);
  ctx.textAlign = "right";
  ctx.fillText(
    `${meter.thresholdPct}%`,
    cardX + lblL.left + lblL.width,
    cardY + lblL.top + lblL.height / 2,
  );

  drawConfidenceTrack(
    ctx,
    cardX + trkL.left,
    cardY + trkL.top,
    trkL.width,
    trkL.height,
    value,
    meter.thresholdPct,
    reached,
  );
  ctx.restore();
}

export function drawTravelingBadgeAt(ctx: SKRSContext2D, bx: number, by: number): void {
  ctx.save();
  ctx.translate(bx, by);
  ctx.shadowColor = "rgba(59, 130, 246, 0.7)";
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(0, 0, 14, 0, Math.PI * 2);
  ctx.fillStyle = "#3b82f6";
  ctx.fill();
  ctx.shadowBlur = 0;
  drawPhoneHandsetArc(ctx, 2.2, 6);
  ctx.restore();
}

export function drawNodeWithLabel(
  ctx: SKRSContext2D,
  node: IsometricNode,
  cx: number,
  cy: number,
  t: number,
  kf: { accent: IsometricAccent; active: number; pulse: number; progress: number },
): void {
  const scale = node.scale ?? 1;

  switch (node.kind) {
    case "caller":
      drawStoryCaller(ctx, cx, cy, t);
      break;
    case "decision-model":
      drawStoryDecisionModel(ctx, cx, cy, kf.active, kf.pulse);
      break;
    case "paper-stack":
      drawStoryPaperStack(ctx, cx, cy, kf.progress);
      break;
    case "database":
      drawStoryDatabase(ctx, cx, cy, kf.active);
      break;
    default:
      drawStoryServerStack(ctx, cx, cy, kf.accent, kf.active, scale);
      break;
  }

  if (node.kind === "paper-stack" || node.kind === "database") return;

  ctx.save();
  ctx.font = `500 12.5px ${FONT_SANS}`;
  ctx.fillStyle = kf.active > 0.6 && kf.accent === "blue" ? "#ffffff" : "#cbd5e1";
  ctx.textBaseline = "middle";
  if (node.labelPosition === "left") {
    ctx.textAlign = "right";
    ctx.fillText(node.label, cx - 54, cy + 4);
  } else {
    ctx.textAlign = "center";
    ctx.fillText(node.label, cx, cy + (node.kind === "caller" ? 76 : 64));
  }
  ctx.restore();
}
