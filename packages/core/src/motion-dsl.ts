/**
 * Declarative `.motion` DSL parser, validator, easing library, and keyframe
 * evaluator for lightweight AI-authored motion graphics.
 *
 * Inspired by flat line-oriented motion formats: one element per line,
 * indented keyframe tracks underneath, deterministic seeded randomness for
 * particles/rays, and structured line-numbered validation errors.
 */

export type MotionEase =
  | "linear"
  | "in"
  | "out"
  | "inout"
  | "incubic"
  | "outcubic"
  | "inoutcubic"
  | "inback"
  | "outback"
  | "inoutback"
  | "elastic"
  | "bounce"
  | "snap"
  | "glide";

export type MotionElementKind =
  | "text"
  | "rect"
  | "circle"
  | "ring"
  | "line"
  | "group"
  | "repeat"
  | "burst"
  | "rays";

export type MotionSfxKind =
  | "boom"
  | "hit"
  | "tick"
  | "pluck"
  | "whoosh"
  | "rise"
  | "typing"
  | "bed";

export type MotionTextAlign = "left" | "center" | "right" | "num";

export type MotionNumericProp =
  | "x"
  | "y"
  | "x2"
  | "y2"
  | "w"
  | "h"
  | "r"
  | "width"
  | "size"
  | "scale"
  | "rotate"
  | "opacity"
  | "tracking"
  | "radius"
  | "sweep"
  | "angle"
  | "draw"
  | "stagger"
  | "rise"
  | "ldur"
  | "lstart"
  | "reveal"
  | "from"
  | "to"
  | "px"
  | "py"
  | "value"
  | "n"
  | "cols"
  | "dx"
  | "dy"
  | "dt"
  | "reach"
  | "life"
  | "inner"
  | "outer"
  | "len";

export interface MotionKeyframe {
  readonly time: number;
  readonly value: number;
}

export interface MotionTrack {
  readonly prop: MotionNumericProp;
  readonly keys: readonly MotionKeyframe[];
  readonly ease: MotionEase;
  readonly dt: number;
}

export interface MotionElement {
  readonly kind: MotionElementKind;
  readonly line: number;
  readonly text?: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly align: MotionTextAlign;
  readonly fontWeight?: number;
  readonly mono?: boolean;
  readonly lease: MotionEase;
  readonly props: Partial<Record<MotionNumericProp, number>>;
  readonly tracks: readonly MotionTrack[];
  readonly children: readonly MotionElement[];
}

export interface MotionSfxCue {
  readonly kind: MotionSfxKind;
  readonly line: number;
  readonly at: number;
  readonly to?: number;
  readonly gain: number;
  readonly freq?: number;
  readonly len?: number;
}

export interface MotionSceneHeader {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly duration: number;
  readonly bg: string;
}

export interface MotionScene {
  readonly header: MotionSceneHeader;
  readonly sfx: readonly MotionSfxCue[];
  readonly elements: readonly MotionElement[];
}

export interface MotionValidationError {
  readonly line: number;
  readonly message: string;
}

export type MotionParseResult =
  | { readonly ok: true; readonly scene: MotionScene }
  | { readonly ok: false; readonly errors: readonly MotionValidationError[] };

const EASE_SET: ReadonlySet<string> = new Set<MotionEase>([
  "linear",
  "in",
  "out",
  "inout",
  "incubic",
  "outcubic",
  "inoutcubic",
  "inback",
  "outback",
  "inoutback",
  "elastic",
  "bounce",
  "snap",
  "glide",
]);

const ELEMENT_SET: ReadonlySet<string> = new Set<MotionElementKind>([
  "text",
  "rect",
  "circle",
  "ring",
  "line",
  "group",
  "repeat",
  "burst",
  "rays",
]);

const SFX_SET: ReadonlySet<string> = new Set<MotionSfxKind>([
  "boom",
  "hit",
  "tick",
  "pluck",
  "whoosh",
  "rise",
  "typing",
  "bed",
]);

const NUMERIC_PROPS: ReadonlySet<string> = new Set<MotionNumericProp>([
  "x",
  "y",
  "x2",
  "y2",
  "w",
  "h",
  "r",
  "width",
  "size",
  "scale",
  "rotate",
  "opacity",
  "tracking",
  "radius",
  "sweep",
  "angle",
  "draw",
  "stagger",
  "rise",
  "ldur",
  "lstart",
  "reveal",
  "from",
  "to",
  "px",
  "py",
  "value",
  "n",
  "cols",
  "dx",
  "dy",
  "dt",
  "reach",
  "life",
  "inner",
  "outer",
  "len",
]);

const ALIGN_SET: ReadonlySet<string> = new Set<MotionTextAlign>([
  "left",
  "center",
  "right",
  "num",
]);

