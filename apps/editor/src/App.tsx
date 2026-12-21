import React from "react";
import { computeStageLayout } from "./stageLayout";
import { Timeline } from "./Timeline";
import { ProjectPicker } from "./ProjectPicker";
import { useAppController, type AppState, type LiveProduction } from "./useAppController";
import { AppModals, AppTopBar } from "./AppTopBarAndModals";
import { AppBanners } from "./AppBanners";
import { AppMainRow } from "./AppWorkspace";
import { shell, stateScreen } from "./appStyles";

function mapOutputSecToSource(
  spans: ReadonlyArray<{ outIn: number; outOut: number; srcIn: number }>,
  outSec: number,
): number {
  const hit = spans.find((sp) => outSec >= sp.outIn && outSec < sp.outOut);
  if (hit) return hit.srcIn + (outSec - hit.outIn);
  return spans.length > 0 ? spans[0]!.srcIn : outSec;
}

const AppErrorScreen: React.FC<{
  error: string;
  onRetry: () => void;
}> = ({ error, onRetry }) => (
  <div style={shell}>
    <main style={stateScreen}>
      <h1
        style={{
          margin: 0,
          fontSize: 16,
          color: "var(--accent-danger)",
          fontFamily: "var(--font-mono)",
        }}
      >
        Couldn&apos;t load the production: {error}
      </h1>
      <button
        type="button"
        className="clipyk-btn"
        style={{ marginTop: 16, alignSelf: "flex-start" }}
        onClick={onRetry}
      >
        Try again
      </button>
    </main>
  </div>
);

const AppLoadingScreen: React.FC<{
  showPicker: boolean;
  recentProjects: string[];
  openProject: (path: string) => Promise<string | null>;
}> = ({ showPicker, recentProjects, openProject }) => (
  <div style={shell}>
    {showPicker ? (
      <ProjectPicker recent={recentProjects} required onOpen={openProject} onClose={() => {}} />
    ) : (
      <main style={stateScreen} role="status" aria-live="polite">
        <span className="clipyk-spin" aria-hidden />
        <span style={{ color: "var(--text-muted)" }}>Loading production…</span>
      </main>
    )}
  </div>
);

function resolveOverlayTimelineProps(s: AppState) {
  if (s.overlayPlan.words === null) {
    return { overlayMarkers: null, onAddOverlayAt: undefined, onFindOverlayMatches: undefined };
  }
  return {
    overlayMarkers: s.overlayMarkers,
    onAddOverlayAt: s.addOverlayAt,
    onFindOverlayMatches: s.findOverlayMatches,
  };
}

const AppTimeline: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const spans = live.spans ?? [];
  const overlayProps = resolveOverlayTimelineProps(s);
  return (
    <Timeline
      cues={live.sceneCues}
      cuts={s.edits.doc.cuts}
      spans={spans}
      cleanup={s.cleanupCutlist}
      durationSec={live.outputDurationSec}
      fps={live.settings.fps}
      playerRef={s.playerRef}
      selection={s.selection}
      onSelect={s.selectScene}
      edits={s.edits}
      cueClock={s.cueClock}
      onRevived={s.retranscribeRange}
      videoSrc={live.videoFileName}
      toLive={s.clock.toLive}
      pinSourceSec={s.clock.toSourceSec}
      sfxMarkers={s.sfxPlan.sfx === null ? null : s.sfxMarkers}
      sfxWords={s.sfxWords}
      sfxSelected={s.sfxSelection}
      onSelectSfx={s.selectSfxAndSeek}
      overlayMarkers={overlayProps.overlayMarkers}
      overlayWords={s.overlayWords}
      overlaySelected={s.overlaySelection}
      onSelectOverlay={s.selectOverlayAndSeek}
      overlaySounds={s.overlaySoundsLive}
      onAddOverlayAt={overlayProps.onAddOverlayAt}
      onFindOverlayMatches={overlayProps.onFindOverlayMatches}
      suggestionChips={s.logoChips}
      onOpenSuggestion={s.openLogoSuggestion}
      redactions={s.mergedRedactions}
      resolvedRedactions={live.redactions ?? []}
      redactionSelected={s.redactionSelection}
      onSelectRedaction={s.selectRedaction}
      zoomRegions={s.edits.doc.zoomRegions ?? []}
      screenFocus={live.screenFocus ?? []}
      zoomRegionSelected={s.zoomRegionSelection}
      onSelectZoomRegion={(id) => {
        s.setZoomRegionSelection(id);
        if (id) s.selectRedaction(null);
      }}
      onAddZoom={s.addZoomAtPlayhead}
      onAutoZoom={s.runAutoZoom}
      toSourceSec={(outSec) => mapOutputSecToSource(spans, outSec)}
    />
  );
};

export const App: React.FC = () => {
  const s = useAppController();
  const {
    error,
    setError,
    loadProduction,
    live,
    showPicker,
    recentProjects,
    openProject,
    stageAvail,
    viewZoom,
  } = s;

  if (error) {
    return (
      <AppErrorScreen
        error={error}
        onRetry={() => {
          setError(null);
          void loadProduction().catch((err) =>
            setError(err instanceof Error ? err.message : String(err)),
          );
        }}
      />
    );
  }

  if (!live) {
    return (
      <AppLoadingScreen
        showPicker={showPicker}
        recentProjects={recentProjects}
        openProject={openProject}
      />
    );
  }

  const aspect = live.settings.width / live.settings.height;
  const { playerW, needsScroll: stageNeedsScroll } = computeStageLayout(
    stageAvail,
    aspect,
    viewZoom,
  );

  return (
    <div className="clipyk-shell" style={shell}>
      <a href="#editor-main" className="clipyk-skip-link">
        Skip to editor
      </a>
      <AppTopBar s={s} live={live} />
      <AppModals s={s} live={live} />
      <AppBanners s={s} />
      <AppMainRow s={s} live={live} playerW={playerW} stageNeedsScroll={stageNeedsScroll} />
      <AppTimeline s={s} live={live} />
    </div>
  );
};
