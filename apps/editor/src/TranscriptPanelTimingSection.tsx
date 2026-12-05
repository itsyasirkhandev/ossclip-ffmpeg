import React, { useState } from "react";
import type { TranscriptCore } from "./transcriptPanelCore";
import { formatTimingSpanLabel, timingOverlayTitles } from "./transcriptPanelHelpers";
import {
  floatingMenu,
  TIMING_HANDLE_W,
  timingBand,
  timingGrip,
  timingHandle,
  timingPlayheadLine,
  menuLabel,
  toolbarButton,
  toolbarButtonOn,
} from "./transcriptPanelStyles";
import type { TranscriptTiming } from "./transcriptPanelTiming";
import { TIMING_CANVAS_H, TIMING_CANVAS_W } from "./transcriptPanelUtils";

const TimingHandle: React.FC<{
  /** The grip's CENTRE over the canvas, px — the zone is laid out around it. */
  x: number;
  /** True while THIS edge is the one being dragged (`timingDrag`). */
  active: boolean;
  title: string;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  "data-testid": string;
}> = ({ x, active, ...rest }) => {
  const [hover, setHover] = useState(false);
  return (
    <div
      {...rest}
      style={{ ...timingHandle, left: x - TIMING_HANDLE_W / 2 }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      {/* pointerEvents none so the grip never becomes the event target — the
          zone around it is the whole point. */}
      <div
        style={{
          ...timingGrip,
          background: active ? "#fff" : hover ? "#FFF0A0" : "#FFE14D",
          // A drag is a coarse gesture; the grip thickens under it so the
          // edge stays visible past the cursor.
          width: active ? 4 : 2,
        }}
      />
    </div>
  );
};


const TranscriptTimingControls: React.FC<{
  timing: NonNullable<TranscriptCore["timing"]>;
  timingPlaying: boolean;
  timingLoop: boolean;
  setTimingLoop: React.Dispatch<React.SetStateAction<boolean>>;
  toggleTimingPlay: () => void;
  windowEntries: TranscriptTiming["windowEntries"];
  overlappingKeys: TranscriptTiming["overlappingKeys"];
  timingCaptions: TranscriptTiming["timingCaptions"];
  timedCaptionCount: number;
  applyWindows: TranscriptTiming["applyWindows"];
  closeTiming: () => void;
}> = (props) => {
  const { timing, timingPlaying, timingLoop, timedCaptionCount } = props;
  const single = timedCaptionCount === 1;
  const overlaps = (props.timingCaptions ?? []).some((l) => props.overlappingKeys.has(l.key));
  const playTitle = timingPlaying
    ? "Pause"
    : single
      ? "Play the audio under this caption's window"
      : "Play the audio under these captions' window";
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <button
        data-testid="transcript-timing-play"
        style={toolbarButton}
        onClick={props.toggleTimingPlay}
        title={playTitle}
      >
        {timingPlaying ? "Pause" : "Play"}
      </button>
      <button
        data-testid="transcript-timing-loop"
        style={timingLoop ? { ...toolbarButton, ...toolbarButtonOn } : toolbarButton}
        aria-pressed={timingLoop}
        onClick={() => props.setTimingLoop((on) => !on)}
        title={
          timingLoop
            ? "Stop at the end of the selection instead of repeating it"
            : "Repeat the selection so the same seconds can be checked against the words"
        }
      >
        Loop
      </button>
      <span data-testid="transcript-timing-span" style={menuLabel}>
        {formatTimingSpanLabel(timing.newSpan.start, timing.newSpan.end, timedCaptionCount, overlaps)}
      </span>
      <button
        data-testid="transcript-timing-apply"
        style={toolbarButton}
        onClick={() => {
          if (props.windowEntries !== null) props.applyWindows(props.windowEntries);
        }}
        title={
          single
            ? "Store where this caption sits in the source audio"
            : "Store where these captions sit in the source audio (one undo step for the whole gesture)"
        }
      >
        Apply
      </button>
      <button
        data-testid="transcript-timing-cancel"
        style={toolbarButton}
        onClick={() => props.closeTiming()}
        title="Discard the placement (Esc)"
      >
        Cancel
      </button>
    </div>
  );
};


const TranscriptTimingHandlesOverlay: React.FC<{
  single: boolean;
  timingDrag: TranscriptCore["timingDrag"];
  timingHandleX: NonNullable<TranscriptTiming["timingHandleX"]>;
  timingPlayhead: TranscriptCore["timingPlayhead"];
  timingToX: TranscriptTiming["timingToX"];
  onTimingHandleDown: TranscriptTiming["onTimingHandleDown"];
}> = ({ single, timingDrag, timingHandleX, timingPlayhead, timingToX, onTimingHandleDown }) => {
  const titles = timingOverlayTitles(single);
  const activeEdge = timingDrag?.edge ?? null;
  return (
    <>
      <div
        data-testid="transcript-timing-band"
        title={titles.band}
        onPointerDown={onTimingHandleDown("band")}
        style={{
          ...timingBand,
          left: timingHandleX.lead,
          width: Math.max(0, timingHandleX.tail - timingHandleX.lead),
          cursor: activeEdge === "band" ? "grabbing" : "grab",
        }}
      />
      <TimingHandle
        data-testid="transcript-timing-handle-lead"
        title={titles.lead}
        x={timingHandleX.lead}
        active={activeEdge === "lead"}
        onPointerDown={onTimingHandleDown("lead")}
      />
      <TimingHandle
        data-testid="transcript-timing-handle-tail"
        title={titles.tail}
        x={timingHandleX.tail}
        active={activeEdge === "tail"}
        onPointerDown={onTimingHandleDown("tail")}
      />
      {timingPlayhead !== null ? (
        <div
          data-testid="transcript-timing-playhead"
          style={{ ...timingPlayheadLine, left: timingToX(timingPlayhead) }}
        />
      ) : null}
    </>
  );
};

