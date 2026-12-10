import React from "react";
import {
  AbsoluteFill,
  Sequence,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  captionAnchorOf,
  captionsNeedNastaliq,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  withStableKeys,
  type CaptionLine,
  type CaptionThemeId,
  type CaptionWord,
  type FaceCrop,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import { safeAreaFor } from "./stage";
import {
  captionAnchorForLine,
  captionFontFamilyFor,
  captionLineHeightFor,
  captionStrokePx,
  captionTypography,
  DEFAULT_CAPTION_ANCHOR,
  hiddenAtFrame,
  resolveCaptionFontSize,
} from "./caption-track-utils";
import {
  captionThemeFor,
  resolveCaptionThemeSpec,
  type ActiveWordPillSpec,
  type CaptionThemeSpec,
} from "./caption-themes";
import { frameWindow } from "./frames";
import type { OccupiedRegion } from "./source-fit";
import { CAPTION_POP_SEC, easeOutQuad } from "./motion";

export interface CaptionTrackProps {
  lines: CaptionLine[];
  /** Scene cues, for layout-aware anchoring/visibility. Empty = always visible. */
  cues?: SceneCue[];
  /** Vertical center of the caption block, as a fraction of frame height. */
  verticalAnchor?: number;
  /** Explicit size wins outright; unset = frame-derived (`captionFontSizeFor`). */
  fontSizePx?: number;
  activeColor?: string;
  /** Design tokens for the caption type (F6, 2026-08-16). */
  theme?: Theme;
  /** The comment-CTA word: quoted and capitalized while the ask is on screen. */
  ctaKeyword?: string;
  /** When the ask is on screen, in output seconds — the CTA cue's own window. */
  ctaWindow?: { startSec: number; endSec: number };
  /** Bands where the SOURCE already has burned-in text. */
  sourceTextRegions?: OccupiedRegion[];
  /** Output-time windows in which no caption line renders (e.g. full-screen overlay cards). */
  hideDuring?: { start: number; end: number }[];
  /** Visual caption theme preset (--caption-theme). Absent or "default" = historical styling. */
  captionTheme?: CaptionThemeId;
  /** Measured speaker face box, for hook/impact safe-zone placement. */
  face?: FaceCrop | null;
  /** Whether the top-right watermark is rendered, so hook captions clear its top band. */
  watermark?: boolean;
}

const CTA_WINDOW_PAD_SEC = 0.4;

function ctaDisplay(text: string, keyword: string | undefined): string {
  if (!keyword) return text;
  const core = text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
  if (core.toLowerCase() !== keyword.toLowerCase()) return text;
  return text.replace(core, `"${core.toUpperCase()}"`);
}

function inCtaWindow(
  startSec: number,
  window: { startSec: number; endSec: number } | undefined,
): boolean {
  if (!window) return false;
  return (
    startSec >= window.startSec - CTA_WINDOW_PAD_SEC &&
    startSec <= window.endSec + CTA_WINDOW_PAD_SEC
  );
}

const NastaliqFontLoader: React.FC = () => {
  const [handle] = React.useState(() => delayRender(`load ${NASTALIQ_FONT_NAME}`));
  React.useEffect(() => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        continueRender(handle);
      }
    };
    const face = new FontFace(
      NASTALIQ_FONT_NAME,
      `url("${staticFile(NASTALIQ_FONT_REL)}") format("truetype")`,
      { weight: "900" },
    );
    face.load().then((loaded) => {
      document.fonts.add(loaded);
      finish();
    }, finish);
    return finish;
  }, [handle]);
  return null;
};

interface BaseLineProps {
  line: CaptionLine;
  wordOffset: number;
  verticalAnchor: number;
  fontSizePx: number;
  activeColor: string;
  fontFamily: string;
  textColor: string;
  ctaKeyword?: string;
  ctaWindow?: { startSec: number; endSec: number };
}

interface LineViewProps extends BaseLineProps {
  fromFrame: number;
  hideDuring?: { start: number; end: number }[];
  captionTheme?: CaptionThemeId;
  theme?: Theme;
}

