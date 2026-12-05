import React from "react";
import { cutRangeToOldClock, mapFromKeptSpans } from "@ossclip/core/browser";
import { ShortcutsModal } from "./ShortcutsModal";
import { DeleteSceneModal } from "./DeleteSceneModal";
import { DeleteWordsModal } from "./DeleteWordsModal";
import { ProjectPicker } from "./ProjectPicker";
import { RenderModal } from "./RenderModal";
import { ThumbnailPanel } from "./ThumbnailPanel";
import { CleanupPanel } from "./CleanupPanel";
import { YoutubePanel } from "./YoutubePanel";
import { CoverPanel } from "./CoverPanel";
import { PublishPanel } from "./PublishPanel";
import { OverlayTray } from "./OverlayTray";
import { LogoSuggestionPopover } from "./LogoSuggestionPopover";
import { formatElapsed, pinnedInfoLines, renderProgress } from "./renderStatus";
import type { AppState, LiveProduction } from "./useAppController";
import {
  ghostButton,
  menuBackdrop,
  menuItem,
  menuPopover,
  primaryButton,
  progressInner,
  progressOuter,
  renderStatusRow,
  spinner,
  statusText,
  topBar,
  wordmark,
  workdirLabel,
} from "./appStyles";

const AppYoutubeDropdown: React.FC<{ s: AppState }> = ({ s }) => {
  const { showYoutubeMenu, setShowYoutubeMenu, showThumbnail, setShowThumbnail, showYoutubeSeo, setShowYoutubeSeo } = s;
  const active = showYoutubeMenu || showThumbnail || showYoutubeSeo;
  return (
    <div style={{ position: "relative" }}>
      <button
        className="ossclip-btn"
        data-testid="youtube-menu"
        style={{ ...ghostButton, ...(active ? { borderColor: "#5b8cff" } : {}) }}
        onClick={() => setShowYoutubeMenu((v) => !v)}
        title="AI thumbnail and SEO metadata for the YouTube upload"
        aria-haspopup="menu"
        aria-expanded={showYoutubeMenu}
      >
        YouTube ▾
      </button>
      {showYoutubeMenu ? (
        <>
          <div role="presentation" style={menuBackdrop} onMouseDown={() => setShowYoutubeMenu(false)} />
          <div
            style={menuPopover}
            role="menu"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setShowYoutubeMenu(false);
              }
            }}
          >
            <button
              data-testid="youtube-menu-thumbnail"
              className="ossclip-menu-item" style={menuItem}
              role="menuitem"
              onClick={() => {
                setShowYoutubeMenu(false);
                setShowThumbnail(true);
              }}
            >
              Thumbnail
            </button>
            <button
              data-testid="youtube-menu-seo"
              className="ossclip-menu-item" style={menuItem}
              role="menuitem"
              onClick={() => {
                setShowYoutubeMenu(false);
                setShowYoutubeSeo(true);
              }}
            >
              SEO metadata
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
};

const AppRenderSplitButton: React.FC<{ s: AppState }> = ({ s }) => {
  const { canRender, render, onRender, defaultOutPath, setShowRenderModal } = s;
  const running = render?.running === true;
  const disabled = !canRender || running;
  const renderTitle = canRender
    ? "Saves if needed, then replays the last completed produce command. Pipeline flags come from that run, with your saved edits applied on top."
    : "No command.json found in this folder. Run `ossclip produce` once in a terminal so Render can replay it.";
  return (
    <div style={{ display: "inline-flex", alignItems: "center" }}>
      <button
        className="ossclip-btn"
        data-testid="render-button"
        style={{ ...ghostButton, borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: "none" }}
        onClick={() => void onRender(defaultOutPath)}
        disabled={disabled}
        title={renderTitle}
      >
        {running ? "Rendering…" : "Render Now"}
      </button>
      <button
        type="button"
        className="ossclip-btn"
        data-testid="render-destination-button"
        aria-label="Choose export file destination"
        style={{ ...ghostButton, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, padding: "7px 8px" }}
        onClick={() => setShowRenderModal(true)}
        disabled={disabled}
        title="Choose export file destination (Browse…)"
      >
        <span aria-hidden="true">▾</span>
      </button>
    </div>
  );
};

