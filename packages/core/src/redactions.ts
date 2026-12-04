import { z } from "zod/v4";
import type { TimeMap } from "./timemap";

/**
 * Pure credential redaction contract, secret token matching, frame coalescing,
 * and TimeMap projection.
 *
 * Browser-safe by construction: imports only `zod/v4` and type-only `TimeMap`
 * (zero node built-ins, zero `tesseract.js`), so `@ossclip/core/browser`, the
 * Remotion bundle, the web editor, and the Node OCR detector share one exact
 * schema and resolver.
 */

export const REDACTION_STYLES = ["blur", "pixelate", "solid"] as const;
export const RedactionStyleSchema = z.enum(REDACTION_STYLES);
export type RedactionStyle = z.infer<typeof RedactionStyleSchema>;

/**
 * Minimum normalized dimension (0.5% of frame width/height) so thin token
 * boxes stay valid across schema validation and downstream render filters.
 */
export const MIN_REDACTION_RECT_SIZE = 0.005;

/**
 * Normalized 0..1 bounding box in SOURCE frame coordinates.
 * Validated rather than coerced so malformed user/override boxes fail loudly.
 */
export const RedactionRectSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  w: z.number().finite().min(MIN_REDACTION_RECT_SIZE).max(1),
  h: z.number().finite().min(MIN_REDACTION_RECT_SIZE).max(1),
});
export type RedactionRect = z.infer<typeof RedactionRectSchema>;

export const RedactionSourceSchema = z.enum(["auto", "manual"]);
export type RedactionSource = z.infer<typeof RedactionSourceSchema>;

/**
 * Source-anchored credential redaction region.
 *
 * Anchored in SOURCE seconds (`srcStart`..`srcEnd`) and normalized source-frame
 * coordinates (`rect`) so user cuts and cleanup vetoes never shift a mask off
 * its secret.
 */
export const RedactionSchema = z
  .object({
    id: z.string(),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    style: RedactionStyleSchema.default("blur"),
    label: z.string().optional(),
    source: RedactionSourceSchema.optional(),
  })
  .refine((r) => r.srcEnd > r.srcStart, {
    message: "srcEnd must be greater than srcStart",
  });
export type Redaction = z.infer<typeof RedactionSchema>;
export type RedactionInput = z.input<typeof RedactionSchema>;

/** Redaction projected onto the rendered OUTPUT timeline for renderers. */
export interface ResolvedRedaction {
  id: string;
  outStart: number;
  outEnd: number;
  rect: RedactionRect;
  style: RedactionStyle;
}

const OVERLAP_EPS = 1e-9;

/**
 * Clamp a redaction rect into normalized `[0, 1]` bounds while keeping `w` and
 * `h` at least `MIN_REDACTION_RECT_SIZE` so schema validation never fails.
 */
export function clampRedactionRect(rect: RedactionRect): RedactionRect {
  const w = Math.max(MIN_REDACTION_RECT_SIZE, Math.min(1, rect.w));
  const h = Math.max(MIN_REDACTION_RECT_SIZE, Math.min(1, rect.h));
  const x = Math.max(0, Math.min(1 - w, rect.x));
  const y = Math.max(0, Math.min(1 - h, rect.y));
  return { x, y, w, h };
}

/**
 * Merge auto-detected credential redactions with manual `overrides.json`
 * entries and optional hidden auto-redaction ids. Manual entries override auto
 * entries sharing the same `id`, hidden ids suppress matching auto/manual
 * entries, and remaining manual regions are appended.
 */
export function mergeRedactions(
  autoRedactions: readonly Redaction[],
  manualRedactions: readonly Redaction[],
  hiddenIds: readonly string[] = [],
): Redaction[] {
  const hidden = hiddenIds.length > 0 ? new Set(hiddenIds) : null;
  const overriddenIds =
    manualRedactions.length > 0 ? new Set(manualRedactions.map((r) => r.id)) : null;
  const visibleAuto = autoRedactions.filter(
    (r) => !hidden?.has(r.id) && !overriddenIds?.has(r.id),
  );
  const visibleManual = hidden
    ? manualRedactions.filter((r) => !hidden.has(r.id))
    : [...manualRedactions];
  return [...visibleAuto, ...visibleManual];
}

