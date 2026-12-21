export interface VisualLine {
  text: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Normalize pasted/typed text for the multiline intent field:
 * - `\r\n` and `\r` normalize to `\n`
 * - `\t` expands to two spaces
 * - printable characters and `\n` are preserved; other control chars are dropped
 */
function sanitizeMultilineText(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let out = "";
  for (const ch of normalized) {
    const code = ch.charCodeAt(0);
    if (ch === "\n") out += "\n";
    else if (ch === "\t") out += "  ";
    else if (code >= 0x20 && code !== 0x7f) out += ch;
  }
  return out;
}

/**
 * Wrap `text` into visual lines of at most `maxWidth` columns while preserving
 * exact character offsets in `text` so cursor placement and editing map 1:1.
 */
function wrapParagraph(
  text: string,
  paraStart: number,
  paraEnd: number,
  width: number,
): VisualLine[] {
  if (paraStart === paraEnd) {
    return [{ text: "", startOffset: paraStart, endOffset: paraStart }];
  }
  const out: VisualLine[] = [];
  let offset = paraStart;
  while (offset < paraEnd) {
    if (paraEnd - offset <= width) {
      out.push({ text: text.slice(offset, paraEnd), startOffset: offset, endOffset: paraEnd });
      break;
    }
    const slice = text.slice(offset, offset + width);
    const lastSpace = slice.lastIndexOf(" ");
    const step = lastSpace > 0 ? lastSpace + 1 : width;
    out.push({
      text: text.slice(offset, offset + step),
      startOffset: offset,
      endOffset: offset + step,
    });
    offset += step;
  }
  return out;
}

export function wrapIntentLines(text: string, maxWidth: number): VisualLine[] {
  const width = Math.max(10, Math.floor(maxWidth));
  const lines: VisualLine[] = [];
  let paraStart = 0;

  while (paraStart <= text.length) {
    const nlIdx = text.indexOf("\n", paraStart);
    const paraEnd = nlIdx === -1 ? text.length : nlIdx;
    lines.push(...wrapParagraph(text, paraStart, paraEnd, width));
    if (nlIdx === -1) break;
    paraStart = nlIdx + 1;
  }

  return lines;
}

export function cursorLineAndCol(
  lines: readonly VisualLine[],
  cursor: number,
): { lineIndex: number; col: number } {
  if (lines.length === 0) return { lineIndex: 0, col: 0 };
  const clamped = Math.max(0, cursor);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1];
    // Prefer the start of the next line on a soft wrap boundary (no '\n' gap).
    if (next && next.startOffset === line.endOffset && clamped >= next.startOffset) {
      continue;
    }
    if (clamped >= line.startOffset && clamped <= line.endOffset) {
      return { lineIndex: i, col: clamped - line.startOffset };
    }
  }
  const last = lines[lines.length - 1]!;
  return { lineIndex: lines.length - 1, col: Math.max(0, clamped - last.startOffset) };
}

function moveCursorVertical(text: string, cursor: number, maxWidth: number, delta: -1 | 1): number {
  const lines = wrapIntentLines(text, maxWidth);
  const { lineIndex, col } = cursorLineAndCol(lines, cursor);
  const targetIndex = Math.max(0, Math.min(lines.length - 1, lineIndex + delta));
  if (targetIndex === lineIndex) {
    return delta < 0 ? 0 : text.length;
  }
  const target = lines[targetIndex]!;
  const targetCol = Math.min(col, target.text.length);
  return target.startOffset + targetCol;
}

function moveCursorLineEdge(text: string, cursor: number, edge: "start" | "end"): number {
  const clamped = Math.max(0, Math.min(text.length, cursor));
  if (edge === "start") {
    const prevNl = text.lastIndexOf("\n", Math.max(0, clamped - 1));
    return clamped === 0 || text[clamped - 1] === "\n" ? clamped : prevNl + 1;
  }
  const nextNl = text.indexOf("\n", clamped);
  return nextNl === -1 ? text.length : nextNl;
}

function deleteWordBackward(text: string, cursor: number): { text: string; cursor: number } {
  const clamped = Math.max(0, Math.min(text.length, cursor));
  if (clamped === 0) return { text, cursor: 0 };
  let start = clamped;
  if (text[start - 1] === "\n") {
    start--;
  } else {
    while (start > 0 && text[start - 1] === " ") start--;
    while (start > 0 && text[start - 1] !== " " && text[start - 1] !== "\n") start--;
  }
  return {
    text: text.slice(0, start) + text.slice(clamped),
    cursor: start,
  };
}

