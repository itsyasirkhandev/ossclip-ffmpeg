import React from "react";
import { z } from "zod/v4";
import { SplitCompareProps, type Theme } from "@ossclip/core/browser";
import { pop, rise, useEnter } from "../anim";
import { editStyle, type FittedSceneProps } from "../editable";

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
        <div
          style={{
            background: "rgba(255, 92, 92, 0.08)",
            border: `1.5px solid rgba(255, 92, 92, 0.45)`,
            borderRadius: Math.max(12, theme.radiusPx / 2),
            padding: "18px 20px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            data-edit-id="leftTitle"
            style={{
              fontSize: 24,
              fontWeight: 900,
              color: theme.danger,
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              ...editStyle(edits, "leftTitle"),
            }}
          >
            {props.leftTitle}
          </div>
          {leftItems.map((item, i) => {
            const p = useEnter(3 + i * 3);
            return (
              <div
                key={i}
                style={{
                  ...rise(p, 10),
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 26,
                  fontWeight: 700,
                  color: theme.fg,
                }}
              >
                <span style={{ color: theme.danger, fontWeight: 900 }}>✗</span>
                <span>{item}</span>
              </div>
            );
          })}
        </div>

        <div
          style={{
            background: "rgba(95, 191, 119, 0.08)",
            border: `1.5px solid rgba(95, 191, 119, 0.45)`,
            borderRadius: Math.max(12, theme.radiusPx / 2),
            padding: "18px 20px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            data-edit-id="rightTitle"
            style={{
              fontSize: 24,
              fontWeight: 900,
              color: theme.success,
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              ...editStyle(edits, "rightTitle"),
            }}
          >
            {props.rightTitle}
          </div>
          {rightItems.map((item, i) => {
            const p = useEnter(3 + i * 3);
            return (
              <div
                key={i}
                style={{
                  ...rise(p, 10),
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 26,
                  fontWeight: 700,
                  color: theme.fg,
                }}
              >
                <span style={{ color: theme.success, fontWeight: 900 }}>✓</span>
                <span>{item}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
