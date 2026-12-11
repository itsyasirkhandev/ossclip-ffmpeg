import type React from "react";

export const GRAPHIC_EDITOR_TOKENS = {
  bg: "var(--bg-app)",
  panel: "var(--bg-modal)",
  raised: "var(--bg-elevated)",
  hover: "#23232E",
  line: "var(--border-subtle)",
  lineStrong: "var(--border-strong)",
  text: "var(--text-primary)",
  soft: "var(--text-secondary)",
  muted: "var(--text-muted)",
  faint: "var(--text-faint)",
  accent: "var(--accent-brand)",
  accentInk: "#111116",
  pin: "#6F9BFF",
  pinSoft: "rgba(111,155,255,0.16)",
  play: "#FF8A3D",
  danger: "var(--accent-danger)",
  mono: "var(--font-mono)",
} as const;

export const GRAPHIC_EDITOR_ICONS = {
  start: ["M6 21V4", "M6 4h11l-3 4 3 4H6"],
  x: ["M6 6l12 12M18 6L6 18"],
  plus: ["M12 5v14M5 12h14"],
} as const;

export const modalPanelStyle: React.CSSProperties = {
  width: "min(1140px, calc(100vw - 32px))",
  maxWidth: "calc(100vw - 32px)",
  height: "min(760px, calc(100dvh - 32px))",
  maxHeight: "calc(100dvh - 32px)",
  padding: 0,
  overflow: "hidden",
  borderRadius: 14,
  background: GRAPHIC_EDITOR_TOKENS.panel,
  border: `1px solid ${GRAPHIC_EDITOR_TOKENS.lineStrong}`,
  color: GRAPHIC_EDITOR_TOKENS.text,
  fontSize: 14,
  lineHeight: 1.45,
};

export const modalShellContent: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
};

export const headerMeta: React.CSSProperties = {
  color: GRAPHIC_EDITOR_TOKENS.muted,
  fontSize: 13,
  fontWeight: 500,
  marginLeft: 10,
};

export const headerTimes: React.CSSProperties = {
  color: GRAPHIC_EDITOR_TOKENS.soft,
  fontFamily: GRAPHIC_EDITOR_TOKENS.mono,
  fontVariantNumeric: "tabular-nums",
  fontWeight: 500,
};

export const bodyAdd: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "200px minmax(220px, 270px) minmax(0, 1fr)",
  flex: 1,
  minHeight: 0,
  borderTop: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
  borderBottom: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
};

export const bodyEdit: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(220px, 290px) minmax(0, 1fr)",
  flex: 1,
  minHeight: 0,
  borderTop: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
  borderBottom: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
};

export const refusalBody: React.CSSProperties = {
  padding: 22,
  display: "flex",
  flexDirection: "column",
  gap: 10,
  flex: 1,
  borderTop: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
  borderBottom: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
};

export const quoteStyle: React.CSSProperties = {
  color: GRAPHIC_EDITOR_TOKENS.soft,
  fontSize: 13,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export const refusalText: React.CSSProperties = {
  fontSize: 14,
  color: GRAPHIC_EDITOR_TOKENS.text,
  lineHeight: 1.45,
};

export const typesCol: React.CSSProperties = {
  borderRight: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
  overflow: "auto",
  padding: 10,
};

export const colHead: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: GRAPHIC_EDITOR_TOKENS.muted,
  margin: "6px 8px 8px",
};

export const colHeadInline: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: GRAPHIC_EDITOR_TOKENS.muted,
};

export const typeBtn: React.CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  background: "transparent",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "transparent",
  borderRadius: 9,
  padding: "7px 10px",
  cursor: "pointer",
  color: GRAPHIC_EDITOR_TOKENS.text,
  fontFamily: "inherit",
};

export const typeBtnActive: React.CSSProperties = {
  background: GRAPHIC_EDITOR_TOKENS.hover,
  borderColor: GRAPHIC_EDITOR_TOKENS.lineStrong,
};

export const typeName: React.CSSProperties = {
  display: "block",
  fontWeight: 600,
  fontSize: 13.5,
};

export const typeLine: React.CSSProperties = {
  display: "block",
  color: GRAPHIC_EDITOR_TOKENS.muted,
  fontSize: 12,
  marginTop: 1,
};

export const previewCol: React.CSSProperties = {
  borderRight: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
  padding: 14,
  display: "flex",
  flexDirection: "column",
  gap: 10,
  minHeight: 0,
};