export type IntentEditorAction =
  | { kind: "intentInsert"; text: string }
  | { kind: "intentBackspace" }
  | { kind: "intentMove"; delta: -1 | 1 }
  | { kind: "intentMoveVertical"; delta: -1 | 1; maxWidth: number }
  | { kind: "intentLineEdge"; edge: "start" | "end" }
  | { kind: "intentDeleteWord" }
  | { kind: "intentClear" }
  | { kind: "confirm" };

export interface IntentKeyInput {
  return?: boolean;
  shift?: boolean;
  meta?: boolean;
  ctrl?: boolean;
  leftArrow?: boolean;
  rightArrow?: boolean;
  upArrow?: boolean;
  downArrow?: boolean;
  backspace?: boolean;
  delete?: boolean;
}

const INTENT_CTRL_ACTIONS: Record<string, IntentEditorAction> = {
  j: { kind: "intentInsert", text: "\n" },
  a: { kind: "intentLineEdge", edge: "start" },
  e: { kind: "intentLineEdge", edge: "end" },
  u: { kind: "intentClear" },
  w: { kind: "intentDeleteWord" },
};

function intentNavAction(key: IntentKeyInput, maxWidth: number): IntentEditorAction | null {
  if (key.leftArrow) return { kind: "intentMove", delta: -1 };
  if (key.rightArrow) return { kind: "intentMove", delta: 1 };
  if (key.upArrow) return { kind: "intentMoveVertical", delta: -1, maxWidth };
  if (key.downArrow) return { kind: "intentMoveVertical", delta: 1, maxWidth };
  return null;
}

export function intentActionFromKey(
  input: string,
  key: IntentKeyInput,
  maxWidth: number,
): IntentEditorAction | null {
  if (key.return) {
    return key.shift || key.meta ? { kind: "intentInsert", text: "\n" } : { kind: "confirm" };
  }
  if (key.ctrl) return INTENT_CTRL_ACTIONS[input] ?? null;
  const nav = intentNavAction(key, maxWidth);
  if (nav) return nav;
  if (key.backspace || key.delete) return { kind: "intentBackspace" };
  if (!input || key.meta) return null;
  const clean = sanitizeMultilineText(input);
  return clean ? { kind: "intentInsert", text: clean } : null;
}

export interface IntentBuffer {
  intent: string;
  intentCursor: number;
  intentFromCache: boolean;
}

export type IntentEditAction = Exclude<IntentEditorAction, { kind: "confirm" }>;

function clampPos(pos: number, len: number): number {
  return Math.max(0, Math.min(len, pos));
}

function insertAtCursor(buf: IntentBuffer, text: string): IntentBuffer {
  const pos = clampPos(buf.intentCursor, buf.intent.length);
  return {
    ...buf,
    intent: buf.intent.slice(0, pos) + text + buf.intent.slice(pos),
    intentCursor: pos + text.length,
  };
}

function backspaceAtCursor(buf: IntentBuffer): IntentBuffer {
  const pos = clampPos(buf.intentCursor, buf.intent.length);
  if (pos === 0) return buf;
  return {
    ...buf,
    intent: buf.intent.slice(0, pos - 1) + buf.intent.slice(pos),
    intentCursor: pos - 1,
  };
}

function moveHorizontal(buf: IntentBuffer, delta: -1 | 1): IntentBuffer {
  const next = clampPos(buf.intentCursor + delta, buf.intent.length);
  return next === buf.intentCursor ? buf : { ...buf, intentCursor: next };
}

function moveVertical(buf: IntentBuffer, delta: -1 | 1, maxWidth: number): IntentBuffer {
  const next = moveCursorVertical(buf.intent, buf.intentCursor, maxWidth, delta);
  return next === buf.intentCursor ? buf : { ...buf, intentCursor: next };
}

function moveEdge(buf: IntentBuffer, edge: "start" | "end"): IntentBuffer {
  const next = moveCursorLineEdge(buf.intent, buf.intentCursor, edge);
  return next === buf.intentCursor ? buf : { ...buf, intentCursor: next };
}

export function applyIntentEditAction(buf: IntentBuffer, action: IntentEditAction): IntentBuffer {
  switch (action.kind) {
    case "intentInsert":
      return insertAtCursor(buf, action.text);
    case "intentBackspace":
      return backspaceAtCursor(buf);
    case "intentMove":
      return moveHorizontal(buf, action.delta);
    case "intentMoveVertical":
      return moveVertical(buf, action.delta, action.maxWidth);
    case "intentLineEdge":
      return moveEdge(buf, action.edge);
    case "intentDeleteWord": {
      const { text, cursor } = deleteWordBackward(buf.intent, buf.intentCursor);
      return { ...buf, intent: text, intentCursor: cursor };
    }
    case "intentClear":
      return { intent: "", intentCursor: 0, intentFromCache: false };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
