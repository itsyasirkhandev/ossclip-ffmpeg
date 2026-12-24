import type { CSSProperties } from "react";
import type { CaptionWord } from "@clipyk/core/browser";
import type { ActiveWordPillSpec, CaptionThemeSpec } from "./caption-themes";
import { CAPTION_POP_SEC, easeOutQuad } from "./motion";

function activePillForWord(
  pillSpec: ActiveWordPillSpec | undefined,
  inWindow: boolean,
  wordEmph: number,
): ActiveWordPillSpec | null {
  if (!inWindow || !pillSpec) return null;
  if (pillSpec.emphasisOnly && wordEmph < 1.15) return null;
  return pillSpec;
}

function pillCss(pill: ActiveWordPillSpec): CSSProperties {
  const clear = pill.clearStroke ? { WebkitTextStroke: "0px transparent", textShadow: "none" } : {};
  return {
    backgroundColor: pill.backgroundColor,
    borderRadius: pill.borderRadius,
    padding: pill.padding,
    ...clear,
  };
}

function wordTransformCss(
  unspoken: boolean,
  pop: number,
  popScaleAmp: number,
  pill: ActiveWordPillSpec | null,
  fadeProgress: number,
): string {
  if (unspoken) return "translateY(5px) scale(0.94)";
  const rotate = pill && pill.rotateDeg !== 0 ? ` rotate(${pill.rotateDeg}deg)` : "";
  if (fadeProgress < 1) {
    const rise = (4 * (1 - fadeProgress)).toFixed(2);
    const scale = (0.94 + (0.06 + popScaleAmp * pop) * fadeProgress).toFixed(4);
    return `translateY(${rise}px) scale(${scale})${rotate}`;
  }
  const scaleVal = 1 + popScaleAmp * pop;
  return `scale(${scaleVal})${rotate}`;
}

function emphasisCss(
  wordEmph: number,
  scaledFontPx: number,
  direction: "ltr" | "rtl",
): CSSProperties {
  if (wordEmph <= 1) return {};
  return {
    fontSize: Math.round(scaledFontPx * wordEmph),
    lineHeight: direction === "rtl" ? 1.6 : 1.05,
  };
}

function wordOpacity(
  unspoken: boolean,
  inWindow: boolean,
  inactiveOpacity: number,
  fadeProgress: number,
): number {
  if (unspoken) return 0;
  if (fadeProgress < 1) return Number((0.35 + 0.65 * fadeProgress).toFixed(3));
  return inWindow ? 1 : inactiveOpacity;
}

function wordColor(
  pill: ActiveWordPillSpec | null,
  inWindow: boolean,
  activeColor: string,
  textColor: string,
  colorActiveWords: "all" | "emphasis-only" | undefined,
  isEmphasized: boolean,
): string {
  if (pill) return pill.color;
  if (colorActiveWords === "emphasis-only") {
    return isEmphasized ? activeColor : textColor;
  }
  return inWindow ? activeColor : textColor;
}

function wordVisualEffectsCss(args: {
  themeSpec: CaptionThemeSpec;
  isEmphasized: boolean;
  unspoken: boolean;
  fadeProgress: number;
  scaledFontPx: number;
  activeColor: string;
}): CSSProperties {
  const { themeSpec, isEmphasized, unspoken, fadeProgress, scaledFontPx, activeColor } = args;
  const blurPx = !unspoken && fadeProgress < 1 ? Number(((1 - fadeProgress) * 6).toFixed(2)) : 0;
  const filters: string[] = [];
  if (blurPx > 0) filters.push(`blur(${blurPx}px)`);

  if (themeSpec.glowOnEmphasis && isEmphasized && !unspoken) {
    filters.push(`drop-shadow(0 3px ${Math.round(scaledFontPx * 0.14)}px rgba(0,0,0,0.85))`);
    return {
      backgroundImage: `linear-gradient(180deg, #FFFFFF 22%, ${activeColor} 85%)`,
      backgroundClip: "text",
      WebkitBackgroundClip: "text",
      WebkitTextFillColor: "transparent",
      textShadow: "none",
      WebkitTextStroke: "0px transparent",
      filter: filters.join(" "),
    };
  }
  return filters.length > 0 ? { filter: filters.join(" ") } : {};
}

function resolveWordTiming(w: CaptionWord, t: number, themeSpec: CaptionThemeSpec) {
  const inWindow = t >= w.start && t <= Math.max(w.end, w.start + 0.12);
  const pop = inWindow ? easeOutQuad(Math.min(1, (t - w.start) / CAPTION_POP_SEC)) : 0;
  const unspoken = themeSpec.revealMode === "word-build" && t < w.start;
  const fadeSec = themeSpec.fadeInSec ?? 0;
  const fadeProgress =
    !unspoken && fadeSec > 0 ? easeOutQuad(Math.min(1, Math.max(0, (t - w.start) / fadeSec))) : 1;
  return { inWindow, pop, unspoken, fadeProgress };
}

export function buildThemedWordStyle(args: {
  w: CaptionWord;
  t: number;
  themeSpec: CaptionThemeSpec;
  scaledFontPx: number;
  direction: "ltr" | "rtl";
  activeColor: string;
  textColor: string;
}): CSSProperties {
  const { w, t, themeSpec, scaledFontPx, direction, activeColor, textColor } = args;
  const { inWindow, pop, unspoken, fadeProgress } = resolveWordTiming(w, t, themeSpec);
  const wordEmph = w.emphasisScale ?? 1;
  const isEmphasized = wordEmph >= 1.15;
  const pill = activePillForWord(themeSpec.activeWordPill, inWindow, wordEmph);
  const effects = wordVisualEffectsCss({
    themeSpec,
    isEmphasized,
    unspoken,
    fadeProgress,
    scaledFontPx,
    activeColor,
  });

  return {
    display: "inline-block",
    pointerEvents: "auto",
    ...emphasisCss(wordEmph, scaledFontPx, direction),
    transform: wordTransformCss(unspoken, pop, themeSpec.popScaleAmp, pill, fadeProgress),
    opacity: wordOpacity(unspoken, inWindow, themeSpec.inactiveOpacity, fadeProgress),
    color: wordColor(
      pill,
      inWindow,
      activeColor,
      textColor,
      themeSpec.colorActiveWords,
      isEmphasized,
    ),
    ...effects,
    ...(pill ? pillCss(pill) : {}),
  };
}
