import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { nastaliqFontFile } from "@ossclip/core";
import {
  captionsNeedNastaliq,
  defaultTheme,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  parseCssColor,
  type CaptionLine,
  type CaptionWord,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import { captionAnchorForLine } from "@ossclip/scenes";
import {
  captionFontSizeFor,
  safeAreaFor,
  type FrameSize,
  type OccupiedRegion,
} from "@ossclip/scenes/geometry";
import type { CoverCompProps } from "./CoverComposition";
import { coverBannerMetrics } from "./cover-metrics";

export interface AssSubtitleOptions {
  cues?: readonly SceneCue[];
  ctaKeyword?: string;
  ctaWindow?: { startSec: number; endSec: number };
  sourceTextRegions?: readonly OccupiedRegion[];
  hideDuring?: readonly { start: number; end: number }[];
  verticalAnchor?: number;
  fontSizePx?: number;
}

interface TimeInterval {
  start: number;
  end: number;
}

interface ParityLineContext {
  styleName: string;
  linePrefix: string;
  resetTag: string;
  accentAss: string;
  hideDuring?: readonly TimeInterval[];
}

const DEFAULT_CAPTION_ANCHOR = 0.76;
const CAPTION_POP_MS = 133;
const WORD_MIN_HOLD_SEC = 0.12;
const CTA_WINDOW_PAD_SEC = 0.4;

const NAMED_CSS_COLORS: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
};

function formatAssTime(sec: number): string {
  const totalCs = Math.round(Math.max(0, sec) * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\r?\n/g, "\\N").replace(/[{}]/g, "");
}

export function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/'/g, "'\\''").replace(/:/g, "\\:");
}

function hexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .toUpperCase()
    .padStart(2, "0");
}

function cssColorToAss(color: string | undefined, defaultAss: string): string {
  if (!color) return defaultAss;
  const normalized = color.trim().toLowerCase();
  const resolved = NAMED_CSS_COLORS[normalized] ?? normalized;
  const parsed = parseCssColor(resolved);
  if (!parsed) return defaultAss;
  const alphaAss = Math.round((1 - parsed.a) * 255);
  return `&H${hexByte(alphaAss)}${hexByte(parsed.b)}${hexByte(parsed.g)}${hexByte(parsed.r)}&`;
}

function resolveCaptionFontSize(fontSizePx: number | undefined, frame: FrameSize): number {
  return fontSizePx ?? captionFontSizeFor(frame);
}

function captionStrokePx(fontSizePx: number): number {
  return (fontSizePx * 10) / 64;
}

function captionOutlineWidth(fontSizePx: number): number {
  return Number((captionStrokePx(fontSizePx) * 0.5).toFixed(2));
}

function captionShadowDepth(fontSizePx: number): number {
  return Number(((fontSizePx * 24) / 64 / 6).toFixed(2));
}

function isWithinPaddedRange(timeSec: number, startSec: number, endSec: number): boolean {
  return timeSec >= startSec - CTA_WINDOW_PAD_SEC && timeSec <= endSec + CTA_WINDOW_PAD_SEC;
}

function subtractSingleInterval(seg: TimeInterval, hide: TimeInterval): TimeInterval[] {
  if (hide.end <= seg.start || hide.start >= seg.end) return [seg];
  const parts: TimeInterval[] = [];
  if (hide.start > seg.start) parts.push({ start: seg.start, end: hide.start });
  if (hide.end < seg.end) parts.push({ start: hide.end, end: seg.end });
  return parts;
}

function subtractIntervals(
  startSec: number,
  endSec: number,
  hideDuring: readonly TimeInterval[] | undefined,
): TimeInterval[] {
  if (endSec <= startSec) return [];
  const validHides = (hideDuring ?? []).filter((h) => h.end > h.start);
  if (validHides.length === 0) return [{ start: startSec, end: endSec }];

  let segments: TimeInterval[] = [{ start: startSec, end: endSec }];
  for (const hide of validHides) {
    segments = segments.flatMap((seg) => subtractSingleInterval(seg, hide));
    if (segments.length === 0) break;
  }
  return segments.filter((seg) => seg.end - seg.start > 1e-4);
}

function dialogueLine(
  startSec: number,
  endSec: number,
  text: string,
  styleName = "Default",
): string {
  return `Dialogue: 0,${formatAssTime(startSec)},${formatAssTime(endSec)},${styleName},,0,0,0,,${text}\n`;
}

