import type React from "react";
import type {
  Background,
  GradientDirection,
  Redaction,
  ResolvedRedaction,
  SceneCue,
  Theme,
} from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import type { LutMenu } from "./colorPanel";
import type { SfxLibrarySound, SfxMarker } from "./sfxLane";
import type { OverlayMarker, OverlayTrayRequest } from "./overlayLane";
import type { Selection, VideoPreview } from "./Overlay";

/** What planned this video and what it cost (R21 §104) — `/api/usage`'s
 * shape, read straight off the workdir's own artefacts. */
export interface RunInfo {
  usage: {
    totals?: {
      calls: number;
      inputTokens: number;
      outputTokens: number;
      billedUsd: number | null;
      equivalentUsd: number | null;
      anyEstimated: boolean;
      allUnbilled: boolean;
    } | null;
    runs?: Array<{ at: string; cached: boolean }>;
  } | null;
  production: {
    producer?: { provider: string; models: string[]; cached?: boolean; at?: string } | null;
    clip?: { targetSec: number; startSec: number; endSec: number; reason: string } | null;
    cleanup?: string | null;
    intent?: string | null;
    sourceDuration?: number | null;
  } | null;
}

export interface InspectorProps {
  selection: Selection | null;
  /** The currently-selected scene's resolved cue, or null when nothing is selected. */
  cue: SceneCue | null;
  /** The output frame (`settings.width/height`) — slot geometry follows it (R15). */
  frame: { width: number; height: number };
  /** Every live cue id, in time order — the §56b "apply to all" fan-out list. */
  allSceneIds: string[];
  edits: ReturnType<typeof useEdits>;
  /**
   * Drops the ELEMENT half of the selection (PLAN Task 2): the "Delete
   * element" button calls this right after hiding, with `elementId: null`
   * — the element has zero rect once `editStyle` returns `display:none`
   * (`hitTest.rectOf`, Overlay's box-measure effect, would collapse to
   * nothing), so nothing on stage is left for an ELEMENT selection to keep
   * pointing at. The SCENE half survives on purpose: it lands the user on
   * this same scene's panel, right where the "Hidden elements" Restore
   * list they just populated lives.
   */
  onSelect: (selection: Selection | null) => void;
  /**
   * The theme actually on screen right now (defaults merged with the
   * override doc) — the fallback a theme field shows when the user hasn't
   * overridden that token. Hardcoding a fallback here instead (as before)
   * would show the wrong swatch for anyone whose production resolved to a
   * theme other than `defaultTheme`.
   */
  resolvedTheme: Theme;
  /** The caption words under the cue's window — what "tracking" tracks. */
  anchorText?: string;
  /** Live framing preview (PLAN Task B) — the zoom slider writes it while
   * scrubbing, the release commits the real patch and clears it. */
  onVideoPreview: (preview: VideoPreview | null) => void;
  /** Run provenance and cost for the no-selection view (R21 §104). */
  runInfo?: RunInfo | null;
  /**
   * The last produce was typed with `--no-captions` (render-props'
   * `captionsHiddenByFlag`). Surfaced so the Captions toggle can say the
   * honest thing: that pin replays on every Render, so the toggle — which
   * only writes the OVERRIDE side of the OR — cannot bring captions back
   * on such a workdir.
   */
  captionsHiddenByFlag?: boolean;
  /**
   * "Delete this chunk"'s WRITE boundary (cut review step 4 follow-up): the
   * cue's window speaks the player's LIVE clock (App retimes every cue under
   * a live cleanup veto), but a fresh `cuts[]` entry's `startSec`/`endSec`
   * speak the LAST RENDER's output seconds — produce resolves `src` against
   * the prior TimeMap (the `OverrideDocSchema.cuts` comment), so an unmapped
   * write lands the cut the revived seconds off. Both endpoints convert
   * through `cutRangeToOldClock` at the click. Identity default, so the
   * no-veto path (and every existing harness) writes bit-identical values.
   */
  fromLive?: (sec: number) => number;
  /** `fromLive`'s guard (`previewClockMappers.hasOldClockPreimage`) — feeds
   * `cutRangeToOldClock`'s exact/shrunk/degenerate verdict. Defaults to
   * always-true, the no-veto shape. */
  hasOldClockPreimage?: (sec: number) => boolean;
  /**
   * Live-output → SOURCE seconds (`previewClockMappers.toSourceSec`), the
   * cut's own anchor since the cut-review rework: the cue's window resolves
   * through it at the click and the entry is written `{startSec, endSec,
   * src}` — the ⌘B dual-write posture (Overlay.tsx), now allowed for cuts
   * too (`OverrideDocSchema.cuts`). That is what makes "Delete this chunk"
   * work INSIDE revived material, where no old-clock window exists: the
   * record clamps, the source anchor is exact, and the preview applies it
   * live. NULL (no spans, no live map) is the honest fallback and keeps the
   * pre-rework flow verbatim, refusal included — a source second is never
   * guessed. Defaults to null so every existing harness pins that path.
   */
  toSourceSec?: ((sec: number) => number) | null;
  /** Visible refusal channel for a cut window with NO old-clock extent at
   * all (`cutRangeToOldClock`'s degenerate verdict) and NO `toSourceSec` to
   * anchor it with instead — App's dismissible notice, the same non-fatal
   * chrome as its other gesture refusals. */
  onClockRefused?: (message: string) => void;
  /**
   * The SFX marker the timeline lane has selected, already merged (plan +
   * overrides) by `sfxLaneMarkers`. Non-null takes the WHOLE panel, above the
   * element/scene branches — App keeps the two selection namespaces mutually
   * exclusive, so this can never be showing over a scene the user also thinks
   * is selected.
   */
  sfxMarker?: SfxMarker | null;
  /**
   * The overlay chip the lane has selected (`overlayLaneMarkers`). Same
   * whole-panel, mutually-exclusive contract as `sfxMarker` — App keeps the
   * three selection namespaces exclusive.
   */
  overlayMarker?: OverlayMarker | null;
  /**
   * The selected overlay has no room beside the captions, so the render drops
   * it and its pop (final review I3). The panel says so and offers to place it
   * by hand, since a hand-placed box dodges nothing.
   */
  overlayNoRoom?: boolean;
  /** Opens the tray (Task 8) — here, in swap mode for the selected chip. */
  onOpenOverlayTray?: (req: OverlayTrayRequest) => void;
  /**
   * "Add an image" → "Add at playhead": App snaps the playhead to a kept
   * word (the overlay lane's anchors) and opens the tray in add mode —
   * the library grid Swap uses. Returns false when no word is there.
   * Absent (no transcript) hides the section.
   */
  onAddOverlayAtPlayhead?: () => boolean;
  /**
   * `/api/sfx/library` — every sound INSTALLED, level-agnostic on purpose:
   * the model's `--sfx-level` gate prices the model's own plan, and an
   * explicit user choice outranks it (Phase 3 doctrine), so the dropdown
   * offers a meme sound on a `subtle` video without comment.
   */
  sfxLibrary?: readonly SfxLibrarySound[];
  /**
   * This production HAS a `sfx` plan — the same signal that draws the lane.
   * Gates the "add a sound" palette, because produce only applies the override
   * layer when a plan exists (`if (sfxPlan)`, produce.ts): offering an add on
   * a workdir produced without `--sfx` would promise an effect no render would
   * ever play.
   */
  sfxEnabled?: boolean;
  /**
   * `/api/luts` — the Color section's .cube menu plus the config-level
   * default grade. Doc-global like the theme tokens, so it rides the
   * no-selection panel. Absent (fetch failed / old server) degrades to the
   * empty menu: presets and Off still work, only the LUT entries and the
   * "Default" label go missing.
   */
  lutMenu?: LutMenu;
  /**
   * Deleted scenes at their LIVE windows (App's ghostCues) — the plain take
   * covering one offers its Restore chip. A hidden scene has no block and no
   * selection of its own any more (field report 2026-08-31): the take the
   * fill minted is the cue the player reads, so it owns the controls AND the
   * way back.
   */
  deletedScenes?: readonly SceneCue[];
  /**
   * The transcript word under the playhead, read AT THE CLICK — the
   * CoverPanel's `playheadSec` idiom: the panel must not re-render on every
   * frame just to keep a number it needs once. Null when no word is there to
   * anchor to (a gap, or a clip with no words left), and the palette says so
   * rather than guessing an index.
   */
  sfxWordAtPlayhead?: () => number | null;
  /**
   * The player's current second, read AT RENDER (same pull-idiom as
   * `sfxWordAtPlayhead` — the panel must not re-render per frame). Fresh
   * whenever the panel re-renders, which includes every slider tick — so the
   * "playhead is outside this block" hint below is current exactly when the
   * user is editing, which is when it matters (field report 2026-08-31: a
   * caption moved on a block the playhead was not in, and the edit looked
   * like it did nothing until playback entered the window).
   */
  playheadSec?: () => number;
  redactions?: readonly Redaction[];
  resolvedRedactions?: readonly ResolvedRedaction[];
  selectedRedaction?: Redaction | null;
  redactionSelection?: string | null;
  onSelectRedaction?: (id: string | null) => void;
  autoRedactionIds?: ReadonlySet<string>;
  manualRedactionIds?: ReadonlySet<string>;
  hiddenAutoRedactions?: readonly Redaction[];
  onAddBlur?: () => void;
  onSeekSec?: (sec: number) => void;
}

