import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { z } from "zod/v4";
import { TitleCardProps, type TextAnimation, type Theme } from "@clipyk/core/browser";
import { rise, useEnter } from "../anim";
import { CAPTION_POP_SEC, easeOutQuad } from "../motion";
import { editStyle, keyByOccurrence, type ElementEdits } from "../editable";

const WORDS_PER_SEC = 4.5;

const PopWordsText: React.FC<{ text: string; timeSec: number; accent: string }> = ({
  text,
  timeSec,
  accent,
}) => {
  const words = keyByOccurrence(text.split(/\s+/).filter(Boolean), (w) => w);
  const activeIdx = Math.floor(timeSec * WORDS_PER_SEC);
  return (
    <span
      style={{
        display: "inline-flex",
        flexWrap: "wrap",
        justifyContent: "center",
        gap: "0 0.28em",
      }}
    >
      {words.map(({ item: word, key, pos }) => {
        const wordStart = pos / WORDS_PER_SEC;
        const elapsed = timeSec - wordStart;
        const visible = pos <= activeIdx;
        const isCurrent = pos === activeIdx;
        const popFrac = isCurrent
          ? easeOutQuad(Math.min(1, Math.max(0, elapsed / CAPTION_POP_SEC)))
          : 0;
        const enterOpacity = visible
          ? 0.14 + 0.86 * easeOutQuad(Math.min(1, Math.max(0, elapsed / CAPTION_POP_SEC)))
          : 0.14;
        return (
          <span
            key={key}
            style={{
              opacity: enterOpacity,
              color: isCurrent ? accent : "inherit",
              transform: popFrac > 0 ? `scale(${1 + 0.08 * popFrac})` : "scale(1)",
              display: "inline-block",
            }}
          >
            {word}
          </span>
        );
      })}
    </span>
  );
};

function renderAnimatedTitle(
  text: string,
  mode: TextAnimation | undefined,
  frame: number,
  fps: number,
  accent: string,
): React.ReactNode {
  const timeSec = frame / Math.max(1, fps);
  if (mode === "typewriter") {
    const chars = Math.max(1, Math.min(text.length, Math.floor(timeSec * 22)));
    const showCursor = Math.floor(timeSec / 0.3) % 2 === 0 && chars < text.length;
    return (
      <>
        {text.slice(0, chars)}
        {showCursor ? <span style={{ color: accent }}>|</span> : null}
      </>
    );
  }
  if (mode === "pop-words") {
    return <PopWordsText text={text} timeSec={timeSec} accent={accent} />;
  }
  return text;
}

const TitleSlot: React.FC<{
  show: boolean;
  editId: string;
  style: React.CSSProperties;
  children: React.ReactNode;
}> = ({ show, editId, style, children }) =>
  show ? (
    <div data-edit-id={editId} style={style}>
      {children}
    </div>
  ) : null;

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
  const emphasis = props.emphasis?.trim();
  const titleIsRedundant =
    Boolean(emphasis) && emphasis!.toLowerCase().includes(props.title.trim().toLowerCase());
  const titleNode = renderAnimatedTitle(props.title, textAnimation, frame, fps, theme.accent);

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
      <TitleSlot
        show={Boolean(props.eyebrow)}
        editId="eyebrow"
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
      </TitleSlot>
      <TitleSlot
        show={Boolean(emphasis)}
        editId="emphasis"
        style={{
          ...rise(p1, 40),
          fontSize: 210,
          fontWeight: 900,
          lineHeight: 0.95,
          ...editStyle(edits, "emphasis"),
        }}
      >
        {emphasis}
      </TitleSlot>
      <TitleSlot
        show={!titleIsRedundant}
        editId="title"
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
        {titleNode}
      </TitleSlot>
      <TitleSlot
        show={Boolean(props.sub)}
        editId="sub"
        style={{
          ...rise(p2),
          fontSize: 40,
          fontWeight: 600,
          color: theme.muted,
          ...editStyle(edits, "sub"),
        }}
      >
        {props.sub}
      </TitleSlot>
    </div>
  );
};