function sortedWords(line: CaptionLine): CaptionWord[] {
  if (!line.words || line.words.length === 0) return [];
  return line.words
    .filter((w) => w.text && w.text.trim().length > 0)
    .sort((a, b) => a.start - b.start);
}

function buildLegacyMultiWordDialogues(
  line: CaptionLine,
  words: readonly CaptionWord[],
  accentAss: string,
): string {
  let out = "";
  if (words[0]!.start > line.start + 0.08) {
    out += dialogueLine(
      line.start,
      words[0]!.start,
      words.map((w) => escapeAssText(w.text)).join(" "),
    );
  }
  for (let i = 0; i < words.length; i++) {
    const current = words[i]!;
    const rawEnd = i < words.length - 1 ? words[i + 1]!.start : Math.max(current.end, line.end);
    const endSec = rawEnd <= current.start ? current.start + WORD_MIN_HOLD_SEC : rawEnd;
    const text = words
      .map((w, j) => {
        const escaped = escapeAssText(w.text);
        return j === i ? `{\\c${accentAss}\\fscx112\\fscy112\\b1}${escaped}{\\r}` : escaped;
      })
      .join(" ");
    out += dialogueLine(current.start, endSec, text);
  }
  return out;
}

function buildLegacyLineDialogues(line: CaptionLine, accentAss: string): string {
  const words = sortedWords(line);
  if (words.length === 0) return "";
  if (words.length === 1) {
    const w = words[0]!;
    const text = `{\\c${accentAss}\\fscx110\\fscy110\\b1}${escapeAssText(w.text)}{\\r}`;
    return dialogueLine(Math.min(line.start, w.start), Math.max(line.end, w.end), text);
  }
  return buildLegacyMultiWordDialogues(line, words, accentAss);
}

