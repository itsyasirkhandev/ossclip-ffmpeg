import React, { useState } from "react";
import { Player } from "@remotion/player";
import type { AnyZodObject } from "remotion";
import { ProductionComposition, safeAreaFor } from "@ossclip/renderer/composition";
import { nearestSfxWord } from "./sfxLane";
import { Overlay } from "./Overlay";
import { FeedbackBarControls, FeedbackOverlay, useFeedbackNotes } from "./FeedbackOverlay";
import type { FeedbackTargetSource } from "./feedbackTarget";
import { ChunkPipelineBar } from "./ChunkPipelineBar";
import { OverlayImageBox } from "./OverlayImageBox";
import { Inspector } from "./Inspector";
import { TranscriptPanel } from "./TranscriptPanel";
import {
  STAGE_PAD,
  TRANSCRIPT_WIDTH_KEY,
  clampTranscriptWidth,
  identitySec,
  type PlayerProductionProps,
} from "./appTypes";
import type { AppState, LiveProduction } from "./useAppController";
import {
  divider,
  mainRow,
  rateChip,
  sidebar,
  stageArea,
  stageWrap,
  viewZoomBar,
  viewZoomButton,
  viewZoomHint,
  viewZoomLabel,
} from "./appStyles";

interface AppStageProps {
  s: AppState;
  live: LiveProduction;
  playerW: number;
  stageNeedsScroll: boolean;
}

function isOutsideStagePrimaryClick(e: React.MouseEvent<HTMLDivElement>): boolean {
  if (e.button !== 0 || e.altKey) return false;
  return !(e.target as HTMLElement).closest?.('[data-testid="stage"]');
}

function tryBeginStagePan(
  e: React.MouseEvent<HTMLDivElement>,
  stageAreaRef: AppState["stageAreaRef"],
  viewPanRef: AppState["viewPanRef"],
): void {
  if (!e.altKey && e.button !== 1) return;
  e.preventDefault();
  const el = stageAreaRef.current;
  if (el) {
    viewPanRef.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
  }
}

const StageRateChip: React.FC<{ rate: number; onCycle: () => void }> = ({ rate, onCycle }) => {
  const speedText = rate < 0 ? `reverse ${Math.abs(rate)}x` : `${rate}x`;
  const chipText = rate < 0 ? `◂◂ ${Math.abs(rate)}×` : `${rate}×`;
  return (
    <button
      type="button"
      className="ossclip-rate-chip"
      data-testid="rate-chip"
      aria-label={`Playback speed ${speedText}, click to speed up`}
      onClick={onCycle}
      title="Playback rate: click to speed up (J/K/L on the keyboard)"
      style={rateChip}
    >
      {chipText}
    </button>
  );
};

const StageViewZoomBar: React.FC<{
  viewZoom: number;
  applyViewZoom: (z: number) => void;
  extra?: React.ReactNode;
}> = ({ viewZoom, applyViewZoom, extra }) => (
  <div style={viewZoomBar}>
    <button
      type="button"
      data-testid="view-zoom-out"
      aria-label="Zoom preview out"
      className="ossclip-btn ossclip-btn-sm"
      style={viewZoomButton}
      onClick={() => applyViewZoom(Math.round((viewZoom - 0.25) * 100) / 100)}
      disabled={viewZoom <= 0.25}
      title="Zoom the preview out (below 100% shrinks under the fitted size)"
    >
      −
    </button>
    <span data-testid="view-zoom-level" style={viewZoomLabel}>
      {Math.round(viewZoom * 100)}%
    </span>
    <button
      type="button"
      data-testid="view-zoom-in"
      aria-label="Zoom preview in"
      className="ossclip-btn ossclip-btn-sm"
      style={viewZoomButton}
      onClick={() => applyViewZoom(Math.round((viewZoom + 0.25) * 100) / 100)}
      disabled={viewZoom >= 8}
      title="Zoom the preview in (viewing magnifier only; never edits the video)"
    >
      +
    </button>
    <button
      type="button"
      className="ossclip-btn ossclip-btn-sm"
      data-testid="view-zoom-fit"
      style={{ ...viewZoomButton, width: "auto", padding: "0 8px" }}
      onClick={() => applyViewZoom(1)}
      disabled={Math.abs(viewZoom - 1) < 1e-3}
      title="Fit the preview to the window"
    >
      Fit
    </button>
    <span style={viewZoomHint}>⌥-drag pans</span>
    {extra}
  </div>
);

