import React from "react";
import { z } from "zod/v4";
import { KeyShortcutProps } from "@ossclip/core/browser";
import { pop, rise, useEnter } from "../anim";
import { editStyle, keyByOccurrence, type FittedSceneProps } from "../editable";

export const KeyShortcut: React.FC<FittedSceneProps<z.infer<typeof KeyShortcutProps>>> = ({
  props,
  theme,
  edits,
}) => {
  const cardEnter = useEnter(0);
  const labelEnter = useEnter(5);
  const keyedKeys = keyByOccurrence(props.keys ?? [], (k) => k);

  return (
    <div
      style={{
        ...pop(cardEnter),
        display: "inline-flex",
        alignItems: "center",
        gap: 24,
        background: theme.cardBg,
        border: `2px solid ${theme.cardBorder}`,
        borderRadius: theme.radiusPx,
        padding: "24px 34px",
        boxShadow: "0 18px 48px rgba(0,0,0,0.45)",
        fontFamily: theme.fontDisplay,
        maxWidth: "100%",
      }}
    >
      <div style={{ display: "inline-flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        {keyedKeys.map(({ item: keyText, key, pos }) => (
          <React.Fragment key={key}>
            {pos > 0 ? (
              <span style={{ fontSize: 28, fontWeight: 700, color: theme.muted }}>+</span>
            ) : null}
            <div
              style={{
                minWidth: 64,
                height: 64,
                padding: "0 18px",
                borderRadius: 14,
                background: "rgba(255,255,255,0.08)",
                border: `2px solid ${theme.accent}`,
                boxShadow: `0 6px 0 ${theme.cardBorder}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontFamily: theme.fontMono,
                fontSize: 32,
                fontWeight: 900,
                color: theme.accent,
                whiteSpace: "nowrap",
              }}
            >
              {keyText}
            </div>
          </React.Fragment>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <div
          data-edit-id="label"
          style={{
            ...rise(labelEnter, 10),
            fontSize: 38,
            fontWeight: 900,
            color: theme.fg,
            lineHeight: 1.1,
            whiteSpace: "nowrap",
            ...editStyle(edits, "label"),
          }}
        >
          {props.label}
        </div>
        {props.subtitle ? (
          <div
            data-edit-id="subtitle"
            style={{
              ...rise(labelEnter, 12),
              fontSize: 22,
              fontWeight: 600,
              fontFamily: theme.fontMono,
              color: theme.muted,
              whiteSpace: "nowrap",
              ...editStyle(edits, "subtitle"),
            }}
          >
            {props.subtitle}
          </div>
        ) : null}
      </div>
    </div>
  );
};
