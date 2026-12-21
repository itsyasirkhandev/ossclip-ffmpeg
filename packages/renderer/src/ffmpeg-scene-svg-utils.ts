import { chatBubbles, chatMetrics } from "@clipyk/scenes/geometry";
import type { Theme } from "@clipyk/core/browser";

export type ElementEdits =
  | Readonly<Record<string, { dx?: number; dy?: number; scale?: number; hidden?: boolean }>>
  | undefined;

export interface RenderedBlock {
  body: string;
  height: number;
}

export interface RenderContext {
  props: Readonly<Record<string, unknown>>;
  theme: Theme;
  width: number;
  height: number;
  edits: ElementEdits;
  screenshotDataUri?: string;
}

export const CHAR_W_BOLD = 0.58;
export const CHAR_W_UPPER = 0.72;
export const CHAR_W_MONO = 0.62;

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(2)).toString() : "0";
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

export function compensateEdits(edits: ElementEdits, renderScale: number): ElementEdits {
  if (!edits || renderScale === 1) return edits;
  const result: Record<string, NonNullable<ElementEdits>[string]> = {};
  for (const [id, edit] of Object.entries(edits)) {
    result[id] = {
      ...edit,
      ...(edit.dx !== undefined ? { dx: edit.dx / renderScale } : {}),
      ...(edit.dy !== undefined ? { dy: edit.dy / renderScale } : {}),
    };
  }
  return result;
}

export function isHidden(edits: ElementEdits, id: string): boolean {
  return edits?.[id]?.hidden === true;
}

function buildEditTransform(
  edit: NonNullable<ElementEdits>[string],
  cx: number,
  cy: number,
): string | null {
  const dx = edit.dx ?? 0;
  const dy = edit.dy ?? 0;
  const scale = edit.scale ?? 1;
  if (scale !== 1) {
    return `translate(${fmt(cx + dx)} ${fmt(cy + dy)}) scale(${fmt(scale)}) translate(${fmt(-cx)} ${fmt(-cy)})`;
  }
  return dx !== 0 || dy !== 0 ? `translate(${fmt(dx)} ${fmt(dy)})` : null;
}

export function wrapWithEdit(
  content: string,
  edits: ElementEdits,
  id: string,
  cx: number,
  cy: number,
): string {
  const edit = edits?.[id];
  if (!edit || edit.hidden) return content;
  const transform = buildEditTransform(edit, cx, cy);
  return transform ? `<g transform="${transform}">${content}</g>` : content;
}

export function estimateTextWidth(
  text: string,
  fontSize: number,
  charW: number,
  letterSpacingEm = 0,
): number {
  return text.length * fontSize * (charW + letterSpacingEm);
}

function splitLongWord(word: string, maxChars: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < word.length; i += maxChars) {
    chunks.push(word.slice(i, i + maxChars));
  }
  return chunks;
}

function appendWordToLines(
  lines: string[],
  current: string,
  word: string,
  maxChars: number,
): string {
  if (word.length > maxChars) {
    if (current) lines.push(current);
    lines.push(...splitLongWord(word, maxChars));
    return "";
  }
  const candidate = current ? `${current} ${word}` : word;
  if (candidate.length <= maxChars) return candidate;
  if (current) lines.push(current);
  return word;
}

function wrapParagraph(para: string, maxChars: number): string[] {
  const words = para.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    current = appendWordToLines(lines, current, word, maxChars);
  }
  if (current) lines.push(current);
  return lines;
}

export function wrapText(
  text: string,
  maxWidthPx: number,
  fontSize: number,
  charW: number,
  letterSpacingEm = 0,
): string[] {
  const effectiveCharW = Math.max(1, fontSize * (charW + letterSpacingEm));
  const maxChars = Math.max(1, Math.floor(maxWidthPx / effectiveCharW));
  const lines = text.split(/\r?\n/).flatMap((para) => wrapParagraph(para, maxChars));
  return lines.length > 0 ? lines : [""];
}

export function renderMultilineText(opts: {
  lines: readonly string[];
  x: number;
  y: number;
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  fontWeight: number;
  fill: string;
  anchor: "start" | "middle" | "end";
  letterSpacingEm?: number;
  preserveSpace?: boolean;
}): string {
  const {
    lines,
    x,
    y,
    fontSize,
    lineHeight,
    fontFamily,
    fontWeight,
    fill,
    anchor,
    letterSpacingEm = 0,
    preserveSpace = false,
  } = opts;
  const step = fontSize * lineHeight;
  const baselineOffset = fontSize * 0.8 + (step - fontSize) / 2;
  const spacingAttr =
    letterSpacingEm > 0 ? ` letter-spacing="${fmt(fontSize * letterSpacingEm)}px"` : "";
  const spaceAttr = preserveSpace ? ' xml:space="preserve"' : "";

  return lines
    .map((line, i) => {
      const ly = y + i * step + baselineOffset;
      return `<text x="${fmt(x)}" y="${fmt(ly)}" font-family="${escapeXml(fontFamily)}" font-size="${fmt(fontSize)}" font-weight="${fontWeight}" fill="${escapeXml(fill)}" text-anchor="${anchor}"${spacingAttr}${spaceAttr}>${escapeXml(line)}</text>`;
    })
    .join("");
}

export function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr: number,
  br: number,
  bl: number,
): string {
  const maxR = Math.min(w / 2, h / 2);
  const rTL = Math.max(0, Math.min(tl, maxR));
  const rTR = Math.max(0, Math.min(tr, maxR));
  const rBR = Math.max(0, Math.min(br, maxR));
  const rBL = Math.max(0, Math.min(bl, maxR));
  return [
    `M ${fmt(x + rTL)} ${fmt(y)}`,
    `H ${fmt(x + w - rTR)}`,
    `Q ${fmt(x + w)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + rTR)}`,
    `V ${fmt(y + h - rBR)}`,
    `Q ${fmt(x + w)} ${fmt(y + h)} ${fmt(x + w - rBR)} ${fmt(y + h)}`,
    `H ${fmt(x + rBL)}`,
    `Q ${fmt(x)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - rBL)}`,
    `V ${fmt(y + rTL)}`,
    `Q ${fmt(x)} ${fmt(y)} ${fmt(x + rTL)} ${fmt(y)}`,
    "Z",
  ].join(" ");
}

export function computeChatGeometry(
  props: Record<string, unknown>,
  width: number,
  height: number,
): {
  bubbles: ReturnType<typeof chatBubbles>;
  fontSize: number;
  padSide: number;
  innerW: number;
  maxBubbleW: number;
  padX: number;
  padY: number;
  maxTextW: number;
} {
  const bubbles = chatBubbles(props);
  const fontSize = chatMetrics(
    bubbles.map((b) => b.text),
    { widthPx: width, heightPx: height },
  );
  const padSide = 40;
  const innerW = Math.max(1, width - padSide * 2);
  const maxBubbleW = innerW * 0.82;
  const padX = fontSize * 0.85;
  return {
    bubbles,
    fontSize,
    padSide,
    innerW,
    maxBubbleW,
    padX,
    padY: fontSize * 0.6,
    maxTextW: Math.max(1, maxBubbleW - padX * 2),
  };
}
