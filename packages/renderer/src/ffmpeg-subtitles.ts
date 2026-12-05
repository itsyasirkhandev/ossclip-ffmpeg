import { defaultTheme, type CaptionLine, type Theme } from "@ossclip/core/browser";
import type { CoverCompProps } from "./CoverComposition";
import { coverBannerMetrics } from "./cover-metrics";

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.floor((clamped % 1) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\r?\n/g, "\\N").replace(/[{}]/g, "");
}

export function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/'/g, "'\\''").replace(/:/g, "\\:");
}

function hexToAssColor(hex?: string, defaultAss = "&H004DE1FF&"): string {
  if (!hex) return defaultAss;
  const clean = hex.replace(/^#/, "").trim();
  if (clean.length !== 6) return defaultAss;
  return `&H00${clean.slice(4, 6)}${clean.slice(2, 4)}${clean.slice(0, 2)}&`;
}

function dialogueLine(startSec: number, endSec: number, text: string): string {
  return `Dialogue: 0,${formatAssTime(startSec)},${formatAssTime(endSec)},Default,,0,0,0,,${text}\n`;
}

function buildMultiWordDialogues(
  line: CaptionLine,
  words: CaptionLine["words"],
  accentAss: string,
): string {
  let out = "";
  if (words[0]!.start > line.start + 0.08) {
    out += dialogueLine(line.start, words[0]!.start, words.map((w) => escapeAssText(w.text)).join(" "));
  }
  for (let i = 0; i < words.length; i++) {
    const current = words[i]!;
    const rawEnd = i < words.length - 1 ? words[i + 1]!.start : Math.max(current.end, line.end);
    const endSec = rawEnd <= current.start ? current.start + 0.12 : rawEnd;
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

function buildLineDialogues(line: CaptionLine, accentAss: string): string {
  if (!line.words || line.words.length === 0) return "";
  const words = line.words
    .filter((w) => w.text && w.text.trim().length > 0)
    .sort((a, b) => a.start - b.start);
  if (words.length === 0) return "";
  if (words.length === 1) {
    const w = words[0]!;
    const text = `{\\c${accentAss}\\fscx110\\fscy110\\b1}${escapeAssText(w.text)}{\\r}`;
    return dialogueLine(Math.min(line.start, w.start), Math.max(line.end, w.end), text);
  }
  return buildMultiWordDialogues(line, words, accentAss);
}

export function generateAssSubtitles(
  lines: CaptionLine[],
  width: number,
  height: number,
  theme?: Theme,
): string {
  const fontSize = Math.max(24, Math.round(height * 0.048));
  const marginV = Math.max(24, Math.round(height * 0.075));
  const accentAss = hexToAssColor(theme?.accent, "&H004DE1FF&");
  const fgAss = hexToAssColor(theme?.fg, "&H00FFFFFF&");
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

  return header + lines.map((line) => buildLineDialogues(line, accentAss)).join("");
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
  const bylineFg = hexToAssColor(fgHex, "&H00FFFFFF&");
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
  const textAss = hexToAssColor(theme.bg, "&H000E0B0B&");
  const boxAss = hexToAssColor(theme.fg, "&H00FFFFFF&");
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
