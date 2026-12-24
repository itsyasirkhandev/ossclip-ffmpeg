import type { SKRSContext2D } from "@napi-rs/canvas";
import { applyMotionEase, type MotionEase } from "@clipyk/core";
import { interpolateColors } from "./vector-math";

// --- GSAP-Compatible Fluent Deterministic Timeline ---

export type TweenValue = number | string;

export interface TweenVars {
  readonly duration?: number;
  readonly ease?: MotionEase;
  readonly [prop: string]: TweenValue | undefined;
}

interface CompiledTween {
  readonly target: string;
  readonly startSec: number;
  readonly durationSec: number;
  readonly ease: MotionEase;
  readonly kind: "to" | "from" | "fromTo";
  readonly fromVars: Readonly<Record<string, TweenValue>>;
  readonly toVars: Readonly<Record<string, TweenValue>>;
}

export interface MotionTimeline {
  to(target: string, vars: TweenVars, position?: number | string): MotionTimeline;
  from(target: string, vars: TweenVars, position?: number | string): MotionTimeline;
  fromTo(
    target: string,
    fromVars: Readonly<Record<string, TweenValue>>,
    toVars: TweenVars,
    position?: number | string,
  ): MotionTimeline;
  staggerTo(
    targets: readonly string[],
    vars: TweenVars,
    staggerSec: number,
    position?: number | string,
  ): MotionTimeline;
  addLabel(name: string, position?: number | string): MotionTimeline;
  duration(): number;
  evaluate(
    timeSec: number,
    defaults?: Readonly<Record<string, Readonly<Record<string, TweenValue>>>>,
  ): Record<string, Record<string, TweenValue>>;
}

function extractProps(vars: Readonly<Record<string, unknown>>): Record<string, TweenValue> {
  const out: Record<string, TweenValue> = {};
  for (const [k, v] of Object.entries(vars)) {
    if (k === "duration" || k === "ease") continue;
    if (typeof v === "number" || typeof v === "string") out[k] = v;
  }
  return out;
}

function isColorString(v: TweenValue): v is string {
  return typeof v === "string" && (v.startsWith("#") || v.startsWith("rgb"));
}

function blendTweenValue(fromVal: TweenValue, toVal: TweenValue, eased: number): TweenValue {
  if (typeof fromVal === "number" && typeof toVal === "number") {
    return fromVal + (toVal - fromVal) * eased;
  }
  if (isColorString(fromVal) && isColorString(toVal)) {
    return interpolateColors(eased, [0, 1], [fromVal, toVal]);
  }
  return eased < 0.5 ? fromVal : toVal;
}

function resolveLabelPosition(
  trimmed: string,
  cursor: number,
  labels: ReadonlyMap<string, number>,
): number {
  const m = /^([a-zA-Z0-9_-]+)([+-]=?[0-9.]+)?$/.exec(trimmed);
  if (!m) return cursor;
  const base = labels.get(m[1]!);
  if (base === undefined) return cursor;
  const delta = m[2] ? Number(m[2].replace("=", "")) : 0;
  return Math.max(0, base + delta);
}

function resolveTimelinePosition(
  position: number | string | undefined,
  cursor: number,
  tweens: readonly CompiledTween[],
  labels: ReadonlyMap<string, number>,
): number {
  if (position === undefined) return cursor;
  if (typeof position === "number") return Math.max(0, position);
  const trimmed = position.trim();
  if (trimmed.startsWith("+=")) return Math.max(0, cursor + Number(trimmed.slice(2)));
  if (trimmed.startsWith("-=")) return Math.max(0, cursor - Number(trimmed.slice(2)));
  if (trimmed === "<") return tweens.length > 0 ? tweens[tweens.length - 1]!.startSec : 0;
  return resolveLabelPosition(trimmed, cursor, labels);
}

function applyPreStartTween(cur: Record<string, TweenValue>, tw: CompiledTween): void {
  if (tw.kind === "to") return;
  for (const [k, v] of Object.entries(tw.fromVars)) {
    if (tw.kind === "fromTo" || cur[k] === undefined) cur[k] = v;
  }
}

