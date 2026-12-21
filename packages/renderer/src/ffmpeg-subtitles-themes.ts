import {
  parseCssColor,
  type CaptionThemeId,
  type CaptionWord,
  type Theme,
} from "@clipyk/core/browser";
import {
  resolveCaptionThemeSpec,
  type ActiveWordPillSpec,
  type CaptionThemeSpec,
} from "@clipyk/scenes";
import type { AssTextMeasurer } from "./ffmpeg-ass-font-metrics";

export interface AssStyleMetrics {
  fontSize: number;
  bold: number;
  borderStyle: 1 | 3;
  outlineColorAss: string;
  backColorAss: string;
  outline: number;
  shadow: number;
}

interface PillLayoutWord {
  index: number;
  width: number;
  emph: number;
}

const CAPTION_NARROW_CHARS = new Set([
  "i",
  "l",
  "t",
  "f",
  "j",
  "r",
  "I",
  ".",
  ",",
  "!",
  ":",
  ";",
  "'",
  "|",
  "(",
  ")",
]);
const CAPTION_WIDE_CHARS = new Set(["m", "w", "M", "W", "O", "Q", "G", "D", "@", "%"]);

function estimateWordEm(text: string): number {
  let em = 0;
  for (const ch of text) {
    if (CAPTION_NARROW_CHARS.has(ch)) em += 0.3;
    else if (CAPTION_WIDE_CHARS.has(ch)) em += 0.78;
    else if (ch >= "A" && ch <= "Z") em += 0.62;
    else em += 0.5;
  }
  return em;
}
const CAPTION_WORD_GAP_EM = 0.28;
const BEZIER_KAPPA = 0.5523;

const NAMED_CSS_COLORS: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
};

function hexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .toUpperCase()
    .padStart(2, "0");
}

export function cssColorToAss(color: string | undefined, defaultAss: string): string {
  if (!color) return defaultAss;
  const normalized = color.trim().toLowerCase();
  const resolved = NAMED_CSS_COLORS[normalized] ?? normalized;
  const parsed = parseCssColor(resolved);
  if (!parsed) return defaultAss;
  const alphaAss = Math.round((1 - parsed.a) * 255);
  return `&H${hexByte(alphaAss)}${hexByte(parsed.b)}${hexByte(parsed.g)}${hexByte(parsed.r)}&`;
}

export function resolveAssStyleMetrics(
  spec: CaptionThemeSpec,
  baseFontSize: number,
): AssStyleMetrics {
  const fontSize = Math.round(baseFontSize * spec.fontScale);
  const bold = spec.id === "default" ? -1 : spec.fontWeight;
  const defaultOutline = cssColorToAss("rgba(0,0,0,0.85)", "&H26000000&");

  switch (spec.id) {
    case "boxed": {
      const boxAss = cssColorToAss(
        spec.lineBoxStyle?.backgroundColor ?? "rgba(10, 10, 12, 0.86)",
        "&H240C0A0A&",
      );
      return {
        fontSize,
        bold,
        borderStyle: 3,
        outlineColorAss: boxAss,
        backColorAss: boxAss,
        outline: Number((fontSize * 0.22).toFixed(2)),
        shadow: 0,
      };
    }
    case "minimal":
      return {
        fontSize,
        bold,
        borderStyle: 1,
        outlineColorAss: "&H00000000&",
        backColorAss: cssColorToAss("rgba(0,0,0,0.7)", "&H4D000000&"),
        outline: 0,
        shadow: Number(((fontSize * 8) / 64 / 3).toFixed(2)),
      };
    case "founder":
      return {
        fontSize,
        bold,
        borderStyle: 1,
        outlineColorAss: defaultOutline,
        backColorAss: cssColorToAss("rgba(0,0,0,0.65)", "&H59000000&"),
        outline: Number((spec.strokePx * 0.5).toFixed(2)),
        shadow: Number(((fontSize * 14) / 64 / 5).toFixed(2)),
      };
    case "punch":
      return {
        fontSize,
        bold,
        borderStyle: 1,
        outlineColorAss: defaultOutline,
        backColorAss: cssColorToAss("rgba(0,0,0,0.9)", "&H1A000000&"),
        outline: Number((spec.strokePx * 0.5).toFixed(2)),
        shadow: Number(Math.max(1, (fontSize * 6) / 64).toFixed(2)),
      };
    case "creator":
      return {
        fontSize,
        bold,
        borderStyle: 1,
        outlineColorAss: "&H00000000&",
        backColorAss: "&H00000000&",
        outline: 0,
        shadow: 0,
      };
    case "default":
      return {
        fontSize,
        bold,
        borderStyle: 1,
        outlineColorAss: defaultOutline,
        backColorAss: cssColorToAss("rgba(0,0,0,0.55)", "&H73000000&"),
        outline: Number((spec.strokePx * 0.5).toFixed(2)),
        shadow: Number(((fontSize * 24) / 64 / 6).toFixed(2)),
      };
    default: {
      const exhaustive: never = spec.id;
      return exhaustive;
    }
  }
}

