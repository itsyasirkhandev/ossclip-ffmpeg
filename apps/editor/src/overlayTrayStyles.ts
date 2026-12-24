import type React from "react";

export const overlayModalPanelStyle: React.CSSProperties = {
  maxHeight: "86vh",
  overflowY: "auto",
};

export const overlayTabsRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 6,
  marginTop: 10,
  borderBottom: "1px solid var(--border-subtle)",
  paddingBottom: 8,
};

export const overlayTabBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid transparent",
  borderRadius: 6,
  color: "var(--text-muted)",
  fontSize: 12,
  fontWeight: 600,
  padding: "5px 10px",
  cursor: "pointer",
  transition:
    "background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out)",
};

export const overlayTabBtnActiveStyle: React.CSSProperties = {
  ...overlayTabBtnStyle,
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  color: "var(--text-primary)",
};

export const SVG_TINT_SWATCHES = [
  { hex: "#FFFFFF", label: "White" },
  { hex: "#00E5A3", label: "Mint" },
  { hex: "#5B8CFF", label: "Blue" },
  { hex: "#F0B429", label: "Gold" },
  { hex: "#FF6B6B", label: "Coral" },
  { hex: "#111118", label: "Black" },
] as const;

export const SVG_BG_SWATCHES = [
  { hex: "#FFFFFF", label: "White" },
  { hex: "#F3F4F6", label: "Light" },
  { hex: "#111116", label: "Dark" },
  { hex: "#000000", label: "Black" },
] as const;
