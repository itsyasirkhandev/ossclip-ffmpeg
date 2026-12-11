import React from "react";
import { z } from "zod/v4";
import { SplitCompareProps, type Theme } from "@ossclip/core/browser";
import { pop, rise, staggerFrames, useEnter } from "../anim";
import { editStyle, keyByOccurrence, type ElementEdits, type FittedSceneProps } from "../editable";

const CompareItemRow: React.FC<{
  item: string;
  index: number;
  glyph: string;
  accent: string;
  fg: string;
}> = ({ item, index, glyph, accent, fg }) => {
  const p = useEnter(staggerFrames(index, 3));
  return (
    <div
      style={{
        ...rise(p, 10),
        display: "flex",
        alignItems: "center",
        gap: 10,
        fontSize: 26,
        fontWeight: 700,
        color: fg,
      }}
    >
      <span style={{ color: accent, fontWeight: 900 }}>{glyph}</span>
      <span>{item}</span>
    </div>
  );
};

const CompareColumn: React.FC<{
  title: string;
  editId: string;
  items: string[];
  glyph: string;
  accent: string;
  bg: string;
  border: string;
  theme: Theme;
  edits?: ElementEdits;
}> = ({ title, editId, items, glyph, accent, bg, border, theme, edits }) => (
  <div
    style={{
      background: bg,
      border: `1.5px solid ${border}`,
      borderRadius: Math.max(12, theme.radiusPx / 2),
      padding: "18px 20px",
      display: "flex",
      flexDirection: "column",
      gap: 10,
    }}
  >
    <div
      data-edit-id={editId}
      style={{
        fontSize: 24,
        fontWeight: 900,
        color: accent,
        textTransform: "uppercase",
        letterSpacing: "0.06em",
        ...editStyle(edits, editId),
      }}
    >
      {title}
    </div>
    {keyByOccurrence(items, (item) => `${editId}:${item}`).map(({ item, key, pos }) => (
      <CompareItemRow
        key={key}
        item={item}
        index={pos}
        glyph={glyph}
        accent={accent}
        fg={theme.fg}
      />
    ))}
  </div>
);

export const SplitCompare: React.FC<FittedSceneProps<z.infer<typeof SplitCompareProps>>> = ({
  props,
  theme,
  edits,
}) => {
  const cardEnter = useEnter(0);
  const leftItems = props.leftItems ?? [];
  const rightItems = props.rightItems ?? [];

  return (
    <div
      style={{
        ...pop(cardEnter),
        width: "100%",
        background: theme.cardBg,
        border: `2px solid ${theme.cardBorder}`,
        borderRadius: theme.radiusPx,
        padding: "28px 32px",
        boxShadow: "0 22px 60px rgba(0,0,0,0.48)",
        fontFamily: theme.fontDisplay,
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      {props.title ? (
        <div
          data-edit-id="title"
          style={{
            fontSize: 34,
            fontWeight: 900,
            color: theme.fg,
            letterSpacing: "0.02em",
            textAlign: "center",
            ...editStyle(edits, "title"),
          }}
        >
          {props.title}
        </div>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
        <CompareColumn
          title={props.leftTitle}
          editId="leftTitle"
          items={leftItems}
          glyph="✗"
          accent={theme.danger}
          bg="rgba(255, 92, 92, 0.08)"
          border="rgba(255, 92, 92, 0.45)"
          theme={theme}
          edits={edits}
        />
        <CompareColumn
          title={props.rightTitle}
          editId="rightTitle"
          items={rightItems}
          glyph="✓"
          accent={theme.success}
          bg="rgba(95, 191, 119, 0.08)"
          border="rgba(95, 191, 119, 0.45)"
          theme={theme}
          edits={edits}
        />
      </div>
    </div>
  );
};