const AppYoutubeMenu: React.FC<{ s: AppState }> = ({ s }) => {
  const { showPublish, setShowPublish, edits, onSave, render } = s;
  const running = render?.running === true;
  return (
    <>
      <AppYoutubeDropdown s={s} />
      <button
        className="ossclip-btn"
        data-testid="publish-button"
        style={{ ...ghostButton, ...(showPublish ? { borderColor: "#5b8cff" } : {}) }}
        onClick={() => setShowPublish(true)}
        title="Push the finished render to your social accounts via your Postiz instance"
      >
        Publish
      </button>
      <button
        className={edits.dirty ? "ossclip-btn ossclip-btn-primary" : "ossclip-btn"}
        style={{ ...ghostButton, ...(edits.dirty ? primaryButton : {}) }}
        onClick={onSave}
        disabled={!edits.dirty || running}
        title={running ? "Can't save while a render is running" : undefined}
      >
        Save
      </button>
      <AppRenderSplitButton s={s} />
    </>
  );
};

const AppTopBarActions: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const { edits, setShowPicker, workdirPath, showTranscript, setShowTranscript, showCover, setShowCover, showCleanup, setShowCleanup, addBlurAtPlayhead } = s;
  return (
    <div className="ossclip-topbar-actions">
      <button
        className="ossclip-btn"
        data-testid="open-button"
        style={ghostButton}
        onClick={() => setShowPicker(true)}
        title={workdirPath ? `Open another project (currently ${workdirPath})` : "Open another project"}
      >
        Open
      </button>
      <button
        className="ossclip-btn"
        data-testid="undo-button"
        style={ghostButton}
        onClick={() => edits.undo()}
        disabled={!edits.canUndo}
        title="Undo (⌘Z)"
        aria-label="Undo"
      >
        <UndoIcon />
      </button>
      <button
        className="ossclip-btn"
        data-testid="redo-button"
        style={ghostButton}
        onClick={() => edits.redo()}
        disabled={!edits.canRedo}
        title="Redo (⌘⇧Z)"
        aria-label="Redo"
      >
        <RedoIcon />
      </button>
      <button
        className="ossclip-btn"
        type="button"
        data-testid="transcript-toggle"
        aria-pressed={showTranscript}
        style={{ ...ghostButton, ...(showTranscript ? { borderColor: "#5b8cff" } : {}) }}
        onClick={() => setShowTranscript((v) => !v)}
        title="Find and retype caption words across the whole transcript"
      >
        Transcript
      </button>
      <button
        className="ossclip-btn"
        data-testid="cover-button"
        style={{ ...ghostButton, ...(showCover ? { borderColor: "#5b8cff" } : {}) }}
        onClick={() => setShowCover(true)}
        title="Retype the cover headline or re-cut its frame in seconds without a full re-render"
      >
        Cover
      </button>
      <button
        className="ossclip-btn"
        data-testid="cleanup-button"
        style={{ ...ghostButton, ...(showCleanup ? { borderColor: "#5b8cff" } : {}) }}
        onClick={() => setShowCleanup(true)}
        title="Review what produce removed and keep whole categories; the preview plays your choices immediately"
      >
        Cleanup
      </button>
      <button
        className="ossclip-btn"
        data-testid="add-blur-top-button"
        style={ghostButton}
        onClick={addBlurAtPlayhead}
        disabled={!live}
        title="Add a manual blur / redaction box at the playhead"
      >
        + Blur
      </button>
      <AppYoutubeMenu s={s} />
    </div>
  );
};

export const AppTopBar: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const { edits, workdirPath, showShortcuts, setShowShortcuts } = s;
  return (
    <header className="ossclip-topbar" style={topBar}>
      <h1 style={wordmark}>ossclip</h1>
      {workdirPath ? (
        <span data-testid="workdir-label" style={workdirLabel} title={workdirPath}>
          {workdirPath.split("/").filter(Boolean).slice(-2).join("/")}
        </span>
      ) : null}
      <AppTopBarActions s={s} live={live} />
      <span
        role="status"
        aria-live="polite"
        style={{
          ...statusText,
          color: edits.dirty ? "var(--accent-brand)" : "var(--accent-success)",
        }}
        {...(edits.dirty ? { "data-testid": "dirty" } : {})}
      >
        {edits.dirty ? "● Unsaved changes" : "✓ Saved"}
      </span>
      <button
        type="button"
        className="ossclip-btn"
        data-testid="shortcuts-button"
        aria-label="Keyboard shortcuts"
        aria-expanded={showShortcuts}
        style={{ ...ghostButton, padding: "7px 10px" }}
        onClick={() => setShowShortcuts((v) => !v)}
        title="Keyboard shortcuts (?)"
      >
        ?
      </button>
    </header>
  );
};

