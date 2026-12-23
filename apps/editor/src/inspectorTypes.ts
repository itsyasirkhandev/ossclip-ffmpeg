import type React from "react";
import type {
  CaptionThemeId,
  Redaction,
  ResolvedRedaction,
  SceneCue,
  SrcRange,
  Theme,
  TimeMap,
  ZoomRegion,
} from "@clipyk/core/browser";
import type { AddedSkippedRow } from "./addedGraphics";
import type { useEdits } from "./useEdits";
import type { LutMenu } from "./colorPanel";
import type { SfxLibrarySound, SfxMarker } from "./sfxLane";
import type { OverlayMarker, OverlayTrayRequest } from "./overlayLane";
import type { Selection, VideoPreview } from "./Overlay";

/** What planned this video and what it cost (R21 §104) — `/api/usage`'s shape. */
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
  cue: SceneCue | null;
  frame: { width: number; height: number };
  allSceneIds: string[];
  sceneCues?: readonly SceneCue[];
  allTakeRanges?: SrcRange[][];
  cueClock?: TimeMap | null;
  edits: ReturnType<typeof useEdits>;
  onSelect: (selection: Selection | null) => void;
  resolvedTheme: Theme;
  anchorText?: string;
  onVideoPreview: (preview: VideoPreview | null) => void;
  runInfo?: RunInfo | null;
  captionsHiddenByFlag?: boolean;
  /** The project's baseline caption theme before `overrides.json` is applied. */
  baseCaptionTheme?: CaptionThemeId;
  fromLive?: (sec: number) => number;
  hasOldClockPreimage?: (sec: number) => boolean;
  toSourceSec?: ((sec: number) => number) | null;
  onClockRefused?: (message: string) => void;
  sfxMarker?: SfxMarker | null;
  overlayMarker?: OverlayMarker | null;
  overlayNoRoom?: boolean;
  onOpenOverlayTray?: (req: OverlayTrayRequest) => void;
  onAddOverlayAtPlayhead?: () => boolean;
  sfxLibrary?: readonly SfxLibrarySound[];
  sfxEnabled?: boolean;
  lutMenu?: LutMenu;
  deletedScenes?: readonly SceneCue[];
  /** Added graphics that are currently not shown in the preview or last produce run. */
  addedSkipped?: readonly AddedSkippedRow[];
  /** Opens the graphic editor modal in edit mode for the selected scene's root. */
  onEditGraphic?: (sceneId: string) => void;
  /** Returns whether the root of `sceneId` can be edited in the graphic editor modal. */
  canEditGraphic?: (sceneId: string) => boolean;
  sfxWordAtPlayhead?: () => number | null;
  playheadSec?: () => number;
  redactions?: readonly Redaction[];
  resolvedRedactions?: readonly ResolvedRedaction[];
  selectedRedaction?: Redaction | null;
  selectedZoomRegion?: ZoomRegion | null;
  onCloseZoomRegion?: () => void;
  redactionSelection?: string | null;
  onSelectRedaction?: (id: string | null) => void;
  autoRedactionIds?: ReadonlySet<string>;
  manualRedactionIds?: ReadonlySet<string>;
  hiddenAutoRedactions?: readonly Redaction[];
  onAddBlur?: () => void;
  onSeekSec?: (sec: number) => void;
}

export const row: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
export const pairGrid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: 8,
};
export const label: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "#9A9AA3",
};
export const numberInput: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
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
  borderBottom: "1px solid var(--border-subtle)",
};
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