function defaultForValue(v: TweenValue): TweenValue {
  return typeof v === "number" ? 0 : v;
}

function applyActiveTween(cur: Record<string, TweenValue>, tw: CompiledTween, eased: number): void {
  if (tw.kind === "from") {
    for (const [k, fromVal] of Object.entries(tw.fromVars)) {
      cur[k] = blendTweenValue(fromVal, cur[k] ?? defaultForValue(fromVal), eased);
    }
    return;
  }
  const source = tw.kind === "fromTo" ? tw.fromVars : cur;
  for (const [k, toVal] of Object.entries(tw.toVars)) {
    const fromVal = source[k] ?? cur[k] ?? defaultForValue(toVal);
    cur[k] = blendTweenValue(fromVal, toVal, eased);
  }
}

function evaluateTweens(
  tweens: readonly CompiledTween[],
  timeSec: number,
  defaults: Readonly<Record<string, Readonly<Record<string, TweenValue>>>>,
): Record<string, Record<string, TweenValue>> {
  const state: Record<string, Record<string, TweenValue>> = {};
  for (const [target, props] of Object.entries(defaults)) state[target] = { ...props };
  for (const tw of tweens) {
    const cur = (state[tw.target] ??= {});
    const rawT = (timeSec - tw.startSec) / tw.durationSec;
    if (rawT <= 0) {
      applyPreStartTween(cur, tw);
      continue;
    }
    applyActiveTween(cur, tw, applyMotionEase(tw.ease, Math.max(0, Math.min(1, rawT))));
  }
  return state;
}

/**
 * Create a deterministic, GSAP-compatible fluent timeline builder
 * (`.to()`, `.from()`, `.fromTo()`, `.staggerTo()`, `.addLabel()`, `.evaluate(t)`).
 * 100% pure and safe for parallel multi-worker rendering.
 */
export function createMotionTimeline(): MotionTimeline {
  const tweens: CompiledTween[] = [];
  const labels = new Map<string, number>();
  let cursor = 0;

  const pushTween = (
    kind: CompiledTween["kind"],
    target: string,
    fromVars: Readonly<Record<string, TweenValue>>,
    toVars: Readonly<Record<string, TweenValue>>,
    vars: TweenVars,
    position?: number | string,
  ): MotionTimeline => {
    const startSec = resolveTimelinePosition(position, cursor, tweens, labels);
    const durationSec = Math.max(1e-4, vars.duration ?? 0.5);
    tweens.push({
      target,
      startSec,
      durationSec,
      ease: vars.ease ?? "outcubic",
      kind,
      fromVars,
      toVars,
    });
    cursor = Math.max(cursor, startSec + durationSec);
    return api;
  };

  const api: MotionTimeline = {
    to: (target, vars, pos) => pushTween("to", target, {}, extractProps(vars), vars, pos),
    from: (target, vars, pos) => pushTween("from", target, extractProps(vars), {}, vars, pos),
    fromTo: (target, fromVars, toVars, pos) =>
      pushTween("fromTo", target, extractProps(fromVars), extractProps(toVars), toVars, pos),
    staggerTo(targets, vars, staggerSec, pos) {
      const baseStart = resolveTimelinePosition(pos, cursor, tweens, labels);
      const props = extractProps(vars);
      for (let i = 0; i < targets.length; i += 1) {
        pushTween("to", targets[i]!, {}, props, vars, baseStart + i * staggerSec);
      }
      return api;
    },
    addLabel(name, pos) {
      labels.set(name, resolveTimelinePosition(pos, cursor, tweens, labels));
      return api;
    },
    duration: () => cursor,
    evaluate: (timeSec, defaults = {}) => evaluateTweens(tweens, timeSec, defaults),
  };
  return api;
}

// --- Deterministic CSS @keyframes Evaluator ---

export interface CssKeyframeStop {
  readonly offset: number;
  readonly properties: Readonly<Record<string, number | string>>;
}