export function formatAssStyleLine(args: {
  name: string;
  font: string;
  fgAss: string;
  marginL: number;
  marginR: number;
  direction: "ltr" | "rtl";
  baseFontSize: number;
  theme: Theme | undefined;
  captionTheme: CaptionThemeId | undefined;
}): string {
  const { name, font, fgAss, marginL, marginR, direction, baseFontSize, theme, captionTheme } =
    args;
  const spec = resolveCaptionThemeSpec(captionTheme, theme, direction, baseFontSize);
  const m = resolveAssStyleMetrics(spec, baseFontSize);
  const spacing = spec.id === "creator" && direction === "ltr" ? -1.5 : 0;
  return `Style: ${name},${font},${m.fontSize},${fgAss},&H000000FF,${m.outlineColorAss},${m.backColorAss},${m.bold},0,0,0,100,100,${spacing},0,${m.borderStyle},${m.outline},${m.shadow},5,${marginL},${marginR},0,1`;
}

function inactiveAlphaTag(spec: CaptionThemeSpec): string {
  if (spec.inactiveOpacity >= 1) return "";
  const alphaByte = hexByte((1 - spec.inactiveOpacity) * 255);
  return spec.lineBoxStyle ? `\\1a&H${alphaByte}&` : `\\alpha&H${alphaByte}&`;
}

function activeAlphaResetTag(spec: CaptionThemeSpec): string {
  if (spec.inactiveOpacity >= 1) return "";
  return spec.lineBoxStyle ? "\\1a&H00&" : "\\alpha&H00&";
}

function activePillForAss(
  spec: CaptionThemeSpec,
  emphasisScale: number,
): ActiveWordPillSpec | null {
  const pill = spec.activeWordPill;
  if (!pill) return null;
  if (pill.emphasisOnly && emphasisScale < 1.15) return null;
  return pill;
}

export function formatInactiveAssWord(
  text: string,
  word: CaptionWord,
  spec: CaptionThemeSpec,
  resetTag: string,
  accentAss?: string,
): string {
  const emph = word.emphasisScale ?? 1;
  const isEmphasized = emph >= 1.15;
  const alpha = inactiveAlphaTag(spec);
  const scale = emph !== 1 ? `\\fscx${Math.round(emph * 100)}\\fscy${Math.round(emph * 100)}` : "";
  const useGradientBase = spec.id === "creator";
  const color =
    !useGradientBase && spec.colorActiveWords === "emphasis-only" && isEmphasized && accentAss
      ? `\\c${accentAss}`
      : "";
  const glow =
    !useGradientBase && spec.glowOnEmphasis && isEmphasized && accentAss
      ? `\\3c${accentAss}\\bord${Number((spec.fontScale * 2.4).toFixed(1))}\\blur5`
      : "";
  if (isCreatorBrandLogoWord(spec, text)) return `{alpha&HFF&}OO${resetTag}`;
  const tags = `${alpha}${color}${glow}${scale}`;
  const wordOut = tags ? `{${tags}}${text}${resetTag}` : text;
  return isCreatorBrandLogoWord(spec, text)
    ? `{\\alpha&HFF&\\fscx155}O${resetTag} ${wordOut}`
    : wordOut;
}

function resolveActiveColorTag(
  spec: CaptionThemeSpec,
  pill: ActiveWordPillSpec | null,
  isEmphasized: boolean,
  accentAss: string,
): string {
  if (pill) return `\\c${cssColorToAss(pill.color, "&H000C0A0A&")}`;
  if (spec.id === "creator") return "";
  if (spec.colorActiveWords !== "emphasis-only" || isEmphasized) return `\\c${accentAss}`;
  return "";
}

