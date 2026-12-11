import type React from "react";

export const subtitle: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-muted)",
  marginTop: 6,
  lineHeight: 1.5,
};

export const imageBox: React.CSSProperties = {
  marginTop: 16,
  border: "1px solid var(--border-subtle)",
  borderRadius: 6,
  background: "var(--bg-input-deep)",
  // Tall, because a cover is the 9:16 output frame — but capped in height so
  // a portrait cover cannot push the controls off the dialog.
  maxHeight: 320,
  minHeight: 180,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
};

export const imageStyle: React.CSSProperties = {
  maxWidth: "100%",
  maxHeight: 320,
  objectFit: "contain",
};

// Loud on purpose — amber, not the footnote grey: mistaking a preview for
// the saved cover is the exact confusion the badge exists to prevent.

export const previewBadge: React.CSSProperties = {
  marginTop: 8,
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid #8a6d1a",
  background: "rgba(255,196,0,0.08)",
  color: "#FFC400",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: 1.5,
};

export const placeholder: React.CSSProperties = {
  color: "var(--text-muted)",
  fontSize: 13,
  padding: 16,
  textAlign: "center",
};

export const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 11,
  fontWeight: 600,
  color: "var(--text-secondary)",
  marginBottom: 8,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
};

export const textInput: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: "var(--bg-input-deep)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 6,
  padding: "10px 14px",
  color: "var(--text-primary)",
  fontSize: 13,
  fontFamily: "var(--font-mono)",
};

export const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};

export const ghostBtn: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  color: "var(--text-secondary)",
  padding: "9px 12px",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

export const selectedBtn: React.CSSProperties = {
  borderColor: "var(--accent-select)",
  color: "var(--text-primary)",
};

export const errorText: React.CSSProperties = {
  marginTop: 12,
  color: "var(--accent-danger)",
  fontSize: 13,
  fontFamily: "var(--font-mono)",
  whiteSpace: "pre-wrap",
};

export const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-muted)",
  lineHeight: 1.5,
  wordBreak: "break-all",
};

export const confirmBtn: React.CSSProperties = {
  background: "var(--accent-success)",
  border: "none",
  borderRadius: 6,
  color: "var(--bg-app)",
  padding: "9px 20px",
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