export interface ParsedCssKeyframes {
  readonly name: string;
  readonly stops: readonly CssKeyframeStop[];
}

function parseNumericCssVal(raw: string): number | string {
  const trimmed = raw.trim();
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:px|deg|%|em|rem)?$/.test(trimmed)) {
    return Number.parseFloat(trimmed);
  }
  return trimmed;
}

function parseCssDeclarations(block: string): Record<string, number | string> {
  const props: Record<string, number | string> = {};
  for (const decl of block.split(";")) {
    const idx = decl.indexOf(":");
    if (idx <= 0) continue;
    const key = decl.slice(0, idx).trim();
    const val = decl.slice(idx + 1).trim();
    if (key && val) props[key] = parseNumericCssVal(val);
  }
  return props;
}

function parseKeyframeOffset(sel: string): number {
  if (sel === "from") return 0;
  if (sel === "to") return 1;
  return Math.max(0, Math.min(1, Number.parseFloat(sel) / 100));
}

/** Parse a CSS `@keyframes` block into deterministic normalized stops `[0..1]`. */
export function parseCssKeyframes(css: string): ParsedCssKeyframes {
  const header = /@keyframes\s+([a-zA-Z0-9_-]+)\s*\{([\s\S]*)\}/.exec(css);
  if (!header) throw new Error("Invalid CSS @keyframes block");
  const stops: CssKeyframeStop[] = [];
  for (const m of header[2]!.matchAll(/([a-zA-Z0-9%,.\s]+)\{([^}]*)\}/g)) {
    const props = parseCssDeclarations(m[2]!);
    for (const sel of m[1]!
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      const offset = parseKeyframeOffset(sel);
      if (!Number.isNaN(offset)) stops.push({ offset, properties: props });
    }
  }
  stops.sort((a, b) => a.offset - b.offset);
  return { name: header[1]!, stops };
}

/** Evaluate parsed CSS `@keyframes` deterministically at `progress` in `[0, 1]`. */
export function evaluateCssKeyframes(
  keyframes: ParsedCssKeyframes,
  progress: number,
): Record<string, number | string> {
  const p = Math.max(0, Math.min(1, progress));
  const stops = keyframes.stops;
  if (stops.length === 0) return {};
  if (stops.length === 1 || p <= stops[0]!.offset) return { ...stops[0]!.properties };
  if (p >= stops[stops.length - 1]!.offset) return { ...stops[stops.length - 1]!.properties };

  let idx = 0;
  while (idx < stops.length - 2 && p > stops[idx + 1]!.offset) idx += 1;
  const prev = stops[idx]!;
  const next = stops[idx + 1]!;
  const span = next.offset - prev.offset;
  const t = span > 0 ? (p - prev.offset) / span : 0;
  const out: Record<string, number | string> = { ...prev.properties };
  for (const [k, v1] of Object.entries(next.properties)) {
    const v0 = prev.properties[k];
    out[k] = v0 === undefined ? v1 : blendTweenValue(v0, v1, t);
  }
  return out;
}

// --- Browserless Native Lottie JSON Player (Skia Canvas 2D) ---

export interface LottieKeyframe {
  readonly t: number;
  readonly s?: number | readonly number[];
  readonly e?: number | readonly number[];
}

export interface LottieProperty {
  readonly a?: number;
  readonly k: number | readonly number[] | readonly LottieKeyframe[];
}

export interface LottieTransform {
  readonly a?: LottieProperty;
  readonly p?: LottieProperty;
  readonly s?: LottieProperty;
  readonly r?: LottieProperty;
  readonly o?: LottieProperty;
}

export interface LottieShapeItem {
  readonly ty: string;
  readonly p?: LottieProperty;
  readonly s?: LottieProperty;
  readonly r?: LottieProperty;
  readonly c?: LottieProperty;
  readonly o?: LottieProperty;
  readonly w?: LottieProperty;
  readonly it?: readonly LottieShapeItem[];
  readonly ks?: {
    readonly k?: {
      readonly v?: readonly (readonly [number, number])[];
      readonly i?: readonly (readonly [number, number])[];
      readonly o?: readonly (readonly [number, number])[];
      readonly c?: boolean;
    };
  };
}