const AppStageColumn: React.FC<AppStageProps> = ({ s, live, playerW, stageNeedsScroll }) => {
  const {
    stageAreaRefCb,
    stageAreaRef,
    viewPanRef,
    stageRef,
    playing,
    rate,
    playerRef,
    selection,
    selectScene,
    edits,
    onSave,
    selectedCue,
    onTransport,
    setVideoPreview,
    setGraphicPreview,
    setElementPreview,
    setShowShortcuts,
    setDeletePlan,
    clock,
    setClockRefusedNotice,
    selectedZoomRegion,
    selectedSfx,
    selectedOverlay,
    overlayMarkers,
    selectedRedaction,
    redactionSelection,
    selectRedaction,
    mergedRedactions,
    autoRedactionIds,
    setRedactionPreview,
    applyViewZoom,
    viewZoom,
    playerProps,
    onOverlayPress,
    overlayImageBoxRef,
    overlaySelection,
    setOverlayRectPreview,
    commitOverlayRect,
  } = s;
  const [flagMode, setFlagMode] = useState(false);
  const feedback = useFeedbackNotes(
    (updatedDoc) => {
      if (updatedDoc) edits.load(updatedDoc);
    },
    async () => {
      if (edits.dirty) await onSave();
    },
  );
  const targetSource: FeedbackTargetSource = {
    selection,
    selectedCue,
    selectedZoomRegion,
    sfxMarker: selectedSfx,
    overlayMarker: selectedOverlay,
    overlayCues: (playerProps ?? live).overlayCues ?? [],
    overlayMarkers,
    selectedRedaction,
    resolvedRedactions: live.redactions ?? [],
    sceneCues: live.sceneCues,
    zoomRegions: live.zoomRegions ?? edits.doc.zoomRegions ?? [],
    stageEl: stageRef.current,
    toLiveSec: clock.toLive,
  };
  return (
    <main id="editor-main" tabIndex={-1} style={stageWrap}>
      <div
        role="presentation"
        ref={stageAreaRefCb}
        style={{ ...stageArea, overflow: stageNeedsScroll ? "auto" : "hidden" }}
        onMouseDown={(e) => {
          if (isOutsideStagePrimaryClick(e)) selectScene(null);
          tryBeginStagePan(e, stageAreaRef, viewPanRef);
        }}
      >
        <div style={{ margin: "auto", padding: STAGE_PAD }}>
          <div
            ref={stageRef}
            data-testid="stage"
            data-playing={playing ? "true" : "false"}
            data-rate={rate}
            style={{ position: "relative", display: "block" }}
          >
            <Player<AnyZodObject, PlayerProductionProps>
              ref={playerRef}
              component={ProductionComposition}
              inputProps={playerProps ?? live}
              durationInFrames={Math.max(1, Math.round(live.outputDurationSec * live.settings.fps))}
              fps={live.settings.fps}
              compositionWidth={live.settings.width}
              compositionHeight={live.settings.height}
              style={{ width: playerW }}
              controls
              clickToPlay={false}
              playbackRate={rate}
            />
            <Overlay
              stageRef={stageRef}
              selection={selection}
              onSelect={selectScene}
              edits={edits}
              onSave={onSave}
              settings={live.settings}
              cues={live.sceneCues}
              playerRef={playerRef}
              cue={selectedCue}
              onTransport={onTransport}
              onVideoPreview={setVideoPreview}
              onGraphicPreview={setGraphicPreview}
              onElementPreview={setElementPreview}
              onToggleHelp={() => setShowShortcuts((v) => !v)}
              onRequestDelete={setDeletePlan}
              fromLive={clock.fromLive}
              hasOldClockPreimage={clock.hasOldClockPreimage}
              toSourceSec={clock.toSourceSec}
              onClockRefused={setClockRefusedNotice}
              redactionSelection={redactionSelection}
              onSelectRedaction={selectRedaction}
              activeRedactions={mergedRedactions}
              autoRedactionIds={autoRedactionIds}
              onRedactionPreview={setRedactionPreview}
              onOverlayPress={onOverlayPress}
              cueClock={s.cueClock}
            />
            <OverlayImageBox
              ref={overlayImageBoxRef}
              stageRef={stageRef}
              playerRef={playerRef}
              settings={live.settings}
              safeArea={safeAreaFor(live.settings)}
              selectedId={overlaySelection}
              onPreview={setOverlayRectPreview}
              onCommit={commitOverlayRect}
            />
            <FeedbackOverlay
              stageRef={stageRef}
              playerRef={playerRef}
              fps={live.settings.fps}
              active={flagMode}
              onExitMode={() => setFlagMode(false)}
              comments={feedback.comments}
              onCommentCreated={feedback.addComment}
              targetSource={targetSource}
            />
            <StageRateChip rate={rate} onCycle={() => onTransport("L")} />
          </div>
        </div>
      </div>
      <StageViewZoomBar
        viewZoom={viewZoom}
        applyViewZoom={applyViewZoom}
        extra={
          <FeedbackBarControls
            active={flagMode}
            onToggle={() => setFlagMode((v) => !v)}
            comments={feedback.comments}
            loading={feedback.loading}
            error={feedback.error}
            applying={feedback.applying}
            applySummary={feedback.applySummary}
            applyOutcome={feedback.applyOutcome}
            onApplyWithAi={feedback.applyWithAi}
            onSeek={(sec) => playerRef.current?.seekTo(Math.round(sec * live.settings.fps))}
            onToggleResolve={feedback.toggleResolve}
            onDelete={feedback.removeComment}
          />
        }
      />
      <ChunkPipelineBar playerRef={playerRef} fps={live.settings.fps} />
    </main>
  );
};