function resolveActiveFadeTag(spec: CaptionThemeSpec): string {
  const fadeMs = spec.fadeInSec ? Math.round(spec.fadeInSec * 1000) : 0;
  return fadeMs > 0
    ? `\\blur6\\alpha&HAA&\\t(0,${fadeMs},\\blur0\\alpha&H00&)`
    : activeAlphaResetTag(spec);
}

function resolveActiveGlowTag(
  spec: CaptionThemeSpec,
  isEmphasized: boolean,
  accentAss: string,
): string {
  if (spec.id === "creator" || !spec.glowOnEmphasis || !isEmphasized) return "";
  return `\\3c${accentAss}\\bord${Number((spec.fontScale * 2.4).toFixed(1))}\\blur5`;
}

function resolveActiveExtras(
  spec: CaptionThemeSpec,
  pill: ActiveWordPillSpec | null,
  isEmphasized: boolean,
  accentAss: string,
): string {
  const fadeTag = resolveActiveFadeTag(spec);
  const glowTag = resolveActiveGlowTag(spec, isEmphasized, accentAss);
  const clearTags = pill?.clearStroke ? "\\bord0\\shad0" : "";
  const rotateTag =
    pill && pill.rotateDeg !== 0 ? `\\frz${Number((-pill.rotateDeg).toFixed(2))}` : "";
  return `${fadeTag}${glowTag}${clearTags}${rotateTag}`;
}

export function formatActiveAssWord(args: {
  text: string;
  word: CaptionWord;
  spec: CaptionThemeSpec;
  accentAss: string;
  resetTag: string;
  popMs: number;
}): string {
  const { text, word, spec, accentAss, resetTag, popMs } = args;
  const emph = word.emphasisScale ?? 1;
  const isEmphasized = emph >= 1.15;
  const pill = activePillForAss(spec, emph);
  const basePct = Math.round(emph * 100);
  const popPct = Math.round(emph * (1 + spec.popScaleAmp) * 100);
  const colorTag = resolveActiveColorTag(spec, pill, isEmphasized, accentAss);
  const extras = resolveActiveExtras(spec, pill, isEmphasized, accentAss);
  const boldTag = spec.id === "default" ? "\\b1" : `\\b${spec.fontWeight}`;
  const wordOut = `{${colorTag}${extras}${boldTag}\\fscx${basePct}\\fscy${basePct}\\t(0,${popMs},0.6,\\fscx${popPct}\\fscy${popPct})}${text}${resetTag}`;
  return isCreatorBrandLogoWord(spec, text)
    ? `{\\alpha&HFF&\\fscx155}O${resetTag} ${wordOut}`
    : wordOut;
}

export function roundedRectAssPath(width: number, height: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, Math.floor(width / 2), Math.floor(height / 2)));
  const k = Math.round(r * (1 - BEZIER_KAPPA));
  const w = Math.round(width);
  const h = Math.round(height);
  return [
    `m ${r} 0`,
    `l ${w - r} 0`,
    `b ${w - k} 0 ${w} ${k} ${w} ${r}`,
    `l ${w} ${h - r}`,
    `b ${w} ${h - k} ${w - k} ${h} ${w - r} ${h}`,
    `l ${r} ${h}`,
    `b ${k} ${h} 0 ${h - k} 0 ${h - r}`,
    `l 0 ${r}`,
    `b 0 ${k} ${k} 0 ${r} 0`,
  ].join(" ");
}

function measurePillWordWidth(
  text: string,
  emph: number,
  fontSizePx: number,
  caseMult: number,
  minWordW: number,
  measurer?: AssTextMeasurer | null,
): number {
  const rawWidth = measurer
    ? measurer.measureWordPx(text) * emph
    : estimateWordEm(text) * fontSizePx * emph * caseMult;
  return Math.max(minWordW, rawWidth);
}

function packPillItems(
  items: readonly PillLayoutWord[],
  gapPx: number,
  availableWidthPx: number,
): PillLayoutWord[][] {
  const rows: PillLayoutWord[][] = [];
  let current: PillLayoutWord[] = [];
  let used = 0;
  for (const item of items) {
    const next = used + (current.length > 0 ? gapPx : 0) + item.width;
    if (current.length > 0 && next > availableWidthPx) {
      rows.push(current);
      current = [item];
      used = item.width;
    } else {
      current.push(item);
      used = next;
    }
  }
  if (current.length > 0) rows.push(current);
  return rows;
}