export interface LottieLayer {
  readonly ty: number;
  readonly ind?: number;
  readonly parent?: number;
  readonly ip: number;
  readonly op: number;
  readonly ks?: LottieTransform;
  readonly sc?: string;
  readonly sw?: number;
  readonly sh?: number;
  readonly shapes?: readonly LottieShapeItem[];
}

export interface LottieAnimation {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly inFrame: number;
  readonly outFrame: number;
  readonly durationSec: number;
  readonly layers: readonly LottieLayer[];
}

/** Validate and normalize a Bodymovin / Lottie JSON payload for browserless Skia rendering. */
export function parseLottieAnimation(raw: unknown): LottieAnimation {
  if (typeof raw !== "object" || raw === null) throw new Error("Lottie JSON must be an object");
  const obj = raw as Record<string, unknown>;
  const fps = Math.max(1, Number(obj["fr"] ?? 30));
  const inFrame = Number(obj["ip"] ?? 0);
  const outFrame = Number(obj["op"] ?? fps);
  return {
    width: Number(obj["w"] ?? 512),
    height: Number(obj["h"] ?? 512),
    fps,
    inFrame,
    outFrame,
    durationSec: Math.max(0, (outFrame - inFrame) / fps),
    layers: Array.isArray(obj["layers"]) ? (obj["layers"] as LottieLayer[]) : [],
  };
}

function toNumArray(
  val: number | readonly number[] | undefined,
  fallback: readonly number[],
): readonly number[] {
  if (typeof val === "number") return [val];
  if (Array.isArray(val) && val.length > 0) return val;
  return fallback;
}

function interpolateLottieKeyframes(
  kfs: readonly LottieKeyframe[],
  frame: number,
  fallback: readonly number[],
): readonly number[] {
  for (let i = 0; i < kfs.length - 1; i += 1) {
    const k0 = kfs[i]!;
    const k1 = kfs[i + 1]!;
    if (frame < k0.t || frame > k1.t) continue;
    const s = toNumArray(k0.s, fallback);
    const e = toNumArray(k0.e ?? k1.s, s);
    const t = k1.t > k0.t ? Math.max(0, Math.min(1, (frame - k0.t) / (k1.t - k0.t))) : 0;
    return s.map((v, idx) => v + ((e[idx] ?? v) - v) * t);
  }
  const last = kfs[kfs.length - 1]!;
  return toNumArray(last.s ?? last.e, fallback);
}

function evalLottieProp(
  prop: LottieProperty | undefined,
  frame: number,
  fallback: readonly number[],
): readonly number[] {
  if (!prop) return fallback;
  if (prop.a !== 1) return toNumArray(prop.k as number | readonly number[], fallback);
  const kfs = prop.k as readonly LottieKeyframe[];
  if (!Array.isArray(kfs) || kfs.length === 0) return fallback;
  if (frame <= kfs[0]!.t) return toNumArray(kfs[0]!.s, fallback);
  return interpolateLottieKeyframes(kfs, frame, fallback);
}

function evalPair(
  prop: LottieProperty | undefined,
  frame: number,
  def: readonly [number, number],
): readonly [number, number] {
  const v = evalLottieProp(prop, frame, def);
  return [v[0] ?? def[0], v[1] ?? def[1]];
}

function evalScalar(prop: LottieProperty | undefined, frame: number, def: number): number {
  return evalLottieProp(prop, frame, [def])[0] ?? def;
}

function lottieColorToCss(rgba: readonly number[], opacityPct: number): string {
  const c0 = rgba[0] ?? 0;
  const c1 = rgba[1] ?? 0;
  const c2 = rgba[2] ?? 0;
  const scale = c0 <= 1 && c1 <= 1 && c2 <= 1 ? 255 : 1;
  const a = Math.max(0, Math.min(1, opacityPct / 100));
  return `rgba(${Math.round(c0 * scale)}, ${Math.round(c1 * scale)}, ${Math.round(c2 * scale)}, ${a})`;
}

