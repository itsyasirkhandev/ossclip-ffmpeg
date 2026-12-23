import React, { useRef } from "react";
import { YoutubeMenuPopover } from "./YoutubeMenuPopover";
import { cutRangeToOldClock, sceneKeyRoot } from "@clipyk/core/browser";
import { ShortcutsModal } from "./ShortcutsModal";
import { DeleteSceneModal } from "./DeleteSceneModal";
import { DeleteWordsModal } from "./DeleteWordsModal";
import { ProjectPicker } from "./ProjectPicker";
import { RenderModal } from "./RenderModal";
import { ThumbnailPanel } from "./ThumbnailPanel";
import { CleanupPanel } from "./CleanupPanel";
import { LibraryManagerModal } from "./LibraryManagerModal";
import { YoutubePanel } from "./YoutubePanel";
import { CoverPanel } from "./CoverPanel";
import { PublishPanel } from "./PublishPanel";
import { OverlayTray } from "./OverlayTray";
import { LogoSuggestionPopover } from "./LogoSuggestionPopover";
import { AppGraphicEditorHost } from "./AppGraphicEditorHost";
import { graphicDeleteFor } from "./deleteScene";
import type { AppState, LiveProduction } from "./useAppController";
import {
  ghostButton,
  primaryButton,
  statusText,
  topBar,
  wordmark,
  workdirLabel,
} from "./appStyles";
export {
  AppRenderFailedRow,
  AppRenderRunningRow,
  AppRenderSucceededRow,
} from "./AppRenderStatusRows";

function activeBorderStyle(active: boolean): React.CSSProperties {
  return active
    ? {
        ...ghostButton,
        borderColor: "var(--accent-select)",
        background: "rgba(91, 140, 255, 0.14)",
        color: "#eef3ff",
      }
    : ghostButton;
}

function isYoutubeMenuHighlighted(s: AppState): boolean {
  return s.showYoutubeMenu || s.showThumbnail || s.showYoutubeSeo;
}

const AppYoutubeDropdown: React.FC<{ s: AppState }> = ({ s }) => {
  const { showYoutubeMenu, setShowYoutubeMenu, setShowThumbnail, setShowYoutubeSeo } = s;
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        ref={buttonRef}
        className="clipyk-btn"
        data-testid="youtube-menu"
        style={activeBorderStyle(isYoutubeMenuHighlighted(s))}
        onClick={() => setShowYoutubeMenu((v) => !v)}
        title="AI thumbnail and SEO metadata for the YouTube upload"
        aria-haspopup="menu"
        aria-expanded={showYoutubeMenu}
      >
        YouTube <span aria-hidden="true">▾</span>
      </button>
      {showYoutubeMenu ? (
        <YoutubeMenuPopover
          anchorRef={buttonRef}
          onClose={() => setShowYoutubeMenu(false)}
          onThumbnail={() => {
            setShowYoutubeMenu(false);
            setShowThumbnail(true);
          }}
          onSeo={() => {
            setShowYoutubeMenu(false);
            setShowYoutubeSeo(true);
          }}
        />
      ) : null}
    </div>
  );
};

function renderButtonTitle(canRender: boolean): string {
  return canRender
    ? "Saves if needed, then replays the last completed produce command. Pipeline flags come from that run, with your saved edits applied on top."
    : "Run clipyk produce once in a terminal to enable rendering from the editor.";
}

const AppRenderSplitButton: React.FC<{ s: AppState }> = ({ s }) => {
  const { canRender, render, onRender, defaultOutPath, setShowRenderModal } = s;
  const running = Boolean(render && render.running);
  const disabled = !canRender || running;
  return (
    <div style={{ display: "inline-flex", alignItems: "center" }}>
      <button
        type="button"
        className="clipyk-btn"
        data-testid="render-button"
        style={{
          ...ghostButton,
          borderTopRightRadius: 0,
          borderBottomRightRadius: 0,
          borderRight: "none",
        }}
        onClick={() => void onRender(defaultOutPath)}
        disabled={disabled}
        title={renderButtonTitle(canRender)}
      >
        {running ? "Rendering…" : "Render now"}
      </button>
      <button
        type="button"
        className="clipyk-btn"
        data-testid="render-destination-button"
        aria-label="Choose export file destination"
        style={{
          ...ghostButton,
          borderTopLeftRadius: 0,
          borderBottomLeftRadius: 0,
          padding: "7px 8px",
        }}
        onClick={() => setShowRenderModal(true)}
        disabled={disabled}
        title="Choose export file destination (Browse…)"
      >
        <span aria-hidden="true">▾</span>
      </button>
    </div>
  );
};

function saveButtonTitle(running: boolean): string | undefined {
  return running ? "Can't save while a render is running" : undefined;
}

