import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { nastaliqFontFile } from "@clipyk/core";
import {
  captionsNeedNastaliq,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type CaptionThemeId,
  type CaptionWord,
  type FaceCrop,
  type SceneCue,
  type Theme,
} from "@clipyk/core/browser";
import {
  captionAnchorForLine,
  resolveCaptionThemeSpec,
  type CaptionThemeSpec,
} from "@clipyk/scenes";
import {
  captionFontSizeFor,
  safeAreaFor,
  type FrameSize,
  type OccupiedRegion,
} from "@clipyk/scenes/geometry";
import {
  buildActiveWordPillDrawing,
  buildFacebookLogoAssPath,
  estimateCreatorLogoPos,
  cssColorToAss,
  escapeAssText,
  formatActiveAssWord,
  formatAssStyleLine,
  formatCreatorGradientWords,
  formatCreatorShadowWords,
  formatInactiveAssWord,
  isCreatorBrandLogoWord,
  resolveAssStyleMetrics,
} from "./ffmpeg-subtitles-themes";
import { getAssTextMeasurer } from "./ffmpeg-ass-font-metrics";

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
  sourceFit?: "cover" | "contain";
  sourceSize?: { width: number; height: number } | null;
}

interface TimeInterval {
  start: number;
  end: number;
}

interface ParityLineContext {
  styleName: string;
  direction: "ltr" | "rtl";
  fontName: string;
  boldWeight: number;
  spec: CaptionThemeSpec;
  scaledFontPx: number;
  availableWidthPx: number;
  frame: FrameSize;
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
    .toSorted((a, b) => a.start - b.start);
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
  if (
    ctaKeyword &&
    ctaWindow &&
    isWithinPaddedRange(word.start, ctaWindow.startSec, ctaWindow.endSec)
  ) {
    const match = word.text.match(
      /^([^A-Za-z0-9]*)([A-Za-z0-9](?:.*[A-Za-z0-9])?)([^A-Za-z0-9]*)$/,
    );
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
  fontName: string;
  theme: Theme | undefined;
  options: AssSubtitleOptions;
}): ParityLineContext {
  const {
    line,
    words,
    frame,
    baseFontSize,
    availableWidthPx,
    posX,
    accentAss,
    fontName,
    theme,
    options,
  } = args;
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
    fontName: direction === "rtl" ? NASTALIQ_FONT_NAME : fontName,
    boldWeight: scaledMetrics.bold,
    spec,
    scaledFontPx,
    availableWidthPx,
    frame,
    posX,
    posY,
    linePrefix: `{\\an5\\pos(${posX},${posY})${scaleOverride}}`,
    resetTag: scale !== 1 ? `{\\r}{${scaleOverride}}` : "{\\r}",
    accentAss,
    hideDuring: options.hideDuring,
  };
}

function emitCreatorLogoLayers(
  ctx: ParityLineContext,
  seg: TimeInterval,
  visFormatted: readonly string[],
  activeIndex: number | null,
): string {
  let out = "";
  const diameter = Math.round(ctx.scaledFontPx * 0.88);
  const path = buildFacebookLogoAssPath(diameter);
  for (let idx = 0; idx < visFormatted.length; idx++) {
    if (!isCreatorBrandLogoWord(ctx.spec, visFormatted[idx]!)) continue;
    const { x: iconX, y: iconY } = estimateCreatorLogoPos({
      formattedWords: visFormatted,
      logoIndex: idx,
      spec: ctx.spec,
      fontSizePx: ctx.scaledFontPx,
      availableWidthPx: ctx.availableWidthPx,
      posX: ctx.posX,
      posY: ctx.posY,
    });
    const fade = idx === activeIndex ? `\\blur6\\alpha&HAA&\\t(0,120,\\blur0\\alpha&H00&)` : "";
    out += dialogueLine(
      seg.start,
      seg.end,
      `{\\an5\\pos(${iconX},${iconY + 3})\\p1\\c&H000000&\\3c&H000000&\\bord5.5\\shad0\\blur16\\alpha&H14&}${path}{\\p0}`,
      ctx.styleName,
      0,
    );
    out += dialogueLine(
      seg.start,
      seg.end,
      `{\\an5\\pos(${iconX},${iconY})\\p1\\bord0\\shad0\\1c&HFFFFFF&\\1a&H00&${fade}}${path}{\\p0}`,
      ctx.styleName,
      1,
    );
  }
  return out;
}