function applyLottieTransform(
  ctx: SKRSContext2D,
  ks: LottieTransform | undefined,
  frame: number,
): void {
  if (!ks) return;
  const [px, py] = evalPair(ks.p, frame, [0, 0]);
  const [ax, ay] = evalPair(ks.a, frame, [0, 0]);
  const [sx, sy] = evalPair(ks.s, frame, [100, 100]);
  const r = evalScalar(ks.r, frame, 0);
  const o = evalScalar(ks.o, frame, 100);
  ctx.globalAlpha *= Math.max(0, Math.min(1, o / 100));
  ctx.translate(px, py);
  if (r !== 0) ctx.rotate((r * Math.PI) / 180);
  ctx.scale(sx / 100, sy / 100);
  ctx.translate(-ax, -ay);
}

function traceLottieRect(ctx: SKRSContext2D, item: LottieShapeItem, frame: number): void {
  const [px, py] = evalPair(item.p, frame, [0, 0]);
  const [sw, sh] = evalPair(item.s, frame, [100, 100]);
  const rad = evalScalar(item.r, frame, 0);
  const x = px - sw / 2;
  const y = py - sh / 2;
  if (rad > 0) ctx.roundRect(x, y, sw, sh, rad);
  else ctx.rect(x, y, sw, sh);
}

function traceLottieEllipse(ctx: SKRSContext2D, item: LottieShapeItem, frame: number): void {
  const [px, py] = evalPair(item.p, frame, [0, 0]);
  const [sw, sh] = evalPair(item.s, frame, [100, 100]);
  ctx.ellipse(px, py, sw / 2, sh / 2, 0, 0, Math.PI * 2);
}

function addBezierSegment(
  ctx: SKRSContext2D,
  p0: readonly [number, number],
  p1: readonly [number, number],
  outT: readonly (readonly [number, number])[] | undefined,
  inT: readonly (readonly [number, number])[] | undefined,
  idx: number,
): void {
  const o0 = outT ? outT[idx - 1] : undefined;
  const i1 = inT ? inT[idx] : undefined;
  const ox = o0 ? o0[0] : 0;
  const oy = o0 ? o0[1] : 0;
  const ix = i1 ? i1[0] : 0;
  const iy = i1 ? i1[1] : 0;
  ctx.bezierCurveTo(p0[0] + ox, p0[1] + oy, p1[0] + ix, p1[1] + iy, p1[0], p1[1]);
}

function traceLottieBezier(ctx: SKRSContext2D, item: LottieShapeItem): boolean {
  const data = item.ks?.k;
  if (!data || !data.v) return false;
  const verts = data.v;
  if (verts.length === 0) return false;
  ctx.moveTo(verts[0]![0], verts[0]![1]);
  for (let i = 1; i < verts.length; i += 1) {
    addBezierSegment(ctx, verts[i - 1]!, verts[i]!, data.o, data.i, i);
  }
  if (data.c) ctx.closePath();
  return true;
}

function evalLottiePaintCss(item: LottieShapeItem, frame: number): string {
  return lottieColorToCss(evalLottieProp(item.c, frame, [1, 1, 1]), evalScalar(item.o, frame, 100));
}

function paintLottieShapeItems(
  ctx: SKRSContext2D,
  items: readonly LottieShapeItem[],
  frame: number,
): void {
  for (const item of items) {
    if (item.ty === "fl") {
      ctx.fillStyle = evalLottiePaintCss(item, frame);
      ctx.fill();
    } else if (item.ty === "st") {
      ctx.strokeStyle = evalLottiePaintCss(item, frame);
      ctx.lineWidth = evalScalar(item.w, frame, 2);
      ctx.stroke();
    }
  }
}