const TranscriptTimingWaveform: React.FC<{
  timedCaptionCount: number;
  timingDrag: TranscriptCore["timingDrag"];
  timingCanvasRef: TranscriptCore["timingCanvasRef"];
  timingHandleX: TranscriptTiming["timingHandleX"];
  timingPlayhead: TranscriptCore["timingPlayhead"];
  timingToX: TranscriptTiming["timingToX"];
  onTimingHandleDown: TranscriptTiming["onTimingHandleDown"];
}> = (props) => (
  <div style={{ position: "relative", width: TIMING_CANVAS_W, height: TIMING_CANVAS_H }}>
    <canvas
      data-testid="transcript-timing-canvas"
      ref={props.timingCanvasRef}
      width={TIMING_CANVAS_W}
      height={TIMING_CANVAS_H}
      style={{ display: "block", borderRadius: 4 }}
    />
    {props.timingHandleX !== null ? (
      <TranscriptTimingHandlesOverlay
        single={props.timedCaptionCount === 1}
        timingDrag={props.timingDrag}
        timingHandleX={props.timingHandleX}
        timingPlayhead={props.timingPlayhead}
        timingToX={props.timingToX}
        onTimingHandleDown={props.onTimingHandleDown}
      />
    ) : null}
  </div>
);

export const TranscriptTimingSection: React.FC<{
  core: TranscriptCore;
  timingState: TranscriptTiming;
}> = ({ core, timingState }) => {
  const {
    timing,
    timingDrag,
    closeTiming,
    menuPos,
    attachMenuRef,
    timingAudioRef,
    timingCanvasRef,
    timingPlaying,
    timingPlayhead,
    timingLoop,
    setTimingLoop,
    setAudioDuration,
  } = core;
  const {
    timingWin,
    timingCaptions,
    windowEntries,
    overlappingKeys,
    timedCaptionCount,
    timingToX,
    timingHandleX,
    onTimingHandleDown,
    toggleTimingPlay,
    onTimingTimeUpdate,
    applyWindows,
  } = timingState;
  return (
    <>
        <audio
          data-testid="transcript-timing-audio"
          ref={timingAudioRef}
          src="/media/audio.wav"
          preload="none"
          onTimeUpdate={onTimingTimeUpdate}
          // The element's own metadata is the second duration source
          // (`audioDuration`): whichever of it and the decode arrives first
          // clamps the window to the end of the recording.
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setAudioDuration(d);
          }}
        >
          <track kind="captions" />
        </audio>
        {/* The TIMING widget (audio-first since 2026-08-26), in the bar's
            place at the same anchor — the range editor's swap idiom. A
            waveform strip of the SOURCE audio ±10s around the selected
            CAPTIONS, the selection region overlaid with a drag handle at each
            edge and a grabbable band between them, a playhead line while it
            plays, and a row: Play/Pause · Loop · span readout · Apply ·
            Cancel. Escape cancels (the body keydown); selection moves and
            word-count changes close it (the sweep). */}
        {timing !== null && timingWin !== null && menuPos !== null ? (
          <div
            data-testid="transcript-timing-popover"
            ref={attachMenuRef}
            // Chrome, pinned LTR (the bar's rule) — and here the direction is
            // load-bearing beyond label order: the waveform strip and its two
            // handles are positioned in `left` px over a time axis that runs
            // left→right, which an rtl base would mirror against the drag.
            dir="ltr"
            style={{
              ...floatingMenu,
              top: menuPos.top,
              left: menuPos.left,
              flexDirection: "column",
              alignItems: "stretch",
              gap: 6,
            }}
          >
            <TranscriptTimingWaveform
              timedCaptionCount={timedCaptionCount}
              timingDrag={timingDrag}
              timingCanvasRef={timingCanvasRef}
              timingHandleX={timingHandleX}
              timingPlayhead={timingPlayhead}
              timingToX={timingToX}
              onTimingHandleDown={onTimingHandleDown}
            />
            <TranscriptTimingControls
              timing={timing}
              timingPlaying={timingPlaying}
              timingLoop={timingLoop}
              setTimingLoop={setTimingLoop}
              toggleTimingPlay={toggleTimingPlay}
              windowEntries={windowEntries}
              overlappingKeys={overlappingKeys}
              timingCaptions={timingCaptions}
              timedCaptionCount={timedCaptionCount}
              applyWindows={applyWindows}
              closeTiming={closeTiming}
            />
          </div>
        ) : null}
    </>
  );
};