function generateLegacyAssSubtitles(
  lines: readonly CaptionLine[],
  width: number,
  height: number,
  theme?: Theme,
): string {
  const fontSize = Math.max(24, Math.round(height * 0.048));
  const marginV = Math.max(24, Math.round(height * 0.075));
  const accentAss = cssColorToAss(theme?.accent, "&H004DE1FF&");
  const fgAss = cssColorToAss(theme?.fg, "&H00FFFFFF&");
  const fontName = theme?.fontDisplay?.split(",")[0]?.trim().replace(/['"]/g, "") || "Arial";

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${fontName},${fontSize},${fgAss},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3.5,1.5,2,30,30,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  return header + lines.map((line) => buildLegacyLineDialogues(line, accentAss)).join("");
}

function formatParityWordText(word: CaptionWord, options: AssSubtitleOptions): string {
  const { ctaKeyword, ctaWindow } = options;
  if (!ctaKeyword || !ctaWindow || !isWithinPaddedRange(word.start, ctaWindow.startSec, ctaWindow.endSec)) {
    return escapeAssText(word.text);
  }
  const match = word.text.match(/^([^A-Za-z0-9]*)([A-Za-z0-9](?:.*[A-Za-z0-9])?)([^A-Za-z0-9]*)$/);
  if (!match || match[2]!.toLowerCase() !== ctaKeyword.toLowerCase()) {
    return escapeAssText(word.text);
  }
  return escapeAssText(`${match[1]}"${match[2]!.toUpperCase()}"${match[3]}`);
}

function activeWordTag(accentAss: string, text: string, resetTag: string): string {
  return `{\\c${accentAss}\\b1\\fscx100\\fscy100\\t(0,${CAPTION_POP_MS},0.6,\\fscx108\\fscy108)}${text}${resetTag}`;
}

function resolveParityLineContext(
  line: CaptionLine,
  words: readonly CaptionWord[],
  frame: FrameSize,
  baseFontSize: number,
  posX: number,
  accentAss: string,
  options: AssSubtitleOptions,
): ParityLineContext {
  const { anchor, scale } = captionAnchorForLine(
    options.cues ?? [],
    options.sourceTextRegions ?? [],
    line,
    frame,
    options.verticalAnchor ?? DEFAULT_CAPTION_ANCHOR,
  );
  const posY = Math.round(anchor * frame.height);
  const lineText = words.map((w) => w.text).join(" ");
  const styleName = lineDirection(lineText) === "rtl" ? "Rtl" : "Default";
  const scaledFontSize = Number((baseFontSize * scale).toFixed(2));
  const scaleOverride =
    scale !== 1
      ? `\\fs${scaledFontSize}\\bord${captionOutlineWidth(scaledFontSize)}\\shad${captionShadowDepth(scaledFontSize)}`
      : "";
  return {
    styleName,
    linePrefix: `{\\an5\\pos(${posX},${posY})${scaleOverride}}`,
    resetTag: scale !== 1 ? `{\\r}{${scaleOverride}}` : "{\\r}",
    accentAss,
    hideDuring: options.hideDuring,
  };
}

function emitVisibleDialogues(
  ctx: ParityLineContext,
  startSec: number,
  endSec: number,
  body: string,
): string {
  let out = "";
  for (const seg of subtractIntervals(startSec, endSec, ctx.hideDuring)) {
    out += dialogueLine(seg.start, seg.end, `${ctx.linePrefix}${body}`, ctx.styleName);
  }
  return out;
}

function computeWordActiveEnd(
  current: CaptionWord,
  nextWord: CaptionWord | undefined,
  lineEnd: number,
): number {
  const held = Math.max(current.end, current.start + WORD_MIN_HOLD_SEC);
  if (!nextWord) return Math.max(held, lineEnd);
  return nextWord.start > current.start ? Math.min(held, nextWord.start) : held;
}

function buildParityMultiWordDialogues(
  line: CaptionLine,
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  ctx: ParityLineContext,
): string {
  let out = "";
  const neutralBody = formattedWords.join(" ");
  if (words[0]!.start > line.start + 0.01) {
    out += emitVisibleDialogues(ctx, line.start, words[0]!.start, neutralBody);
  }
  for (let i = 0; i < words.length; i++) {
    const current = words[i]!;
    const nextWord = words[i + 1];
    const activeEnd = computeWordActiveEnd(current, nextWord, line.end);
    const activeBody = formattedWords
      .map((text, j) => (j === i ? activeWordTag(ctx.accentAss, text, ctx.resetTag) : text))
      .join(" ");
    out += emitVisibleDialogues(ctx, current.start, activeEnd, activeBody);

    if (nextWord && nextWord.start > activeEnd + 0.01) {
      out += emitVisibleDialogues(ctx, activeEnd, nextWord.start, neutralBody);
    }
  }
  return out;
}

function buildParityLineDialogues(
  line: CaptionLine,
  frame: FrameSize,
  baseFontSize: number,
  posX: number,
  accentAss: string,
  options: AssSubtitleOptions,
): string {
  const words = sortedWords(line);
  if (words.length === 0) return "";

  const ctx = resolveParityLineContext(line, words, frame, baseFontSize, posX, accentAss, options);
  const formattedWords = words.map((w) => formatParityWordText(w, options));

  if (words.length === 1) {
    const w = words[0]!;
    const held = Math.max(w.end, w.start + WORD_MIN_HOLD_SEC);
    return emitVisibleDialogues(
      ctx,
      Math.min(line.start, w.start),
      Math.max(line.end, held),
      activeWordTag(accentAss, formattedWords[0]!, ctx.resetTag),
    );
  }

  return buildParityMultiWordDialogues(line, words, formattedWords, ctx);
}

function generateParityAssSubtitles(
  lines: readonly CaptionLine[],
  width: number,
  height: number,
  theme: Theme | undefined,
  options: AssSubtitleOptions,
): string {
  const frame: FrameSize = { width, height };
  const baseFontSize = resolveCaptionFontSize(options.fontSizePx, frame);
  const safeArea = safeAreaFor(frame);
  const marginL = Math.round(safeArea.left * width);
  const marginR = Math.round(safeArea.right * width);
  const posX = Math.round(((safeArea.left + (1 - safeArea.right)) / 2) * width);

  const accentAss = cssColorToAss(theme?.accent ?? "#FFE14D", "&H004DE1FF&");
  const fgAss = cssColorToAss(theme?.fg ?? "white", "&H00FFFFFF&");
  const outlineColorAss = cssColorToAss("rgba(0,0,0,0.85)", "&H26000000&");
  const shadowColorAss = cssColorToAss("rgba(0,0,0,0.55)", "&H73000000&");
  const outline = captionOutlineWidth(baseFontSize);
  const shadow = captionShadowDepth(baseFontSize);
  const fontName = theme?.fontDisplay?.split(",")[0]?.trim().replace(/['"]/g, "") || "Inter";

  const styleLine = (name: string, font: string): string =>
    `Style: ${name},${font},${baseFontSize},${fgAss},&H000000FF,${outlineColorAss},${shadowColorAss},-1,0,0,0,100,100,0,0,1,${outline},${shadow},5,${marginL},${marginR},0,1`;

  const styles = [styleLine("Default", fontName)];
  if (captionsNeedNastaliq(lines)) {
    styles.push(styleLine("Rtl", NASTALIQ_FONT_NAME));
  }

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles.join("\n")}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  return (
    header +
    lines
      .map((line) => buildParityLineDialogues(line, frame, baseFontSize, posX, accentAss, options))
      .join("")
  );
}

export function generateAssSubtitles(
  lines: readonly CaptionLine[],
  width: number,
  height: number,
  theme?: Theme,
  options?: AssSubtitleOptions,
): string {
  if (options === undefined) {
    return generateLegacyAssSubtitles(lines, width, height, theme);
  }
  return generateParityAssSubtitles(lines, width, height, theme, options);
}

/**
 * Resolves a font directory containing `NotoNastaliqUrdu-Bold.ttf` for libass
 * (`fontsdir=`) when any caption line requires Nastaliq rendering.
 */
export function resolveCaptionFontsDir(
  publicDir: string,
  lines: readonly CaptionLine[],
): string | undefined {
  if (!captionsNeedNastaliq(lines)) return undefined;
  const publicFontPath = join(publicDir, NASTALIQ_FONT_REL);
  if (existsSync(publicFontPath)) return dirname(publicFontPath);
  const bundledFontPath = nastaliqFontFile();
  if (existsSync(bundledFontPath)) return dirname(bundledFontPath);
  return undefined;
}

function formatCoverHeadline(words: readonly string[]): string {
  if (words.length <= 4) {
    return escapeAssText(words.join(" ").toUpperCase());
  }
  const mid = Math.ceil(words.length / 2);
  const line1 = escapeAssText(words.slice(0, mid).join(" ").toUpperCase());
  const line2 = escapeAssText(words.slice(mid).join(" ").toUpperCase());
  return `${line1}\\N${line2}`;
}

function coverBylineFragments(
  byline: string | undefined,
  fontName: string,
  fgHex: string | undefined,
  width: number,
  height: number,
  posX: number,
  posY: number,
  rectH: number,
): { style: string; event: string } {
  const trimmed = byline?.trim();
  if (!trimmed) return { style: "", event: "" };
  const bylineSize = Math.round(34 * (Math.min(width, height) / 1080));
  const bylineFg = cssColorToAss(fgHex, "&H00FFFFFF&");
  const bylineY = posY + Math.round(rectH * height * 0.35);
  return {
    style: `Style: Byline,${fontName},${bylineSize},${bylineFg},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,8,5,30,30,30,1\n`,
    event: `Dialogue: 0,0:00:00.00,0:00:05.00,Byline,,0,0,0,,{\\pos(${posX},${bylineY})}${escapeAssText(trimmed.toUpperCase())}\n`,
  };
}

/**
 * Pure generator for the cover still's ASS script (FINDINGS §31).
 */
export function generateCoverAss(props: CoverCompProps): string {
  const width = props.frame?.width ?? 1080;
  const height = props.frame?.height ?? 1920;
  const { words, fontSize, rect } = coverBannerMetrics(props.text, { width, height }, props.face);
  const posX = Math.round((rect.x + rect.w / 2) * width);
  const posY = Math.round((rect.y + rect.h / 2) * height);
  const formattedText = formatCoverHeadline(words);

  const theme = props.theme ?? defaultTheme;
  const fontName =
    theme.fontDisplay?.split(",")[0]?.trim().replace(/['"]/g, "") || "Arial Black";
  const textAss = cssColorToAss(theme.bg, "&H000E0B0B&");
  const boxAss = cssColorToAss(theme.fg, "&H00FFFFFF&");
  const outline = Math.round(fontSize * 0.35);
  const byline = coverBylineFragments(props.byline, fontName, theme.fg, width, height, posX, posY, rect.h);

  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Banner,${fontName},${fontSize},${textAss},&H000000FF,${boxAss},${boxAss},-1,0,0,0,100,100,0,0,3,${outline},0,5,30,30,30,1
${byline.style}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:05.00,Banner,,0,0,0,,{\\pos(${posX},${posY})}${formattedText}
${byline.event}`;
}
