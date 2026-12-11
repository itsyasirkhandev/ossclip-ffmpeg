import React from "react";
import { z } from "zod/v4";
import { BulletListProps, withStableKeys, type Theme } from "@ossclip/core/browser";
import { rise, staggerFrames, useEnter } from "../anim";
import { bulletMetrics } from "../fit";
import { editStyle, type ElementEdits, type FittedSceneProps } from "../editable";

/**
 * An enumeration (R16 §67): one bullet row per listed item, optional kicker
 * title. Self-fitting like StrikethroughReveal — rows are nowrap (a wrapped
 * bullet stops reading as a list), so the type solves against the slot in
 * `bulletMetrics` and the stage's uniform scale stays out of it.
 */
const Item: React.FC<{
  text: string;
  index: number;
  fontSize: number;
  theme: Theme;
  edits?: ElementEdits;
}> = ({ text, index, fontSize, theme, edits }) => {
  const editId = `item-${index}`;
  const p = useEnter(staggerFrames(index, 2));
  return (
    <div
      data-edit-id={editId}
      style={{
        ...rise(p, 26),
        display: "flex",
        alignItems: "baseline",
        gap: fontSize * 0.35,
        ...editStyle(edits, editId),
      }}
    >
      <span style={{ fontSize: fontSize * 0.75, color: theme.accent, fontWeight: 900 }}>▸</span>
      <span
        style={{
          fontSize,
          fontWeight: 900,
          textTransform: "uppercase",
          lineHeight: 1.15,
          whiteSpace: "nowrap",
          color: theme.fg,
        }}
      >
        {text}
      </span>
    </div>
  );
};

export const BulletList: React.FC<FittedSceneProps<z.infer<typeof BulletListProps>>> = ({
  props,
  theme,
  widthPx,
  heightPx,
  edits,
}) => {
  const fontSize = bulletMetrics(props.items, widthPx, heightPx, Boolean(props.title), props.title);
  const titleEnter = useEnter(0);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: fontSize * 0.45,
        fontFamily: theme.fontDisplay,
      }}
    >
      {props.title ? (
        <div
          data-edit-id="title"
          style={{
            ...rise(titleEnter, 20),
            fontSize: fontSize * 0.36,
            fontWeight: 700,
            letterSpacing: "0.28em",
            textTransform: "uppercase",
            color: theme.muted,
            ...editStyle(edits, "title"),
          }}
        >
          {props.title}
        </div>
      ) : null}
      {withStableKeys(props.items, (text) => text).map(({ key: itemKey, item: text, index: i }) => (
        <Item key={itemKey} text={text} index={i} fontSize={fontSize} theme={theme} edits={edits} />
      ))}
    </div>
  );
};
