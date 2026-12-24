import {
  evaluateTrack,
  isMotionEase,
  type MotionEase,
  type MotionKeyframe,
  type MotionTrack as BaseMotionTrack,
} from "./motion-eval";

export * from "./motion-eval";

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

export interface MotionTrack extends BaseMotionTrack {
  readonly prop: MotionNumericProp;
}

export interface MotionElement {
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
  children: MotionElement[];
}

export interface MotionSfxCue {
  kind: MotionSfxKind;
  line: number;
  at: number;
  to?: number;
  gain: number;
  freq?: number;
  len?: number;
}

export interface MotionSceneHeader {
  width: number;
  height: number;
  fps: number;
  duration: number;
  bg: string;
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

const ELEMENT_SET = new Set<string>([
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
const SFX_SET = new Set<string>([
  "boom",
  "hit",
  "tick",
  "pluck",
  "whoosh",
  "rise",
  "typing",
  "bed",
]);
const ALIGN_SET = new Set<string>(["left", "center", "right", "num"]);
const NUMERIC_PROPS = new Set<string>([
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

const isElementKind = (v: string): v is MotionElementKind => ELEMENT_SET.has(v);
const isSfxKind = (v: string): v is MotionSfxKind => SFX_SET.has(v);
const isNumericProp = (v: string): v is MotionNumericProp => NUMERIC_PROPS.has(v);
const isAlign = (v: string): v is MotionTextAlign => ALIGN_SET.has(v);

export function getElementProp(
  el: MotionElement,
  prop: MotionNumericProp,
  fallback: number,
  timeSec: number,
  repeatIndex = 0,
  repeatDt = 0,
): number {
  const track = el.tracks.find((tr) => tr.prop === prop);
  if (track) {
    const delay = repeatIndex * (track.dt > 0 ? track.dt : repeatDt);
    return evaluateTrack(track, timeSec, delay);
  }
  return el.props[prop] ?? fallback;
}

function stripQuotes(token: string): string {
  return token.startsWith('"') && token.endsWith('"') && token.length >= 2
    ? token.slice(1, -1)
    : token;
}

function parseNumberStrict(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function tokenizeLine(raw: string): string[] {
  const matches = raw.match(/"(?:\\.|[^"\\])*"|\S+/g);
  return matches ?? [];
}

function forEachKv(
  tokens: readonly string[],
  startIdx: number,
  line: number,
  errors: MotionValidationError[],
  onPair: (key: string, val: string) => void,
): void {
  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    const eq = tok.indexOf("=");
    if (eq === -1) {
      errors.push({ line, message: `Expected key=value option, got '${tok}'.` });
      continue;
    }
    onPair(tok.slice(0, eq), stripQuotes(tok.slice(eq + 1)));
  }
}

function parseHeaderLine(
  tokens: readonly string[],
  line: number,
  errors: MotionValidationError[],
): MotionSceneHeader | undefined {
  const dims = /^(\d+)x(\d+)$/.exec(tokens[1] ?? "");
  if (!dims?.[1] || !dims[2]) {
    errors.push({ line, message: "Invalid canvas size (expected WxH, e.g. 1080x1920)." });
    return undefined;
  }
  const header: MotionSceneHeader = {
    width: Number.parseInt(dims[1], 10),
    height: Number.parseInt(dims[2], 10),
    fps: 30,
    duration: 4,
    bg: "transparent",
  };

  const numBounds: Readonly<Record<string, readonly ["fps" | "duration", number, number]>> = {
    fps: ["fps", 1, 120],
    duration: ["duration", Number.EPSILON, 120],
  };
  const applyHeader = (key: string, val: string): void => {
    if (key === "bg") {
      header.bg = val;
      return;
    }
    const spec = numBounds[key];
    const n = parseNumberStrict(val);
    if (spec && n !== undefined && n >= spec[1] && n <= spec[2]) {
      header[spec[0]] = n;
      return;
    }
    errors.push({ line, message: `Invalid header option '${key}=${val}'.` });
  };
  forEachKv(tokens, 2, line, errors, applyHeader);
  return header;
}

const SFX_NUM_FIELDS: Readonly<Record<string, "at" | "to" | "gain" | "freq" | "len">> = {
  at: "at",
  to: "to",
  gain: "gain",
  f: "freq",
  len: "len",
};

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
  const cue: MotionSfxCue = { kind, line, at: 0, gain: 1 };
  forEachKv(tokens, 2, line, errors, (key, val) => {
    const field = SFX_NUM_FIELDS[key];
    const num = parseNumberStrict(val);
    if (!field || num === undefined) {
      errors.push({ line, message: `Invalid sfx option '${key}=${val}'.` });
      return;
    }
    cue[field] = num;
  });
  return cue;
}

interface TrackDraft {
  readonly keys: MotionKeyframe[];
  ease: MotionEase;
  dt: number;
}

function applyKeyframeToken(
  tok: string,
  line: number,
  draft: TrackDraft,
  errors: MotionValidationError[],
): void {
  const [rawT = "", rawV = ""] = tok.split(":");
  const time = parseNumberStrict(rawT);
  const value = parseNumberStrict(rawV);
  if (time !== undefined && value !== undefined) draft.keys.push({ time, value });
  else errors.push({ line, message: `Invalid keyframe '${tok}' (expected time:value).` });
}

function applyTrackToken(
  tok: string,
  line: number,
  draft: TrackDraft,
  errors: MotionValidationError[],
): void {
  if (tok.startsWith("dt=")) {
    const n = parseNumberStrict(tok.slice(3));
    if (n !== undefined) draft.dt = n;
    else errors.push({ line, message: `Invalid dt value '${tok}'.` });
    return;
  }
  if (tok.includes(":")) {
    applyKeyframeToken(tok, line, draft, errors);
    return;
  }
  if (isMotionEase(tok)) {
    draft.ease = tok;
    return;
  }
  errors.push({ line, message: `Unknown track token or easing '${tok}'.` });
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
  const draft: TrackDraft = { keys: [], ease: "linear", dt: 0 };
  for (let i = 1; i < tokens.length; i += 1) {
    applyTrackToken(tokens[i] ?? "", line, draft, errors);
  }
  if (draft.keys.length === 0) {
    errors.push({ line, message: `Track '${prop}' requires at least one time:value keyframe.` });
    return undefined;
  }
  draft.keys.sort((a, b) => a.time - b.time);
  return { prop, keys: draft.keys, ease: draft.ease, dt: draft.dt };
}

const ELEMENT_META_SETTERS: Readonly<Record<string, (el: MotionElement, val: string) => boolean>> =
  {
    fill: (el, val) => {
      el.fill = val;
      return true;
    },
    stroke: (el, val) => {
      const n = parseNumberStrict(val);
      if (n !== undefined) el.strokeWidth = n;
      else el.stroke = val;
      return true;
    },
    align: (el, val) => {
      if (!isAlign(val)) return false;
      el.align = val;
      return true;
    },
    lease: (el, val) => {
      if (!isMotionEase(val)) return false;
      el.lease = val;
      return true;
    },
    mono: (el, val) => {
      el.mono = val === "true" || val === "1";
      return true;
    },
  };

function applyNumericOption(el: MotionElement, key: string, val: string): boolean {
  const num = parseNumberStrict(val);
  if (num === undefined) return false;
  if (key === "strokeWidth") {
    el.strokeWidth = num;
    return true;
  }
  if (key === "weight") {
    el.fontWeight = num;
    return true;
  }
  if (isNumericProp(key)) {
    el.props[key] = num;
    return true;
  }
  return false;
}

function applyElementOption(
  el: MotionElement,
  key: string,
  val: string,
  line: number,
  errors: MotionValidationError[],
): void {
  const metaSetter = ELEMENT_META_SETTERS[key];
  if (metaSetter?.(el, val)) return;
  if (applyNumericOption(el, key, val)) return;
  errors.push({ line, message: `Invalid property '${key}=${val}' on '${el.kind}'.` });
}

function parseElementLine(
  tokens: readonly string[],
  line: number,
  errors: MotionValidationError[],
): MotionElement | undefined {
  const kind = tokens[0];
  if (!kind || !isElementKind(kind)) {
    errors.push({ line, message: `Unknown element '${kind ?? ""}'.` });
    return undefined;
  }
  const el: MotionElement = {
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
    if (!firstArg?.startsWith('"')) {
      errors.push({ line, message: 'text element requires a quoted string, e.g. text "Hello".' });
    } else {
      el.text = stripQuotes(firstArg);
      startIdx = 2;
    }
  }
  forEachKv(tokens, startIdx, line, errors, (key, val) =>
    applyElementOption(el, key, val, line, errors),
  );
  return el;
}

interface ParserState {
  header?: MotionSceneHeader;
  readonly sfx: MotionSfxCue[];
  readonly roots: MotionElement[];
  readonly stack: Array<{ indent: number; el: MotionElement }>;
  readonly errors: MotionValidationError[];
}

function popIndentStack(
  stack: ParserState["stack"],
  indent: number,
): { indent: number; el: MotionElement } | undefined {
  while (stack.length > 0) {
    const last = stack[stack.length - 1];
    if (!last || last.indent < indent) break;
    stack.pop();
  }
  return stack[stack.length - 1];
}

function attachElement(
  state: ParserState,
  top: { indent: number; el: MotionElement } | undefined,
  indent: number,
  el: MotionElement,
): void {
  const isContainer = top && (top.el.kind === "group" || top.el.kind === "repeat");
  if (isContainer) top.el.children.push(el);
  else state.roots.push(el);
  state.stack.push({ indent, el });
}

function processBodyLine(
  state: ParserState,
  head: string,
  tokens: readonly string[],
  indent: number,
  lineNum: number,
): void {
  const top = popIndentStack(state.stack, indent);
  if (top && indent > top.indent && isNumericProp(head)) {
    const track = parseTrackLine(tokens, lineNum, state.errors);
    if (track) top.el.tracks.push(track);
    return;
  }
  if (isElementKind(head)) {
    const el = parseElementLine(tokens, lineNum, state.errors);
    if (el) attachElement(state, top, indent, el);
    return;
  }
  state.errors.push({ line: lineNum, message: `Unknown or misplaced directive '${head}'.` });
}

function processHeaderOrSfx(
  state: ParserState,
  head: string,
  tokens: readonly string[],
  lineNum: number,
): boolean {
  if (head === "canvas" || head === "video") {
    if (state.header) state.errors.push({ line: lineNum, message: "Duplicate header line." });
    else state.header = parseHeaderLine(tokens, lineNum, state.errors);
    return true;
  }
  if (head === "sfx") {
    const cue = parseSfxLine(tokens, lineNum, state.errors);
    if (cue) state.sfx.push(cue);
    return true;
  }
  return false;
}

function processLine(state: ParserState, rawLine: string, lineNum: number): void {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.startsWith("#")) return;
  const tokens = tokenizeLine(trimmed);
  const head = tokens[0];
  if (!head || processHeaderOrSfx(state, head, tokens, lineNum)) return;
  if (!state.header) {
    state.errors.push({ line: lineNum, message: "First line must be 'canvas WxH ...'." });
    return;
  }
  processBodyLine(state, head, tokens, rawLine.search(/\S/), lineNum);
}

export function parseMotionDsl(source: string): MotionParseResult {
  const state: ParserState = { sfx: [], roots: [], stack: [], errors: [] };
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    processLine(state, lines[i] ?? "", i + 1);
  }
  if (!state.header && state.errors.length === 0) {
    state.errors.push({ line: 1, message: "Empty .motion file: missing 'canvas WxH ...'." });
  }
  if (state.errors.length > 0 || !state.header) {
    return { ok: false, errors: state.errors };
  }
  return { ok: true, scene: { header: state.header, sfx: state.sfx, elements: state.roots } };
}