function emitCreatorLayers(
  ctx: ParityLineContext,
  seg: TimeInterval,
  visWords: readonly CaptionWord[],
  visFormatted: readonly string[],
  activeIndex: number | null,
): string {
  const shadowBody = formatCreatorShadowWords(
    visWords,
    visFormatted,
    ctx.spec,
    ctx.resetTag,
    activeIndex,
    CAPTION_POP_MS,
  );
  const shadowPrefix = `{\\an5\\pos(${ctx.posX},${ctx.posY + 3})}`;
  let out = dialogueLine(seg.start, seg.end, `${shadowPrefix}${shadowBody}`, ctx.styleName, 0);
  out += emitCreatorLogoLayers(ctx, seg, visFormatted, activeIndex);
  if (visWords.some((w) => (w.emphasisScale ?? 1) >= 1.15)) {
    const maxY = ctx.posY + Math.round(ctx.scaledFontPx * 1.4);
    const bands: readonly [number, string, number][] = [
      [ctx.posY - Math.round(ctx.scaledFontPx * 0.22), "CC", 2],
      [ctx.posY - Math.round(ctx.scaledFontPx * 0.12), "99", 3],
      [ctx.posY - Math.round(ctx.scaledFontPx * 0.02), "66", 4],
      [ctx.posY + Math.round(ctx.scaledFontPx * 0.07), "33", 5],
      [ctx.posY + Math.round(ctx.scaledFontPx * 0.16), "00", 6],
    ];
    for (const [yStart, alphaHex, layer] of bands) {
      const body = formatCreatorGradientWords(
        visWords,
        visFormatted,
        ctx.spec,
        ctx.accentAss,
        ctx.resetTag,
        alphaHex,
        activeIndex,
        CAPTION_POP_MS,
      );
      out += dialogueLine(
        seg.start,
        seg.end,
        `${ctx.linePrefix}{\\clip(0,${yStart},${ctx.frame.width},${maxY})}${body}`,
        ctx.styleName,
        layer,
      );
    }
  }
  return out;
}