function persistWidth(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Storage unavailable — width resets next session.
  }
}

function handlePaneArrowResize(
  e: React.KeyboardEvent<HTMLDivElement>,
  current: number,
  rightStep: number,
  clamp: (v: number) => number,
  setWidth: (v: number) => void,
  storageKey: string,
): void {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  const delta = e.key === "ArrowRight" ? rightStep : -rightStep;
  const next = clamp(current + delta);
  setWidth(next);
  persistWidth(storageKey, next);
}

const clampSidebarWidth = (w: number): number => Math.min(560, Math.max(220, w));

function startSidebarResize(
  e: React.PointerEvent<HTMLDivElement>,
  setSidebarW: (w: number) => void,
): void {
  e.preventDefault();
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  const onMove = (ev: PointerEvent): void => {
    setSidebarW(clampSidebarWidth(window.innerWidth - ev.clientX));
  };
  const onUp = (ev: PointerEvent): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    persistWidth("ossclip-sidebar-w", clampSidebarWidth(window.innerWidth - ev.clientX));
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function fallbackBaseCaptionLines(renderProps: AppState["renderProps"]) {
  if (!renderProps) return [];
  return renderProps.baseCaptionLines ?? renderProps.captionLines ?? [];
}

function resolveTranscriptPanelStreams(s: AppState) {
  if (s.liveTranscript) {
    return {
      baseLines: s.liveTranscript.baseLines,
      liveLines: s.liveTranscript.liveLines,
      timingLines: s.liveTranscript.timingLines,
      toPlayerSec: identitySec,
      fromPlayerSec: identitySec,
    };
  }
  return {
    baseLines: fallbackBaseCaptionLines(s.renderProps),
    liveLines: s.appliedCaptionRanges.lines,
    timingLines: s.appliedCaptionHides.lines,
    toPlayerSec: s.clock.toLive,
    fromPlayerSec: s.clock.fromLive,
  };
}

const AppTranscriptColumn: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const {
    playerRef,
    edits,
    setDeleteWordsPlan,
    transcriptWidth,
    setTranscriptWidth,
    workdirPath,
    dividerDragRef,
    overlayPlan,
    addOverlayAt,
    requestAddGraphic,
  } = s;
  const streams = resolveTranscriptPanelStreams(s);
  return (
    <>
      <TranscriptPanel
        baseLines={streams.baseLines}
        liveLines={streams.liveLines}
        timingLines={streams.timingLines}
        fps={live.settings.fps}
        playerRef={playerRef}
        edits={edits}
        onDeleteWords={setDeleteWordsPlan}
        width={transcriptWidth}
        workdir={workdirPath}
        toPlayerSec={streams.toPlayerSec}
        fromPlayerSec={streams.fromPlayerSec}
        onAddOverlayAt={overlayPlan.words === null ? undefined : addOverlayAt}
        onAddGraphic={requestAddGraphic}
      />
      <div
        data-testid="transcript-divider"
        className="ossclip-resize-handle"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Resize transcript pane"
        style={divider}
        title="Drag or use left/right arrow keys to resize the transcript pane"
        onMouseDown={(e) => {
          e.preventDefault();
          dividerDragRef.current = { startX: e.clientX, startW: transcriptWidth };
        }}
        onKeyDown={(e) =>
          handlePaneArrowResize(
            e,
            transcriptWidth,
            20,
            clampTranscriptWidth,
            setTranscriptWidth,
            TRANSCRIPT_WIDTH_KEY,
          )
        }
      />
    </>
  );
};

function makeAddOverlayAtPlayhead(s: AppState, fps: number): (() => boolean) | undefined {
  if (s.overlayPlan.words === null) return undefined;
  return () => {
    const t = (s.playerRef.current?.getCurrentFrame() ?? 0) / fps;
    const word = nearestSfxWord(s.overlayWords, t);
    if (word === null) return false;
    s.openOverlayTray({ mode: "add", word });
    return true;
  };
}

function isOverlayOutOfRoom(s: AppState): boolean {
  return s.selectedOverlay !== null && s.overlayNoRoom.has(s.selectedOverlay.id);
}

