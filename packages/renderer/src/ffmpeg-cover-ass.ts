import { defaultTheme } from "@clipyk/core";
import type { CoverCompProps } from "./CoverComposition";
import { coverBannerMetrics, coverPillMetrics } from "./cover-metrics";
import { cssColorToAss, escapeAssText, roundedRectAssPath } from "./ffmpeg-subtitles-themes";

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

function resolveCoverFont(theme: CoverCompProps["theme"], fallback: string): string {
  return theme?.fontDisplay?.split(",")[0]?.trim().replace(/['"]/g, "") || fallback;
}

function rectCenter(
  rect: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
): { posX: number; posY: number } {
  return {
    posX: Math.round((rect.x + rect.w / 2) * width),
    posY: Math.round((rect.y + rect.h / 2) * height),
  };
}

function buildCoverAssScript(args: {
  width: number;
  height: number;
  primaryStyles: string[];
  primaryEvents: string[];
  byline: { style: string; event: string };
}): string {
  const { width, height, primaryStyles, primaryEvents, byline } = args;
  const styles = [...primaryStyles, byline.style.trimEnd()].filter(Boolean).join("\n");
  const events = [...primaryEvents, byline.event].filter(Boolean).join("\n");
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events}`;
}

function generatePillCoverAss(props: CoverCompProps, width: number, height: number): string {
  const { top, pill, topFontSize, pillFontSize, rect } = coverPillMetrics(
    props.text,
    { width, height },
    props.face,
  );
  const { posX, posY } = rectCenter(rect, width, height);
  const gap = Math.round(16 * (Math.min(width, height) / 1080));
  const topY = top ? posY - Math.round(pillFontSize * 0.68 + gap / 2) : posY;
  const pillY = top ? posY + Math.round(topFontSize * 0.52 + gap / 2) : posY;

  const pillUpper = pill.toUpperCase();
  const pillW = Math.round(
    Math.max(pillFontSize * 2.2, pillUpper.length * pillFontSize * 0.62) + pillFontSize * 1.12,
  );
  const pillH = Math.round(pillFontSize * 1.44);
  const pillLeft = Math.round(posX - pillW / 2);
  const pillTop = Math.round(pillY - pillH / 2);
  const pillPath = roundedRectAssPath(pillW, pillH, Math.floor(pillH / 2));

  const theme = props.theme ?? defaultTheme;
  const fontName = resolveCoverFont(theme, "Inter");
  const byline = coverBylineFragments(
    props.byline,
    fontName,
    theme.fg,
    width,
    height,
    posX,
    pillY,
    rect.h,
  );

  const primaryEvents = [
    top
      ? `Dialogue: 1,0:00:00.00,0:00:05.00,PillTop,,0,0,0,,{\\pos(${posX},${topY})}${escapeAssText(top)}`
      : "",
    `Dialogue: 0,0:00:00.00,0:00:05.00,PillText,,0,0,0,,{\\an7\\pos(${pillLeft},${pillTop})\\p1\\1c&H1A23EF&\\bord0\\shad6\\4c&H66000000&}${pillPath}{\\p0}`,
    `Dialogue: 1,0:00:00.00,0:00:05.00,PillText,,0,0,0,,{\\pos(${posX},${pillY})}${escapeAssText(pillUpper)}`,
  ].filter(Boolean);

  return buildCoverAssScript({
    width,
    height,
    primaryStyles: [
      `Style: PillTop,${fontName},${topFontSize},&H00FFFFFF&,&H000000FF,&H00000000&,&H66000000&,900,0,0,0,100,100,0,0,1,0,6,5,30,30,30,1`,
      `Style: PillText,${fontName},${pillFontSize},&H00FFFFFF&,&H000000FF,&H00000000&,&H00000000&,900,0,0,0,100,100,0,0,1,0,0,5,30,30,30,1`,
    ],
    primaryEvents,
    byline,
  });
}

/**
 * Pure generator for the cover still's ASS script (FINDINGS §31).
 */
export function generateCoverAss(props: CoverCompProps): string {
  const width = props.frame?.width ?? 1080;
  const height = props.frame?.height ?? 1920;
  if (props.style === "pill") {
    return generatePillCoverAss(props, width, height);
  }
  const { words, fontSize, rect } = coverBannerMetrics(props.text, { width, height }, props.face);
  const { posX, posY } = rectCenter(rect, width, height);
  const theme = props.theme ?? defaultTheme;
  const fontName = resolveCoverFont(theme, "Arial Black");
  const textAss = cssColorToAss(theme.bg, "&H000E0B0B&");
  const boxAss = cssColorToAss(theme.fg, "&H00FFFFFF&");
  const outline = Math.round(fontSize * 0.35);
  const byline = coverBylineFragments(
    props.byline,
    fontName,
    theme.fg,
    width,
    height,
    posX,
    posY,
    rect.h,
  );

  return buildCoverAssScript({
    width,
    height,
    primaryStyles: [
      `Style: Banner,${fontName},${fontSize},${textAss},&H000000FF,${boxAss},${boxAss},-1,0,0,0,100,100,0,0,3,${outline},0,5,30,30,30,1`,
    ],
    primaryEvents: [
      `Dialogue: 0,0:00:00.00,0:00:05.00,Banner,,0,0,0,,{\\pos(${posX},${posY})}${formatCoverHeadline(words)}`,
    ],
    byline,
  });
}
