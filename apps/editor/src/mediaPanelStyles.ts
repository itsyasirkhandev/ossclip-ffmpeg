import type React from "react";

export const mediaPanelSubtitle: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-muted)",
  marginTop: 6,
  lineHeight: 1.5,
};

export const mediaPanelLabel: React.CSSProperties = {
  display: "block",
  fontSize: 11,
  fontWeight: 600,
  color: "var(--text-secondary)",
  marginBottom: 8,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
};

export const mediaPanelTextInput: React.CSSProperties = {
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

export const mediaPanelErrorText: React.CSSProperties = {
  marginTop: 12,
  color: "var(--accent-danger)",
  fontSize: 13,
  fontFamily: "var(--font-mono)",
  whiteSpace: "pre-wrap",
};

export const mediaPanelFootNote: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-muted)",
  lineHeight: 1.5,
};

export const mediaPanelConfirmBtn: React.CSSProperties = {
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