const AppPanelModals: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const {
    edits, cleanupCutlist, showRenderModal, setShowRenderModal, defaultOutPath, setDefaultOutPath,
    playerRef, showShortcuts, setShowShortcuts, showThumbnail, setShowThumbnail, showYoutubeSeo,
    setShowYoutubeSeo, showCover, setShowCover, showPublish, setShowPublish, showCleanup,
    setShowCleanup, clock, onRender,
  } = s;
  return (
    <>
      {showShortcuts ? <ShortcutsModal onClose={() => setShowShortcuts(false)} /> : null}
      {showThumbnail ? <ThumbnailPanel onClose={() => setShowThumbnail(false)} /> : null}
      {showCleanup ? (
        <CleanupPanel cutlist={cleanupCutlist} edits={edits} onClose={() => setShowCleanup(false)} />
      ) : null}
      {showYoutubeSeo ? <YoutubePanel onClose={() => setShowYoutubeSeo(false)} /> : null}
      {showPublish ? <PublishPanel onClose={() => setShowPublish(false)} /> : null}
      {showCover ? (
        <CoverPanel
          onClose={() => setShowCover(false)}
          playheadSec={() => {
            const t = (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
            return { sec: clock.fromLive(t), snapped: !clock.hasOldClockPreimage(t) };
          }}
        />
      ) : null}
      {showRenderModal ? (
        <RenderModal
          defaultOutPath={defaultOutPath}
          onCancel={() => setShowRenderModal(false)}
          onOutPathChange={(p) => {
            if (p.trim()) setDefaultOutPath(p.trim());
          }}
          onConfirm={(customOut, replan) => {
            if (customOut) setDefaultOutPath(customOut);
            setShowRenderModal(false);
            void onRender(customOut, replan);
          }}
        />
      ) : null}
    </>
  );
};