function isEase(v: string): v is MotionEase {
  return EASE_SET.has(v);
}

function isElementKind(v: string): v is MotionElementKind {
  return ELEMENT_SET.has(v);
}

function isSfxKind(v: string): v is MotionSfxKind {
  return SFX_SET.has(v);
}

function isNumericProp(v: string): v is MotionNumericProp {
  return NUMERIC_PROPS.has(v);
}

function isAlign(v: string): v is MotionTextAlign {
  return ALIGN_SET.has(v);
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function applyMotionEase(ease: MotionEase, rawT: number): number {
  const t = clamp01(rawT);
  switch (ease) {
    case "linear":
      return t;
    case "in":
      return t * t;
    case "out":
      return 1 - (1 - t) * (1 - t);
    case "inout":
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    case "incubic":
      return t * t * t;
    case "outcubic":
      return 1 - Math.pow(1 - t, 3);
    case "inoutcubic":
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case "inback": {
      const c1 = 1.70158;
      return (c1 + 1) * t * t * t - c1 * t * t;
    }
    case "outback": {
      const c1 = 1.70158;
      return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case "inoutback": {
      const c2 = 1.70158 * 1.525;
      return t < 0.5
        ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
        : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
    }
    case "elastic": {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    }
    case "bounce": {
      const n1 = 7.5625;
      const d1 = 2.75;
      if (t < 1 / d1) return n1 * t * t;
      if (t < 2 / d1) {
        const u = t - 1.5 / d1;
        return n1 * u * u + 0.75;
      }
      if (t < 2.5 / d1) {
        const u = t - 2.25 / d1;
        return n1 * u * u + 0.9375;
      }
      const u = t - 2.625 / d1;
      return n1 * u * u + 0.984375;
    }
    case "snap":
      return 1 - Math.pow(1 - t, 4.5);
    case "glide":
      return t * t * t * (t * (t * 6 - 15) + 10);
    default: {
      const _exhaustive: never = ease;
      return _exhaustive;
    }
  }
}

export function evaluateTrack(track: MotionTrack, timeSec: number, delayOffset = 0): number {
  const keys = track.keys;
  const first = keys[0];
  if (!first) return 0;
  const t = timeSec - delayOffset;
  if (t <= first.time) return first.value;
  for (let i = 1; i < keys.length; i += 1) {
    const prev = keys[i - 1];
    const next = keys[i];
    if (!prev || !next) continue;
    if (t <= next.time) {
      const span = next.time - prev.time;
      const u = span <= 1e-9 ? 1 : (t - prev.time) / span;
      return prev.value + (next.value - prev.value) * applyMotionEase(track.ease, u);
    }
  }
  const last = keys[keys.length - 1];
  return last ? last.value : first.value;
}

export function getElementProp(
  el: MotionElement,
  prop: MotionNumericProp,
  fallback: number,
  timeSec: number,
  repeatIndex = 0,
  repeatDt = 0,
): number {
  for (const track of el.tracks) {
    if (track.prop === prop) {
      const delay = repeatIndex * (track.dt > 0 ? track.dt : repeatDt);
      return evaluateTrack(track, timeSec, delay);
    }
  }
  const base = el.props[prop];
  return base !== undefined ? base : fallback;
}

/** Deterministic Mulberry32 PRNG for reproducible burst/rays particles. */
export function createSeededRandom(seed: number): () => number {
  let state = (Math.floor(seed) | 0) || 1337;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tokenizeLine(raw: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && (raw[i] === " " || raw[i] === "\t")) i += 1;
    if (i >= raw.length) break;
    if (raw[i] === '"') {
      let buf = "";
      i += 1;
      while (i < raw.length && raw[i] !== '"') {
        if (raw[i] === "\\" && i + 1 < raw.length) {
          i += 1;
          buf += raw[i] ?? "";
        } else {
          buf += raw[i] ?? "";
        }
        i += 1;
      }
      if (i < raw.length && raw[i] === '"') i += 1;
      tokens.push(`"${buf}"`);
    } else {
      let start = i;
      while (i < raw.length && raw[i] !== " " && raw[i] !== "\t") i += 1;
      tokens.push(raw.slice(start, i));
    }
  }
  return tokens;
}

function stripQuotes(token: string): string {
  if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
    return token.slice(1, -1);
  }
  return token;
}

