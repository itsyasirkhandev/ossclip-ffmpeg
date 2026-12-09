import React from "react";
import { z } from "zod/v4";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { TitleCardProps, type TextAnimation, type Theme } from "@ossclip/core/browser";
import { rise, useEnter } from "../anim";
import { editStyle, keyByOccurrence, type ElementEdits } from "../editable";

function renderAnimatedTitle(
  text: string,
  mode: TextAnimation | undefined,
  frame: number,
  fps: number,
  accent: string,
): React.ReactNode {
  if (mode === "typewriter") {
    const chars = Math.max(1, Math.min(text.length, Math.floor((frame / Math.max(1, fps)) * 22)));
    const showCursor = frame % 18 < 10 && chars < text.length;
    return (
      <>
        {text.slice(0, chars)}
        {showCursor ? <span style={{ color: accent }}>|</span> : null}
      </>
    );
  }
  if (mode === "pop-words") {
    const words = keyByOccurrence(text.split(/\s+/).filter(Boolean), (w) => w);
    const activeIdx = Math.min(words.length - 1, Math.floor((frame / Math.max(1, fps)) * 4.5));
    return (
      <span style={{ display: "inline-flex", flexWrap: "wrap", justifyContent: "center", gap: "0 0.28em" }}>
        {words.map(({ item: word, key, pos }) => {
          const visible = pos <= activeIdx;
          const isCurrent = pos === activeIdx;
          return (
            <span
              key={key}
              style={{
                opacity: visible ? 1 : 0.14,
                color: isCurrent ? accent : "inherit",
                transform: isCurrent ? "scale(1.08)" : "scale(1)",
                display: "inline-block",
                transition: "transform 80ms ease-out",
              }}
            >
              {word}
            </span>
          );
        })}
      </span>
    );
  }
  return text;
}

export const TitleCard: React.FC<{
  props: z.infer<typeof TitleCardProps>;
  theme: Theme;
  edits?: ElementEdits;
  textAnimation?: TextAnimation;
}> = ({ props, theme, edits, textAnimation }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p0 = useEnter(0);
  const p1 = useEnter(5);
  const p2 = useEnter(10);
  // The producer sometimes emits the same string for both fields; the huge
  // emphasis wins and the redundant title is skipped (FINDINGS §5).
  const emphasis = props.emphasis?.trim();
  const titleIsRedundant =
    !!emphasis && emphasis.toLowerCase().includes(props.title.trim().toLowerCase());
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 28,
        textAlign: "center",
        fontFamily: theme.fontDisplay,
        color: theme.fg,
        padding: "0 40px",
      }}
    >
      {props.eyebrow ? (
        <div
          data-edit-id="eyebrow"
          style={{
            ...rise(p0),
            fontSize: 34,
            fontWeight: 700,
            letterSpacing: "0.35em",
            color: theme.muted,
            textTransform: "uppercase",
            ...editStyle(edits, "eyebrow"),
          }}
        >
          {props.eyebrow}
        </div>
      ) : null}
      {emphasis ? (
        <div
          data-edit-id="emphasis"
          style={{
            ...rise(p1, 40),
            fontSize: 210,
            fontWeight: 900,
            lineHeight: 0.95,
            ...editStyle(edits, "emphasis"),
          }}
        >
          {emphasis}
        </div>
      ) : null}
      {!titleIsRedundant ? (
        <div
          data-edit-id="title"
          style={{
            ...rise(emphasis ? p2 : p1, 34),
            fontSize: emphasis ? 64 : 96,
            fontWeight: 900,
            lineHeight: 1.05,
            textTransform: "uppercase",
            letterSpacing: "0.02em",
            ...editStyle(edits, "title"),
          }}
        >
          {renderAnimatedTitle(props.title, textAnimation, frame, fps, theme.accent)}
        </div>
      ) : null}
      {props.sub ? (
        <div
          data-edit-id="sub"
          style={{
            ...rise(p2),
            fontSize: 40,
            fontWeight: 600,
            color: theme.muted,
            ...editStyle(edits, "sub"),
          }}
        >
          {props.sub}
        </div>
      ) : null}
    </div>
  );
};