interface RenderedLineProps extends BaseLineProps {
  safeArea: { left: number; right: number };
  direction: "ltr" | "rtl";
  t: number;
}

const DefaultLineView: React.FC<RenderedLineProps> = ({
  line,
  wordOffset,
  verticalAnchor,
  fontSizePx,
  activeColor,
  fontFamily,
  textColor,
  ctaKeyword,
  ctaWindow,
  safeArea,
  direction,
  t,
}) => (
  <AbsoluteFill style={{ pointerEvents: "none" }}>
    <div
      style={{
        position: "absolute",
        top: `${verticalAnchor * 100}%`,
        left: 0,
        right: 0,
        transform: "translateY(-50%)",
        direction,
        display: "flex",
        justifyContent: "center",
        gap: "0.28em",
        flexWrap: "wrap",
        paddingLeft: `${safeArea.left * 100}%`,
        paddingRight: `${safeArea.right * 100}%`,
        fontFamily: captionFontFamilyFor(direction, fontFamily),
        fontWeight: 900,
        fontSize: fontSizePx,
        lineHeight: captionLineHeightFor(direction),
        textAlign: "center",
        color: textColor,
        WebkitTextStroke: `${captionStrokePx(fontSizePx)}px rgba(0,0,0,0.85)`,
        paintOrder: "stroke fill",
        textShadow: `0 4px ${(fontSizePx * 24) / 64}px rgba(0,0,0,0.55)`,
      }}
    >
      {withStableKeys(line.words, (w) => `${w.start}-${w.end}-${w.text}`).map(
        ({ key: wordKey, item: w, index: i }) => {
          const held = Math.max(w.end, w.start + 0.12);
          const inWindow = t >= w.start && t <= held;
          const p = inWindow ? Math.min(1, (t - w.start) / CAPTION_POP_SEC) : 0;
          const pop = easeOutQuad(p);
          return (
            <span
              key={wordKey}
              data-caption-word={wordOffset + i}
              data-caption-text={w.text}
              data-caption-src={captionAnchorOf(w) === null ? undefined : w.srcStart}
              style={{
                display: "inline-block",
                pointerEvents: "auto",
                transform: pop > 0 ? `scale(${1 + 0.08 * pop})` : "scale(1)",
                color: inWindow ? activeColor : textColor,
              }}
            >
              {ctaDisplay(w.text, inCtaWindow(w.start, ctaWindow) ? ctaKeyword : undefined)}
            </span>
          );
        },
      )}
    </div>
  </AbsoluteFill>
);

function buildThemedBoxLayout(
  isBoxed: boolean,
  safeArea: { left: number; right: number },
): React.CSSProperties {
  if (!isBoxed) {
    return {
      left: 0,
      right: 0,
      paddingLeft: `${safeArea.left * 100}%`,
      paddingRight: `${safeArea.right * 100}%`,
    };
  }
  return {
    left: `${safeArea.left * 100}%`,
    right: `${safeArea.right * 100}%`,
    width: "fit-content",
    maxWidth: `${(1 - safeArea.left - safeArea.right) * 100}%`,
    margin: "0 auto",
  };
}

function buildThemedContainerStyle(args: {
  verticalAnchor: number;
  safeArea: { left: number; right: number };
  direction: "ltr" | "rtl";
  fontFamily: string;
  textColor: string;
  scaledFontPx: number;
  themeSpec: CaptionThemeSpec;
}): React.CSSProperties {
  const { verticalAnchor, safeArea, direction, fontFamily, textColor, scaledFontPx, themeSpec } = args;
  const stroke =
    themeSpec.strokePx > 0 ? `${themeSpec.strokePx}px rgba(0,0,0,0.85)` : "0px transparent";
  return {
    position: "absolute",
    top: `${verticalAnchor * 100}%`,
    ...buildThemedBoxLayout(Boolean(themeSpec.lineBoxStyle), safeArea),
    transform: "translateY(-50%)",
    direction,
    display: "flex",
    justifyContent: "center",
    alignItems: "baseline",
    gap: "0.28em",
    flexWrap: "wrap",
    ...(themeSpec.lineBoxStyle ?? {}),
    fontFamily: captionFontFamilyFor(direction, fontFamily),
    fontWeight: themeSpec.fontWeight,
    fontSize: scaledFontPx,
    lineHeight: captionLineHeightFor(direction),
    textTransform: themeSpec.textTransform,
    letterSpacing: themeSpec.letterSpacing,
    textAlign: "center",
    color: textColor,
    WebkitTextStroke: stroke,
    paintOrder: "stroke fill",
    textShadow: themeSpec.shadowStyle,
  };
}