/**
 * Project source-anchored redactions through `timeMap.spans` onto output time.
 *
 * A span that crosses a cut is split into one entry per surviving kept span;
 * a span inside removed footage is dropped. When an unparsed `RedactionInput`
 * omits `style`, `defaultStyle` (default `"blur"`) supplies it; an explicit
 * `redaction.style` always wins.
 */
export function resolveRedactions(
  redactions: readonly (Redaction | RedactionInput)[],
  timeMap: TimeMap,
  defaultStyle?: RedactionStyle,
): ResolvedRedaction[] {
  const out: ResolvedRedaction[] = [];
  for (const r of redactions) {
    if (!(r.srcEnd > r.srcStart)) continue;
    const style = r.style ?? defaultStyle ?? "blur";
    for (const sp of timeMap.spans) {
      const overlapStart = Math.max(r.srcStart, sp.srcIn);
      const overlapEnd = Math.min(r.srcEnd, sp.srcOut);
      if (overlapEnd - overlapStart <= OVERLAP_EPS) continue;
      out.push({
        id: r.id,
        outStart: sp.outIn + (overlapStart - sp.srcIn),
        outEnd: sp.outIn + (overlapEnd - sp.srcIn),
        rect: r.rect,
        style,
      });
    }
  }
  out.sort((a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd);
  return out;
}

/**
 * Default regexes for API keys, tokens, auth headers, and `.env`/config secret
 * values. Kept without `/g` so shared patterns never carry mutable `lastIndex`.
 *
 * Patterns with a capture group 1 (`Bearer ...`, `KEY=VALUE`) identify ONLY
 * the secret value span so surrounding labels stay readable.
 */
export const DEFAULT_SECRET_PATTERNS: readonly RegExp[] = [
  // Anthropic keys (listed before generic OpenAI sk- for clarity)
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
  // OpenAI keys (sk-..., sk-proj-..., sk-svcacct-...)
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/,
  // Google / Gemini / Firebase API keys
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  // GitHub classic & fine-grained PATs
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  // AWS IAM Access Key IDs
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  // Slack tokens
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  // Stripe secret & restricted keys
  /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/,
  // JWT (header.payload[.signature])
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/,
  // HTTP Bearer token — group 1 targets only the token
  /\bBearer\s+([A-Za-z0-9._~+/=-]{12,})\b/i,
  // .env / config / query / doc KEY=VALUE — group 1 targets only VALUE while avoiding
  // metadata keys like TOKEN_TTL or NODE_ENV by anchoring the secret noun at key end.
  /(?:^|\b)[A-Za-z0-9_]*(?:api_?key|secret|token|pass(?:word|wd)?|pwd|credential|private_?key|access_?key|auth_?key|partner_?key|database_url|connection_string|dsn)(?:_?\d+)?\s*[:=]\s*["']?([^\s"']{4,}(?:["'][^\s"']+)*(?:\s+@\S+)?)/i,
  // OCR sometimes drops `:` after `Password` / `Passcode` in docs/forms — require a
  // non-prose token containing a digit or symbol so prose like "Password manager" stays sharp.
  /(?:^|\b)(?:password|passcode|passphrase)\s+(?=\S*[0-9@#$%^&*()_+=[\]{}|\\<>~`!/?-])([^\s]{6,})/i,
  /(?:^|\b)(?:[A-Za-z0-9_]*_)?key(?:_?\d+)?\s*[:=]\s*["']?([^\s"']{4,})["']?/i,
];

/** Single OCR word observation in normalized 0..1 source-frame coordinates. */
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
  /** Exact literal secret substrings to redact in addition to regexes. */
  texts?: readonly string[];
  /** Additional custom regexes to run alongside `DEFAULT_SECRET_PATTERNS`. */
  patterns?: readonly RegExp[];
  /** Whether to include `DEFAULT_SECRET_PATTERNS` (default true). */
  includeDefaults?: boolean;
  /** Normalized frame padding added around each matched box (default 0.004). */
  padFrac?: number;
}

export const DEFAULT_MATCH_PAD_FRAC = 0.01;

/**
 * Bump when built-in matching rules change so cached `frames` in
 * `redactions.json` re-match automatically without re-running ffmpeg + OCR.
 */
export const REDACTION_MATCHER_VERSION = 5;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T_]\d{2}[:-]\d{2}/;
const URL_LIKE_RE = /^(?:https?|htips|ftp):?\/\//i;
const DOMAIN_PATH_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\//i;
const UNIX_PATH_RE = /^\/(?:[A-Za-z0-9._-]+\/)+/;
const WIN_PATH_RE = /^[A-Za-z]:\\/;
const TOKEN_CHAR_RE = /^[A-Za-z0-9_@+/-]+={0,2}$/;
const HEX_ONLY_RE = /^[0-9a-fA-F]+$/;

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
  if (code >= 65 && code <= 90) return 1; // upper
  if (code >= 97 && code <= 122) return 2; // lower
  if (code >= 48 && code <= 57) return 3; // digit
  return 4; // symbol
}

/**
 * Detect standalone high-entropy random API keys/secrets (e.g. 32-char tokens
 * generated in web dashboards or `.txt` files without a vendor prefix or
 * `KEY=` label on the same line), while rejecting URLs, file paths, UUIDs,
 * and camelCase/snake_case code identifiers.
 */
export function looksLikeHighEntropySecret(rawToken: string): boolean {
  const s = rawToken.replace(/^["'(\[{<`]+|["'.,;:)\]}>`]+$/g, "");
  if (s.length < 20 || s.length > 256) return false;
  if (
    URL_LIKE_RE.test(s) ||
    DOMAIN_PATH_RE.test(s) ||
    UNIX_PATH_RE.test(s) ||
    WIN_PATH_RE.test(s) ||
    UUID_RE.test(s) ||
    ISO_TIMESTAMP_RE.test(s)
  ) {
    return false;
  }
  // Dotted tokens (except JWTs already matched by DEFAULT_SECRET_PATTERNS)
  // are usually code identifiers or domain names (`crypto.getRandomValues`).
  if (s.includes(".")) return false;
  if (!TOKEN_CHAR_RE.test(s)) return false;

  // Reject URL/MIME path fragments containing lowercase word segments (`tools/token-generator`).
  if (s.includes("/") && /(?:^|\/)[a-z]{4,}(?:-[a-z]{3,})*(?:\/|$)/.test(s)) {
    return false;
  }

  let hasLower = false;
  let hasUpper = false;
  let digits = 0;
  let transitions = 0;
  let lowerRun = 0;
  let maxLowerRun = 0;
  let prevCls = 0;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    const cls = charClass(ch);
    if (cls === 1) hasUpper = true;
    else if (cls === 2) hasLower = true;
    else if (cls === 3) digits++;

    if (cls === 2) {
      lowerRun++;
      if (lowerRun > maxLowerRun) maxLowerRun = lowerRun;
    } else {
      lowerRun = 0;
    }
    if (prevCls !== 0 && cls !== prevCls) transitions++;
    prevCls = cls;
  }

  const entropy = shannonEntropy(s);

  // Pure hex secrets (32+ chars like API signing keys / MD5-SHA256 secrets)
  if (HEX_ONLY_RE.test(s)) {
    return s.length >= 32 && digits >= 6 && (hasLower || hasUpper) && entropy >= 3.4 && transitions >= 6;
  }

  // Reject camelCase/PascalCase English identifiers (e.g. `MyLongComponentV2Handler`)
  const camelWordRuns = s.match(/[A-Z][a-z]{4,}/g)?.length ?? 0;
  if (!s.includes("_") && !s.includes("-") && digits <= 3 && (maxLowerRun >= 10 || camelWordRuns >= 2)) {
    return false;
  }

  if (hasUpper && hasLower) {
    if (digits >= 2 && entropy >= 3.7 && transitions >= 5) return true;
    // Catch wrapped token tails with a single digit (e.g. `BjiUJ7ZAKPOZhuyjGM1Q`)
    // while keeping strict CamelCase rejection (`camelWordRuns === 0 && maxLowerRun <= 5`).
    if (digits === 1 && entropy >= 3.9 && transitions >= 6 && camelWordRuns === 0 && maxLowerRun <= 5) {
      return true;
    }
  }

  if (s.length >= 28 && digits >= 6 && (hasLower || hasUpper) && entropy >= 3.6 && transitions >= 6) {
    return true;
  }

  return false;
}

/** Clamp rect to [0, 1], expand by `padFrac`, and enforce minimum size inside frame bounds. */
function clampAndPadRect(
  rect: { x: number; y: number; w: number; h: number },
  padFrac: number,
): RedactionRect {
  const pad = Math.max(0, padFrac);
  if (
    pad === 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.w <= 1 &&
    rect.y + rect.h <= 1 &&
    rect.w >= MIN_REDACTION_RECT_SIZE &&
    rect.h >= MIN_REDACTION_RECT_SIZE
  ) {
    return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  }

  const rawLeft = Math.max(0, Math.min(1, rect.x));
  const rawTop = Math.max(0, Math.min(1, rect.y));
  const rawRight = Math.max(rawLeft, Math.min(1, rect.x + rect.w));
  const rawBottom = Math.max(rawTop, Math.min(1, rect.y + rect.h));

  const x0 = Math.max(0, rawLeft - pad);
  const y0 = Math.max(0, rawTop - pad);
  const x1 = Math.min(1, rawRight + pad);
  const y1 = Math.min(1, rawBottom + pad);

  let x = x0;
  let w = x1 - x0;
  if (w < MIN_REDACTION_RECT_SIZE) {
    const cx = (x0 + x1) / 2;
    w = MIN_REDACTION_RECT_SIZE;
    x = Math.max(0, Math.min(1 - w, cx - w / 2));
  }

  let y = y0;
  let h = y1 - y0;
  if (h < MIN_REDACTION_RECT_SIZE) {
    const cy = (y0 + y1) / 2;
    h = MIN_REDACTION_RECT_SIZE;
    y = Math.max(0, Math.min(1 - h, cy - h / 2));
  }

  return { x, y, w, h };
}

function unionRect(a: RedactionRect, b: RedactionRect): RedactionRect {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function rectsWithinGap(a: RedactionRect, b: RedactionRect, gapFrac: number): boolean {
  return !(
    a.x + a.w + gapFrac < b.x ||
    b.x + b.w + gapFrac < a.x ||
    a.y + a.h + gapFrac < b.y ||
    b.y + b.h + gapFrac < a.y
  );
}

/**
 * Merge overlapping or closely adjacent boxes on the same frame (`blur_tokens.py`
 * `merge_overlapping_boxes` posture) so split tokens redact as one clean bar.
 */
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
      let cur = pending.shift()!;
      for (let i = 0; i < pending.length; ) {
        const other = pending[i]!;
        if (rectsWithinGap(cur, other, gapFrac) || rectIoU(cur, other) >= 0.5) {
          cur = unionRect(cur, other);
          pending.splice(i, 1);
          changed = true;
        } else {
          i++;
        }
      }
      next.push(cur);
    }
    pending.push(...next);
  }
  return pending;
}