function layoutPillRows(
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  fontSizePx: number,
  availableWidthPx: number,
  uppercase: boolean,
  measurer?: AssTextMeasurer | null,
): PillLayoutWord[][] {
  const caseMult = uppercase ? 1.12 : 1;
  const gapPx = measurer ? measurer.spaceWidthPx : CAPTION_WORD_GAP_EM * fontSizePx;
  const emScale = measurer ? measurer.emScale : 1;
  const minWordW = fontSizePx * 0.6 * emScale;
  const items = words.map((word, index) => {
    const emph = word.emphasisScale ?? 1;
    const width = measurePillWordWidth(
      formattedWords[index]!,
      emph,
      fontSizePx,
      caseMult,
      minWordW,
      measurer,
    );
    return { index, width, emph };
  });
  return packPillItems(items, gapPx, availableWidthPx);
}

function locatePillWordCenter(args: {
  rows: readonly PillLayoutWord[][];
  activeIndex: number;
  direction: "ltr" | "rtl";
  fontSizePx: number;
  posX: number;
  posY: number;
  measurer?: AssTextMeasurer | null;
}): { cx: number; cy: number; item: PillLayoutWord } | null {
  const { rows, activeIndex, direction, fontSizePx, posX, posY, measurer } = args;
  const gapPx = measurer ? measurer.spaceWidthPx : CAPTION_WORD_GAP_EM * fontSizePx;
  const emPx = measurer ? fontSizePx * measurer.emScale : fontSizePx;
  const lineHeightPx = direction === "rtl" ? fontSizePx * 1.9 : emPx * 1.15;
  const totalHeight = rows.length * lineHeightPx;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    const hit = row.findIndex((entry) => entry.index === activeIndex);
    if (hit < 0) continue;

    const rowWidth =
      row.reduce((sum, entry) => sum + entry.width, 0) + Math.max(0, row.length - 1) * gapPx;
    const prefixWidth =
      row.slice(0, hit).reduce((sum, entry) => sum + entry.width, 0) + hit * gapPx;
    const item = row[hit]!;
    const cx =
      direction === "rtl"
        ? posX + rowWidth / 2 - prefixWidth - item.width / 2
        : posX - rowWidth / 2 + prefixWidth + item.width / 2;
    const cy = posY - totalHeight / 2 + (r + 0.5) * lineHeightPx;
    return { cx, cy, item };
  }
  return null;
}

export function buildActiveWordPillDrawing(args: {
  words: readonly CaptionWord[];
  formattedWords: readonly string[];
  activeIndex: number;
  spec: CaptionThemeSpec;
  direction: "ltr" | "rtl";
  fontSizePx: number;
  availableWidthPx: number;
  posX: number;
  posY: number;
  measurer?: AssTextMeasurer | null;
}): string | null {
  const {
    words,
    formattedWords,
    activeIndex,
    spec,
    direction,
    fontSizePx,
    availableWidthPx,
    posX,
    posY,
    measurer,
  } = args;
  const activeWord = words[activeIndex];
  if (!activeWord) return null;
  const pill = activePillForAss(spec, activeWord.emphasisScale ?? 1);
  if (!pill) return null;

  const rows = layoutPillRows(
    words,
    formattedWords,
    fontSizePx,
    availableWidthPx,
    spec.textTransform === "uppercase",
    measurer,
  );
  const located = locatePillWordCenter({
    rows,
    activeIndex,
    direction,
    fontSizePx,
    posX,
    posY,
    measurer,
  });
  if (!located) return null;

  const emPx = measurer ? fontSizePx * measurer.emScale : fontSizePx;
  const padX = emPx * (direction === "rtl" ? 0.28 : 0.22);
  const padY = emPx * (direction === "rtl" ? 0.14 : 0.08);
  const pillW = Math.round(located.item.width + padX * 2);
  const pillH = Math.round(emPx * located.item.emph * 1.12 + padY * 2);
  const radius = Math.round(emPx * 0.22);
  const path = roundedRectAssPath(pillW, pillH, radius);
  const bgAss = cssColorToAss(pill.backgroundColor, "&H004DE1FF&");
  const rotateTag = pill.rotateDeg !== 0 ? `\\frz${Number((-pill.rotateDeg).toFixed(2))}` : "";

  return `{\\an5\\pos(${Math.round(located.cx)},${Math.round(located.cy)})\\p1\\bord0\\shad0\\1c${bgAss}\\1a&H00&${rotateTag}}${path}{\\p0}`;
}

