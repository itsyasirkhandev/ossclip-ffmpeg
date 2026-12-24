import { type Canvas, createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { easeOutCubic } from "./yoga-canvas-primitives";
import type {
  IsometricAccent,
  IsometricConfidenceKeyframe,
  IsometricDiagram,
  IsometricEdge,
  IsometricNodeKeyframe,
} from "../../core/src/isometric-diagram-schema";
import { getAccentRgb, clamp, easeInOutCubic, lerp, mixRgb } from "./isometric-story-actors";
import {
  drawChatBubbleYoga,
  drawConfidenceCardYoga,
  drawHudChipYoga,
  drawNodeWithLabel,
  drawTravelingBadgeAt,
} from "./isometric-story-hud";

const STORY_BACKDROP_CACHE = new Map<string, Canvas>();
const MAX_STORY_BACKDROP_CACHE = 4;

function getStoryBackdropCanvas(w: number, h: number): Canvas {
  const key = `${w}x${h}`;
  const existing = STORY_BACKDROP_CACHE.get(key);
  if (existing) return existing;
  if (STORY_BACKDROP_CACHE.size >= MAX_STORY_BACKDROP_CACHE) {
    const oldest = STORY_BACKDROP_CACHE.keys().next().value;
    if (oldest !== undefined) STORY_BACKDROP_CACHE.delete(oldest);
  }
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#0e0e16";
  ctx.fillRect(0, 0, w, h);

  const bgGlow = ctx.createRadialGradient(w * 0.45, h * 0.45, 40, w * 0.45, h * 0.45, 580);
  bgGlow.addColorStop(0, "rgba(30, 36, 56, 0.16)");
  bgGlow.addColorStop(1, "rgba(14, 14, 22, 0)");
  ctx.fillStyle = bgGlow;
  ctx.fillRect(0, 0, w, h);

  STORY_BACKDROP_CACHE.set(key, canvas);
  return canvas;
}

const SORTED_KEYFRAMES_CACHE = new WeakMap<
  readonly { readonly atSec: number }[],
  readonly { readonly atSec: number }[]
>();

function getSortedKeyframes<T extends { readonly atSec: number }>(
  keyframes: readonly T[],
): readonly T[] {
  const cached = SORTED_KEYFRAMES_CACHE.get(keyframes);
  if (cached) return cached as readonly T[];
  let alreadySorted = true;
  for (let i = 1; i < keyframes.length; i++) {
    if (keyframes[i]!.atSec < keyframes[i - 1]!.atSec) {
      alreadySorted = false;
      break;
    }
  }
  const sorted = alreadySorted ? keyframes : [...keyframes].toSorted((a, b) => a.atSec - b.atSec);
  SORTED_KEYFRAMES_CACHE.set(keyframes, sorted);
  return sorted;
}

function findKeyframePair<T extends { readonly atSec: number }>(
  keyframes: readonly T[],
  t: number,
): { prev: T; next: T; span: number } | null {
  if (keyframes.length === 0) return null;
  const sorted = getSortedKeyframes(keyframes);
  const first = sorted[0];
  if (!first) return null;
  let prev = first;
  let next = first;
  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i]!;
    if (kf.atSec <= t) prev = kf;
    if (kf.atSec > t) {
      next = kf;
      break;
    }
  }
  return { prev, next, span: next.atSec - prev.atSec };
}

function computeBlendK(span: number, t: number, prevAtSec: number): number {
  return span > 0.001 ? easeInOutCubic((t - prevAtSec) / span) : 1;
}

function interpolateOpt(
  prevVal: number | undefined,
  nextVal: number | undefined,
  k: number,
): number {
  const start = prevVal ?? 0;
  return lerp(start, nextVal ?? start, k);
}

function pickAccent(
  prevAccent: IsometricAccent | undefined,
  nextAccent: IsometricAccent | undefined,
  fallback: IsometricAccent,
  k: number,
): IsometricAccent {
  const chosen = k > 0.5 ? nextAccent : prevAccent;
  return chosen ?? prevAccent ?? fallback;
}

