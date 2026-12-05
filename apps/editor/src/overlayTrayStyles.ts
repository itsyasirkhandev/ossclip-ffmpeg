import type React from "react";

export const overlayModalPanelStyle: React.CSSProperties = {
  maxHeight: "86vh",
  overflowY: "auto",
};

export const overlayTabsRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 6,
  marginTop: 10,
  borderBottom: "1px solid #2C2C38",
  paddingBottom: 8,
};

export const overlayTabBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid transparent",
  borderRadius: 6,
  color: "#8B8B9E",
  fontSize: 12,
  fontWeight: 600,
  padding: "5px 10px",
  cursor: "pointer",
};

export const overlayTabBtnActiveStyle: React.CSSProperties = {
  ...overlayTabBtnStyle,
  background: "#1A1A24",
  border: "1px solid #3A3A48",
  color: "#EDEDF2",
};
