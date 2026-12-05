import type { ProductionCompProps } from "@ossclip/renderer/composition";
import type { Background, CaptionKeyMigration, SceneCue, Theme } from "@ossclip/core/browser";
import { anchorCaptionLines, migrationLossNotices } from "./captionAnchors";

export const STAGE_PAD = 32;
export const TRANSCRIPT_WIDTH_KEY = "ossclip.transcriptWidth";
export const clampTranscriptWidth = (w: number): number => Math.min(640, Math.max(220, w));

export type PlayerProductionProps = ProductionCompProps & Record<string, unknown>;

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
 * The raw `render-props.json` shape the server hands back. `sceneCues` and
 * `theme` there are already override-applied (`produce` bakes the CURRENT
 * `overrides.json` into them before writing, so the actual render matches
 * what was on screen when it ran) — but that means using them as the base
 * for a SECOND round of `applyOverrides` merges the user's edits onto their
 * own already-merged output, which is add-only: a reset/un-pin/undo has
 * nothing to fall back TO and renders as if it never happened. `produce`
 * additionally writes the PRISTINE, pre-override cues/theme under these two
 * keys so the editor always has a clean base to re-apply the CURRENT
 * override doc to, however it's changed since the last `produce` run.
 * Optional so older workdirs (produced before this existed) still load —
 * they just fall back to the old (occasionally-lying) behaviour.
 */
export type RawRenderProps = PlayerProductionProps & {
  baseSceneCues?: SceneCue[];
  baseTheme?: Theme;
  /** Pre-edit caption lines, mirroring `baseSceneCues` — the base the caption
   * retype layer merges onto (merging onto already-edited lines would trip
   * every edit's own stale-guard). */
  baseCaptionLines?: PlayerProductionProps["captionLines"];
  /** The flag-only part of the captions switch: true only when the last
   * produce was typed with `--no-captions`. The baked `captionsHidden` in
   * these props is the RESOLVED value (flag OR override doc) — the same
   * already-merged shape the pristine bases above exist to escape — so the
   * live memo recomposes from this plus the CURRENT doc instead: an
   * un-toggle can take a doc-sourced hide back, while a flag-sourced hide
   * stays hidden in the preview exactly as the command.json pin will render
   * it. */
  captionsHiddenByFlag?: boolean;
};

/**
 * The one gate every `render-props.json` the editor accepts passes through
 * (§137). Caption edits are keyed by the word's SOURCE start, and this file
 * predates that field — so a workdir produced before the change loads with
 * words nothing can address: `applyCaptionEdits` skips them and a retype
 * appears to work, then silently reverts. `anchorCaptionLines` recovers the
 * anchor from the file's own `spans` (and declines to invent one when there
 * are none — see its doc comment).
 *
 * Applied at the FETCH, not in the `live` memo below, deliberately: the memo
 * is not the only reader — the Transcript panel takes the same lines
 * (`baseCaptionLines ?? captionLines`) straight off `renderProps`, and a
 * repair applied in one place and not the other is how the two panes would
 * disagree about which word an edit belongs to.
 */
export const anchored = (props: RawRenderProps): RawRenderProps => ({
  ...props,
  ...anchorCaptionLines(props),
});

/**
 * The DURABLE half of the disclosure for a caption edit the migration could
 * not place (§137 Task 6 review, Important 5).
 *
 * The banner is dismissible and the editor's Save writes `overrides.json` with
 * no `.bak` (`edit.ts`'s PUT handler, unlike produce's own write), so a
 * dismissed banner used to be the ONLY record of an edit that the next ⌘S then
 * deleted from disk for good. `migrateLoadedDoc` no longer strips those edits
 * from the doc, which is what actually closed that (final review, Important
 * 5) — a save round-trips them now. This stays regardless: the console keeps
 * the raw entry, ORIGINAL KEY AND REASON INCLUDED, which is what someone would
 * need to place it by hand, and it survives the banner being dismissed.
 *
 * Not `setError`: this is not fatal, and the banner is the user-facing half.
 */
/**
 * Re-point a background's `file` at a mount the BROWSER can read it from.
 * The two file-valued kinds travel to different places: produce stages a
 * picked image into the WORKDIR (served at `/media/…`), while a bundled
 * wallpaper ships inside the editor page dir and is served at the site root.
 * Both come back rooted, and `staticFile()` passes a rooted path through
 * untouched — the same rule VideoStage already applies to the video file.
 */
export const previewBackground = (bg: Background): Background =>
  bg.type === "image"
    ? { ...bg, file: `/media/${bg.file}` }
    : bg.type === "wallpaper"
      ? { ...bg, file: `/${bg.file}` }
      : bg;

export const reportCaptionMigrationLoss = (unresolved: CaptionKeyMigration["unresolved"]): void => {
  const lines = migrationLossNotices(unresolved);
  unresolved.forEach((u, i) => {
    console.warn(`ossclip: dropped caption edit ${JSON.stringify(u)}: ${lines[i]}`);
  });
};

/**
 * Compute the stage Player's width and whether the scroll viewport needs
 * scrollbars. Uses `Math.floor` so a half-pixel round-up never pushes width
 * or `width / aspect` past `stageAvail` at `viewZoom <= 1`.
 */