function evalNodeKeyframe(
  keyframes: readonly IsometricNodeKeyframe[] | undefined,
  defaultAccent: IsometricAccent,
  t: number,
): { accent: IsometricAccent; active: number; pulse: number; progress: number } {
  const pair = keyframes ? findKeyframePair(keyframes, t) : null;
  if (!pair) return { accent: defaultAccent, active: 0.7, pulse: 0, progress: 1 };
  const k = computeBlendK(pair.span, t, pair.prev.atSec);
  return {
    accent: pickAccent(pair.prev.accent, pair.next.accent, defaultAccent, k),
    active: interpolateOpt(pair.prev.active, pair.next.active, k),
    pulse: interpolateOpt(pair.prev.pulse, pair.next.pulse, k),
    progress: interpolateOpt(pair.prev.progress, pair.next.progress, k),
  };
}

function evalEdgeKeyframe(
  edge: IsometricEdge,
  t: number,
): { accent: IsometricAccent; active: number; dashed: boolean } {
  const pair = edge.keyframes ? findKeyframePair(edge.keyframes, t) : null;
  if (!pair) return { accent: edge.accent, active: 0.85, dashed: edge.dashed };
  const k = computeBlendK(pair.span, t, pair.prev.atSec);
  return {
    accent: pickAccent(pair.prev.accent, pair.next.accent, edge.accent, k),
    active: interpolateOpt(pair.prev.active, pair.next.active, k),
    dashed: pair.next.dashed ?? pair.prev.dashed ?? edge.dashed,
  };
}

function evalConfidenceValue(keyframes: readonly IsometricConfidenceKeyframe[], t: number): number {
  const pair = findKeyframePair(keyframes, t);
  if (!pair) return 0;
  if (pair.span <= 0.001) return pair.prev.value;
  return lerp(pair.prev.value, pair.next.value, easeOutCubic((t - pair.prev.atSec) / pair.span));
}

function drawCubicEdge(
  ctx: SKRSContext2D,
  p0: readonly [number, number],
  c1: readonly [number, number],
  c2: readonly [number, number],
  p1: readonly [number, number],
  color: string,
  alpha: number,
  dashed: boolean,
  dashOffset: number,
  lineWidth: number,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  if (dashed) {
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = dashOffset;
  }
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]);
  ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1]);
  ctx.stroke();
  ctx.restore();
}

function evalCubic(
  p0: readonly [number, number],
  c1: readonly [number, number],
  c2: readonly [number, number],
  p1: readonly [number, number],
  u: number,
): [number, number] {
  const mu = 1 - u;
  return [
    mu * mu * mu * p0[0] + 3 * mu * mu * u * c1[0] + 3 * mu * u * u * c2[0] + u * u * u * p1[0],
    mu * mu * mu * p0[1] + 3 * mu * mu * u * c1[1] + 3 * mu * u * u * c2[1] + u * u * u * p1[1],
  ];
}

function drawStoryEdges(
  ctx: SKRSContext2D,
  edges: readonly IsometricEdge[],
  nodePos: ReadonlyMap<string, [number, number]>,
  timeSec: number,
  dashFlow: number,
): void {
  for (const edge of edges) {
    const p0 = nodePos.get(edge.from);
    const p1 = nodePos.get(edge.to);
    if (!p0 || !p1) continue;
    const kf = evalEdgeKeyframe(edge, timeSec);
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    drawCubicEdge(
      ctx,
      p0,
      [p0[0] + dx * 0.42, p0[1] + dy * 0.08],
      [p0[0] + dx * 0.58, p1[1] - dy * 0.08],
      p1,
      mixRgb(getAccentRgb("gray"), getAccentRgb(kf.accent), kf.active),
      0.55 + 0.4 * kf.active,
      kf.dashed,
      kf.active > 0.05 ? dashFlow : 0,
      kf.active > 0.2 ? 2.0 : 1.3,
    );
  }
}

function drawStoryHudChips(
  ctx: SKRSContext2D,
  story: NonNullable<IsometricDiagram["story"]>,
  nodePos: ReadonlyMap<string, [number, number]>,
  timeSec: number,
  dashFlow: number,
): void {
  for (const chip of story.hudChips) {
    const active = chip.activeAtSec !== undefined ? clamp((timeSec - chip.activeAtSec) / 0.8) : 0;
    const box = drawHudChipYoga(ctx, chip, active);
    const src = chip.connectFrom ? nodePos.get(chip.connectFrom) : undefined;
    if (!src) continue;
    const p0: [number, number] = [src[0] + 40, src[1]];
    const p1: [number, number] = [box.x - 4, box.y + box.h / 2];
    drawCubicEdge(
      ctx,
      p0,
      [p0[0] + 45, p0[1] - 12],
      [p1[0] - 40, p1[1]],
      p1,
      mixRgb(getAccentRgb("gray"), getAccentRgb("blue"), active),
      0.65 + 0.35 * active,
      true,
      active > 0.05 ? dashFlow : 0,
      active > 0.2 ? 1.8 : 1.2,
    );
  }
}

