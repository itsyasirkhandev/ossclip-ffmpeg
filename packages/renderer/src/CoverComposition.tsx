import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import type { CoverStyleId, Theme } from "@ossclip/core/browser";
import type { Rect } from "@ossclip/scenes";
import { coverBannerMetrics, coverPillMetrics } from "./cover-metrics";

/**
 * The cover image (FINDINGS §31): a frame from the take with a short,
 * high-contrast banner over it — the same treatment as the reference grid,
 * where every tile is a video frame plus a white box with dark text.
 *
 * Rendered as its own still rather than burned into the video, because both
 * platforms accept a custom cover and the first two seconds of a reel are far
 * too valuable to spend on a static card.
 */
export interface CoverCompProps {
  /** Frame image in the render's public dir. */
  frameFileName: string;
  /**
   * Banner headline. EMPTY means ship the frame with no banner at all — the
   * §34 case, where the source already carries its own burned-in title and a
   * second one would just say the same thing twice.
   */
  text: string;
  theme: Theme;
  /** Handle/byline under the banner; omitted when not known. */
  byline?: string;
  /**
   * Where the face is in this frame, in its own fractions. The banner routes
   * around it (FINDINGS §33) — reference covers keep the box off the speaker.
   */
  face?: { centerYFrac: number; sizeFrac: number };
  /**
   * The OUTPUT frame this cover belongs to (R16 §76).
   */
  frame?: { width: number; height: number };
  /** Cover layout style ("banner" default | "pill"). */
  style?: CoverStyleId;
}

const CoverBannerOverlay: React.FC<{
  text: string;
  byline?: string;
  theme: Theme;
  rect: Rect;
  fontSize: number;
  outFrame: { width: number; height: number };
}> = ({ text, byline, theme, rect, fontSize, outFrame }) => {
  const landscape = outFrame.width >= outFrame.height;
  return (
    <>
      <AbsoluteFill
        style={{
          background: "linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.55) 100%)",
        }}
      />
      <AbsoluteFill
        style={{
          top: `${rect.y * 100}%`,
          height: `${rect.h * 100}%`,
          left: `${rect.x * 100}%`,
          width: `${rect.w * 100}%`,
          bottom: "auto",
          right: "auto",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 24,
        }}
      >
        <div
          style={{
            background: theme.fg,
            color: theme.bg,
            padding: `${fontSize * 0.32}px ${fontSize * 0.42}px`,
            borderRadius: theme.radiusPx,
            fontFamily: theme.fontDisplay,
            fontSize,
            fontWeight: 900,
            lineHeight: 1.04,
            letterSpacing: "-0.01em",
            textTransform: "uppercase",
            textAlign: "center",
            textWrap: "balance",
            maxWidth: landscape ? "72%" : "100%",
          }}
        >
          {text}
        </div>
        {byline ? (
          <div
            style={{
              color: theme.fg,
              fontFamily: theme.fontDisplay,
              fontSize: Math.round(34 * (Math.min(outFrame.width, outFrame.height) / 1080)),
              fontWeight: 800,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
              textShadow: "0 2px 18px rgba(0,0,0,0.7)",
            }}
          >
            {byline}
          </div>
        ) : null}
      </AbsoluteFill>
    </>
  );
};


const COVER_PILL_RED = "#EF231A";

const CoverPillOverlay: React.FC<{
  text: string;
  byline?: string;
  theme: Theme;
  face?: { centerYFrac: number; sizeFrac: number };
  outFrame: { width: number; height: number };
}> = ({ text, byline, theme, face, outFrame }) => {
  const { top, pill, topFontSize, pillFontSize, rect } = coverPillMetrics(text, outFrame, face);
  const scale = Math.min(outFrame.width, outFrame.height) / 1080;
  const gap = Math.round(16 * scale);
  return (
    <>
      <AbsoluteFill
        style={{
          background: "linear-gradient(180deg, rgba(0,0,0,0.08) 0%, rgba(0,0,0,0.38) 100%)",
        }}
      />
      <AbsoluteFill
        style={{
          top: `${rect.y * 100}%`,
          height: `${rect.h * 100}%`,
          left: `${rect.x * 100}%`,
          width: `${rect.w * 100}%`,
          bottom: "auto",
          right: "auto",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap,
        }}
      >
        {top ? (
          <div
            style={{
              color: "#FFFFFF",
              fontFamily: theme.fontDisplay,
              fontSize: topFontSize,
              fontWeight: 900,
              lineHeight: 1.04,
              letterSpacing: "-0.02em",
              textAlign: "center",
              textShadow: "0 4px 22px rgba(0,0,0,0.72), 0 1px 4px rgba(0,0,0,0.85)",
              maxWidth: "100%",
            }}
          >
            {top}
          </div>
        ) : null}
        <div
          style={{
            backgroundColor: COVER_PILL_RED,
            color: "#FFFFFF",
            padding: `${Math.round(pillFontSize * 0.22)}px ${Math.round(pillFontSize * 0.56)}px`,
            borderRadius: 999,
            fontFamily: theme.fontDisplay,
            fontSize: pillFontSize,
            fontWeight: 900,
            lineHeight: 1,
            letterSpacing: "-0.01em",
            textTransform: "uppercase",
            textAlign: "center",
            border: "1px solid rgba(255,255,255,0.22)",
            boxShadow: "0 12px 30px rgba(0,0,0,0.55), inset 0 2px 3px rgba(255,255,255,0.28)",
          }}
        >
          {pill}
        </div>
        {byline ? (
          <div
            style={{
              color: theme.fg,
              fontFamily: theme.fontDisplay,
              fontSize: Math.round(34 * scale),
              fontWeight: 800,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
              textShadow: "0 2px 18px rgba(0,0,0,0.7)",
            }}
          >
            {byline}
          </div>
        ) : null}
      </AbsoluteFill>
    </>
  );
};

export const CoverComposition: React.FC<CoverCompProps> = ({
  frameFileName,
  text,
  theme,
  byline,
  face,
  frame: outFrame = { width: 1080, height: 1920 },
  style = "banner",
}) => {
  const { words, fontSize, rect } = coverBannerMetrics(text, outFrame, face);
  const frameSrc = frameFileName
    ? /^https?:\/\//.test(frameFileName)
      ? frameFileName
      : staticFile(frameFileName)
    : null;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.bg }}>
      {frameSrc ? (
        <Img src={frameSrc} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : null}
      {words.length > 0 ? (
        style === "pill" ? (
          <CoverPillOverlay
            text={text}
            byline={byline}
            theme={theme}
            face={face}
            outFrame={outFrame}
          />
        ) : (
          <CoverBannerOverlay
            text={text}
            byline={byline}
            theme={theme}
            rect={rect}
            fontSize={fontSize}
            outFrame={outFrame}
          />
        )
      ) : null}
    </AbsoluteFill>
  );
};