function emitVisibleDialogues(
  ctx: ParityLineContext,
  startSec: number,
  endSec: number,
  body: string,
  pillDrawing?: string | null,
  visWords?: readonly CaptionWord[],
  visFormatted?: readonly string[],
  activeIndex: number | null = null,
): string {
  let out = "";
  const isCreator = ctx.spec.id === "creator" && visWords && visFormatted;
  const textLayer = pillDrawing || isCreator ? 1 : 0;
  for (const seg of subtractIntervals(startSec, endSec, ctx.hideDuring)) {
    if (pillDrawing) {
      out += dialogueLine(seg.start, seg.end, pillDrawing, ctx.styleName, 0);
    }
    if (isCreator) {
      out += emitCreatorLayers(ctx, seg, visWords, visFormatted, activeIndex);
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
        : formatInactiveAssWord(text, words[idx]!, ctx.spec, ctx.resetTag, ctx.accentAss),
    )
    .join(" ");
}

function pillForContext(
  words: readonly CaptionWord[],
  formattedWords: readonly string[],
  activeIndex: number,
  ctx: ParityLineContext,
): string | null {
  const measurer = getAssTextMeasurer(ctx.fontName, ctx.boldWeight, ctx.scaledFontPx);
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
    measurer,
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
    out += emitVisibleDialogues(
      ctx,
      line.start,
      words[0]!.start,
      renderWordsBody(words, formattedWords, null, ctx),
      null,
      words,
      formattedWords,
    );
  }

  for (let i = 0; i < words.length; i++) {
    const current = words[i]!;
    const nextWord = words[i + 1];
    const activeEnd = computeWordActiveEnd(current, nextWord, line.end);
    const visWords = isWordBuild ? words.slice(0, i + 1) : words;
    const visFormatted = isWordBuild ? formattedWords.slice(0, i + 1) : formattedWords;

    const activeBody = renderWordsBody(visWords, visFormatted, i, ctx);
    out += emitVisibleDialogues(
      ctx,
      current.start,
      activeEnd,
      activeBody,
      pillForContext(visWords, visFormatted, i, ctx),
      visWords,
      visFormatted,
      i,
    );

    if (nextWord && nextWord.start > activeEnd + 0.01) {
      out += emitVisibleDialogues(
        ctx,
        activeEnd,
        nextWord.start,
        renderWordsBody(visWords, visFormatted, null, ctx),
        null,
        visWords,
        visFormatted,
      );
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
  fontName: string;
  theme: Theme | undefined;
  options: AssSubtitleOptions;
}): string {
  const { line, frame, baseFontSize, availableWidthPx, posX, accentAss, fontName, theme, options } =
    args;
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
    fontName,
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
    return emitVisibleDialogues(
      ctx,
      startSec,
      Math.max(line.end, held),
      activeBody,
      pillForContext(words, formattedWords, 0, ctx),
      words,
      formattedWords,
    );
  }

  return buildParityMultiWordDialogues(line, words, formattedWords, ctx);
}

function safeAreaForFit(
  baseSafe: ReturnType<typeof safeAreaFor>,
  width: number,
  height: number,
  options: AssSubtitleOptions,
): ReturnType<typeof safeAreaFor> {
  const src = options.sourceSize;
  if (options.sourceFit !== "contain" || !src || src.width <= 0 || src.height <= 0) {
    return baseSafe;
  }
  const srcAspect = src.width / src.height;
  const frameAspect = width / height;
  if (srcAspect >= frameAspect - 0.01) return baseSafe;
  const sidePad = (1 - srcAspect / frameAspect) / 2 + 0.03;
  return {
    ...baseSafe,
    left: Math.max(baseSafe.left, sidePad),
    right: Math.max(baseSafe.right, sidePad),
  };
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
  const safeArea = safeAreaForFit(safeAreaFor(frame), width, height, options);
  const marginL = Math.round(safeArea.left * width);
  const marginR = Math.round(safeArea.right * width);
  const availableWidthPx = width * (1 - safeArea.left - safeArea.right);
  const posX = Math.round(((safeArea.left + (1 - safeArea.right)) / 2) * width);

  const accentAss = cssColorToAss(theme?.accent ?? "#FFE14D", "&H004DE1FF&");
  const fgAss = cssColorToAss(theme?.fg ?? "white", "&H00FFFFFF&");
  const rawFontName = theme?.fontDisplay?.split(",")[0]?.trim().replace(/['"]/g, "") || "Inter";
  const fontName =
    options.captionTheme === "creator" && rawFontName === "Inter"
      ? "Inter Extra Bold"
      : rawFontName;
  const baseStyle = {
    fgAss,
    marginL,
    marginR,
    baseFontSize,
    theme,
    captionTheme: options.captionTheme,
  };

  const styles = [
    formatAssStyleLine({ ...baseStyle, name: "Default", font: fontName, direction: "ltr" }),
  ];
  if (captionsNeedNastaliq(lines)) {
    styles.push(
      formatAssStyleLine({ ...baseStyle, name: "Rtl", font: NASTALIQ_FONT_NAME, direction: "rtl" }),
    );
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
          fontName,
          theme,
          options,
        }),
      )
      .join("")
  );
}

export { generateCoverAss } from "./ffmpeg-cover-ass";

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
