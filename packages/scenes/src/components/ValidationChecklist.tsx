import React from "react";
import { z } from "zod/v4";
import { ValidationChecklistProps, withStableKeys, type Theme } from "@clipyk/core/browser";
import { pop, rise, staggerFrames, useEnter } from "../anim";
import { editStyle, type ElementEdits, type FittedSceneProps } from "../editable";

type ItemState = "check" | "cross" | "pending";

const STATE_GLYPH: Record<ItemState, string> = {
  check: "✓",
  cross: "✗",
  pending: "○",
};

const STATE_COLOR: Record<ItemState, (t: Theme) => string> = {
  check: (t) => t.success,
  cross: (t) => t.danger,
  pending: (t) => t.muted,
};

function fittedFontSize(
  text: string,
  maxW: number,
  baseFont: number,
  minFont: number,
  charRatio: number,
): number {
  const rawW = Math.max(1, text.trim().length * baseFont * charRatio);
  if (rawW <= maxW) return baseFont;
  return Math.max(minFont, Math.floor((baseFont * maxW) / rawW));
}

const ChecklistRow: React.FC<{
  text: string;
  state: ItemState;
  index: number;
  maxTextW: number;
  theme: Theme;
  edits?: ElementEdits;
}> = ({ text, state, index, maxTextW, theme, edits }) => {
  const editId = `item-${index}`;
  const p = useEnter(staggerFrames(index, 4));
  const color = STATE_COLOR[state](theme);
  const itemFont = fittedFontSize(text, maxTextW, 32, 18, 0.62);

  return (
    <div
      data-edit-id={editId}
      style={{
        ...rise(p, 20),
        display: "flex",
        alignItems: "center",
        gap: 18,
        background: "rgba(255,255,255,0.04)",
        border: `1.5px solid ${theme.cardBorder}`,
        borderRadius: Math.max(10, theme.radiusPx / 2),
        padding: "16px 22px",
        ...editStyle(edits, editId),
      }}
    >
      <div
        style={{
          width: 38,
          height: 38,
          borderRadius: 19,
          border: `2px solid ${color}`,
          color,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 22,
          fontWeight: 900,
          flexShrink: 0,
        }}
      >
        {STATE_GLYPH[state]}
      </div>
      <div
        style={{
          fontSize: itemFont,
          fontWeight: 700,
          color: state === "cross" ? theme.muted : theme.fg,
          textDecoration: state === "cross" ? "line-through" : undefined,
          whiteSpace: "nowrap",
          minWidth: 0,
        }}
      >
        {text}
      </div>
    </div>
  );
};

export const ValidationChecklist: React.FC<
  FittedSceneProps<z.infer<typeof ValidationChecklistProps>>
> = ({ props, theme, widthPx, edits }) => {
  const cardEnter = useEnter(0);
  const statusEnter = useEnter(staggerFrames(Math.max(0, (props.items?.length ?? 1) - 1), 4) + 2);
  const cardW = Math.max(260, widthPx ?? 720);
  const statusText = props.status?.trim() ?? "";
  const pillW = statusText ? Math.max(100, statusText.length * 22 * 0.62 + 28) : 0;
  const titleMaxW = Math.max(80, cardW - 72 - (statusText ? pillW + 18 : 0));
  const titleFont = fittedFontSize(props.title.toUpperCase(), titleMaxW, 34, 16, 0.71);
  const rowMaxTextW = Math.max(80, cardW - 72 - 100);

  return (
    <div
      style={{
        ...pop(cardEnter),
        width: "100%",
        background: theme.cardBg,
        border: `2px solid ${theme.cardBorder}`,
        borderRadius: theme.radiusPx,
        padding: "30px 36px",
        boxShadow: "0 24px 64px rgba(0,0,0,0.5)",
        fontFamily: theme.fontDisplay,
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 18,
          paddingBottom: 8,
          borderBottom: `1px solid ${theme.cardBorder}`,
        }}
      >
        <div
          data-edit-id="title"
          style={{
            fontSize: titleFont,
            fontWeight: 900,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            color: theme.fg,
            whiteSpace: "nowrap",
            minWidth: 0,
            flex: 1,
            ...editStyle(edits, "title"),
          }}
        >
          {props.title}
        </div>
        {props.status ? (
          <div
            data-edit-id="status"
            style={{
              ...pop(statusEnter),
              fontSize: 22,
              fontWeight: 800,
              fontFamily: theme.fontMono,
              color: theme.bg,
              background: theme.success,
              padding: "6px 14px",
              borderRadius: 999,
              whiteSpace: "nowrap",
              flexShrink: 0,
              ...editStyle(edits, "status"),
            }}
          >
            {props.status}
          </div>
        ) : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {withStableKeys(props.items, (item) => `${item.state}-${item.text}`).map(
          ({ key, item, index }) => (
            <ChecklistRow
              key={key}
              text={item.text}
              state={item.state ?? "check"}
              index={index}
              maxTextW={rowMaxTextW}
              theme={theme}
              edits={edits}
            />
          ),
        )}
      </div>
    </div>
  );
};
