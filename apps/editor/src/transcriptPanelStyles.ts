import type React from "react";
import { TIMING_CANVAS_H } from "./transcriptPanelUtils";

export const IDENTITY_SEC = (sec: number): number => sec;

export const panel: React.CSSProperties = {
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  background: "var(--bg-panel)",
  minHeight: 0,
};

export const header: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "14px 14px 10px",
  borderBottom: "1px solid var(--border-subtle)",
};

export const title: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
};

export const scopeNote: React.CSSProperties = {
  fontSize: 11,
  lineHeight: 1.45,
  color: "var(--text-faint)",
};

export const search: React.CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontSize: 13,
  background: "var(--bg-input)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  color: "#fff",
  padding: "6px 8px",
};

export const body: React.CSSProperties = {
  flex: 1,
  // The offsetParent for the selection bar's anchor math (2026-08-18 round
  // 3): the bar is absolutely positioned INSIDE this div at the anchor
  // word's offsetTop/offsetLeft, so it scrolls with the content.
  position: "relative",
  // Inter has no Arabic coverage; without an explicit Arabic-capable stack
  // an Urdu transcript rendered in whatever the OS picked. Nastaliq first
  // (registered by the effect above when the bundled font is served), then
  // the platforms' own Arabic faces.
  fontFamily: "var(--font-sans-arabic)",
  overflowY: "auto",
  // Never a horizontal scrollbar (overflow-y: auto alone computes the x
  // axis to auto too); a pathological unbreakable token breaks mid-word
  // rather than widening the pane.
  overflowX: "hidden",
  overflowWrap: "break-word",
  padding: "10px 14px 16px",
  fontSize: 13,
  lineHeight: 2,
  color: "var(--text-secondary)",
};

export const word: React.CSSProperties = {
  cursor: "pointer",
  borderRadius: 3,
  // Wider than the original 1px 2px: short Urdu words made tiny hit targets.
  // The HORIZONTAL 4px is load-bearing beyond the hit target: `selectedStyle`
  // sizes its band-bridging box-shadow to it, so changing it here restripes
  // the selection band unless the shadow moves with it.
  padding: "2px 4px",
  // Each word is its own bidi run, so an embedded Latin loanword or digit
  // run cannot visually reorder its neighbors — visual word order per
  // wrapped line equals logical (DOM) order, mirrored under rtl, and the
  // click lands on the word the eye targets. The literal spaces (the §65
  // wrap fix — bare text nodes BETWEEN the spans) sit outside the isolates
  // and remain line-break opportunities.
  unicodeBidi: "isolate",
};

export const matchStyle: React.CSSProperties = {
  background: "#2b2b1a",
  outline: "1px solid #6b6432",
};

/** The match the cursor is ON — brighter than its siblings, like any finder. */
export const currentMatchStyle: React.CSSProperties = {
  background: "#3d3a17",
  outline: "2px solid #FFE14D",
  color: "#fff",
};

export const chevron: React.CSSProperties = {
  width: 26,
  height: 30,
  fontSize: 16,
  lineHeight: 1,
  color: "var(--text-primary)",
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  cursor: "pointer",
  padding: 0,
};

export const editedStyle: React.CSSProperties = {
  color: "var(--accent-brand)",
};

/**
 * The word under the playhead — a ROUNDED-RECT background (2026-08-26), which
 * is the shape the reference screenshot asks for and the differentiation from
 * the selection band: same idea, different hue, and radius 4 against the
 * band's deliberate square corners.
 *
 * Prior art, and why this is not a repeat of it: round 3 replaced a dark box
 * + blue outline with an underline because that box "fought the band" — it
 * was the same near-black fill the band's neighbours had, so the eye could not
 * tell playhead from selection. A DISTINCT hue plus the corner difference is
 * what settles that now. NO box-shadow bridge: that trick is selection-only
 * (`selectedStyle`), where the point is one continuous band — bridging here
 * would fuse the playing word into its neighbours and light up three.
 *
 * It also RESTORES strike-through on hidden words: `textDecoration` is a
 * single property, so the old underline clobbered `hiddenStyle`'s line-through
 * for exactly as long as the playhead sat on a hidden word. A background
 * composes with it instead.
 */
export const currentStyle: React.CSSProperties = {
  background: "#2E5CFF30",
  color: "#F2F4FF",
  borderRadius: 4,
  border: "1px solid transparent",
};

/** A caption whose window overlaps another caption's (`captionLineWindows`:
 * legal, tinted, never resolved). Amber TEXT rather than a background — the
 * word may already be carrying the selection band or a search hit, and a
 * fourth background would be the one that wins and hides them. */
