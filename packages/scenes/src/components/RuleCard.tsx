import React from "react";
import { z } from "zod/v4";
import { RuleCardProps } from "@clipyk/core/browser";
import { pop, rise, useEnter } from "../anim";
import { editStyle, type FittedSceneProps } from "../editable";

function fitFontSize(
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

export const RuleCard: React.FC<FittedSceneProps<z.infer<typeof RuleCardProps>>> = ({
  props,
  theme,
  widthPx,
  edits,
}) => {
  const p0 = useEnter(0);
  const p1 = useEnter(8);
  const innerW = Math.max(160, (widthPx ?? 720) - 60 - 96);
  const kickerFont = fitFontSize(props.kicker.toUpperCase(), innerW, 28, 16, 0.8);
  const textFont = fitFontSize(props.text.toUpperCase(), innerW, 72, 34, 0.68);
  const struckFont = props.struck
    ? fitFontSize(props.struck.toUpperCase(), innerW, 34, 20, 0.68)
    : 34;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        fontFamily: theme.fontDisplay,
        width: "100%",
        padding: "0 30px",
      }}
    >
      <div
        style={{
          ...pop(p0),
          width: "100%",
          background: theme.cardBg,
          color: theme.fg,
          border: `2.5px solid ${theme.accent}`,
          borderRadius: theme.radiusPx,
          padding: "36px 44px",
          textAlign: "left",
          boxShadow: "0 24px 64px rgba(0,0,0,0.5)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div
          data-edit-id="kicker"
          style={{
            fontSize: kickerFont,
            fontWeight: 800,
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            color: theme.accent,
            fontFamily: theme.fontMono,
            whiteSpace: "nowrap",
            ...editStyle(edits, "kicker"),
          }}
        >
          {props.kicker}
        </div>
        <div
          data-edit-id="text"
          style={{
            fontSize: textFont,
            fontWeight: 900,
            lineHeight: 1.05,
            textTransform: "uppercase",
            ...editStyle(edits, "text"),
          }}
        >
          {props.text}
        </div>
        {props.struck ? (
          <div
            data-edit-id="struck"
            style={{
              ...rise(p1),
              marginTop: 6,
              paddingTop: 16,
              borderTop: `1px solid ${theme.cardBorder}`,
              fontSize: struckFont,
              fontWeight: 800,
              color: theme.muted,
              textDecoration: "line-through",
              textDecorationThickness: 5,
              textDecorationColor: theme.danger,
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              ...editStyle(edits, "struck"),
            }}
          >
            {props.struck}
          </div>
        ) : null}
      </div>
    </div>
  );
};