function resolveBaseCaptionTheme(renderProps: AppState["renderProps"]) {
  return renderProps?.baseCaptionTheme ?? renderProps?.captionTheme;
}

const AppSidebarColumn: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const {
    edits,
    setClockRefusedNotice,
    renderProps,
    runInfo,
    sfxPlan,
    sfxLibrary,
    lutMenu,
    redactionSelection,
    selection,
    sidebarW,
    setSidebarW,
    selectScene,
    selectRedaction,
    setVideoPreview,
    playerRef,
    clock,
    sfxWords,
    selectedSfx,
    selectedRedaction,
    selectedZoomRegion,
    setZoomRegionSelection,
    addBlurAtPlayhead,
    ghostCues,
    addedSkipped,
    openGraphicEditor,
    canEditGraphic,
    selectedCue,
    anchorText,
    mergedRedactions,
    autoRedactionIds,
    manualRedactionIds,
    hiddenAutoRedactions,
    selectedOverlay,
    openOverlayTray,
  } = s;
  const playheadSec = () => (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
  return (
    <aside
      aria-label="Inspector"
      className="ossclip-sidebar"
      style={{ "--sidebar-w": `${sidebarW}px` } as React.CSSProperties}
    >
      <div
        role="presentation"
        data-testid="sidebar"
        style={{ ...sidebar, width: "100%", flex: 1, position: "relative" }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) selectScene(null);
        }}
      >
        <div
          data-testid="sidebar-resize"
          className="ossclip-resize-handle"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize inspector pane"
          onKeyDown={(e) =>
            handlePaneArrowResize(
              e,
              sidebarW,
              -20,
              clampSidebarWidth,
              setSidebarW,
              "ossclip-sidebar-w",
            )
          }
          onPointerDown={(e) => startSidebarResize(e, setSidebarW)}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 6,
            cursor: "col-resize",
            zIndex: 4,
          }}
        />
        <Inspector
          selection={selection}
          cue={selectedCue}
          frame={{ width: live.settings.width, height: live.settings.height }}
          allSceneIds={live.sceneCues.map((c) => c.id)}
          sceneCues={live.sceneCues}
          allTakeRanges={s.allTakeRanges}
          cueClock={s.cueClock}
          edits={edits}
          onSelect={selectScene}
          resolvedTheme={live.theme}
          anchorText={anchorText}
          onVideoPreview={setVideoPreview}
          runInfo={runInfo}
          captionsHiddenByFlag={Boolean(renderProps && renderProps.captionsHiddenByFlag)}
          baseCaptionTheme={resolveBaseCaptionTheme(renderProps)}
          fromLive={clock.fromLive}
          hasOldClockPreimage={clock.hasOldClockPreimage}
          toSourceSec={clock.toSourceSec}
          onClockRefused={setClockRefusedNotice}
          sfxMarker={selectedSfx}
          overlayMarker={selectedOverlay}
          overlayNoRoom={isOverlayOutOfRoom(s)}
          onOpenOverlayTray={openOverlayTray}
          onAddOverlayAtPlayhead={makeAddOverlayAtPlayhead(s, live.settings.fps)}
          sfxLibrary={sfxLibrary}
          sfxEnabled={sfxPlan.sfx !== null}
          lutMenu={lutMenu}
          deletedScenes={ghostCues}
          addedSkipped={addedSkipped}
          onEditGraphic={openGraphicEditor}
          canEditGraphic={canEditGraphic}
          playheadSec={playheadSec}
          sfxWordAtPlayhead={() => nearestSfxWord(sfxWords, playheadSec())}
          redactions={mergedRedactions}
          resolvedRedactions={live.redactions ?? []}
          selectedRedaction={selectedRedaction}
          selectedZoomRegion={selectedZoomRegion}
          onCloseZoomRegion={() => setZoomRegionSelection(null)}
          redactionSelection={redactionSelection}
          onSelectRedaction={selectRedaction}
          autoRedactionIds={autoRedactionIds}
          manualRedactionIds={manualRedactionIds}
          hiddenAutoRedactions={hiddenAutoRedactions}
          onAddBlur={addBlurAtPlayhead}
          onSeekSec={(sec) => playerRef.current?.seekTo(Math.round(sec * live.settings.fps))}
        />
      </div>
    </aside>
  );
};

export const AppMainRow: React.FC<{ s: AppState; live: LiveProduction; playerW: number; stageNeedsScroll: boolean }> = ({
  s,
  live,
  playerW,
  stageNeedsScroll,
}) => (
  <div className="ossclip-workspace" style={mainRow}>
    {s.showTranscript ? <AppTranscriptColumn s={s} live={live} /> : null}
    <AppStageColumn s={s} live={live} playerW={playerW} stageNeedsScroll={stageNeedsScroll} />
    <AppSidebarColumn s={s} live={live} />
  </div>
);