const AppConfirmModals: React.FC<{ s: AppState }> = ({ s }) => {
  const { edits, setClockRefusedNotice, showPicker, setShowPicker, recentProjects, deletePlan, setDeletePlan, deleteWordsPlan, setDeleteWordsPlan, openProject, clock, liveTranscript, overlayTray, onOverlayStaged, closeOverlayTray, logoPopover, openLogoChip, setLogoPopover, openOverlayTray, closeLogoPopover } = s;
  return (
    <>
      {overlayTray !== null ? (
        <OverlayTray request={overlayTray} onStaged={onOverlayStaged} onClose={closeOverlayTray} />
      ) : null}
      {logoPopover !== null && openLogoChip !== null ? (
        <LogoSuggestionPopover
          key={openLogoChip.id}
          chip={openLogoChip}
          anchor={logoPopover}
          onPicked={(entry) => {
            edits.addOverlay(entry, openLogoChip.word, "user", openLogoChip.id);
            setLogoPopover(null);
          }}
          onSkip={() => {
            edits.skipSuggestion(openLogoChip.id);
            setLogoPopover(null);
          }}
          onPasteOwn={(name) => {
            setLogoPopover(null);
            openOverlayTray({ mode: "add", word: openLogoChip.word, name, fromSuggestion: openLogoChip.id });
          }}
          onClose={closeLogoPopover}
        />
      ) : null}
      {deletePlan ? (
        <DeleteSceneModal
          plan={deletePlan}
          onCancel={() => setDeletePlan(null)}
          onConfirm={(target) => {
            // Both arms are ordinary reducer commits, so ⌘Z takes either
            // back — the modal adds friction, not a second edit mechanism.
            if (target === "graphic") {
              edits.hideScene(deletePlan.sceneId);
            } else {
              // The plan's window came off a retimed cue — the LIVE clock —
              // but a `cuts[]` entry's `startSec`/`endSec` speak the LAST
              // RENDER's output seconds (the `OverrideDocSchema.cuts`
              // contract), so it converts here, at the write boundary,
              // exactly as the Inspector's own "Delete this chunk" does
              // (same helpers in the same order, so neither the verdict nor
              // the src anchor can drift between the two).
              // Identity when no veto is live — the values pass untouched.
              const range = cutRangeToOldClock(clock, deletePlan.startSec, deletePlan.endSec);
              if (clock.toSourceSec !== null) {
                // Dual-write (cut-review rework) — Inspector's button owns
                // the full argument: `src` is authoritative and live-applied,
                // the old-clock pair is the historical record (clamped when
                // the window has no old-clock extent, which is exactly the
                // delete-inside-revived-material case this unblocks).
                const toSource = clock.toSourceSec;
                const src = {
                  startSec: Math.round(toSource(deletePlan.startSec) * 1000) / 1000,
                  endSec: Math.round(toSource(deletePlan.endSec) * 1000) / 1000,
                };
                const record =
                  range.kind === "degenerate"
                    ? {
                        startSec: clock.fromLive(deletePlan.startSec),
                        endSec: clock.fromLive(deletePlan.endSec),
                      }
                    : { startSec: range.startSec, endSec: range.endSec };
                edits.cutChunk(record.startSec, record.endSec, src);
              } else if (range.kind === "degenerate") {
                setClockRefusedNotice(
                  "Can't cut this window: it isn't in the last render yet. Render once (or re-remove the pause) to cut it.",
                );
              } else {
                // The no-mapper fallback, pre-rework verbatim: a window that
                // merely shrinks at a revived edge proceeds and says so — the
                // console, the retime reports' own channel (this gesture has
                // no quieter one today).
                if (range.kind === "shrunk") console.warn(`ossclip cut preview: ${range.report}`);
                edits.cutChunk(range.startSec, range.endSec);
              }
            }
            setDeletePlan(null);
          }}
        />
      ) : null}
      {deleteWordsPlan ? (
        <DeleteWordsModal
          plan={deleteWordsPlan}
          onCancel={() => setDeleteWordsPlan(null)}
          onConfirm={(target) => {
            // Ordinary reducer commits both ways, so ⌘Z takes either back —
            // the DeleteSceneModal rule: friction, not a second edit
            // mechanism. `cutWords` is ONE commit for hide + cuts, so the
            // whole gesture — every Delete-all occurrence included — is one
            // undo step.
            if (target === "caption") edits.hideCaptionWords(deleteWordsPlan.words);
            else {
              // WHICH CLOCK the plan's windows speak decides both halves of
              // this write, and the answer is `liveTranscript` — the exact
              // value that chose the panel's streams a few hundred lines
              // below, shared so the two cannot disagree. Every window goes
              // through the SAME mapper: Delete all can mix windows on both
              // sides of a revived/cut edge, and a shared window is one
              // decision however many occurrences it covers.
              //
              // Rebuilt streams (phase 2): the words are on the PLAYER's
              // clock, so `toSourceSec` resolves the anchor and the
              // historical `cuts[].startSec/endSec` record has to be mapped
              // BACK with `fromLive` — clamping inside revived material,
              // which is fine: `src` is authoritative the moment it exists
              // (OverrideDocSchema.cuts), the pair is the record.
              //
              // Old-clock streams: `oldToSourceSec`, NOT `toSourceSec` — the
              // live clock would resolve a source instant exactly the revived
              // seconds off — and the record passes through UNCHANGED,
              // already being old-clock (which is why this writer never
              // needed `cutRangeToOldClock`).
              //
              // Null mapper (no spans, no live map) → today's bare,
              // marked-only write, either way.
              const toSource = liveTranscript ? clock.toSourceSec : clock.oldToSourceSec;
              const round = (sec: number): number => Math.round(sec * 1000) / 1000;
              const windows = deleteWordsPlan.windows.map((w) => {
                const src =
                  toSource === null
                    ? undefined
                    : {
                        startSec: round(toSource(w.startSec)),
                        endSec: round(toSource(w.endSec)),
                      };
                const record = liveTranscript
                  ? {
                      startSec: round(clock.fromLive(w.startSec)),
                      endSec: round(clock.fromLive(w.endSec)),
                    }
                  : { startSec: w.startSec, endSec: w.endSec };
                return { startSec: record.startSec, endSec: record.endSec, ...(src ? { src } : {}) };
              });
              edits.cutWords(deleteWordsPlan.words, windows);
            }
            setDeleteWordsPlan(null);
          }}
        />
      ) : null}
      {showPicker ? (
        <ProjectPicker
          recent={recentProjects}
          required={false}
          onOpen={openProject}
          onClose={() => setShowPicker(false)}
        />
      ) : null}
    </>
  );
};