export const previewFrame: React.CSSProperties = {
  width: "100%",
  borderRadius: 10,
  overflow: "hidden",
};

export const previewEmpty: React.CSSProperties = {
  aspectRatio: "9 / 16",
  background: GRAPHIC_EDITOR_TOKENS.bg,
  border: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
  display: "grid",
  placeItems: "center",
  color: GRAPHIC_EDITOR_TOKENS.muted,
  fontSize: 12.5,
  padding: 16,
  textAlign: "center",
};

export const workCol: React.CSSProperties = {
  overflow: "auto",
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
};

export const stripWrap: React.CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 2,
  background: GRAPHIC_EDITOR_TOKENS.panel,
  padding: "12px 22px",
  borderBottom: `1px solid ${GRAPHIC_EDITOR_TOKENS.line}`,
};

export const stripHead: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  minHeight: 26,
  marginBottom: 6,
};

export const pickChip: React.CSSProperties = {
  display: "inline-flex",
  border: "1px solid transparent",
  alignItems: "center",
  gap: 8,
  padding: "3px 6px 3px 10px",
  borderRadius: 999,
  background: GRAPHIC_EDITOR_TOKENS.pinSoft,
  fontSize: 12.5,
  fontWeight: 600,
  boxShadow: `inset 0 0 0 1px ${GRAPHIC_EDITOR_TOKENS.pin}`,
};

export const kbdStyle: React.CSSProperties = {
  font: `600 11px ${GRAPHIC_EDITOR_TOKENS.mono}`,
  padding: "1px 5px",
  borderRadius: 4,
  background: GRAPHIC_EDITOR_TOKENS.bg,
  color: GRAPHIC_EDITOR_TOKENS.muted,
};

export const stripBox: React.CSSProperties = {
  background: GRAPHIC_EDITOR_TOKENS.bg,
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: GRAPHIC_EDITOR_TOKENS.line,
  borderRadius: 10,
  padding: "6px 12px 8px",
  fontSize: 16,
  color: GRAPHIC_EDITOR_TOKENS.soft,
  maxHeight: "min(220px, 32vh)",
  overflow: "auto",
};

export const stripPicking: React.CSSProperties = {
  borderColor: GRAPHIC_EDITOR_TOKENS.pin,
  boxShadow: `0 0 0 3px ${GRAPHIC_EDITOR_TOKENS.pinSoft}`,
};

export const wordBtn: React.CSSProperties = {
  display: "inline-flex",
  flexDirection: "column",
  alignItems: "flex-start",
  verticalAlign: "top",
  margin: "0 1px 2px",
  padding: "0 2px",
  border: 0,
  borderRadius: 5,
  background: "none",
  cursor: "pointer",
  color: "inherit",
  fontFamily: "inherit",
  fontSize: "inherit",
};

export const marksRow: React.CSSProperties = {
  height: 20,
  display: "flex",
  gap: 3,
  alignItems: "flex-end",
};

export const wordTxt: React.CSSProperties = {
  position: "relative",
  paddingTop: 1,
  paddingRight: 3,
  paddingBottom: 3,
  paddingLeft: 3,
  borderRadius: 4,
  lineHeight: 1.3,
  borderBottomWidth: 2,
  borderBottomStyle: "solid",
  borderBottomColor: "transparent",
};

export const wordStartStyle: React.CSSProperties = {
  boxShadow: `inset 3px 0 0 ${GRAPHIC_EDITOR_TOKENS.accent}`,
  paddingLeft: 7,
};

export const wordPickable: React.CSSProperties = {
  background: "rgba(111,155,255,0.06)",
};

export const wordCurrent: React.CSSProperties = {
  boxShadow: `0 0 0 1.5px ${GRAPHIC_EDITOR_TOKENS.pin}`,
  background: GRAPHIC_EDITOR_TOKENS.pinSoft,
};

export const startMarkerBadge: React.CSSProperties = {
  height: 18,
  padding: "0 5px",
  borderRadius: 4,
  display: "inline-flex",
  alignItems: "center",
  gap: 2,
  fontWeight: 700,
  fontSize: 11,
  lineHeight: 1,
  background: GRAPHIC_EDITOR_TOKENS.accent,
  color: GRAPHIC_EDITOR_TOKENS.accentInk,
  boxSizing: "border-box",
};

