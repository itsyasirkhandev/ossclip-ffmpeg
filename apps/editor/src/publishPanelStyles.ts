import type React from "react";

export const subtitle: React.CSSProperties = {
  fontSize: 13,
  color: "#8B8B9E",
  marginTop: 6,
  lineHeight: 1.4,
};

export const chipStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid #3a3a44",
  borderRadius: 999,
  color: "#c9c9d4",
  cursor: "pointer",
  fontSize: 12,
  padding: "4px 10px",
};

export const chipOverCapStyle: React.CSSProperties = {
  opacity: 0.45,
  cursor: "not-allowed",
};

export const chipOnStyle: React.CSSProperties = {
  background: "#5b8cff",
  borderColor: "#5b8cff",
  color: "#0b0b0f",
  fontWeight: 700,
};

export const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#C9C9D4",
  marginBottom: 8,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

export const textInput: React.CSSProperties = {
  boxSizing: "border-box",
  background: "#09090D",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "10px 14px",
  color: "#EDEDF2",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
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
  border: "1px solid #2C2C38",
  borderRadius: 6,
  background: "#09090D",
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
  color: "#8B8B9E",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  minWidth: 72,
};

export const captionArea: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  marginTop: 8,
  background: "#121218",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "8px 12px",
  color: "#EDEDF2",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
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
  color: "#E5B300",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

export const counterText: React.CSSProperties = {
  marginTop: 4,
  fontSize: 12,
  color: "#8B8B9E",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

export const errorText: React.CSSProperties = {
  marginTop: 12,
  color: "#FF5C5C",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  whiteSpace: "pre-wrap",
};

export const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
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