export const AppRenderRunningRow: React.FC<{
  render: NonNullable<AppState["render"]>;
  renderLogsToggle: React.ReactNode;
}> = ({ render, renderLogsToggle }) => (
  <>
          {render.running ? (
            // Liveness that doesn't depend on new log lines arriving (R13):
            // the render's 10% steps can be minutes apart, and a panel that
            // only moves when they land reads as stuck. The spinner animates
            // regardless; elapsed ticks with the 1s poll; the bar appears
            // once the render phase starts printing percentages.
            <div data-testid="render-status" style={renderStatusRow}>
              <span style={spinner} aria-hidden />
              <span style={{ color: "var(--text-primary)" }}>
                rendering
                {render.startedAt != null
                  ? ` · ${formatElapsed(render.startedAt, Date.now())}`
                  : ""}
                {renderProgress(render.lines) !== null
                  ? ` · ${renderProgress(render.lines)}%`
                  : ""}
              </span>
              {renderProgress(render.lines) !== null ? (
                <div style={progressOuter}>
                  <div
                    data-testid="render-progress-bar"
                    style={{ ...progressInner, width: `${renderProgress(render.lines)}%` }}
                  />
                </div>
              ) : null}
              {/* The way out (R16 §60): kill the replayed child. The poll
                  sees the exit and the panel reports "cancelled", not a
                  dressed-up failure. */}
              <button
                className="ossclip-btn"
                data-testid="render-cancel"
                style={{ ...ghostButton, padding: "2px 8px" }}
                onClick={() => void fetch("/api/render/cancel", { method: "POST" })}
              >
                Cancel
              </button>
              {renderLogsToggle}
            </div>
          ) : null}
  </>
);

export const AppRenderSucceededRow: React.FC<{
  render: NonNullable<AppState["render"]>;
  setRender: AppState["setRender"];
  renderLogsToggle: React.ReactNode;
}> = ({ render, setRender, renderLogsToggle }) => (
  <>
          {render.succeeded ? (
            // The success row (2026-08-18): the run's log — provider, cost,
            // anything §137 dropped — stays readable until dismissed instead
            // of vanishing the instant the render lands. Elapsed only when
            // this page WATCHED the run end (`finishedAt`); a reload-resumed
            // success has no honest end stamp and shows none.
            <div data-testid="render-succeeded" style={renderStatusRow}>
              <span style={{ color: "var(--accent-success)" }}>
                ✓ done
                {render.startedAt != null && render.finishedAt !== undefined
                  ? ` · ${formatElapsed(render.startedAt, render.finishedAt)}`
                  : ""}
              </span>
              <button
                className="ossclip-btn"
                data-testid="render-open-folder"
                style={{ ...ghostButton, padding: "2px 8px" }}
                onClick={() => void fetch("/api/reveal-output", { method: "POST" }).catch(() => {})}
                title="Reveal the rendered file in your file manager"
              >
                Open folder
              </button>
              <button
            className="ossclip-btn"
                style={{ ...ghostButton, padding: "2px 8px" }}
                onClick={() => setRender(null)}
              >
                Dismiss
              </button>
              {renderLogsToggle}
            </div>
          ) : null}
  </>
);

export const AppRenderFailedRow: React.FC<{
  render: NonNullable<AppState["render"]>;
  setRender: AppState["setRender"];
  renderLogsToggle: React.ReactNode;
}> = ({ render, setRender, renderLogsToggle }) => (
  <>
          {render.failed !== undefined ? (
            <div
              style={{
                color: render.cancelled ? "#9A9AA3" : "#FF5C5C",
                marginBottom: 4,
              }}
              data-testid={render.cancelled ? "render-cancelled" : "render-failed"}
            >
              {render.cancelled ? "render cancelled" : `render failed (exit ${render.failed})`}
              <button
            className="ossclip-btn"
                style={{ ...ghostButton, marginLeft: 10, padding: "2px 8px" }}
                onClick={() => setRender(null)}
              >
                Dismiss
              </button>
              <span style={{ marginLeft: 6 }}>{renderLogsToggle}</span>
            </div>
          ) : null}
  </>
);


export const AppModals: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => (
  <>
    <AppPanelModals s={s} live={live} />
    <AppConfirmModals s={s} />
  </>
);


/** Curved-arrow undo/redo glyphs — inline SVG so they inherit the button's
 * disabled color like text would. */
const UndoIcon: React.FC = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);

const RedoIcon: React.FC = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </svg>
);