export const row: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
/** Two fields on one line — the X/Y and W/H pairs (R20 §96). */
export const pairGrid: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 };
export const label: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "#9A9AA3",
};
export const numberInput: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 13,
  background: "var(--bg-input)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  color: "#fff",
  padding: "6px 8px",
  width: "100%",
};
export const textInput: React.CSSProperties = {
  ...numberInput,
  fontFamily: "var(--font-sans)",
};
/**
 * The value half of a label-left / value-right row (SliderField): no chrome
 * of its own, right-aligned in the SELECT blue so it reads as a readout —
 * but still a real input, so typing and drag-to-scrub (R20 §96) work there
 * exactly as they do in a boxed field. Blue, not brand yellow: the accent
 * token comment in index.css assigns yellow to primary actions and blue to
 * UI selection/controls, and a value beside a slider is the control half.
 */
export const bareValue: React.CSSProperties = {
  ...numberInput,
  background: "transparent",
  border: "none",
  color: "var(--accent-select)",
  textAlign: "right",
  padding: "0 0",
  width: 64,
  minWidth: 0,
  fontSize: 12,
  fontWeight: 600,
};
export const section: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 14,
  padding: "16px 18px",
  borderBottom: "1px solid #22222a",
};
/** Neutral control base. Destructive actions opt in via `dangerButton` —
 * the old base WAS danger-styled, so every neutral button spread it and
 * then recoloured, and a future edit that forgot the override shipped red. */
export const button: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--text-primary)",
  background: "transparent",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  padding: "7px 10px",
  cursor: "pointer",
};
export const dangerButton: React.CSSProperties = {
  ...button,
  color: "var(--accent-danger)",
  border: "1px solid #452626",
};

export type BackgroundKind = "wallpaper" | "color" | "gradient" | "image";

export const SLIDER_MOVE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

export const IDENTITY_FROM_LIVE = (sec: number): number => sec;
export const ALWAYS_PREIMAGE = (): boolean => true;
export const NOOP_REFUSED = (): void => {};
