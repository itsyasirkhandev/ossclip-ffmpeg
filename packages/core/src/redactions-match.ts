import { MIN_REDACTION_RECT_SIZE, type RedactionRect } from "./redactions-schema";
import { collectPiiCardSpans, DEFAULT_PII_PATTERNS } from "./redactions-pii";

export const DEFAULT_SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/,
  /\bBearer\s+([A-Za-z0-9._~+/=-]{12,})\b/i,
  /(?:^|\b)[A-Za-z0-9_]*(?:api_?key|secret|token|pass(?:word|wd)?|pwd|credential|private_?key|access_?key|auth_?key|partner_?key|database_url|connection_string|dsn)(?:_?\d+)?\s*[:=]\s*["']?([^\s"']{4,}(?:["'][^\s"']+)*(?:\s+@\S+)?)/i,
  /(?:^|\b)(?:password|passcode|passphrase)\s+(?=\S*[0-9@#$%^&*()_+=[\]{}|\\<>~`!/?-])([^\s]{6,})/i,
  /(?:^|\b)(?:[A-Za-z0-9_]*_)?key(?:_?\d+)?\s*[:=]\s*["']?([^\s"']{4,})["']?/i,
];

export interface OcrWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  conf?: number;
  lineId?: number | string;
}

export interface MatchSecretTokensOptions {
  texts?: readonly string[];
  patterns?: readonly RegExp[];
  includeDefaults?: boolean;
  includePii?: boolean;
  padFrac?: number;
}

export const DEFAULT_MATCH_PAD_FRAC = 0.01;
export const REDACTION_MATCHER_VERSION = 6;

const REJECTED_SHAPE_PATTERNS = [
  /^(?:https?|htips|ftp):?\/\//i,
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\//i,
  /^\/(?:[A-Za-z0-9._-]+\/)+/,
  /^[A-Za-z]:\\/,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^\d{4}-\d{2}-\d{2}[T_]\d{2}[:-]\d{2}/,
];
const TOKEN_CHAR_RE = /^[A-Za-z0-9_@+/-]+={0,2}$/;
const HEX_ONLY_RE = /^[0-9a-fA-F]+$/;
const SLASH_WORD_RE = /(?:^|\/)[a-z]{4,}(?:-[a-z]{3,})*(?:\/|$)/;

function shannonEntropy(text: string): number {
  const counts = new Map<string, number>();
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function charClass(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code >= 65 && code <= 90) return 1;
  if (code >= 97 && code <= 122) return 2;
  if (code >= 48 && code <= 57) return 3;
  return 4;
}

interface TokenCharStats {
  hasLower: boolean;
  hasUpper: boolean;
  digits: number;
  transitions: number;
  maxLowerRun: number;
}

function isRejectedSecretShape(s: string): boolean {
  if (s.length < 20 || s.length > 256 || s.includes(".")) return true;
  if (!TOKEN_CHAR_RE.test(s)) return true;
  if (REJECTED_SHAPE_PATTERNS.some((re) => re.test(s))) return true;
  return s.includes("/") && SLASH_WORD_RE.test(s);
}

function applyCharClass(stats: TokenCharStats, cls: number): void {
  if (cls === 1) stats.hasUpper = true;
  else if (cls === 2) stats.hasLower = true;
  else if (cls === 3) stats.digits++;
}

function measureTokenStats(s: string): TokenCharStats {
  const stats: TokenCharStats = {
    hasLower: false,
    hasUpper: false,
    digits: 0,
    transitions: 0,
    maxLowerRun: 0,
  };
  let lowerRun = 0;
  let prevCls = 0;

  for (let i = 0; i < s.length; i++) {
    const cls = charClass(s[i]!);
    applyCharClass(stats, cls);
    lowerRun = cls === 2 ? lowerRun + 1 : 0;
    if (lowerRun > stats.maxLowerRun) stats.maxLowerRun = lowerRun;
    if (prevCls !== 0 && cls !== prevCls) stats.transitions++;
    prevCls = cls;
  }
  return stats;
}

function isLikelyCamelIdentifier(s: string, stats: TokenCharStats, camelWordRuns: number): boolean {
  if (s.includes("_") || s.includes("-") || stats.digits > 3) return false;
  return stats.maxLowerRun >= 10 || camelWordRuns >= 2;
}

function matchesSingleDigitTail(
  stats: TokenCharStats,
  entropy: number,
  camelWordRuns: number,
): boolean {
  return (
    stats.digits === 1 &&
    entropy >= 3.9 &&
    stats.transitions >= 6 &&
    camelWordRuns === 0 &&
    stats.maxLowerRun <= 5
  );
}

function matchesMixedCaseSecret(
  stats: TokenCharStats,
  entropy: number,
  camelWordRuns: number,
): boolean {
  if (!stats.hasUpper || !stats.hasLower) return false;
  if (stats.digits >= 2 && entropy >= 3.7 && stats.transitions >= 5) return true;
  return matchesSingleDigitTail(stats, entropy, camelWordRuns);
}

function meetsDigitHeavyThreshold(
  length: number,
  minLength: number,
  minEntropy: number,
  stats: TokenCharStats,
  entropy: number,
): boolean {
  const hasLetter = stats.hasLower || stats.hasUpper;
  return (
    length >= minLength &&
    stats.digits >= 6 &&
    hasLetter &&
    entropy >= minEntropy &&
    stats.transitions >= 6
  );
}

export function looksLikeHighEntropySecret(rawToken: string): boolean {
  const s = rawToken.replace(/^["'([{<`]+|["'.,;:)\]}>`]+$/g, "");
  if (isRejectedSecretShape(s)) return false;

  const stats = measureTokenStats(s);
  const entropy = shannonEntropy(s);
  if (HEX_ONLY_RE.test(s)) return meetsDigitHeavyThreshold(s.length, 32, 3.4, stats, entropy);

  const camelWordRuns = s.match(/[A-Z][a-z]{4,}/g)?.length ?? 0;
  if (isLikelyCamelIdentifier(s, stats, camelWordRuns)) return false;
  if (matchesMixedCaseSecret(stats, entropy, camelWordRuns)) return true;

  return meetsDigitHeavyThreshold(s.length, 28, 3.6, stats, entropy);
}

function enforceMinAxisSpan(start: number, end: number): { pos: number; size: number } {
  const size = end - start;
  if (size >= MIN_REDACTION_RECT_SIZE) return { pos: start, size };
  const center = (start + end) / 2;
  const clamped = Math.max(
    0,
    Math.min(1 - MIN_REDACTION_RECT_SIZE, center - MIN_REDACTION_RECT_SIZE / 2),
  );
  return { pos: clamped, size: MIN_REDACTION_RECT_SIZE };
}

function isRectAlreadyNormalized(rect: { x: number; y: number; w: number; h: number }): boolean {
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.w <= 1 &&
    rect.y + rect.h <= 1 &&
    rect.w >= MIN_REDACTION_RECT_SIZE &&
    rect.h >= MIN_REDACTION_RECT_SIZE
  );
}

export function clampAndPadRect(
  rect: { x: number; y: number; w: number; h: number },
  padFrac: number,
): RedactionRect {
  const pad = Math.max(0, padFrac);
  if (pad === 0 && isRectAlreadyNormalized(rect)) {
    return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  }
  const rawLeft = Math.max(0, Math.min(1, rect.x));
  const rawTop = Math.max(0, Math.min(1, rect.y));
  const rawRight = Math.max(rawLeft, Math.min(1, rect.x + rect.w));
  const rawBottom = Math.max(rawTop, Math.min(1, rect.y + rect.h));

  const hx = enforceMinAxisSpan(Math.max(0, rawLeft - pad), Math.min(1, rawRight + pad));
  const vy = enforceMinAxisSpan(Math.max(0, rawTop - pad), Math.min(1, rawBottom + pad));
  return { x: hx.pos, y: vy.pos, w: hx.size, h: vy.size };
}

export function unionRect(a: RedactionRect, b: RedactionRect): RedactionRect {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function rectIoU(a: RedactionRect, b: RedactionRect): number {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.w, b.x + b.w);
  const iy1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function rectsWithinGap(a: RedactionRect, b: RedactionRect, gapFrac: number): boolean {
  return !(
    a.x + a.w + gapFrac < b.x ||
    b.x + b.w + gapFrac < a.x ||
    a.y + a.h + gapFrac < b.y ||
    b.y + b.h + gapFrac < a.y
  );
}

function absorbNeighbors(
  seed: RedactionRect,
  pending: RedactionRect[],
  gapFrac: number,
): { rect: RedactionRect; merged: boolean } {
  let cur = seed;
  let merged = false;
  for (let i = 0; i < pending.length;) {
    const other = pending[i]!;
    if (rectsWithinGap(cur, other, gapFrac) || rectIoU(cur, other) >= 0.5) {
      cur = unionRect(cur, other);
      pending.splice(i, 1);
      merged = true;
    } else {
      i++;
    }
  }
  return { rect: cur, merged };
}

export function mergeAdjacentRects(
  rects: readonly RedactionRect[],
  gapFrac = 0.008,
): RedactionRect[] {
  if (rects.length === 0) return [];
  const pending = rects.map((r) => ({ ...r }));
  let changed = true;
  while (changed) {
    changed = false;
    const next: RedactionRect[] = [];
    while (pending.length > 0) {
      const res = absorbNeighbors(pending.shift()!, pending, gapFrac);
      if (res.merged) changed = true;
      next.push(res.rect);
    }
    pending.push(...next);
  }
  return pending;
}

function clusterWordsIntoRows(words: readonly OcrWord[]): OcrWord[][] {
  const sorted = [...words].toSorted((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const rows: OcrWord[][] = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2;
    const targetRow = rows.find((row) => {
      const ref = row[0]!;
      return Math.abs(cy - (ref.y + ref.h / 2)) <= 0.6 * Math.max(w.h, ref.h);
    });
    if (targetRow) targetRow.push(w);
    else rows.push([w]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

function splitRowByColumnGaps(row: readonly OcrWord[]): OcrWord[][] {
  const segments: OcrWord[][] = [];
  let cur: OcrWord[] = [row[0]!];
  for (let i = 1; i < row.length; i++) {
    const prev = cur[cur.length - 1]!;
    const next = row[i]!;
    if (next.x - (prev.x + prev.w) > Math.max(prev.h, next.h) * 3) {
      segments.push(cur);
      cur = [next];
    } else {
      cur.push(next);
    }
  }
  segments.push(cur);
  return segments;
}

function groupWordsIntoLines(words: readonly OcrWord[]): OcrWord[][] {
  const nonEmpty = words.filter((w) => w.text.length > 0 && w.w > 0 && w.h > 0);
  if (nonEmpty.length === 0) return [];
  return clusterWordsIntoRows(nonEmpty).flatMap(splitRowByColumnGaps);
}

interface PositionedWord {
  word: OcrWord;
  start: number;
  end: number;
}

function sliceWordRect(
  word: OcrWord,
  localStart: number,
  localEnd: number,
): { x: number; y: number; w: number; h: number } {
  if (localStart === 0 && localEnd === word.text.length) {
    return { x: word.x, y: word.y, w: word.w, h: word.h };
  }
  const x0 = word.x + word.w * (localStart / word.text.length);
  const x1 = word.x + word.w * (localEnd / word.text.length);
  return { x: x0, y: word.y, w: x1 - x0, h: word.h };
}

function boundingRectOfSlices(
  slices: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
): { x: number; y: number; w: number; h: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of slices) {
    minX = Math.min(minX, s.x);
    minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x + s.w);
    maxY = Math.max(maxY, s.y + s.h);
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function rectFromLineSpan(
  positioned: readonly PositionedWord[],
  targetStart: number,
  targetEnd: number,
): { x: number; y: number; w: number; h: number } | null {
  const slices: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const { word, start, end } of positioned) {
    if (end <= targetStart || start >= targetEnd) continue;
    const localStart = Math.max(0, targetStart - start);
    const localEnd = Math.min(word.text.length, targetEnd - start);
    if (localEnd > localStart) slices.push(sliceWordRect(word, localStart, localEnd));
  }
  if (slices.length === 0) return null;
  if (slices.length === 1) return slices[0]!;
  return boundingRectOfSlices(slices);
}

function buildPositionedLine(lineWords: readonly OcrWord[]): {
  lineText: string;
  positioned: PositionedWord[];
} {
  const positioned: PositionedWord[] = [];
  let lineText = "";
  for (let i = 0; i < lineWords.length; i++) {
    if (i > 0) lineText += " ";
    const word = lineWords[i]!;
    const start = lineText.length;
    lineText += word.text;
    positioned.push({ word, start, end: lineText.length });
  }
  return { lineText, positioned };
}

function extractMatchSpan(m: RegExpExecArray): [number, number] | null {
  const matchIdx = m.index ?? 0;
  const group1 = m[1];
  if (group1 !== undefined && group1.length > 0) {
    const g1Span = m.indices?.[1];
    if (g1Span) return [g1Span[0], g1Span[1]];
    const rel = m[0].lastIndexOf(group1);
    const s = rel >= 0 ? matchIdx + rel : matchIdx;
    return [s, s + group1.length];
  }
  return m[0].length > 0 ? [matchIdx, matchIdx + m[0].length] : null;
}

function collectPatternSpans(
  lineText: string,
  patterns: readonly RegExp[],
): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const pat of patterns) {
    const baseFlags = pat.flags.replace(/[gy]/g, "");
    const flags = `g${baseFlags}${baseFlags.includes("d") ? "" : "d"}`;
    for (const m of lineText.matchAll(new RegExp(pat.source, flags))) {
      const span = extractMatchSpan(m);
      if (span) spans.push(span);
    }
  }
  return spans;
}

function collectHighEntropySpans(positioned: readonly PositionedWord[]): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const { word, start, end } of positioned) {
    if (!looksLikeHighEntropySecret(word.text)) continue;
    const leadIdx = word.text.search(/[^"'([{<`]/);
    const trailMatch = word.text.match(/["'.,;:)\]}>`]+$/);
    const lead = leadIdx >= 0 ? leadIdx : 0;
    const trail = trailMatch ? trailMatch[0].length : 0;
    if (end - trail > start + lead) spans.push([start + lead, end - trail]);
  }
  return spans;
}

function collectLiteralSpans(lineText: string, texts: readonly string[]): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const needle of texts) {
    let from = 0;
    while (from <= lineText.length - needle.length) {
      const idx = lineText.indexOf(needle, from);
      if (idx === -1) break;
      spans.push([idx, idx + needle.length]);
      from = idx + Math.max(1, needle.length);
    }
  }
  return spans;
}

function collectLineHits(
  lineWords: readonly OcrWord[],
  rawPatterns: readonly RegExp[],
  includeDefaults: boolean,
  includePii: boolean,
  texts: readonly string[],
  padFrac: number,
): RedactionRect[] {
  const { lineText, positioned } = buildPositionedLine(lineWords);
  const spans = [
    ...collectPatternSpans(lineText, rawPatterns),
    ...(includeDefaults ? collectHighEntropySpans(positioned) : []),
    ...(includePii ? collectPiiCardSpans(lineText) : []),
    ...collectLiteralSpans(lineText, texts),
  ];
  const hits: RedactionRect[] = [];
  for (const [start, end] of spans) {
    const raw = rectFromLineSpan(positioned, start, end);
    if (raw) hits.push(clampAndPadRect(raw, padFrac));
  }
  return hits;
}

export function matchSecretTokens(
  words: readonly OcrWord[],
  opts: MatchSecretTokensOptions = {},
): RedactionRect[] {
  const includeDefaults = opts.includeDefaults ?? true;
  const includePii = opts.includePii ?? false;
  const padFrac = opts.padFrac ?? DEFAULT_MATCH_PAD_FRAC;
  const rawPatterns = [
    ...(includeDefaults ? DEFAULT_SECRET_PATTERNS : []),
    ...(includePii ? DEFAULT_PII_PATTERNS : []),
    ...(opts.patterns ?? []),
  ];
  const texts = (opts.texts ?? []).filter((t) => t.length > 0);
  const rawHits = groupWordsIntoLines(words).flatMap((line) =>
    collectLineHits(line, rawPatterns, includeDefaults, includePii, texts, padFrac),
  );
  return mergeAdjacentRects(rawHits);
}
