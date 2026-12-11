import type React from "react";

export const shell: React.CSSProperties = {
  fontFamily: "var(--font-sans)",
  background: "var(--bg-app)",
  color: "var(--text-primary)",
  // HEIGHT, not minHeight: the editor is an app frame, not a document. With
  // minHeight, a tall Inspector panel stretched the whole page and pushed
  // the timeline below the fold — the sidebar's own overflowY:auto only
  // scrolls when this row is actually height-capped (found when R11 Task
  // 2's Graphic-box section made the scene panel taller than the viewport).
  display: "flex",
  flexDirection: "column",
};

/** Full-screen loading / fatal-error centering (R-27). */
export const stateScreen: React.CSSProperties = {
  padding: 24,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 12,
};

export const topBar: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  borderBottom: "1px solid var(--border-subtle)",
  background: "var(--bg-panel)",
};

export const wordmark: React.CSSProperties = {
  margin: 0,
  fontWeight: 700,
  fontSize: 15,
  letterSpacing: "-0.02em",
  color: "var(--accent-brand)",
  marginRight: 6,
};

export const workdirLabel: React.CSSProperties = {
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  // was #6a6a75 (3.5:1 on modal-adjacent panels — below AA for 12px)
  color: "var(--text-faint)",
  maxWidth: 180,
  minWidth: 0,
  flexShrink: 1,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export const statusText: React.CSSProperties = {
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  marginLeft: "auto",
};

/** Layout-only: color/hover/focus come from `.ossclip-btn` (inline
 * background would outrank the class's :hover rule and freeze it). */
export const ghostButton: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  borderRadius: 6,
  padding: "6px 10px",
  cursor: "pointer",
};

/** Only applied when it wins over `.ossclip-btn` via the primary class —
 * kept as a spread for the Save button's dirty branch below. */
export const primaryButton: React.CSSProperties = {
  background: "var(--accent-brand)",
  color: "var(--bg-app)",
  border: "1px solid var(--accent-brand)",
};

// The "YouTube ▾" menu chrome. zIndex above the transparent click-away
// layer, both above the stage but below the modal backdrops (40) so an open
// panel always covers a stale menu.
export const menuBackdrop: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 30,
};

export const menuPopover: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  zIndex: 31,
  minWidth: 150,
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  padding: 4,
  boxShadow: "var(--shadow-menu)",
  display: "flex",
  flexDirection: "column",
};

export const menuItem: React.CSSProperties = {
  // colours/hover from `.ossclip-menu-item`
  padding: "8px 10px",
};

export const mainRow: React.CSSProperties = {
  display: "flex",
  flex: 1,
  minHeight: 0,
};

/** Breathing room around the preview; the fit math subtracts it per side. */
/** Transcript pane width bounds and its cross-session memory (R16 §65). */
export const divider: React.CSSProperties = {
  width: 5,
  flexShrink: 0,
  cursor: "col-resize",
  background: "var(--border-subtle)",
  // A slim but honest grab target — the border look stays, the hit area is
  // the full 5px strip.
  borderLeft: "1px solid var(--border-default)",
};

export const stageWrap: React.CSSProperties = {
  position: "relative",
  flex: 1,
  minWidth: 0,
};

/**
 * The preview's scroll viewport (§55b). Centering comes from the inner
 * wrapper's `margin: auto`, NOT from justify/align center — a centred flex
 * child that overflows its scroller puts its start edge outside the
 * scrollable range, which is exactly the part a magnified inspection needs
 * to reach.
 */
export const stageArea: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  overflow: "auto",
};

export const viewZoomBar: React.CSSProperties = {
  position: "absolute",
  top: 10,
  left: 10,
  zIndex: 6,
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "4px 8px",
  background: "rgba(17, 17, 22, 0.86)",
  backdropFilter: "blur(8px)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-hud)",
};

export const viewZoomButton: React.CSSProperties = {
  // color/background/border live on `.ossclip-btn .ossclip-btn-sm` so hover
  // and :focus-visible are not frozen by an inline background.
  fontFamily: "var(--font-sans)",
};

export const viewZoomLabel: React.CSSProperties = {
  fontSize: 11,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--text-secondary)",
  minWidth: 36,
  textAlign: "center",
};

export const viewZoomHint: React.CSSProperties = {
  fontSize: 10,
  // was #55555f — 2.7:1 on the app background, failed AA even as large text
  color: "var(--text-faint)",
  userSelect: "none",
};

export const sidebar: React.CSSProperties = {
  // Width comes from state (user-resizable, field report 2026-08-31); 260 is
  // the historical default applied there.
  flexShrink: 0,
  borderLeft: "1px solid var(--border-subtle)",
  background: "var(--bg-panel)",
  overflowY: "auto",
};

export const renderLog: React.CSSProperties = {
  fontSize: 11,
  fontFamily: "var(--font-mono)",
  color: "var(--text-muted)",
  background: "var(--bg-input)",
  borderBottom: "1px solid var(--border-default)",
  padding: "6px 20px",
  // The TAIL scrolls itself (R17 §84) — the panel no longer clips it.
  whiteSpace: "pre-wrap",
  flexShrink: 0,
};

/** The Finding 2 discard notice (PLAN 2026-08-04 Task 4c fix wave) — same
 * chrome family as `renderLog` (monospace, dark panel, a bottom border) so
 * it reads as part of the same status-reporting language, not a foreign
 * alert box; yellow text because this is informational, not an error. */
export const reanchorNotice: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  color: "var(--accent-brand)",
  background: "var(--bg-input)",
  borderBottom: "1px solid var(--border-default)",
  padding: "6px 20px",
  flexShrink: 0,
};

export const renderStatusRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  marginBottom: 4,
};

export const spinner: React.CSSProperties = {
  width: 12,
  height: 12,
  flexShrink: 0,
  border: "2px solid var(--border-default)",
  borderTopColor: "var(--accent-brand)",
  borderRadius: "50%",
  animation: "ossclip-spin 0.8s linear infinite",
};

export const progressOuter: React.CSSProperties = {
  flex: 1,
  maxWidth: 260,
  height: 4,
  background: "var(--border-subtle)",
  borderRadius: 2,
  overflow: "hidden",
};

export const progressInner: React.CSSProperties = {
  width: "100%",
  height: "100%",
  background: "var(--accent-brand)",
  borderRadius: 2,
  transformOrigin: "left",
};

export const rateChip: React.CSSProperties = {
  position: "absolute",
  top: 8,
  right: 8,
  zIndex: 5,
  fontSize: 11,
  fontWeight: 700,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--accent-brand)",
  background: "rgba(11, 11, 14, 0.82)",
  backdropFilter: "blur(8px)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  boxShadow: "var(--shadow-hud)",
  padding: "3px 8px",
  cursor: "pointer",
};
