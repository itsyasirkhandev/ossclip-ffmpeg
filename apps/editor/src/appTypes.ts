import type { ProductionCompProps } from "@ossclip/renderer/composition";
import type {
  Background,
  CaptionChoreography,
  CaptionKeyMigration,
  CaptionThemeId,
  SceneCue,
  Theme,
} from "@ossclip/core/browser";
import { anchorCaptionLines, migrationLossNotices } from "./captionAnchors";

export const STAGE_PAD = 32;
export const TRANSCRIPT_WIDTH_KEY = "ossclip.transcriptWidth";
export const clampTranscriptWidth = (w: number): number => Math.min(640, Math.max(220, w));

export type PlayerProductionProps = ProductionCompProps & {
  captionTheme?: CaptionThemeId;
} & Record<string, unknown>;

/**
 * The Transcript panel's clock mapping when its lines were REBUILT on the
 * player's own clock (cut-review rework phase 2): there is nothing to convert,
 * so both directions are the identity.
 *
 * MODULE scope, not an inline arrow: the panel's playhead effect depends on
 * `fromPlayerSec`, and a fresh function per render would tear down and re-add
 * the player's `frameupdate` listener on every keystroke in the editor.
 */
export const identitySec = (sec: number): number => sec;

/**
 * The raw `render-props.json` shape the server hands back.
 */
export type RawRenderProps = PlayerProductionProps & {
  baseSceneCues?: SceneCue[];
  baseTheme?: Theme;
  /** Pre-edit caption lines, mirroring `baseSceneCues`. */
  baseCaptionLines?: PlayerProductionProps["captionLines"];
  /** Baseline caption theme before `overrides.json` is applied. */
  baseCaptionTheme?: CaptionThemeId;
  /** Validated caption choreography from `render-props.json`. */
  captionChoreography?: CaptionChoreography;
  /** True only when the last produce was run with `--no-captions`. */
  captionsHiddenByFlag?: boolean;
  /** Added graphics the last produce run skipped or dropped, with reasons. */
  addedSceneIssues?: { id: string; reason: string }[];
};

export const anchored = (props: RawRenderProps): RawRenderProps => ({
  ...props,
  ...anchorCaptionLines(props),
});

declare global {
  interface Window {
    __ossclipResolveAsset?: (path: string) => string;
  }
}

export const resolveEditorAssetUrl = (path: string): string =>
  typeof window !== "undefined" && typeof window.__ossclipResolveAsset === "function"
    ? window.__ossclipResolveAsset(path)
    : path;

export const previewBackground = (bg: Background): Background =>
  bg.type === "image"
    ? { ...bg, file: resolveEditorAssetUrl(`/media/${bg.file}`) }
    : bg.type === "wallpaper"
      ? { ...bg, file: resolveEditorAssetUrl(`/${bg.file}`) }
      : bg;

export const reportCaptionMigrationLoss = (unresolved: CaptionKeyMigration["unresolved"]): void => {
  const lines = migrationLossNotices(unresolved);
  unresolved.forEach((u, i) => {
    console.warn(`ossclip: dropped caption edit ${JSON.stringify(u)}: ${lines[i]}`);
  });
};
