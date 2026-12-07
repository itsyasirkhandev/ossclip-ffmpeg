import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { nastaliqFontFile } from "@ossclip/core";
import {
  captionsNeedNastaliq,
  defaultTheme,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type CaptionThemeId,
  type CaptionWord,
  type FaceCrop,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import {
  captionAnchorForLine,
  resolveCaptionThemeSpec,
  type CaptionThemeSpec,
} from "@ossclip/scenes";
import {
  captionFontSizeFor,
  safeAreaFor,
  type FrameSize,
  type OccupiedRegion,
} from "@ossclip/scenes/geometry";
import type { CoverCompProps } from "./CoverComposition";
import { coverBannerMetrics } from "./cover-metrics";
import {
  buildActiveWordPillDrawing,
  cssColorToAss,
  formatActiveAssWord,
  formatAssStyleLine,
  formatInactiveAssWord,
  resolveAssStyleMetrics,
} from "./ffmpeg-subtitles-themes";

export interface AssSubtitleOptions {
  cues?: readonly SceneCue[];
  ctaKeyword?: string;
  ctaWindow?: { startSec: number; endSec: number };
  sourceTextRegions?: readonly OccupiedRegion[];
  hideDuring?: readonly { start: number; end: number }[];
  verticalAnchor?: number;
  fontSizePx?: number;
  captionTheme?: CaptionThemeId;
  face?: FaceCrop | null;
  watermark?: boolean;
}

interface TimeInterval {
  start: number;
  end: number;
}

interface ParityLineContext {
  styleName: string;
  direction: "ltr" | "rtl";
  spec: CaptionThemeSpec;
  scaledFontPx: number;
  availableWidthPx: number;
  posX: number;
  posY: number;
  linePrefix: string;
  resetTag: string;
  accentAss: string;
  hideDuring?: readonly TimeInterval[];
}

const DEFAULT_CAPTION_ANCHOR = 0.76;
const CAPTION_POP_MS = 133;
const WORD_MIN_HOLD_SEC = 0.12;
const CTA_WINDOW_PAD_SEC = 0.4;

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
  return p
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/=/g, "\\=")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/'/g, "'\\\\\\''");
}

