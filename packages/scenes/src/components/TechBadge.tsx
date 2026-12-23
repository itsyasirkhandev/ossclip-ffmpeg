import React from "react";
import { Img, staticFile } from "remotion";
import { z } from "zod/v4";
import { TechBadgeProps, type Theme } from "@clipyk/core/browser";
import { pop, rise, useEnter } from "../anim";
import { editStyle, type FittedSceneProps } from "../editable";

type BadgeIcon = z.infer<typeof TechBadgeProps>["icon"];
type BadgeTone = z.infer<typeof TechBadgeProps>["tone"];

const TONE_COLOR: Record<BadgeTone, (theme: Theme) => string> = {
  accent: (t) => t.accent,
  success: (t) => t.success,
  danger: (t) => t.danger,
  neutral: (t) => t.fg,
};

const BADGE_ICON_RENDERERS: Record<
  Exclude<BadgeIcon, "none">,
  (color: string) => React.ReactNode
> = {
  nextjs: (color) => (
    <svg width={44} height={44} viewBox="0 0 180 180" fill="none">
      <circle cx="90" cy="90" r="88" fill="#111116" stroke={color} strokeWidth="6" />
      <path
        d="M149.508 157.52L69.142 54H54V125.97H66.1136V69.3836L139.999 164.845C143.333 162.614 146.509 160.165 149.508 157.52Z"
        fill="#FFFFFF"
      />
      <rect x="115" y="54" width="12" height="72" fill="#FFFFFF" />
    </svg>
  ),
  convex: (color) => (
    <svg width={44} height={44} viewBox="0 0 24 24" fill="none">
      <path
        d="M12 2L20.5 7V17L12 22L3.5 17V7L12 2Z"
        stroke={color}
        strokeWidth="2"
        fill="rgba(255,255,255,0.06)"
      />
      <path d="M12 6.5L16.5 9.2V14.8L12 17.5L7.5 14.8V9.2L12 6.5Z" fill={color} />
    </svg>
  ),
  vercel: (color) => (
    <svg width={40} height={40} viewBox="0 0 76 65" fill="none">
      <path d="M37.5274 0L75.0548 65H0L37.5274 0Z" fill={color} />
    </svg>
  ),
  database: (color) => (
    <svg width={40} height={40} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2">
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
      <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
    </svg>
  ),
  server: (color) => (
    <svg width={40} height={40} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2">
      <rect x="3" y="3" width="18" height="7" rx="2" />
      <rect x="3" y="14" width="18" height="7" rx="2" />
      <circle cx="7" cy="6.5" r="1" fill={color} />
      <circle cx="7" cy="17.5" r="1" fill={color} />
    </svg>
  ),
  cloud: (color) => (
    <svg width={40} height={40} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2">
      <path d="M17.5 19H7a5 5 0 0 1-.5-9.97A6 6 0 0 1 18.2 10a4.5 4.5 0 0 1-.7 9Z" />
    </svg>
  ),
  code: (color) => (
    <svg width={40} height={40} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.4">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  ),
  sparkles: (color) => (
    <svg width={40} height={40} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2">
      <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z" />
    </svg>
  ),
};

const BadgeIconGlyph: React.FC<{ icon: BadgeIcon; color: string }> = ({ icon, color }) =>
  icon === "none" ? null : <>{BADGE_ICON_RENDERERS[icon](color)}</>;

export const TechBadge: React.FC<FittedSceneProps<z.infer<typeof TechBadgeProps>>> = ({
  props,
  theme,
  edits,
}) => {
  const cardEnter = useEnter(0);
  const subEnter = useEnter(6);
  const accent = TONE_COLOR[props.tone ?? "accent"](theme);
  const icon = props.icon ?? "sparkles";
  const logoUrl = props.logoUrl?.trim();
  const resolvedLogoSrc = logoUrl
    ? /^(https?:\/\/|data:|\/)/.test(logoUrl)
      ? logoUrl
      : staticFile(logoUrl)
    : null;
  const showIcon = Boolean(resolvedLogoSrc) || icon !== "none";

  return (
    <div
      style={{
        ...pop(cardEnter),
        display: "inline-flex",
        alignItems: "center",
        gap: 24,
        background: theme.cardBg,
        border: `2px solid ${accent}`,
        borderRadius: theme.radiusPx,
        padding: "24px 36px",
        boxShadow: "0 18px 48px rgba(0,0,0,0.45)",
        fontFamily: theme.fontDisplay,
        maxWidth: "100%",
      }}
    >
      {showIcon ? (
        <div
          data-edit-id="icon"
          style={{
            width: 70,
            height: 70,
            borderRadius: 16,
            background: "rgba(255,255,255,0.06)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            ...editStyle(edits, "icon"),
          }}
        >
          {resolvedLogoSrc ? (
            <Img
              src={resolvedLogoSrc}
              style={{ width: 46, height: 46, objectFit: "contain", borderRadius: 8 }}
            />
          ) : (
            <BadgeIconGlyph icon={icon} color={accent} />
          )}
        </div>
      ) : null}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <div
          data-edit-id="title"
          style={{
            fontSize: 48,
            fontWeight: 900,
            lineHeight: 1.05,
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
              ...rise(subEnter, 16),
              fontSize: 26,
              fontWeight: 600,
              color: theme.muted,
              fontFamily: theme.fontMono,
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