export const legendRow: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "6px 14px",
  color: GRAPHIC_EDITOR_TOKENS.muted,
  fontSize: 12.5,
  marginTop: 8,
};

export const legendItem: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
};

export const sectionBox: React.CSSProperties = {
  padding: "12px 22px 14px",
};

export const sectionHeading: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: GRAPHIC_EDITOR_TOKENS.muted,
  margin: "0 0 8px",
};

export const whenRowGrid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "22px minmax(140px, 1fr) minmax(190px, 250px)",
  gap: 6,
  alignItems: "center",
  padding: 4,
  margin: "0 0 4px -4px",
  borderRadius: 10,
};

export const listRowGrid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "22px minmax(140px, 1fr) 32px",
  gap: 6,
  alignItems: "center",
  padding: 4,
  margin: "0 0 4px -4px",
  borderRadius: 10,
};

export const rowActive: React.CSSProperties = {
  background: GRAPHIC_EDITOR_TOKENS.pinSoft,
};

export const rowNum: React.CSSProperties = {
  color: GRAPHIC_EDITOR_TOKENS.muted,
  font: `600 12px/1 ${GRAPHIC_EDITOR_TOKENS.mono}`,
  textAlign: "right",
  display: "flex",
  justifyContent: "flex-end",
};

export const fieldInput: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: GRAPHIC_EDITOR_TOKENS.bg,
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: GRAPHIC_EDITOR_TOKENS.line,
  borderRadius: 8,
  color: GRAPHIC_EDITOR_TOKENS.text,
  fontFamily: "var(--font-sans-arabic)",
  fontSize: 14,
  fontWeight: 500,
  padding: "9px 11px",
};

export const countText: React.CSSProperties = {
  fontFamily: GRAPHIC_EDITOR_TOKENS.mono,
  fontVariantNumeric: "tabular-nums",
  fontSize: 12,
  color: GRAPHIC_EDITOR_TOKENS.muted,
  whiteSpace: "nowrap",
};

export const needText: React.CSSProperties = {
  color: GRAPHIC_EDITOR_TOKENS.danger,
  fontSize: 12,
  margin: "-2px 0 6px 30px",
};

export const landsBox: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  height: 38,
  padding: "0 9px",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "rgba(255,225,77,0.45)",
  borderRadius: 8,
  background: GRAPHIC_EDITOR_TOKENS.bg,
  color: GRAPHIC_EDITOR_TOKENS.soft,
  fontSize: 13,
  cursor: "pointer",
  textAlign: "left",
  minWidth: 0,
  fontFamily: "inherit",
};

export const landsActive: React.CSSProperties = {
  borderColor: GRAPHIC_EDITOR_TOKENS.pin,
  borderStyle: "solid",
  boxShadow: `0 0 0 3px ${GRAPHIC_EDITOR_TOKENS.pinSoft}`,
};

export const landsWord: React.CSSProperties = {
  fontWeight: 600,
  color: GRAPHIC_EDITOR_TOKENS.text,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  minWidth: 0,
  fontSize: 13,
};

export const landsTime: React.CSSProperties = {
  marginLeft: "auto",
  fontFamily: GRAPHIC_EDITOR_TOKENS.mono,
  fontVariantNumeric: "tabular-nums",
  fontSize: 11.5,
  color: GRAPHIC_EDITOR_TOKENS.muted,
  flex: "none",
};

export const iconBtn: React.CSSProperties = {
  width: 32,
  height: 32,
  display: "grid",
  placeItems: "center",
  background: "transparent",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "transparent",
  borderRadius: 8,
  color: GRAPHIC_EDITOR_TOKENS.muted,
  cursor: "pointer",
  padding: 0,
};

export const addItemBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  background: "transparent",
  border: `1px dashed ${GRAPHIC_EDITOR_TOKENS.lineStrong}`,
  borderRadius: 8,
  color: GRAPHIC_EDITOR_TOKENS.muted,
  padding: "7px 12px",
  cursor: "pointer",
  fontSize: 13,
  margin: "4px 0 6px 26px",
};

export const footerWrap: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  width: "100%",
  padding: "12px 22px",
  boxSizing: "border-box",
};

export const mutedText: React.CSSProperties = {
  color: GRAPHIC_EDITOR_TOKENS.muted,
  fontSize: 12.5,
};

export const srOnly: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