function parseNumberStrict(raw: string): number | undefined {
  if (raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function parseHeaderLine(
  tokens: readonly string[],
  line: number,
  errors: MotionValidationError[],
): MotionSceneHeader | undefined {
  const sizeToken = tokens[1];
  if (!sizeToken) {
    errors.push({ line, message: "Missing canvas size (expected e.g. 1080x1920)." });
    return undefined;
  }
  const dims = /^(\d+)x(\d+)$/.exec(sizeToken);
  if (!dims || !dims[1] || !dims[2]) {
    errors.push({ line, message: `Invalid canvas size '${sizeToken}' (expected WxH).` });
    return undefined;
  }
  const width = Number.parseInt(dims[1], 10);
  const height = Number.parseInt(dims[2], 10);
  let fps = 30;
  let duration = 4;
  let bg = "transparent";

  for (let i = 2; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    const eq = tok.indexOf("=");
    if (eq === -1) {
      errors.push({ line, message: `Unexpected token '${tok}' in header.` });
      continue;
    }
    const key = tok.slice(0, eq);
    const val = stripQuotes(tok.slice(eq + 1));
    if (key === "fps") {
      const n = parseNumberStrict(val);
      if (n === undefined || n < 1 || n > 120) {
        errors.push({ line, message: `Invalid fps '${val}' (must be 1..120).` });
      } else {
        fps = n;
      }
    } else if (key === "duration") {
      const n = parseNumberStrict(val);
      if (n === undefined || n <= 0 || n > 120) {
        errors.push({ line, message: `Invalid duration '${val}' (must be >0 and <=120s).` });
      } else {
        duration = n;
      }
    } else if (key === "bg") {
      bg = val;
    } else {
      errors.push({ line, message: `Unknown header option '${key}'.` });
    }
  }

  return { width, height, fps, duration, bg };
}

function parseSfxLine(
  tokens: readonly string[],
  line: number,
  errors: MotionValidationError[],
): MotionSfxCue | undefined {
  const kind = tokens[1];
  if (!kind || !isSfxKind(kind)) {
    errors.push({ line, message: `Unknown sfx kind '${kind ?? ""}'.` });
    return undefined;
  }
  let at = 0;
  let to: number | undefined;
  let gain = 1;
  let freq: number | undefined;
  let len: number | undefined;

  for (let i = 2; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    const eq = tok.indexOf("=");
    if (eq === -1) {
      errors.push({ line, message: `Expected key=value in sfx line, got '${tok}'.` });
      continue;
    }
    const key = tok.slice(0, eq);
    const val = parseNumberStrict(tok.slice(eq + 1));
    if (val === undefined) {
      errors.push({ line, message: `Invalid numeric value for '${key}'.` });
      continue;
    }
    if (key === "at") at = val;
    else if (key === "to") to = val;
    else if (key === "gain") gain = val;
    else if (key === "f") freq = val;
    else if (key === "len") len = val;
    else errors.push({ line, message: `Unknown sfx option '${key}'.` });
  }
  return { kind, line, at, to, gain, freq, len };
}

function parseTrackLine(
  tokens: readonly string[],
  line: number,
  errors: MotionValidationError[],
): MotionTrack | undefined {
  const prop = tokens[0];
  if (!prop || !isNumericProp(prop)) {
    errors.push({ line, message: `Unknown track property '${prop ?? ""}'.` });
    return undefined;
  }
  const keys: MotionKeyframe[] = [];
  let ease: MotionEase = "linear";
  let dt = 0;

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    if (tok.startsWith("dt=")) {
      const n = parseNumberStrict(tok.slice(3));
      if (n === undefined) {
        errors.push({ line, message: `Invalid dt value '${tok}'.` });
      } else {
        dt = n;
      }
      continue;
    }
    const colon = tok.indexOf(":");
    if (colon !== -1) {
      const time = parseNumberStrict(tok.slice(0, colon));
      const value = parseNumberStrict(tok.slice(colon + 1));
      if (time === undefined || value === undefined) {
        errors.push({ line, message: `Invalid keyframe '${tok}' (expected time:value).` });
        continue;
      }
      keys.push({ time, value });
      continue;
    }
    if (isEase(tok)) {
      ease = tok;
    } else {
      errors.push({ line, message: `Unknown track token or easing '${tok}'.` });
    }
  }

  if (keys.length === 0) {
    errors.push({ line, message: `Track '${prop}' must define at least one time:value keyframe.` });
    return undefined;
  }

  keys.sort((a, b) => a.time - b.time);
  return { prop, keys, ease, dt };
}

interface MutableElement {
  kind: MotionElementKind;
  line: number;
  text?: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  align: MotionTextAlign;
  fontWeight?: number;
  mono?: boolean;
  lease: MotionEase;
  props: Partial<Record<MotionNumericProp, number>>;
  tracks: MotionTrack[];
  children: MutableElement[];
}

function parseElementLine(
  tokens: readonly string[],
  line: number,
  errors: MotionValidationError[],
): MutableElement | undefined {
  const kind = tokens[0];
  if (!kind || !isElementKind(kind)) {
    errors.push({ line, message: `Unknown element '${kind ?? ""}'.` });
    return undefined;
  }

  const el: MutableElement = {
    kind,
    line,
    align: "center",
    lease: "snap",
    props: {},
    tracks: [],
    children: [],
  };

  let startIdx = 1;
  if (kind === "text") {
    const firstArg = tokens[1];
    if (!firstArg || !firstArg.startsWith('"')) {
      errors.push({ line, message: 'text element requires a quoted string, e.g. text "Hello".' });
    } else {
      el.text = stripQuotes(firstArg);
      startIdx = 2;
    }
  }

  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    const eq = tok.indexOf("=");
    if (eq === -1) {
      errors.push({ line, message: `Expected key=value property, got '${tok}'.` });
      continue;
    }
    const key = tok.slice(0, eq);
    const rawVal = stripQuotes(tok.slice(eq + 1));

    if (key === "fill") {
      el.fill = rawVal;
    } else if (key === "stroke") {
      const asNum = parseNumberStrict(rawVal);
      if (asNum !== undefined) {
        el.strokeWidth = asNum;
      } else {
        el.stroke = rawVal;
      }
    } else if (key === "strokeWidth") {
      const n = parseNumberStrict(rawVal);
      if (n === undefined) errors.push({ line, message: `Invalid strokeWidth '${rawVal}'.` });
      else el.strokeWidth = n;
    } else if (key === "align") {
      if (!isAlign(rawVal)) errors.push({ line, message: `Invalid align '${rawVal}'.` });
      else el.align = rawVal;
    } else if (key === "lease") {
      if (!isEase(rawVal)) errors.push({ line, message: `Invalid lease easing '${rawVal}'.` });
      else el.lease = rawVal;
    } else if (key === "weight") {
      const n = parseNumberStrict(rawVal);
      if (n === undefined) errors.push({ line, message: `Invalid font weight '${rawVal}'.` });
      else el.fontWeight = n;
    } else if (key === "mono") {
      el.mono = rawVal === "true" || rawVal === "1";
    } else if (isNumericProp(key)) {
      const n = parseNumberStrict(rawVal);
      if (n === undefined) errors.push({ line, message: `Invalid numeric value for '${key}': '${rawVal}'.` });
      else el.props[key] = n;
    } else {
      errors.push({ line, message: `Unknown property '${key}' on '${kind}'.` });
    }
  }

  return el;
}

