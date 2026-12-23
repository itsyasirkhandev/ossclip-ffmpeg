import type React from "react";

export const subtitle: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-muted)",
  marginTop: 6,
  lineHeight: 1.4,
};

export const chipStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--border-default)",
  borderRadius: 999,
  color: "var(--text-secondary)",
  cursor: "pointer",
  fontSize: 12,
  padding: "4px 10px",
  transition:
    "background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out)",
};

export const chipOverCapStyle: React.CSSProperties = {
  opacity: 0.45,
  cursor: "not-allowed",
};

export const chipOnStyle: React.CSSProperties = {
  background: "var(--accent-select)",
  borderColor: "var(--accent-select)",
  color: "var(--bg-app)",
  fontWeight: 700,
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
  boxSizing: "border-box",
  background: "var(--bg-input-deep)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 6,
  padding: "10px 14px",
  color: "var(--text-primary)",
  fontSize: 13,
  fontFamily: "var(--font-mono)",
};

// The modal palette's `textInput`, sized for a three-option dropdown sitting
// beside its label rather than a full-width field.

export const selectStyle: React.CSSProperties = {
  ...textInput,
  width: "auto",
  padding: "5px 8px",
  fontSize: 12,
  cursor: "pointer",
};

export const accountBox: React.CSSProperties = {
  border: "1px solid var(--border-subtle)",
  borderRadius: 6,
  background: "var(--bg-input-deep)",
  padding: "10px 14px",
  marginBottom: 8,
};

export const accountRow: React.CSSProperties = {
  display: "flex",
  gap: 10,
  alignItems: "center",
  cursor: "pointer",
};

export const providerTag: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "var(--text-muted)",
  fontFamily: "var(--font-mono)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  minWidth: 72,
};

export const captionArea: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  marginTop: 8,
  background: "var(--bg-input)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 6,
  padding: "8px 12px",
  color: "var(--text-primary)",
  fontSize: 13,
  fontFamily: "var(--font-mono)",
  resize: "vertical",
};

export const notesToggle: React.CSSProperties = {
  background: "transparent",
  border: "none",
  padding: 0,
  marginTop: 4,
  cursor: "pointer",
  textAlign: "left",
  fontSize: 12,
  color: "var(--accent-brand)",
  fontFamily: "var(--font-mono)",
};

export const counterText: React.CSSProperties = {
  marginTop: 4,
  fontSize: 12,
  color: "var(--text-muted)",
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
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
  lineHeight: 1.4,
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