export const overlappingWordStyle: React.CSSProperties = {
  color: "#F0A53C",
};

/** Selected range — ONE continuous yellow band (2026-08-18 round 3, the
 * Opus look). Deliberately NO outline and radius 0 (restated explicitly
 * 2026-08-26, when the playhead marker became a ROUNDED rect: square corners
 * are now half of what tells the two apart, so this zero is load-bearing and
 * not a default): per-word outlines plus
 * unstyled gaps at lineHeight 2 read as a checkerboard field, not a
 * selection, and rounded corners re-stripe the band at every span edge.
 *
 * The band bridges the BARE inter-word space (§65) with a box-shadow rather
 * than by swallowing the space into the span, which is what the round-3
 * version did and what broke §65's wrap guard — a trailing space inside a
 * padded inline box no longer hangs, and the body scrolled sideways by
 * exactly one space width (CI run 32195920547; the word map has the
 * measurement). A box-shadow paints OUTSIDE the border box and contributes
 * nothing to `scrollWidth`, so it satisfies both. The 4px offsets are the
 * `word` style's own horizontal padding: each span's bridge reaches from its
 * padding edge to where its neighbour's begins, so consecutive selected
 * words meet exactly. On the word that ENDS a visual line the right-hand
 * bridge paints past the pane edge, where the body's `overflowX: "hidden"`
 * clips it — clipped ink, never a scrollbar. */
export const selectedStyle: React.CSSProperties = {
  background: "#FFE14D",
  color: "var(--bg-app)",
  borderRadius: 0,
  boxShadow: "-4px 0 0 0 #FFE14D, 4px 0 0 0 #FFE14D",
};

/** Hidden from the captions (§59b, revisited 2026-08-18): struck-through and
 * dimmed but still rendered — the transcript keeps the word (it is still in
 * the audio), only the caption stream loses it. */
export const hiddenStyle: React.CSSProperties = {
  textDecoration: "line-through",
  color: "var(--text-faint)",
};

/** A word carrying a stored timing nudge — a dotted BORDER, deliberately not
 * textDecoration: underline is the playhead marker (`currentStyle`) and
 * line-through the hide marker (`hiddenStyle`), and textDecoration is a
 * single property — a second consumer would clobber whichever got there
 * first. A border composes with both. */
export const timedWordStyle: React.CSSProperties = {
  borderBottom: "1px dotted #9A9AA3",
};

/** The handle's hit zone width, px — the grip inside it is 2px. */
export const TIMING_HANDLE_W = 12;

/** A timing drag handle over the canvas: a transparent hit zone centring its
 * grip. `touchAction: none` so a touch drag nudges the handle instead of
 * scrolling the transcript body under it. */
export const timingHandle: React.CSSProperties = {
  position: "absolute",
  top: 0,
  width: TIMING_HANDLE_W,
  height: TIMING_CANVAS_H,
  cursor: "ew-resize",
  touchAction: "none",
  display: "flex",
  justifyContent: "center",
};

/** The pan target: the whole area BETWEEN the two handles. Transparent — the
 * canvas already paints the highlighted span under it, and a second fill
 * would double the tint. `touchAction: none` for the same reason the handles
 * set it: a touch pan must move the run, not scroll the transcript body. */
export const timingBand: React.CSSProperties = {
  position: "absolute",
  top: 0,
  height: TIMING_CANVAS_H,
  touchAction: "none",
};

/** The widget's playhead while its audio plays — 1px, in the band's own
 * yellow, `pointerEvents: none` so it never intercepts a drag it sits over. */
export const timingPlayheadLine: React.CSSProperties = {
  position: "absolute",
  top: 0,
  width: 1,
  height: TIMING_CANVAS_H,
  background: "#FFFFFF",
  pointerEvents: "none",
};

/** The VISIBLE part of a handle — the line the canvas draw already paints at
 * the span's edge, redrawn here so hover and drag can light it up. */
export const timingGrip: React.CSSProperties = {
  height: "100%",
  borderRadius: 1,
  pointerEvents: "none",
};

export const hintRow: React.CSSProperties = {
  display: "flex",
  gap: 6,
  alignItems: "center",
  justifyContent: "space-between",
};

/** The `?` toggle — deliberately smaller than the search chevrons: it is a
 * footnote marker, not a control anyone reaches for twice. */
export const helpToggle: React.CSSProperties = {
  width: 20,
  height: 20,
  fontSize: 11,
  lineHeight: 1,
  color: "var(--text-muted)",
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  cursor: "pointer",
  padding: 0,
  flexShrink: 0,
};

