import React from "react";
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { z } from "zod/v4";
import { UploadProgressProps } from "@clipyk/core/browser";
import { pop, useEnter } from "../anim";
import { editStyle, type FittedSceneProps } from "../editable";

export const UploadProgress: React.FC<FittedSceneProps<z.infer<typeof UploadProgressProps>>> = ({
  props,
  theme,
  edits,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cardEnter = useEnter(0);

  const target = Math.max(0, Math.min(100, props.percent ?? 100));
  const fillFrames = Math.max(12, Math.round(fps * 1.1));
  const animatedPct = interpolate(frame, [4, 4 + fillFrames], [0, target], {
    easing: Easing.out((t) => Easing.quad(t)),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const displayPct = Math.round(animatedPct);
  const done = displayPct >= 100;
  const barColor = done ? theme.success : theme.accent;

  return (
    <div
      style={{
        ...pop(cardEnter),
        width: "100%",
        background: theme.cardBg,
        border: `2px solid ${done ? theme.success : theme.cardBorder}`,
        borderRadius: theme.radiusPx,
        padding: "28px 34px",
        boxShadow: "0 20px 56px rgba(0,0,0,0.48)",
        fontFamily: theme.fontDisplay,
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: 20,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div
            data-edit-id="title"
            style={{
              fontSize: 38,
              fontWeight: 900,
              color: theme.fg,
              whiteSpace: "nowrap",
              ...editStyle(edits, "title"),
            }}
          >
            {props.title}
          </div>
          {props.subtitle ? (
            <div
              data-edit-id="subtitle"
              style={{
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
        <div
          data-edit-id="percent"
          style={{
            fontSize: 44,
            fontWeight: 900,
            fontFamily: theme.fontMono,
            color: barColor,
            whiteSpace: "nowrap",
            ...editStyle(edits, "percent"),
          }}
        >
          {displayPct}%
        </div>
      </div>

      <div
        style={{
          width: "100%",
          height: 22,
          borderRadius: 999,
          background: "rgba(255,255,255,0.08)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${animatedPct}%`,
            height: "100%",
            borderRadius: 999,
            background: barColor,
          }}
        />
      </div>

      {props.status ? (
        <div
          data-edit-id="status"
          style={{
            fontSize: 22,
            fontWeight: 700,
            fontFamily: theme.fontMono,
            color: done ? theme.success : theme.muted,
            whiteSpace: "nowrap",
            ...editStyle(edits, "status"),
          }}
        >
          {props.status}
        </div>
      ) : null}
    </div>
  );
};
