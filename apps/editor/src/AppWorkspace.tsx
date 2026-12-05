import React from "react";
import { Player } from "@remotion/player";
import type { AnyZodObject } from "remotion";
import { ProductionComposition, safeAreaFor } from "@ossclip/renderer/composition";
import { nearestSfxWord } from "./sfxLane";
import { Overlay } from "./Overlay";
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

const AppStageColumn: React.FC<AppStageProps> = ({ s, live, playerW, stageNeedsScroll }) => {
  const { stageAreaRefCb, stageAreaRef, viewPanRef, stageRef, playing, rate, playerRef, selection, selectScene, edits, onSave, selectedCue, onTransport, setVideoPreview, setGraphicPreview, setShowShortcuts, setDeletePlan, clock, setClockRefusedNotice, redactionSelection, selectRedaction, mergedRedactions, autoRedactionIds, setRedactionPreview, applyViewZoom, viewZoom, playerProps, onOverlayPress, overlayImageBoxRef, overlaySelection, setOverlayRectPreview, commitOverlayRect } = s;
  return (
        <main id="editor-main" tabIndex={-1} style={stageWrap}>
          <div
            role="presentation"
            ref={stageAreaRefCb}
            style={{ ...stageArea, overflow: stageNeedsScroll ? "auto" : "hidden" }}
            onMouseDown={(e) => {
              // Click-away deselects (field report 2026-08-31): a press on
              // the empty dark area AROUND the player clears the selection —
              // presses inside the stage keep their existing meanings
              // (element select, pan), so this only fires when the target is
              // outside the stage subtree. Same gesture as every canvas app.
              if (
                e.button === 0 &&
                !e.altKey &&
                !(e.target as HTMLElement).closest?.('[data-testid="stage"]')
              ) {
                selectScene(null);
              }
              // View pan (§55b): Alt-drag or middle-drag moves the camera.
              // preventDefault kills the browser's middle-click autoscroll;
              // the Overlay ignores these presses, so no edit can start.
              if (e.altKey || e.button === 1) {
                e.preventDefault();
                const el = stageAreaRef.current;
                if (el) {
                  viewPanRef.current = {
                    x: e.clientX,
                    y: e.clientY,
                    sl: el.scrollLeft,
                    st: el.scrollTop,
                  };
                }
              }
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
              // The frame is a canvas, not a play button (PLAN Task 1).
              // Remotion defaults clickToPlay to `controls`, which is right
              // for a viewer and wrong for an editor: playback is explicit —
              // the transport bar, SPACE, or J/K/L.
              clickToPlay={false}
              // Signed rate; negative genuinely plays backwards on this
              // Remotion version (measured — see transport.ts).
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
              onToggleHelp={() => setShowShortcuts((v) => !v)}
              onRequestDelete={setDeletePlan}
              // ⌘B's write boundary (step 4 follow-up): the playhead is on
              // the live clock, `splits[].at` on the old — the Overlay prop
              // docs own the argument; identity when no veto is live.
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
            {/* The rate, visible and mouse-reachable (PLAN Task 2.4): a rate
                only reachable by keyboard is a rate users lose track of.
                Clicking cycles the forward ladder; J/K/L drive it too. */}
            <button
              type="button"
              data-testid="rate-chip"
              aria-label={`Playback speed ${rate < 0 ? `reverse ${Math.abs(rate)}x` : `${rate}x`}, click to speed up`}
              onClick={() => onTransport("L")}
              title="Playback rate: click to speed up (J/K/L on the keyboard)"
              style={rateChip}
            >
              {rate < 0 ? `◂◂ ${Math.abs(rate)}×` : `${rate}×`}
            </button>
          </div>
            </div>
          </div>
          {/* View zoom (§55b) — pinned to the stage AREA, not the scrolled
              content, so it stays reachable while magnified. */}
          <div style={viewZoomBar}>
            <button
              type="button"
              data-testid="view-zoom-out"
              aria-label="Zoom preview out"
              className="ossclip-btn ossclip-btn-sm" style={viewZoomButton}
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
              className="ossclip-btn ossclip-btn-sm" style={viewZoomButton}
              onClick={() => applyViewZoom(Math.round((viewZoom + 0.25) * 100) / 100)}
              disabled={viewZoom >= 8}
              title="Zoom the preview in (viewing magnifier only; never edits the video)"
            >
              +
            </button>
            <button
              data-testid="view-zoom-fit"
              style={{ ...viewZoomButton, width: "auto", padding: "0 8px" }}
              onClick={() => applyViewZoom(1)}
              disabled={Math.abs(viewZoom - 1) < 1e-3}
              title="Fit the preview to the window"
            >
              fit
            </button>
            <span style={viewZoomHint}>⌥-drag pans</span>
          </div>
        </main>
  );
};

function startSidebarResize(
  e: React.PointerEvent<HTMLDivElement>,
  setSidebarW: (w: number) => void,
): void {
  e.preventDefault();
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  const onMove = (ev: PointerEvent): void => {
    setSidebarW(Math.min(560, Math.max(220, window.innerWidth - ev.clientX)));
  };
  const onUp = (ev: PointerEvent): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    try {
      const w = Math.min(560, Math.max(220, window.innerWidth - ev.clientX));
      localStorage.setItem("ossclip-sidebar-w", String(w));
    } catch {
      // Storage unavailable (private window, blocked) — width just resets next session.
    }
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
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
    baseLines: s.renderProps?.baseCaptionLines ?? s.renderProps?.captionLines ?? [],
    liveLines: s.appliedCaptionRanges.lines,
    timingLines: s.appliedCaptionHides.lines,
    toPlayerSec: s.clock.toLive,
    fromPlayerSec: s.clock.fromLive,
  };
}

const AppTranscriptColumn: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const { playerRef, edits, setDeleteWordsPlan, transcriptWidth, setTranscriptWidth, workdirPath, dividerDragRef, overlayPlan, addOverlayAt } = s;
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
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            const next = clampTranscriptWidth(
              transcriptWidth + (e.key === "ArrowRight" ? 20 : -20),
            );
            setTranscriptWidth(next);
            try {
              localStorage.setItem(TRANSCRIPT_WIDTH_KEY, String(next));
            } catch {
              // Storage unavailable; width resets next session.
            }
          }
        }}
      />
    </>
  );
};