function saveButtonAppearance(dirty: boolean): { className: string; style: React.CSSProperties } {
  if (dirty) {
    return {
      className: "clipyk-btn clipyk-btn-primary",
      style: { ...ghostButton, ...primaryButton },
    };
  }
  return { className: "clipyk-btn", style: ghostButton };
}

const SaveToolbarButton: React.FC<{
  dirty: boolean;
  running: boolean;
  onSave: () => void;
}> = ({ dirty, running, onSave }) => {
  const { className, style } = saveButtonAppearance(dirty);
  return (
    <button
      type="button"
      className={className}
      style={style}
      onClick={onSave}
      disabled={!dirty || running}
      title={saveButtonTitle(running)}
    >
      Save
    </button>
  );
};

const AppYoutubeMenu: React.FC<{ s: AppState }> = ({ s }) => {
  const { showPublish, setShowPublish, edits, onSave, render } = s;
  const running = Boolean(render && render.running);
  return (
    <>
      <AppYoutubeDropdown s={s} />
      <button
        type="button"
        className="clipyk-btn"
        data-testid="publish-button"
        style={activeBorderStyle(showPublish)}
        onClick={() => setShowPublish(true)}
        title="Push the finished render to your social accounts via your Postiz instance"
      >
        Publish
      </button>
      <SaveToolbarButton dirty={edits.dirty} running={running} onSave={onSave} />
      <AppRenderSplitButton s={s} />
    </>
  );
};

const AppTopBarActions: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const {
    edits,
    setShowPicker,
    workdirPath,
    showTranscript,
    setShowTranscript,
    showCover,
    setShowCover,
    showCleanup,
    setShowCleanup,
    showLibrary,
    setShowLibrary,
    addBlurAtPlayhead,
  } = s;
  const openTitle = workdirPath
    ? `Open another project (currently ${workdirPath})`
    : "Open another project";
  return (
    <div className="clipyk-topbar-actions">
      <button
        type="button"
        className="clipyk-btn"
        data-testid="open-button"
        style={ghostButton}
        onClick={() => setShowPicker(true)}
        title={openTitle}
      >
        Open
      </button>
      <button
        type="button"
        className="clipyk-btn"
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
        type="button"
        className="clipyk-btn"
        data-testid="redo-button"
        style={ghostButton}
        onClick={() => edits.redo()}
        disabled={!edits.canRedo}
        title="Redo (⌘⇧Z)"
        aria-label="Redo"
      >
        <RedoIcon />
      </button>
      <span className="clipyk-topbar-divider" aria-hidden="true" />
      <button
        className="clipyk-btn"
        type="button"
        data-testid="transcript-toggle"
        aria-pressed={showTranscript}
        style={activeBorderStyle(showTranscript)}
        onClick={() => setShowTranscript((v) => !v)}
        title="Find and retype caption words across the whole transcript"
      >
        Transcript
      </button>
      <button
        type="button"
        className="clipyk-btn"
        data-testid="cover-button"
        style={activeBorderStyle(showCover)}
        onClick={() => setShowCover(true)}
        title="Retype the cover headline or re-cut its frame in seconds without a full re-render"
      >
        Cover
      </button>
      <button
        type="button"
        className="clipyk-btn"
        data-testid="cleanup-button"
        style={activeBorderStyle(showCleanup)}
        onClick={() => setShowCleanup(true)}
        title="Review what produce removed and keep whole categories; the preview plays your choices immediately"
      >
        Cleanup
      </button>
      <button
        type="button"
        className="clipyk-btn"
        data-testid="library-button"
        style={activeBorderStyle(showLibrary)}
        onClick={() => setShowLibrary(true)}
        title="Add, edit, or remove logos, images, and GIFs in your library"
      >
        Library
      </button>
      <button
        type="button"
        className="clipyk-btn"
        data-testid="add-blur-top-button"
        style={ghostButton}
        onClick={addBlurAtPlayhead}
        disabled={!live}
        title="Add a manual blur / redaction box at the playhead"
      >
        + Blur
      </button>
      <span className="clipyk-topbar-divider" aria-hidden="true" />
      <AppYoutubeMenu s={s} />
    </div>
  );
};

const DirtyStatusLabel: React.FC<{ dirty: boolean }> = ({ dirty }) => (
  <span
    role="status"
    aria-live="polite"
    style={{
      ...statusText,
      color: dirty ? "var(--accent-brand)" : "var(--accent-success)",
    }}
    {...(dirty ? { "data-testid": "dirty" } : {})}
  >
    {dirty ? (
      <>
        <span aria-hidden="true">●</span> Unsaved changes
      </>
    ) : (
      <>
        <span aria-hidden="true">✓</span> Saved
      </>
    )}
  </span>
);