function activePillForWord(
  pillSpec: ActiveWordPillSpec | undefined,
  inWindow: boolean,
  wordEmph: number,
): ActiveWordPillSpec | null {
  if (!inWindow || !pillSpec) return null;
  if (pillSpec.emphasisOnly && wordEmph < 1.15) return null;
  return pillSpec;
}

function isCreatorFacebookWord(spec: CaptionThemeSpec, text: string): boolean {
  return spec.id === "creator" && text.trim().replace(/[.,!?]+$/g, "").toLowerCase() === "facebook";
}

const CreatorFacebookLogo: React.FC = () => (
  <svg
    viewBox="0 0 96 96"
    width="1.05em"
    height="1.05em"
    aria-label="Facebook"
    style={{ display: "inline-block", verticalAlign: "-0.16em", marginRight: "0.06em" }}
  >
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M48 0C74.5 0 96 21.5 96 48S74.5 96 48 96 0 74.5 0 48 21.5 0 48 0ZM41 96H55V60H67L69 46H55V37C55 32 57 29 63 29H70V17C67 16 61 16 56 16C45 16 41 23 41 36V46H30V60H41V96Z"
    />
  </svg>
);

function pillCss(pill: ActiveWordPillSpec): React.CSSProperties {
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
): React.CSSProperties {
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
}): React.CSSProperties {
  const { themeSpec, isEmphasized, unspoken, fadeProgress, scaledFontPx, activeColor } = args;
  const blurPx = !unspoken && fadeProgress < 1 ? Number(((1 - fadeProgress) * 6).toFixed(2)) : 0;
  const filters: string[] = [];
  if (blurPx > 0) filters.push(`blur(${blurPx}px)`);

  if (themeSpec.glowOnEmphasis && isEmphasized && !unspoken) {
    filters.push(`drop-shadow(0 3px ${Math.round(scaledFontPx * 0.14)}px rgba(0,0,0,0.85))`);
    return {
      backgroundImage: `linear-gradient(180deg, #FFFFFF 22%, ${activeColor} 85%)`,
      WebkitBackgroundClip: "text",
      WebkitTextFillColor: "transparent",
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

function buildThemedWordStyle(args: {
  w: CaptionWord;
  t: number;
  themeSpec: CaptionThemeSpec;
  scaledFontPx: number;
  direction: "ltr" | "rtl";
  activeColor: string;
  textColor: string;
}): React.CSSProperties {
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
    color: wordColor(pill, inWindow, activeColor, textColor, themeSpec.colorActiveWords, isEmphasized),
    ...effects,
    ...(pill ? pillCss(pill) : {}),
  };
}

interface ThemedLineViewProps extends RenderedLineProps {
  themeSpec: CaptionThemeSpec;
}

const ThemedLineView: React.FC<ThemedLineViewProps> = ({
  line,
  wordOffset,
  verticalAnchor,
  fontSizePx,
  activeColor,
  fontFamily,
  textColor,
  ctaKeyword,
  ctaWindow,
  safeArea,
  direction,
  t,
  themeSpec,
}) => {
  const scaledFontPx = fontSizePx * themeSpec.fontScale;
  const containerStyle = buildThemedContainerStyle({
    verticalAnchor,
    safeArea,
    direction,
    fontFamily,
    textColor,
    scaledFontPx,
    themeSpec,
  });
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={containerStyle}>
        {withStableKeys(line.words, (w) => `${w.start}-${w.end}-${w.text}`).map(
          ({ key: wordKey, item: w, index: i }) => (
            <span
              key={wordKey}
              data-caption-word={wordOffset + i}
              data-caption-text={w.text}
              data-caption-src={captionAnchorOf(w) === null ? undefined : w.srcStart}
              style={buildThemedWordStyle({
                w,
                t,
                themeSpec,
                scaledFontPx,
                direction,
                activeColor,
                textColor,
              })}
            >
              {isCreatorFacebookWord(themeSpec, w.text) ? (
                <>
                  <CreatorFacebookLogo />{" "}
                  {ctaDisplay(w.text, inCtaWindow(w.start, ctaWindow) ? ctaKeyword : undefined)}
                </>
              ) : (
                ctaDisplay(w.text, inCtaWindow(w.start, ctaWindow) ? ctaKeyword : undefined)
              )}
            </span>
          ),
        )}
      </div>
    </AbsoluteFill>
  );
};

const LineView: React.FC<LineViewProps> = (props) => {
  const { line, fromFrame, hideDuring, captionTheme, theme, activeColor, fontSizePx } = props;
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  if (hideDuring && hiddenAtFrame(fromFrame + frame, hideDuring, fps)) return null;
  const shared: RenderedLineProps = {
    ...props,
    safeArea: safeAreaFor({ width, height }),
    direction: lineDirection(line.words.map((w) => w.text).join(" ")),
    t: line.start + frame / fps,
  };
  const resolvedThemeId = captionThemeFor(captionTheme);
  if (resolvedThemeId === "default" && !line.words.some((w) => (w.emphasisScale ?? 1) > 1)) {
    return <DefaultLineView {...shared} />;
  }
  const themeSpec = resolveCaptionThemeSpec(
    resolvedThemeId,
    theme ?? { accent: activeColor },
    shared.direction,
    fontSizePx,
  );
  return <ThemedLineView {...shared} themeSpec={themeSpec} />;
};

/**
 * Word-timed kinetic captions. All timings are OUTPUT time. When scene cues
 * are provided, each line is anchored per the active layout's caption slot
 * and hidden entirely while a graphic owns the frame (PHASE1 §1).
 */
export const CaptionTrack: React.FC<CaptionTrackProps> = ({
  lines,
  cues = [],
  verticalAnchor = DEFAULT_CAPTION_ANCHOR,
  fontSizePx,
  activeColor = "#FFE14D",
  theme,
  ctaKeyword,
  ctaWindow,
  sourceTextRegions = [],
  hideDuring,
  captionTheme,
  face,
  watermark,
}) => {
  const { fps, width, height } = useVideoConfig();
  const frame = { width, height };
  const resolvedFont = resolveCaptionFontSize(fontSizePx, frame);
  const { fontFamily, color: textColor } = captionTypography(theme);
  const offsets: number[] = [];
  let running = 0;
  for (const line of lines) {
    offsets.push(running);
    running += line.words.length;
  }
  return (
    <AbsoluteFill>
      {captionsNeedNastaliq(lines) ? <NastaliqFontLoader /> : null}
      {withStableKeys(lines, (line) => `${line.start}-${line.end}-${line.words[0]?.text ?? ""}`).map(
        ({ key: lineKey, item: line, index: i }) => {
          const { anchor, scale } = captionAnchorForLine(
            cues,
            sourceTextRegions,
            line,
            frame,
            verticalAnchor,
            face,
            watermark,
          );
          const { from, durationInFrames } = frameWindow(line.start, line.end, fps);
          return (
            <Sequence key={lineKey} from={from} durationInFrames={durationInFrames}>
              <LineView
                line={line}
                wordOffset={offsets[i]!}
                verticalAnchor={anchor}
                fontSizePx={resolvedFont * scale}
                activeColor={activeColor}
                fontFamily={fontFamily}
                textColor={textColor}
                ctaKeyword={ctaKeyword}
                ctaWindow={ctaWindow}
                fromFrame={from}
                hideDuring={hideDuring && hideDuring.length > 0 ? hideDuring : undefined}
                captionTheme={captionTheme}
                theme={theme}
              />
            </Sequence>
          );
        },
      )}
    </AbsoluteFill>
  );
};