function rectIoU(a: RedactionRect, b: RedactionRect): number {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.w, b.x + b.w);
  const iy1 = Math.min(a.y + a.h, b.y + b.h);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = a.w * a.h;
  const areaB = b.w * b.h;
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Group words into contiguous horizontal line segments.
 *
 * Separating wide horizontal gaps (~3x line height) prevents a keyword in one
 * UI column (e.g. a sidebar) from pairing with an unrelated token in another.
 */
function groupWordsIntoLines(words: readonly OcrWord[]): OcrWord[][] {
  const nonEmpty = words.filter((w) => w.text.length > 0 && w.w > 0 && w.h > 0);
  if (nonEmpty.length === 0) return [];

  // Always cluster by visual y-center proximity rather than trusting OCR `lineId`:
  // Tesseract often splits `Password` and its value on the same horizontal line
  // into separate blocks/lines when a sidebar or cursor sits nearby.
  const sorted = [...nonEmpty].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const rows: OcrWord[][] = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2;
    let targetRow: OcrWord[] | null = null;
    for (const row of rows) {
      const ref = row[0]!;
      const refCy = ref.y + ref.h / 2;
      if (Math.abs(cy - refCy) <= 0.6 * Math.max(w.h, ref.h)) {
        targetRow = row;
        break;
      }
    }
    if (targetRow) targetRow.push(w);
    else rows.push([w]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);

  // Split any row across large horizontal column gaps.
  const segments: OcrWord[][] = [];
  for (const row of rows) {
    let cur: OcrWord[] = [row[0]!];
    for (let i = 1; i < row.length; i++) {
      const prev = cur[cur.length - 1]!;
      const next = row[i]!;
      const gap = next.x - (prev.x + prev.w);
      if (gap > Math.max(prev.h, next.h) * 3) {
        segments.push(cur);
        cur = [next];
      } else {
        cur.push(next);
      }
    }
    segments.push(cur);
  }
  return segments;
}