function traceLottieItem(ctx: SKRSContext2D, item: LottieShapeItem, frame: number): boolean {
  if (item.ty === "gr" && item.it) {
    drawLottieShapeItems(ctx, item.it, frame);
    return false;
  }
  if (item.ty === "rc") {
    traceLottieRect(ctx, item, frame);
    return true;
  }
  if (item.ty === "el") {
    traceLottieEllipse(ctx, item, frame);
    return true;
  }
  return item.ty === "sh" ? traceLottieBezier(ctx, item) : false;
}

function drawLottieShapeItems(
  ctx: SKRSContext2D,
  items: readonly LottieShapeItem[],
  frame: number,
): void {
  const tr = items.find((it) => it.ty === "tr");
  ctx.save();
  if (tr) applyLottieTransform(ctx, { p: tr.p, s: tr.s, r: tr.r, o: tr.o }, frame);
  let hasPath = false;
  ctx.beginPath();
  for (const item of items) {
    if (traceLottieItem(ctx, item, frame)) hasPath = true;
  }
  if (hasPath) paintLottieShapeItems(ctx, items, frame);
  ctx.restore();
}

export interface DrawLottieOptions {
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly loop?: boolean;
}

function applyParentChain(
  ctx: SKRSContext2D,
  layer: LottieLayer,
  layerByInd: ReadonlyMap<number, LottieLayer>,
  frame: number,
): void {
  if (layer.parent === undefined) return;
  const parent = layerByInd.get(layer.parent);
  if (!parent) return;
  applyParentChain(ctx, parent, layerByInd, frame);
  applyLottieTransform(ctx, parent.ks, frame);
}

function computeLottieFrame(anim: LottieAnimation, timeSec: number, loop?: boolean): number {
  const span = Math.max(1, anim.outFrame - anim.inFrame);
  const rawFrame = anim.inFrame + timeSec * anim.fps;
  if (loop) return anim.inFrame + ((((rawFrame - anim.inFrame) % span) + span) % span);
  return Math.max(anim.inFrame, Math.min(anim.outFrame, rawFrame));
}

function paintLottieLayerBody(
  ctx: SKRSContext2D,
  layer: LottieLayer,
  anim: LottieAnimation,
  frame: number,
): void {
  if (layer.ty === 1 && layer.sc) {
    ctx.fillStyle = layer.sc;
    ctx.fillRect(0, 0, layer.sw ?? anim.width, layer.sh ?? anim.height);
    return;
  }
  if (layer.ty === 4 && layer.shapes) drawLottieShapeItems(ctx, layer.shapes, frame);
}

function drawLottieLayer(
  ctx: SKRSContext2D,
  layer: LottieLayer,
  anim: LottieAnimation,
  layerByInd: ReadonlyMap<number, LottieLayer>,
  frame: number,
): void {
  if (frame < layer.ip || frame >= layer.op) return;
  ctx.save();
  applyParentChain(ctx, layer, layerByInd, frame);
  applyLottieTransform(ctx, layer.ks, frame);
  paintLottieLayerBody(ctx, layer, anim, frame);
  ctx.restore();
}

/**
 * Deterministically render a Lottie JSON animation frame directly onto Skia Canvas 2D
 * without a browser or DOM.
 */
export function drawLottieFrame(
  ctx: SKRSContext2D,
  anim: LottieAnimation,
  timeSec: number,
  opts: DrawLottieOptions = {},
): void {
  const frame = computeLottieFrame(anim, timeSec, opts.loop);
  const layerByInd = new Map<number, LottieLayer>();
  for (const layer of anim.layers) {
    if (layer.ind !== undefined) layerByInd.set(layer.ind, layer);
  }

  ctx.save();
  ctx.translate(opts.x ?? 0, opts.y ?? 0);
  ctx.scale(
    (opts.width ?? anim.width) / Math.max(1, anim.width),
    (opts.height ?? anim.height) / Math.max(1, anim.height),
  );
  for (let i = anim.layers.length - 1; i >= 0; i -= 1) {
    drawLottieLayer(ctx, anim.layers[i]!, anim, layerByInd, frame);
  }
  ctx.restore();
}