function resolveCaptionFontSize(fontSizePx: number | undefined, frame: FrameSize): number {
  return fontSizePx ?? captionFontSizeFor(frame);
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
  layer = 0,
): string {
  return `Dialogue: ${layer},${formatAssTime(startSec)},${formatAssTime(endSec)},${styleName},,0,0,0,,${text}\n`;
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

function formatParityWordText(
  word: CaptionWord,
  options: AssSubtitleOptions,
  uppercase: boolean,
): string {
  const { ctaKeyword, ctaWindow } = options;
  let rendered = word.text;
  if (ctaKeyword && ctaWindow && isWithinPaddedRange(word.start, ctaWindow.startSec, ctaWindow.endSec)) {
    const match = word.text.match(/^([^A-Za-z0-9]*)([A-Za-z0-9](?:.*[A-Za-z0-9])?)([^A-Za-z0-9]*)$/);
    if (match && match[2]!.toLowerCase() === ctaKeyword.toLowerCase()) {
      rendered = `${match[1]}"${match[2]!.toUpperCase()}"${match[3]}`;
    }
  }
  return escapeAssText(uppercase ? rendered.toUpperCase() : rendered);
}

function resolveParityLineContext(args: {
  line: CaptionLine;
  words: readonly CaptionWord[];
  frame: FrameSize;
  baseFontSize: number;
  availableWidthPx: number;
  posX: number;
  accentAss: string;
  theme: Theme | undefined;
  options: AssSubtitleOptions;
}): ParityLineContext {
  const { line, words, frame, baseFontSize, availableWidthPx, posX, accentAss, theme, options } = args;
  const { anchor, scale } = captionAnchorForLine(
    options.cues ?? [],
    options.sourceTextRegions ?? [],
    line,
    frame,
    options.verticalAnchor ?? DEFAULT_CAPTION_ANCHOR,
    options.face,
    options.watermark,
  );
  const posY = Math.round(anchor * frame.height);
  const direction = lineDirection(words.map((w) => w.text).join(" "));
  const styleName = direction === "rtl" ? "Rtl" : "Default";
  const scaledBaseFont = baseFontSize * scale;
  const spec = resolveCaptionThemeSpec(options.captionTheme, theme, direction, scaledBaseFont);
  const scaledMetrics = resolveAssStyleMetrics(spec, scaledBaseFont);
  const scaledFontPx = Number((scaledBaseFont * spec.fontScale).toFixed(2));
  const scaleOverride =
    scale !== 1
      ? `\\fs${scaledFontPx}\\bord${scaledMetrics.outline}\\shad${scaledMetrics.shadow}`
      : "";
  return {
    styleName,
    direction,
    spec,
    scaledFontPx,
    availableWidthPx,
    posX,
    posY,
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
  pillDrawing?: string | null,
): string {
  let out = "";
  const textLayer = pillDrawing ? 1 : 0;
  for (const seg of subtractIntervals(startSec, endSec, ctx.hideDuring)) {
    if (pillDrawing) {
      out += dialogueLine(seg.start, seg.end, pillDrawing, ctx.styleName, 0);
    }
    out += dialogueLine(seg.start, seg.end, `${ctx.linePrefix}${body}`, ctx.styleName, textLayer);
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

function renderWordsBody(
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  activeIndex: number | null,
  ctx: ParityLineContext,
): string {
  return formattedWords
    .map((text, idx) =>
      idx === activeIndex
        ? formatActiveAssWord({
            text,
            word: words[idx]!,
            spec: ctx.spec,
            accentAss: ctx.accentAss,
            resetTag: ctx.resetTag,
            popMs: CAPTION_POP_MS,
          })
        : formatInactiveAssWord(text, words[idx]!, ctx.spec, ctx.resetTag),
    )
    .join(" ");
}

function pillForContext(
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  activeIndex: number,
  ctx: ParityLineContext,
): string | null {
  return buildActiveWordPillDrawing({
    words,
    formattedWords,
    activeIndex,
    spec: ctx.spec,
    direction: ctx.direction,
    fontSizePx: ctx.scaledFontPx,
    availableWidthPx: ctx.availableWidthPx,
    posX: ctx.posX,
    posY: ctx.posY,
  });
}

function buildParityMultiWordDialogues(
  line: CaptionLine,
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  ctx: ParityLineContext,
): string {
  const isWordBuild = ctx.spec.revealMode === "word-build";
  let out = "";

  if (!isWordBuild && words[0]!.start > line.start + 0.01) {
    out += emitVisibleDialogues(ctx, line.start, words[0]!.start, renderWordsBody(words, formattedWords, null, ctx));
  }

  for (let i = 0; i < words.length; i++) {
    const current = words[i]!;
    const nextWord = words[i + 1];
    const activeEnd = computeWordActiveEnd(current, nextWord, line.end);
    const visWords = isWordBuild ? words.slice(0, i + 1) : words;
    const visFormatted = isWordBuild ? formattedWords.slice(0, i + 1) : formattedWords;

    const activeBody = renderWordsBody(visWords, visFormatted, i, ctx);
    out += emitVisibleDialogues(ctx, current.start, activeEnd, activeBody, pillForContext(visWords, visFormatted, i, ctx));

    if (nextWord && nextWord.start > activeEnd + 0.01) {
      out += emitVisibleDialogues(ctx, activeEnd, nextWord.start, renderWordsBody(visWords, visFormatted, null, ctx));
    }
  }
  return out;
}

function buildParityLineDialogues(args: {
  line: CaptionLine;
  frame: FrameSize;
  baseFontSize: number;
  availableWidthPx: number;
  posX: number;
  accentAss: string;
  theme: Theme | undefined;
  options: AssSubtitleOptions;
}): string {
  const { line, frame, baseFontSize, availableWidthPx, posX, accentAss, theme, options } = args;
  const words = sortedWords(line);
  if (words.length === 0) return "";

  const ctx = resolveParityLineContext({
    line,
    words,
    frame,
    baseFontSize,
    availableWidthPx,
    posX,
    accentAss,
    theme,
    options,
  });
  const uppercase = ctx.spec.textTransform === "uppercase";
  const formattedWords = words.map((w) => formatParityWordText(w, options, uppercase));

  if (words.length === 1) {
    const w = words[0]!;
    const held = Math.max(w.end, w.start + WORD_MIN_HOLD_SEC);
    const startSec = ctx.spec.revealMode === "word-build" ? w.start : Math.min(line.start, w.start);
    const activeBody = renderWordsBody(words, formattedWords, 0, ctx);
    return emitVisibleDialogues(ctx, startSec, Math.max(line.end, held), activeBody, pillForContext(words, formattedWords, 0, ctx));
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
  const availableWidthPx = width * (1 - safeArea.left - safeArea.right);
  const posX = Math.round(((safeArea.left + (1 - safeArea.right)) / 2) * width);

  const accentAss = cssColorToAss(theme?.accent ?? "#FFE14D", "&H004DE1FF&");
  const fgAss = cssColorToAss(theme?.fg ?? "white", "&H00FFFFFF&");
  const fontName = theme?.fontDisplay?.split(",")[0]?.trim().replace(/['"]/g, "") || "Inter";
  const baseStyle = { fgAss, marginL, marginR, baseFontSize, theme, captionTheme: options.captionTheme };

  const styles = [formatAssStyleLine({ ...baseStyle, name: "Default", font: fontName, direction: "ltr" })];
  if (captionsNeedNastaliq(lines)) {
    styles.push(formatAssStyleLine({ ...baseStyle, name: "Rtl", font: NASTALIQ_FONT_NAME, direction: "rtl" }));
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
      .map((line) =>
        buildParityLineDialogues({
          line,
          frame,
          baseFontSize,
          availableWidthPx,
          posX,
          accentAss,
          theme,
          options,
        }),
      )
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