export const AppTopBar: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const { edits, workdirPath, showShortcuts, setShowShortcuts } = s;
  return (
    <header className="clipyk-topbar" style={topBar}>
      <h1 style={{ ...wordmark, display: "inline-flex", alignItems: "center", gap: 6 }}>
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 64 64"
          fill="none"
          style={{ display: "block", flexShrink: 0 }}
        >
          <rect
            x="2"
            y="2"
            width="60"
            height="60"
            rx="14"
            fill="#111116"
            stroke="#2A2A33"
            strokeWidth="3"
          />
          <path
            d="M40 16H22C17.5817 16 14 19.5817 14 24V40C14 44.4183 17.5817 48 22 48H40"
            stroke="#FFE14D"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path d="M31 24.5L47 32L31 39.5V24.5Z" fill="#EDEDF2" />
          <circle cx="48" cy="46" r="3.5" fill="#FFE14D" />
        </svg>
        clipyk
      </h1>
      {workdirPath ? (
        <span data-testid="workdir-label" style={workdirLabel} title={workdirPath}>
          {workdirPath.split("/").filter(Boolean).slice(-2).join("/")}
        </span>
      ) : null}
      <AppTopBarActions s={s} live={live} />
      <DirtyStatusLabel dirty={edits.dirty} />
      <button
        type="button"
        className="clipyk-btn"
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

const AppInfoPanelModals: React.FC<{ s: AppState }> = ({ s }) => (
  <>
    {s.showShortcuts ? <ShortcutsModal onClose={() => s.setShowShortcuts(false)} /> : null}
    {s.showThumbnail ? <ThumbnailPanel onClose={() => s.setShowThumbnail(false)} /> : null}
    {s.showCleanup ? (
      <CleanupPanel
        cutlist={s.cleanupCutlist}
        edits={s.edits}
        onClose={() => s.setShowCleanup(false)}
      />
    ) : null}
    {s.showLibrary ? (
      <LibraryManagerModal
        onClose={() => s.setShowLibrary(false)}
        onItemUpdated={(id) => s.edits.clearRemovedOverlayEntry(id)}
      />
    ) : null}
  </>
);

const AppPublishPanelModals: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => (
  <>
    {s.showYoutubeSeo ? <YoutubePanel onClose={() => s.setShowYoutubeSeo(false)} /> : null}
    {s.showPublish ? <PublishPanel onClose={() => s.setShowPublish(false)} /> : null}
    {s.showCover ? (
      <CoverPanel
        onClose={() => s.setShowCover(false)}
        playheadSec={() => {
          const t = (s.playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
          return { sec: s.clock.fromLive(t), snapped: !s.clock.hasOldClockPreimage(t) };
        }}
      />
    ) : null}
  </>
);

const AppRenderModalHost: React.FC<{ s: AppState }> = ({ s }) => {
  if (!s.showRenderModal) return null;
  return (
    <RenderModal
      defaultOutPath={s.defaultOutPath}
      onCancel={() => s.setShowRenderModal(false)}
      onOutPathChange={(p) => {
        if (p.trim()) s.setDefaultOutPath(p.trim());
      }}
      onConfirm={(customOut, replan) => {
        if (customOut) s.setDefaultOutPath(customOut);
        s.setShowRenderModal(false);
        void s.onRender(customOut, replan);
      }}
    />
  );
};

const roundMs = (sec: number): number => Math.round(sec * 1000) / 1000;

function cutSceneWithSourceAnchor(
  s: AppState,
  plan: NonNullable<AppState["deletePlan"]>,
  range: ReturnType<typeof cutRangeToOldClock>,
  toSource: (sec: number) => number,
): void {
  const src = {
    startSec: roundMs(toSource(plan.startSec)),
    endSec: roundMs(toSource(plan.endSec)),
  };
  const record =
    range.kind === "degenerate"
      ? { startSec: s.clock.fromLive(plan.startSec), endSec: s.clock.fromLive(plan.endSec) }
      : { startSec: range.startSec, endSec: range.endSec };
  s.edits.cutChunk(record.startSec, record.endSec, src);
}

function cutSceneWithoutSourceAnchor(
  s: AppState,
  range: ReturnType<typeof cutRangeToOldClock>,
): void {
  if (range.kind === "degenerate") {
    s.setClockRefusedNotice(
      "Can't cut this window: it isn't in the last render yet. Render once (or re-remove the pause) to cut it.",
    );
    return;
  }
  if (range.kind === "shrunk") console.warn(`clipyk cut preview: ${range.report}`);
  s.edits.cutChunk(range.startSec, range.endSec);
}

function deleteGraphicTarget(s: AppState, sceneId: string): void {
  const del = graphicDeleteFor(sceneId);
  if (del.kind !== "removeAdded") {
    s.edits.hideScene(del.sceneId);
    return;
  }
  s.edits.removeAddedScene(del.id);
  if (s.selection !== null && sceneKeyRoot(s.selection.sceneId) === del.id) {
    s.selectScene(null);
  }
}

function confirmDeleteScene(
  s: AppState,
  plan: NonNullable<AppState["deletePlan"]>,
  target: "graphic" | "take",
): void {
  if (target === "graphic") {
    deleteGraphicTarget(s, plan.sceneId);
  } else {
    const range = cutRangeToOldClock(s.clock, plan.startSec, plan.endSec);
    if (s.clock.toSourceSec !== null) {
      cutSceneWithSourceAnchor(s, plan, range, s.clock.toSourceSec);
    } else {
      cutSceneWithoutSourceAnchor(s, range);
    }
  }
  s.setDeletePlan(null);
}

function buildCutWordWindow(
  w: { startSec: number; endSec: number },
  liveTranscript: boolean,
  clock: AppState["clock"],
  toSource: ((sec: number) => number) | null,
) {
  const record = liveTranscript
    ? { startSec: roundMs(clock.fromLive(w.startSec)), endSec: roundMs(clock.fromLive(w.endSec)) }
    : { startSec: w.startSec, endSec: w.endSec };
  if (toSource === null) return record;
  return {
    ...record,
    src: { startSec: roundMs(toSource(w.startSec)), endSec: roundMs(toSource(w.endSec)) },
  };
}

function confirmDeleteWords(
  s: AppState,
  plan: NonNullable<AppState["deleteWordsPlan"]>,
  target: "caption" | "caption-video",
): void {
  if (target === "caption") {
    s.edits.hideCaptionWords(plan.words);
  } else {
    const isLive = Boolean(s.liveTranscript);
    const toSource = isLive ? s.clock.toSourceSec : s.clock.oldToSourceSec;
    const windows = plan.windows.map((w) => buildCutWordWindow(w, isLive, s.clock, toSource));
    s.edits.cutWords(plan.words, windows);
  }
  s.setDeleteWordsPlan(null);
}

const AppOverlayModals: React.FC<{ s: AppState }> = ({ s }) => (
  <>
    {s.overlayTray !== null ? (
      <OverlayTray
        request={s.overlayTray}
        onStaged={s.onOverlayStaged}
        onClose={s.closeOverlayTray}
      />
    ) : null}
    {s.logoPopover !== null && s.openLogoChip !== null ? (
      <LogoSuggestionPopover
        key={s.openLogoChip.id}
        chip={s.openLogoChip}
        anchor={s.logoPopover}
        onPicked={(entry) => {
          s.edits.addOverlay(entry, s.openLogoChip!.word, "user", s.openLogoChip!.id);
          s.setLogoPopover(null);
        }}
        onSkip={() => {
          s.edits.skipSuggestion(s.openLogoChip!.id);
          s.setLogoPopover(null);
        }}
        onPasteOwn={(name) => {
          s.setLogoPopover(null);
          s.openOverlayTray({
            mode: "add",
            word: s.openLogoChip!.word,
            name,
            fromSuggestion: s.openLogoChip!.id,
          });
        }}
        onClose={s.closeLogoPopover}
      />
    ) : null}
  </>
);

const AppConfirmModals: React.FC<{ s: AppState }> = ({ s }) => (
  <>
    {s.deletePlan ? (
      <DeleteSceneModal
        plan={s.deletePlan}
        onCancel={() => s.setDeletePlan(null)}
        onConfirm={(target) => confirmDeleteScene(s, s.deletePlan!, target)}
      />
    ) : null}
    {s.deleteWordsPlan ? (
      <DeleteWordsModal
        plan={s.deleteWordsPlan}
        onCancel={() => s.setDeleteWordsPlan(null)}
        onConfirm={(target) => confirmDeleteWords(s, s.deleteWordsPlan!, target)}
      />
    ) : null}
    {s.showPicker ? (
      <ProjectPicker
        recent={s.recentProjects}
        required={false}
        onOpen={s.openProject}
        onClose={() => s.setShowPicker(false)}
      />
    ) : null}
  </>
);

export const AppModals: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => (
  <>
    <AppInfoPanelModals s={s} />
    <AppPublishPanelModals s={s} live={live} />
    <AppRenderModalHost s={s} />
    <AppOverlayModals s={s} />
    <AppGraphicEditorHost s={s} live={live} />
    <AppConfirmModals s={s} />
  </>
);

const UndoIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    vectorEffect="non-scaling-stroke"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ display: "block" }}
  >
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);

const RedoIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    vectorEffect="non-scaling-stroke"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ display: "block" }}
  >
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </svg>
);