const AppSidebarColumn: React.FC<{ s: AppState; live: LiveProduction }> = ({ s, live }) => {
  const {
    edits, setClockRefusedNotice, renderProps, runInfo, sfxPlan, sfxLibrary, lutMenu,
    redactionSelection, setRedactionPreview, selection, sidebarW, setSidebarW, selectScene,
    selectRedaction, setVideoPreview, render, playerRef, clock, sfxWords, selectedSfx, selectedRedaction,
    addBlurAtPlayhead, ghostCues, selectedCue, anchorText, mergedRedactions, autoRedactionIds, manualRedactionIds,
    hiddenAutoRedactions,
    overlayPlan,
    overlayWords,
    selectedOverlay,
    overlayNoRoom,
    openOverlayTray,
  } = s;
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
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                const next = Math.min(560, Math.max(220, sidebarW + (e.key === "ArrowLeft" ? 20 : -20)));
                setSidebarW(next);
                try {
                  localStorage.setItem("ossclip-sidebar-w", String(next));
                } catch {
                  // Storage unavailable; width resets next session.
                }
              }
            }}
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
            edits={edits}
            onSelect={selectScene}
            resolvedTheme={live.theme}
            anchorText={anchorText}
            onVideoPreview={setVideoPreview}
            runInfo={runInfo}
            captionsHiddenByFlag={renderProps?.captionsHiddenByFlag === true}
            // "Delete this chunk"'s write boundary (step 4 follow-up): the
            // cue window is on the live clock, the entry's own seconds on the
            // old one, and `src` (cut-review rework) on SOURCE time — the
            // Inspector prop docs own the argument; identity/null when no
            // veto is live and the render-props carry no usable spans.
            fromLive={clock.fromLive}
            hasOldClockPreimage={clock.hasOldClockPreimage}
            toSourceSec={clock.toSourceSec}
            onClockRefused={setClockRefusedNotice}
            // The SFX panel (Phase 4). `sfxEnabled` is the lane's own
            // visibility signal — a production with no plan gets no palette,
            // because produce would drop what it added (the prop's doc).
            sfxMarker={selectedSfx}
            overlayMarker={selectedOverlay}
            overlayNoRoom={selectedOverlay !== null && overlayNoRoom.has(selectedOverlay.id)}
            onOpenOverlayTray={openOverlayTray}
            onAddOverlayAtPlayhead={
              overlayPlan.words === null
                ? undefined
                : () => {
                    const t = (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
                    const word = nearestSfxWord(overlayWords, t);
                    if (word === null) return false;
                    openOverlayTray({ mode: "add", word });
                    return true;
                  }
            }
            sfxLibrary={sfxLibrary}
            sfxEnabled={sfxPlan.sfx !== null}
            lutMenu={lutMenu}
            // Deleted scenes at their live windows: the plain take covering
            // one offers its Restore (field report 2026-08-31 — the ghost
            // block is gone from the timeline, the take IS the selection).
            deletedScenes={ghostCues}
            playheadSec={() => (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps}
            sfxWordAtPlayhead={() => {
              // Read at the CLICK, off the player (the CoverPanel's
              // `playheadSec` idiom), and resolved through the same anchors
              // the lane draws — so "at the playhead" means the word the
              // marker would actually appear over.
              const t = (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
              return nearestSfxWord(sfxWords, t);
            }}
            redactions={mergedRedactions}
            resolvedRedactions={live.redactions ?? []}
            selectedRedaction={selectedRedaction}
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

export const AppMainRow: React.FC<{ s: AppState; live: LiveProduction; playerW: number; stageNeedsScroll: boolean }> = ({ s, live, playerW, stageNeedsScroll }) => (
  <div className="ossclip-workspace" style={mainRow}>
    {s.showTranscript ? <AppTranscriptColumn s={s} live={live} /> : null}
    <AppStageColumn s={s} live={live} playerW={playerW} stageNeedsScroll={stageNeedsScroll} />
    <AppSidebarColumn s={s} live={live} />
  </div>
);

