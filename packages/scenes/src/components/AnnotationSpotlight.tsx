import React from "react";
import { z } from "zod/v4";
import { AnnotationSpotlightProps } from "@clipyk/core/browser";
import { useEnter } from "../anim";
import { editStyle, type FittedSceneProps } from "../editable";

const SpotlightMask: React.FC<{
  left: number;
  top: number;
  w: number;
  h: number;
  enter: number;
}> = ({ left, top, w, h, enter }) => (
  <>
    <defs>
      <mask id="clipyk-spotlight-cutout">
        <rect x="0" y="0" width="1000" height="560" fill="white" />
        <rect
          x={left * 10}
          y={top * 5.6}
          width={w * 10}
          height={h * 5.6}
          rx="16"
          ry="16"
          fill="black"
        />
      </mask>
    </defs>
    <rect
      x="0"
      y="0"
      width="1000"
      height="560"
      fill={`rgba(0,0,0,${0.52 * enter})`}
      mask="url(#clipyk-spotlight-cutout)"
      rx="18"
    />
  </>
);

const AnnotationShape: React.FC<{
  variant: "box" | "arrow" | "underline";
  left: number;
  top: number;
  w: number;
  h: number;
  accent: string;
  dashOffset: number;
}> = ({ variant, left, top, w, h, accent, dashOffset }) => {
  if (variant === "underline") {
    return (
      <line
        x1={left * 10}
        y1={(top + h) * 5.6}
        x2={(left + w) * 10}
        y2={(top + h) * 5.6}
        stroke={accent}
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray={1000}
        strokeDashoffset={dashOffset}
      />
    );
  }
  if (variant === "arrow") {
    return (
      <g
        stroke={accent}
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        strokeDasharray={1000}
        strokeDashoffset={dashOffset}
      >
        <path
          d={`M ${Math.max(40, left * 10 - 110)} ${Math.max(40, top * 5.6 - 70)} Q ${left * 10 - 30} ${top * 5.6 - 10}, ${left * 10 + 12} ${top * 5.6 + 12}`}
        />
        <path
          d={`M ${left * 10 - 12} ${top * 5.6 + 14} L ${left * 10 + 14} ${top * 5.6 + 14} L ${left * 10 + 10} ${top * 5.6 - 12}`}
        />
      </g>
    );
  }
  return (
    <rect
      x={left * 10}
      y={top * 5.6}
      width={w * 10}
      height={h * 5.6}
      rx="16"
      ry="16"
      fill="none"
      stroke={accent}
      strokeWidth="6"
      strokeDasharray={1000}
      strokeDashoffset={dashOffset}
    />
  );
};

export const AnnotationSpotlight: React.FC<
  FittedSceneProps<z.infer<typeof AnnotationSpotlightProps>>
> = ({ props, theme, edits }) => {
  const enter = useEnter(0);
  const labelEnter = useEnter(6);
  const accent = props.color?.trim() || theme.accent;
  const cx = props.targetX ?? 50;
  const cy = props.targetY ?? 50;
  const w = props.targetW ?? 44;
  const h = props.targetH ?? 24;
  const left = Math.max(2, Math.min(98 - w, cx - w / 2));
  const top = Math.max(2, Math.min(98 - h, cy - h / 2));

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", minHeight: 320 }}>
      <svg
        viewBox="0 0 1000 560"
        preserveAspectRatio="none"
        style={{ width: "100%", height: "100%", display: "block", overflow: "visible" }}
      >
        {props.dimBackground ? (
          <SpotlightMask left={left} top={top} w={w} h={h} enter={enter} />
        ) : null}
        <AnnotationShape
          variant={props.variant ?? "box"}
          left={left}
          top={top}
          w={w}
          h={h}
          accent={accent}
          dashOffset={1000 * (1 - enter)}
        />
      </svg>

      {props.label ? (
        <div
          data-edit-id="label"
          style={{
            opacity: labelEnter,
            position: "absolute",
            left: `${cx}%`,
            top: `${Math.max(6, top - 8)}%`,
            transform: `translate(-50%, -100%) translateY(${(1 - labelEnter) * 12}px)`,
            background: theme.cardBg,
            border: `2px solid ${accent}`,
            color: theme.fg,
            fontFamily: theme.fontDisplay,
            fontWeight: 800,
            fontSize: 26,
            padding: "8px 18px",
            borderRadius: 999,
            whiteSpace: "nowrap",
            boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
            ...editStyle(edits, "label"),
          }}
        >
          {props.label}
        </div>
      ) : null}
    </div>
  );
};