function drawTravelingBadges(
  ctx: SKRSContext2D,
  badges: NonNullable<IsometricDiagram["story"]>["travelingBadges"],
  nodePos: ReadonlyMap<string, [number, number]>,
  timeSec: number,
): void {
  for (const badge of badges) {
    if (timeSec < badge.startSec) continue;
    const p0 = nodePos.get(badge.from);
    const p1 = nodePos.get(badge.to);
    if (!p0 || !p1) continue;
    const u = easeInOutCubic(
      (timeSec - badge.startSec) / Math.max(0.1, badge.endSec - badge.startSec),
    );
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const [bx, by] = evalCubic(
      p0,
      [p0[0] + dx * 0.42, p0[1] + dy * 0.08],
      [p0[0] + dx * 0.58, p1[1] - dy * 0.08],
      p1,
      u,
    );
    drawTravelingBadgeAt(ctx, bx, by);
  }
}

function drawChatBubbles(
  ctx: SKRSContext2D,
  bubbles: NonNullable<IsometricDiagram["story"]>["chatBubbles"],
  nodePos: ReadonlyMap<string, [number, number]>,
  timeSec: number,
): void {
  for (const bubble of bubbles) {
    const pos = nodePos.get(bubble.targetNodeId);
    if (!pos) continue;
    let activeTurn = bubble.turns[0];
    for (let i = bubble.turns.length - 1; i >= 0; i--) {
      const turn = bubble.turns[i]!;
      if (turn.atSec <= timeSec && (turn.untilSec === undefined || timeSec < turn.untilSec)) {
        activeTurn = turn;
        break;
      }
    }
    if (activeTurn) {
      drawChatBubbleYoga(
        ctx,
        pos[0] + bubble.offsetX,
        pos[1] + bubble.offsetY,
        activeTurn.text,
        activeTurn.icon,
      );
    }
  }
}

function drawStoryOverlays(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  story: NonNullable<IsometricDiagram["story"]>,
  nodePos: ReadonlyMap<string, [number, number]>,
  timeSec: number,
): void {
  drawTravelingBadges(ctx, story.travelingBadges, nodePos, timeSec);
  drawChatBubbles(ctx, story.chatBubbles, nodePos, timeSec);
  if (story.confidenceMeter) {
    drawConfidenceCardYoga(
      ctx,
      spec,
      evalConfidenceValue(story.confidenceMeter.keyframes, timeSec),
    );
  }
}

const NODE_POS_CACHE = new WeakMap<IsometricDiagram, ReadonlyMap<string, [number, number]>>();

function getStoryNodePos(spec: IsometricDiagram): ReadonlyMap<string, [number, number]> {
  const cached = NODE_POS_CACHE.get(spec);
  if (cached) return cached;
  const nodePos = new Map<string, [number, number]>();
  for (const node of spec.nodes) {
    nodePos.set(node.id, [node.x, node.y]);
  }
  NODE_POS_CACHE.set(spec, nodePos);
  return nodePos;
}

export function drawIsometricStoryFrame(
  ctx: SKRSContext2D,
  spec: IsometricDiagram,
  timeSec: number,
): void {
  const { width: w, height: h } = spec;

  ctx.globalAlpha = 1;
  ctx.drawImage(getStoryBackdropCanvas(w, h), 0, 0);

  const nodePos = getStoryNodePos(spec);
  const dashFlow = -timeSec * 28;
  drawStoryEdges(ctx, spec.edges, nodePos, timeSec, dashFlow);

  const story = spec.story;
  if (story) {
    drawStoryHudChips(ctx, story, nodePos, timeSec, dashFlow);
  }

  for (const node of spec.nodes) {
    const pos = nodePos.get(node.id);
    if (!pos) continue;
    const kf = evalNodeKeyframe(node.keyframes, node.accent, timeSec);
    drawNodeWithLabel(ctx, node, pos[0], pos[1], timeSec, kf);
  }

  if (story) {
    drawStoryOverlays(ctx, spec, story, nodePos, timeSec);
  }
}