interface PositionedWord {
  word: OcrWord;
  start: number;
  end: number;
}

/**
 * Convert a character span `[targetStart, targetEnd]` in a joined line string
 * back into a normalized bounding box over only the overlapping word slices.
 */
function rectFromLineSpan(
  positioned: readonly PositionedWord[],
  targetStart: number,
  targetEnd: number,
): { x: number; y: number; w: number; h: number } | null {
  const slices: { x: number; y: number; w: number; h: number }[] = [];

  for (const { word, start, end } of positioned) {
    if (end <= targetStart || start >= targetEnd) continue;
    const localStart = Math.max(0, targetStart - start);
    const localEnd = Math.min(word.text.length, targetEnd - start);
    if (localEnd <= localStart) continue;

    if (localStart === 0 && localEnd === word.text.length) {
      slices.push({ x: word.x, y: word.y, w: word.w, h: word.h });
    } else {
      const x0 = word.x + word.w * (localStart / word.text.length);
      const x1 = word.x + word.w * (localEnd / word.text.length);
      slices.push({ x: x0, y: word.y, w: x1 - x0, h: word.h });
    }
  }

  if (slices.length === 0) return null;
  if (slices.length === 1) return slices[0]!;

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

/**
 * Match credential tokens across OCR word boxes (individual tokens or
 * contiguous line spans such as `Bearer <token>` and `KEY=VALUE`), returning
 * padded normalized `RedactionRect`s.
 */
export function matchSecretTokens(
  words: readonly OcrWord[],
  opts: MatchSecretTokensOptions = {},
): RedactionRect[] {
  const includeDefaults = opts.includeDefaults ?? true;
  const padFrac = opts.padFrac ?? DEFAULT_MATCH_PAD_FRAC;
  const rawPatterns = [
    ...(includeDefaults ? DEFAULT_SECRET_PATTERNS : []),
    ...(opts.patterns ?? []),
  ];
  const texts = (opts.texts ?? []).filter((t) => t.length > 0);
  const lines = groupWordsIntoLines(words);

  const rawHits: RedactionRect[] = [];

  for (const lineWords of lines) {
    const positioned: PositionedWord[] = [];
    let lineText = "";
    for (let i = 0; i < lineWords.length; i++) {
      if (i > 0) lineText += " ";
      const word = lineWords[i]!;
      const start = lineText.length;
      lineText += word.text;
      positioned.push({ word, start, end: lineText.length });
    }

    const pushSpan = (start: number, end: number): void => {
      const raw = rectFromLineSpan(positioned, start, end);
      if (!raw) return;
      rawHits.push(clampAndPadRect(raw, padFrac));
    };

    for (const pat of rawPatterns) {
      // Clone with `gd` flags so shared patterns never mutate `lastIndex` and
      // capture-group indices are exact even for user-supplied regexes.
      const baseFlags = pat.flags.replace(/[gy]/g, "");
      const flags = `${baseFlags.includes("g") ? "" : "g"}${baseFlags}${baseFlags.includes("d") ? "" : "d"}`;
      const re = new RegExp(pat.source, flags);
      for (const m of lineText.matchAll(re)) {
        const matchIdx = m.index ?? 0;
        const group1 = m[1];
        if (group1 !== undefined && group1.length > 0) {
          const g1Span = m.indices?.[1];
          if (g1Span) {
            pushSpan(g1Span[0], g1Span[1]);
          } else {
            const rel = m[0].lastIndexOf(group1);
            const s = rel >= 0 ? matchIdx + rel : matchIdx;
            pushSpan(s, s + group1.length);
          }
        } else if (m[0].length > 0) {
          pushSpan(matchIdx, matchIdx + m[0].length);
        }
      }
    }

    if (includeDefaults) {
      for (const { word, start, end } of positioned) {
        if (!looksLikeHighEntropySecret(word.text)) continue;
        const trimmedStartOffset = word.text.search(/[^"'(\[{<`]/);
        const trimmedEndMatch = word.text.match(/["'.,;:)\]}>`]+$/);
        const lead = trimmedStartOffset >= 0 ? trimmedStartOffset : 0;
        const trail = trimmedEndMatch ? trimmedEndMatch[0].length : 0;
        if (end - trail > start + lead) {
          pushSpan(start + lead, end - trail);
        }
      }
    }

    for (const needle of texts) {
      let from = 0;
      while (from <= lineText.length - needle.length) {
        const idx = lineText.indexOf(needle, from);
        if (idx === -1) break;
        pushSpan(idx, idx + needle.length);
        from = idx + Math.max(1, needle.length);
      }
    }
  }

  // Merge overlapping or closely adjacent hits on the same frame into one clean bar.
  return mergeAdjacentRects(rawHits);
}

/** One sampled source frame's matched credential boxes. */
export interface DetectedFrameRedaction {
  tSec: number;
  rects: readonly RedactionRect[];
  style?: RedactionStyle;
  label?: string;
}

export interface MergeDetectionFramesOptions {
  /** Max time gap (seconds) to merge consecutive frame hits (default 1.5). */
  gapSec?: number;
  /** Minimum IoU to match boxes across frames (default 0.3). */
  iouThreshold?: number;
  /** Optional extra normalized padding applied to coalesced boxes (default 0). */
  padFrac?: number;
  /**
   * Seconds to extend `srcStart` earlier and `srcEnd` later around a track's
   * sampled `[firstT, lastT]` bounds (defaults to `stepSec / 2`). Passing
   * `stepSec` covers the entire interval between the last/next clean sample so
   * secrets never flash unblurred between sampled frames.
   */
  edgePadSec?: number;
}

const DEFAULT_MERGE_GAP_SEC = 1.5;
const DEFAULT_MERGE_IOU = 0.3;

/**
 * Coalesce consecutive sampled frames with overlapping secret boxes into
 * source-anchored `[srcStart, srcEnd]` `Redaction` spans.
 */
export function mergeDetectionFrames(
  frames: readonly DetectedFrameRedaction[],
  opts: MergeDetectionFramesOptions = {},
): Redaction[] {
  const gapSec = opts.gapSec ?? DEFAULT_MERGE_GAP_SEC;
  const iouThreshold = opts.iouThreshold ?? DEFAULT_MERGE_IOU;
  const padFrac = opts.padFrac ?? 0;

  const validFrames = frames
    .filter((f) => Number.isFinite(f.tSec) && f.tSec >= 0)
    .sort((a, b) => a.tSec - b.tSec);
  if (validFrames.length === 0) return [];

  // Infer the sampling cadence so single-frame hits expand to a non-zero
  // `[srcStart, srcEnd]` window centered on the sample, matching `contentRectTimeline`.
  const uniqueTimes: number[] = [];
  for (const f of validFrames) {
    if (uniqueTimes.length === 0 || f.tSec > uniqueTimes[uniqueTimes.length - 1]! + 1e-6) {
      uniqueTimes.push(f.tSec);
    }
  }
  let minDiff = Infinity;
  for (let i = 1; i < uniqueTimes.length; i++) {
    const d = uniqueTimes[i]! - uniqueTimes[i - 1]!;
    if (d > 1e-6 && d < minDiff) minDiff = d;
  }
  const stepSec = Number.isFinite(minDiff)
    ? Math.max(0.1, Math.min(1.0, minDiff))
    : Math.max(0.1, Math.min(1.0, gapSec));
  const edgePad =
    opts.edgePadSec !== undefined && Number.isFinite(opts.edgePadSec) && opts.edgePadSec >= 0
      ? opts.edgePadSec
      : stepSec / 2;

  interface OpenTrack {
    firstT: number;
    lastT: number;
    rect: RedactionRect;
    style?: RedactionStyle;
    label?: string;
  }

  const open: OpenTrack[] = [];
  const closed: OpenTrack[] = [];

  for (const frame of validFrames) {
    // Close tracks whose gap has expired before matching this frame.
    for (let i = open.length - 1; i >= 0; i--) {
      if (frame.tSec - open[i]!.lastT > gapSec) {
        closed.push(open[i]!);
        open.splice(i, 1);
      }
    }

    for (const rect of frame.rects) {
      let bestIdx = -1;
      let bestIou = -1;
      for (let i = 0; i < open.length; i++) {
        const track = open[i]!;
        if (frame.style !== undefined && track.style !== undefined && frame.style !== track.style) {
          continue;
        }
        const iou = rectIoU(track.rect, rect);
        if (iou >= iouThreshold && iou > bestIou) {
          bestIou = iou;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const track = open[bestIdx]!;
        track.lastT = Math.max(track.lastT, frame.tSec);
        // Union (not average) so jitter never leaves a secret edge exposed.
        track.rect = unionRect(track.rect, rect);
        if (track.style === undefined && frame.style !== undefined) track.style = frame.style;
        if (track.label === undefined && frame.label !== undefined) track.label = frame.label;
      } else {
        open.push({
          firstT: frame.tSec,
          lastT: frame.tSec,
          rect,
          style: frame.style,
          label: frame.label,
        });
      }
    }
  }

  const all = [...closed, ...open].sort(
    (a, b) => a.firstT - b.firstT || a.rect.y - b.rect.y || a.rect.x - b.rect.x,
  );

  return all.map((t, idx) => {
    const srcStart = Math.max(0, t.firstT - edgePad);
    const srcEnd = t.lastT + edgePad;
    return {
      id: `redact-auto-${idx}`,
      srcStart,
      srcEnd,
      rect: clampAndPadRect(t.rect, padFrac),
      style: t.style ?? "blur",
      ...(t.label !== undefined ? { label: t.label } : {}),
      source: "auto",
    };
  });
}

function horizOverlapFrac(a: RedactionRect, b: RedactionRect): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const minW = Math.min(a.w, b.w);
  return minW > 0 ? ox / minW : 0;
}

export interface CoalesceKeyframeOptions {
  /** Minimum IoU to merge identical boxes across adjacent keyframes (default 0.45). */
  iouThreshold?: number;
  /** Optional extra normalized padding applied to final boxes (default 0). */
  padFrac?: number;
  /** Small lead-in overlap (seconds) before each keyframe transition (default 0.07). */
  leadPadSec?: number;
  /** Max gap (seconds) to bridge a scrolling box to its next vertical position (default 0.4). */
  scrollSweepMaxSec?: number;
}

/**
 * Convert visual-diff keyframes into contiguous `[srcStart, srcEnd]` spans.
 *
 * Each keyframe `k` holds its detected boxes until the very next visual-change
 * keyframe `k + 1` (or `durationSec` for the tail keyframe). When consecutive
 * keyframes within `scrollSweepMaxSec` show a horizontally aligned box shifting
 * vertically (scrolling), the span covers `union(R_k, R_{k+1})` so intermediate
 * native-fps frames never expose the scrolling token between diff keyframes.
 */
export function coalesceKeyframeRedactions(
  frames: readonly DetectedFrameRedaction[],
  durationSec: number,
  opts: CoalesceKeyframeOptions = {},
): Redaction[] {
  const iouThreshold = opts.iouThreshold ?? 0.45;
  const padFrac = opts.padFrac ?? 0;
  const leadPadSec = opts.leadPadSec ?? 0.07;
  const scrollSweepMaxSec = opts.scrollSweepMaxSec ?? 0.4;

  const sorted = frames
    .filter((f) => Number.isFinite(f.tSec) && f.tSec >= 0)
    .sort((a, b) => a.tSec - b.tSec);
  if (sorted.length === 0) return [];

  const totalDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : sorted[sorted.length - 1]!.tSec + 0.5;

  interface ActiveKeyTrack {
    srcStart: number;
    srcEnd: number;
    rect: RedactionRect;
    style?: RedactionStyle;
    label?: string;
  }

  const finished: ActiveKeyTrack[] = [];
  let active: ActiveKeyTrack[] = [];

  for (let k = 0; k < sorted.length; k++) {
    const cur = sorted[k]!;
    const nextFrame = k + 1 < sorted.length ? sorted[k + 1]! : undefined;
    const segStart = Math.max(0, cur.tSec - leadPadSec);
    const segEnd = nextFrame ? nextFrame.tSec : totalDur;
    if (!(segEnd > segStart)) continue;
    const isShortStep = nextFrame !== undefined && nextFrame.tSec - cur.tSec <= scrollSweepMaxSec;

    const nextActive: ActiveKeyTrack[] = [];
    const matchedPrev = new Set<number>();

    for (const rawRect of cur.rects) {
      let rect = rawRect;
      // Only treat `rawRect` as scrolling if it does NOT already stay put in `nextFrame`,
      // and bridge only to the single closest vertically shifted neighbor (never across
      // multiple static rows stacked in the same column).
      if (isShortStep) {
        const hasStationaryMatch = nextFrame.rects.some(
          (nr) =>
            (cur.style === undefined || nextFrame.style === undefined || cur.style === nextFrame.style) &&
            rectIoU(rawRect, nr) >= iouThreshold,
        );
        if (!hasStationaryMatch) {
          let closestScrollTarget: RedactionRect | null = null;
          let bestDy = Infinity;
          for (const nr of nextFrame.rects) {
            if (cur.style !== undefined && nextFrame.style !== undefined && cur.style !== nextFrame.style) {
              continue;
            }
            if (horizOverlapFrac(rawRect, nr) < 0.5) continue;
            const dy = Math.abs(nr.y - rawRect.y);
            if (dy <= 0.25 && dy < bestDy) {
              bestDy = dy;
              closestScrollTarget = nr;
            }
          }
          if (closestScrollTarget) {
            rect = unionRect(rawRect, closestScrollTarget);
          }
        }
      }

      let bestIdx = -1;
      let bestIou = -1;
      for (let i = 0; i < active.length; i++) {
        if (matchedPrev.has(i)) continue;
        const prev = active[i]!;
        if (cur.style !== undefined && prev.style !== undefined && cur.style !== prev.style) {
          continue;
        }
        const iou = rectIoU(prev.rect, rect);
        if (iou >= iouThreshold && iou > bestIou) {
          bestIou = iou;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const prev = active[bestIdx]!;
        matchedPrev.add(bestIdx);
        prev.srcEnd = Math.max(prev.srcEnd, segEnd);
        prev.rect = unionRect(prev.rect, rect);
        nextActive.push(prev);
      } else {
        nextActive.push({
          srcStart: segStart,
          srcEnd: segEnd,
          rect,
          style: cur.style,
          label: cur.label,
        });
      }
    }

    for (let i = 0; i < active.length; i++) {
      if (!matchedPrev.has(i)) {
        finished.push(active[i]!);
      }
    }
    active = nextActive;
  }

  const all = [...finished, ...active].sort(
    (a, b) => a.srcStart - b.srcStart || a.rect.y - b.rect.y || a.rect.x - b.rect.x,
  );

  // Bridge short (< 1.2s) stationary OCR-flicker gaps where a cursor or tooltip
  // momentarily broke recognition on an otherwise unmoved secret box.
  const bridged: ActiveKeyTrack[] = [];
  for (const track of all) {
    const match = bridged.find(
      (b) =>
        (b.style ?? "blur") === (track.style ?? "blur") &&
        track.srcStart - b.srcEnd <= 1.2 &&
        track.srcStart >= b.srcStart &&
        rectIoU(b.rect, track.rect) >= iouThreshold,
    );
    if (match) {
      match.srcEnd = Math.max(match.srcEnd, track.srcEnd);
      match.rect = unionRect(match.rect, track.rect);
    } else {
      bridged.push({ ...track });
    }
  }

  return bridged.map((t, idx) => ({
    id: `redact-auto-${idx}`,
    srcStart: t.srcStart,
    srcEnd: t.srcEnd,
    rect: clampAndPadRect(t.rect, padFrac),
    style: t.style ?? "blur",
    ...(t.label !== undefined ? { label: t.label } : {}),
    source: "auto",
  }));
}