export function escapeAssText(text: string): string {
  return text.replace(/\r?\n/g, "\\N").replace(/[{}]/g, "");
}

function mapCreatorOverlayWords(args: {
  words: readonly CaptionWord[];
  formattedWords: readonly string[];
  spec: CaptionThemeSpec;
  resetTag: string;
  activeIndex: number | null;
  popMs: number;
  tagForEmph: (emph: number) => string;
}): string {
  const { words, formattedWords, spec, resetTag, activeIndex, popMs, tagForEmph } = args;
  const bold = `\\b${spec.fontWeight}`;
  return formattedWords
    .map((text, idx) => {
      const emph = words[idx]!.emphasisScale ?? 1;
      const pct = Math.round(emph * 100);
      const popPct = Math.round(emph * (1 + spec.popScaleAmp) * 100);
      const popTag =
        idx === activeIndex ? `\\t(0,${popMs},0.6,\\fscx${popPct}\\fscy${popPct})` : "";
      const wordOut = `{${tagForEmph(emph)}${bold}\\fscx${pct}\\fscy${pct}${popTag}}${text}${resetTag}`;
      return isCreatorBrandLogoWord(spec, text)
        ? `{\\alpha&HFF&\\fscx155}O${resetTag} ${wordOut}`
        : wordOut;
    })
    .join(" ");
}

export function formatCreatorShadowWords(
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  spec: CaptionThemeSpec,
  resetTag: string,
  activeIndex: number | null = null,
  popMs = 133,
): string {
  return mapCreatorOverlayWords({
    words,
    formattedWords,
    spec,
    resetTag,
    activeIndex,
    popMs,
    tagForEmph: () => "\\c&H000000&\\3c&H000000&\\bord5.5\\shad0\\blur16\\alpha&H14&",
  });
}

export function formatCreatorGradientWords(
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  spec: CaptionThemeSpec,
  accentAss: string,
  resetTag: string,
  alphaHex: string,
  activeIndex: number | null = null,
  popMs = 133,
): string {
  return mapCreatorOverlayWords({
    words,
    formattedWords,
    spec,
    resetTag,
    activeIndex,
    popMs,
    tagForEmph: (emph) =>
      emph < 1.15 ? "\\alpha&HFF&" : `\\c${accentAss}\\alpha&H${alphaHex}&\\bord0\\shad0\\blur0`,
  });
}

export function isCreatorBrandLogoWord(spec: CaptionThemeSpec, text: string): boolean {
  return (
    spec.id === "creator" &&
    text
      .trim()
      .replace(/[.,!?]+$/g, "")
      .toLowerCase() === "facebook"
  );
}

function scaleAssPath(coords: readonly number[], scale: number): string {
  return coords.map((v) => Math.round(v * scale)).join(" ");
}

export function buildFacebookLogoAssPath(diameterPx: number): string {
  const s = diameterPx / 96;
  const r = Math.round(48 * s);
  const k = Math.round(r * BEZIER_KAPPA);
  const d = r * 2;
  const circle = `m ${r} 0 b ${r + k} 0 ${d} ${r - k} ${d} ${r} b ${d} ${r + k} ${r + k} ${d} ${r} ${d} b ${r - k} ${d} 0 ${r + k} 0 ${r} b 0 ${r - k} ${r - k} 0 ${r} 0`;
  const fCutout = [
    `m ${scaleAssPath([41, 96], s)}`,
    `l ${scaleAssPath([55, 96], s)}`,
    `l ${scaleAssPath([55, 60], s)}`,
    `l ${scaleAssPath([67, 60], s)}`,
    `l ${scaleAssPath([69, 46], s)}`,
    `l ${scaleAssPath([55, 46], s)}`,
    `l ${scaleAssPath([55, 37], s)}`,
    `b ${scaleAssPath([55, 32, 57, 29, 63, 29], s)}`,
    `l ${scaleAssPath([70, 29], s)}`,
    `l ${scaleAssPath([70, 17], s)}`,
    `b ${scaleAssPath([67, 16, 61, 16, 56, 16], s)}`,
    `b ${scaleAssPath([45, 16, 41, 23, 41, 36], s)}`,
    `l ${scaleAssPath([41, 46], s)}`,
    `l ${scaleAssPath([30, 46], s)}`,
    `l ${scaleAssPath([30, 60], s)}`,
    `l ${scaleAssPath([41, 60], s)}`,
    `l ${scaleAssPath([41, 96], s)}`,
  ].join(" ");
  return `${circle} ${fCutout}`;
}