/**
 * The shared surface of every anchored thing: the bar, the delete flyout,
 * the range editor and the timing popover all spread this and override only
 * layout, so one edit moves the whole family together.
 *
 * ABSOLUTE, not fixed (2026-08-18 round 3): the anchor is a positioned parent
 * (the body is `position: relative`), so the bar scrolls with the content.
 * zIndex above the word spans, below the modal backdrops (40) — same ordering
 * argument as App's menu.
 *
 * Lifted off the panel in round 5: at #1A1A21 on the panel's #111116 the bar
 * read as a patch of background with buttons on it, and it sits beside a
 * SATURATED yellow selection band that out-shouts everything. A lighter
 * surface (#262630) with a visible edge (#3A3A47) and a real drop shadow puts
 * it convincingly ABOVE the page without adding a second bright element —
 * the depth does the work the colour must not.
 */
export const floatingMenu: React.CSSProperties = {
  position: "absolute",
  zIndex: 31,
  background: "#262630",
  border: "1px solid var(--border-input)",
  borderRadius: 10,
  padding: "4px 6px",
  // Two shadows: a long soft one for the lift off the page, a tight one to
  // seat the edge — a single large blur alone reads as a smudge on a dark UI.
  boxShadow: "0 14px 34px rgba(0,0,0,0.66), 0 2px 6px rgba(0,0,0,0.4)",
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  gap: 2,
};

/** The Delete ▾ options — two rows under the bar's Delete slot. The bar's own
 * surface, a level above it so it paints over the words below the bar. */
export const deleteFlyout: React.CSSProperties = {
  ...floatingMenu,
  top: "100%",
  left: 0,
  marginTop: 4,
  zIndex: 32,
  minWidth: 170,
  flexDirection: "column",
  alignItems: "stretch",
};

export const menuLabel: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-muted)",
  // LOGICAL, not the physical `0 8px 0 6px` it was: the count sits at the
  // END of the row, and under an rtl base the physical padding put its
  // breathing room on the wrong side of the label.
  paddingInline: "6px 8px",
  whiteSpace: "nowrap",
};

/** App.tsx's menuItem, compacted into a bar chip — nowrap so the row never
 * folds mid-label. Roomier than round 3's `6px 8px`: on the lifted surface
 * the labels sat tight against each other with nothing to separate them, and
 * padding is the separator that costs no ink. */
export const menuItem: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--text-primary)",
  background: "transparent",
  border: "none",
  borderRadius: 6,
  padding: "6px 10px",
  cursor: "pointer",
  textAlign: "start",
  whiteSpace: "nowrap",
};

export const rangeTextarea: React.CSSProperties = {
  // Same Arabic-capable stack as `editInput` — the rewrite box for an Urdu
  // run must render in the face the words wore.
  fontFamily: "var(--font-sans-arabic)",
  fontSize: 13,
  width: 280,
  background: "var(--bg-input)",
  border: "1px solid #FFE14D",
  borderRadius: 4,
  color: "#fff",
  padding: "4px 6px",
  resize: "vertical",
};

/** The popovers' Apply/Cancel/Play row. Its fill and border are a step
 * LIGHTER than the surface (`floatingMenu`) — at the old #1A1A21/#2A2A33 the
 * buttons matched the popover they sat on and read as flat labels, which on
 * the Apply of a destructive-ish edit is the wrong thing to be invisible. */
export const toolbarButton: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-primary)",
  background: "#34343F",
  border: "1px solid #45454F",
  borderRadius: 6,
  cursor: "pointer",
  padding: "4px 8px",
};

/** A toolbar button that is ON — the Loop toggle. Spread OVER `toolbarButton`
 * rather than replacing it, so the only difference between the two states is
 * the thing that changed (`aria-pressed` carries the same fact for anyone not
 * looking at the colour). */
export const toolbarButtonOn: React.CSSProperties = {
  color: "#111",
  background: "#FFE14D",
  borderColor: "#FFE14D",
};

export const editInput: React.CSSProperties = {
  // Same Arabic-capable stack as the body: Inter has no Arabic coverage, so
  // the retype box for an Urdu word rendered in whatever fallback face the
  // OS picked — different from the word it sat in place of.
  fontFamily: "var(--font-sans-arabic)",
  fontSize: 13,
  width: 110,
  background: "var(--bg-input)",
  border: "1px solid #FFE14D",
  borderRadius: 4,
  color: "#fff",
  padding: "1px 4px",
};