export function parseMotionDsl(source: string): MotionParseResult {
  const errors: MotionValidationError[] = [];
  const rawLines = source.split(/\r?\n/);

  let header: MotionSceneHeader | undefined;
  const sfx: MotionSfxCue[] = [];
  const roots: MutableElement[] = [];
  const stack: Array<{ indent: number; el: MutableElement }> = [];

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const rawLine = rawLines[idx] ?? "";
    const lineNum = idx + 1;
    const trimmed = rawLine.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;

    const indent = rawLine.search(/\S/);
    const tokens = tokenizeLine(trimmed);
    const head = tokens[0];
    if (!head) continue;

    if (head === "canvas" || head === "video") {
      if (header !== undefined) {
        errors.push({ line: lineNum, message: "Duplicate canvas/video header line." });
        continue;
      }
      header = parseHeaderLine(tokens, lineNum, errors);
      continue;
    }

    if (head === "sfx") {
      const cue = parseSfxLine(tokens, lineNum, errors);
      if (cue) sfx.push(cue);
      continue;
    }

    if (header === undefined) {
      errors.push({ line: lineNum, message: "First non-comment line must be 'canvas WxH ...'." });
      continue;
    }

    // Pop stack until we find a parent with strictly smaller indentation
    while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? 0) >= indent) {
      stack.pop();
    }

    const parent = stack[stack.length - 1]?.el;
    if (parent && indent > (stack[stack.length - 1]?.indent ?? 0) && isNumericProp(head)) {
      const track = parseTrackLine(tokens, lineNum, errors);
      if (track) parent.tracks.push(track);
      continue;
    }

    if (isElementKind(head)) {
      const el = parseElementLine(tokens, lineNum, errors);
      if (!el) continue;
      if (parent && (parent.kind === "group" || parent.kind === "repeat")) {
        parent.children.push(el);
      } else {
        roots.push(el);
      }
      stack.push({ indent, el });
      continue;
    }

    if (isNumericProp(head)) {
      errors.push({ line: lineNum, message: `Track '${head}' has no parent element.` });
    } else {
      errors.push({ line: lineNum, message: `Unknown directive '${head}'.` });
    }
  }

  if (header === undefined && errors.length === 0) {
    errors.push({ line: 1, message: "Empty .motion file: missing 'canvas WxH ...' header." });
  }

  if (errors.length > 0 || !header) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    scene: {
      header,
      sfx,
      elements: roots,
    },
  };
}