function rowSpanWidth(
  indices: readonly number[],
  wordWidths: readonly number[],
  gapPx: number,
): number {
  return (
    indices.reduce((sum, idx) => sum + wordWidths[idx]!, 0) +
    Math.max(0, indices.length - 1) * gapPx
  );
}

function balanceTwoCreatorRows(
  rows: number[][],
  wordWidths: readonly number[],
  gapPx: number,
  availableWidthPx: number,
): number[][] {
  const all = wordWidths.map((_, idx) => idx);
  let bestSplit = rows[0]!.length;
  let bestDiff = Infinity;
  for (let sIdx = 1; sIdx < all.length; sIdx++) {
    const w1 = rowSpanWidth(all.slice(0, sIdx), wordWidths, gapPx);
    const w2 = rowSpanWidth(all.slice(sIdx), wordWidths, gapPx);
    const diff = Math.abs(w1 - w2);
    if (diff < bestDiff && w1 <= availableWidthPx && w2 <= availableWidthPx) {
      bestDiff = diff;
      bestSplit = sIdx;
    }
  }
  return [all.slice(0, bestSplit), all.slice(bestSplit)];
}

function wrapCreatorRows(
  wordWidths: readonly number[],
  gapPx: number,
  wrapFactor: number,
  availableWidthPx: number,
): number[][] {
  const rows: number[][] = [[]];
  let used = 0;
  for (let i = 0; i < wordWidths.length; i++) {
    const w = wordWidths[i]! * wrapFactor;
    const next = used === 0 ? w : used + gapPx * wrapFactor + w;
    const last = rows[rows.length - 1]!;
    if (last.length > 0 && next > availableWidthPx) {
      rows.push([i]);
      used = w;
    } else {
      last.push(i);
      used = next;
    }
  }
  return rows.length === 2
    ? balanceTwoCreatorRows(rows, wordWidths, gapPx, availableWidthPx)
    : rows;
}

export function estimateCreatorLogoPos(args: {
  formattedWords: readonly string[];
  logoIndex: number;
  spec: CaptionThemeSpec;
  fontSizePx: number;
  availableWidthPx: number;
  posX: number;
  posY: number;
}): { x: number; y: number } {
  const { formattedWords, logoIndex, spec, fontSizePx, availableWidthPx, posX, posY } = args;
  const slotEm = 0.96;
  const gapPx = CAPTION_WORD_GAP_EM * fontSizePx;
  const wordWidths = formattedWords.map((w) => {
    const basePx = estimateWordEm(w) * fontSizePx;
    return isCreatorBrandLogoWord(spec, w) ? slotEm * fontSizePx + gapPx + basePx : basePx;
  });
  const rows = wrapCreatorRows(
    wordWidths,
    gapPx,
    spec.fontWeight >= 800 ? 1.16 : 1,
    availableWidthPx,
  );
  const lineHeightPx = fontSizePx * 1.12;
  const totalH = rows.length * lineHeightPx;
  const r = rows.findIndex((row) => row.includes(logoIndex));
  if (r < 0) return { x: posX, y: posY };
  const row = rows[r]!;
  const hit = row.indexOf(logoIndex);
  const rowW = rowSpanWidth(row, wordWidths, gapPx);
  const prefixW = rowSpanWidth(row.slice(0, hit), wordWidths, gapPx) + (hit > 0 ? gapPx : 0);
  return {
    x: Math.round(posX - rowW / 2 + prefixW + (slotEm * fontSizePx) / 2),
    y: Math.round(posY - totalH / 2 + (r + 0.5) * lineHeightPx),
  };
}
