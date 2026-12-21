import type React from "react";
import { useEffect, useMemo } from "react";
import { captionAnchorOf } from "@clipyk/core/browser";
import type { TranscriptCore } from "./transcriptPanelCore";
import {
  collectTimingLines,
  computeEffectiveCaptionWindows,
  drawTimingCanvas,
  initialTimingSpan,
} from "./transcriptPanelHelpers";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import {
  captionWindowEntries,
  dragCaptionSpan,
  loadSourceAudio,
  overlappingCaptionWindows,
  postHideLineIndices,
  TIMING_CANVAS_W,
  timingAudioWindow,
  timingLineAt,
  type TimingLine,
} from "./transcriptPanelUtils";

function useTranscriptTimingEffects(args: {
  timingCanvasRef: TranscriptCore["timingCanvasRef"];
  timing: TranscriptCore["timing"];
  timingWin: { start: number; end: number } | null;
  timingCaptions: ReadonlyArray<{ key: string }> | null;
  effectiveWindows: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>;
  overlappingKeys: ReadonlySet<string>;
  audio: { channel: Float32Array; sampleRate: number } | null;
  timingDrag: TranscriptCore["timingDrag"];
  setTiming: TranscriptCore["setTiming"];
  setTimingDrag: TranscriptCore["setTimingDrag"];
  timingToX: (srcSec: number) => number;
}) {
  const {
    timingCanvasRef,
    timing,
    timingWin,
    timingCaptions,
    effectiveWindows,
    overlappingKeys,
    audio,
    timingDrag,
    setTiming,
    setTimingDrag,
    timingToX,
  } = args;
  useEffect(() => {
    drawTimingCanvas(
      timingCanvasRef.current,
      timing,
      timingWin,
      timingCaptions,
      effectiveWindows,
      overlappingKeys,
      audio,
    );
  }, [
    timingCanvasRef,
    timing,
    timingWin,
    timingCaptions,
    effectiveWindows,
    overlappingKeys,
    audio,
  ]);

  /** px → seconds for the drag: the canvas bitmap IS its CSS size
   * (TIMING_CANVAS_W), so no rect measure — jsdom-testable for free. */
  const timingSecPerPx =
    timingWin === null ? 0 : (timingWin.end - timingWin.start) / TIMING_CANVAS_W;

  /** The handles' x positions over the canvas, same mapping as the draw. */
  const timingHandleX =
    timing === null || timingWin === null
      ? null
      : { lead: timingToX(timing.newSpan.start), tail: timingToX(timing.newSpan.end) };

  const onTimingHandleDown =
    (edge: "lead" | "tail" | "band") =>
    (e: React.PointerEvent<HTMLElement>): void => {
      if (timing === null) return;
      // Suppress the text selection a drag over the widget would otherwise
      // start (and, with it, the body's own drag-select mapping above).
      e.preventDefault();
      // No `setPointerCapture` (2026-08-18 round 5): capture was the ONLY
      // thing routing moves back to a 10px element the pointer leaves within
      // the first few px of any real drag — and it was try/caught, so every
      // failure (jsdom, a synthetic event with no pointerId, a browser that
      // refuses) silently produced a drag that received neither the moves nor
      // the UP. The window listeners below need no routing to begin with.
      setTimingDrag({ edge, startX: e.clientX, span: timing.newSpan });
    };

  /**
   * The live handle drag lives on WINDOW, not on the handle (the Timeline /
   * Overlay drag idiom, and the fix for "left the mouse button and it was
   * still dragging"): a pointer that leaves the 12px strip — which every
   * real drag does immediately — kept firing at the window while the element
   * heard nothing, so the release was missed and the next move re-entered the
   * drag. EVERY terminator ends it: pointerup, pointercancel (a touch turned
   * into a scroll, a palm rejection) and the window losing focus (an OS drag
   * away, a cmd-tab — no pointerup is ever delivered for those).
   *
   * Keyed on `timingDrag` AND `timing`, so the move closure below always
   * reads the current capture: the alternative is a ref the effect never
   * refreshes, which is the class of bug this whole rewrite is about.
   */
  useEffect(() => {
    if (timingDrag === null || timing === null || timingWin === null) return undefined;
    const onMove = (e: PointerEvent): void => {
      // Clamped into the AUDIBLE window, which is the only bound left: a
      // caption may be placed anywhere the user can hear (`timingAudioWindow`)
      // and nowhere they cannot, and neighbours are tinted rather than
      // enforced (`captionLineWindows`).
      setTiming((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              newSpan: dragCaptionSpan({
                edge: timingDrag.edge,
                span: timingDrag.span,
                dSec: (e.clientX - timingDrag.startX) * timingSecPerPx,
                lo: timingWin.start,
                hi: timingWin.end,
              }),
            },
      );
    };
    const onEnd = (): void => setTimingDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
    };
  }, [timingDrag, timing, timingWin, timingSecPerPx, setTiming, setTimingDrag]);

  // EVERY close path drops a live drag — Apply, Cancel, Escape, the
  // selection-change sweep and the word-click handler all just
  // `closeTiming()`, so the clear lives here rather than at each of them
  // (the playback stop below is the same shape, for the same reason). This
  // is what the old ref could not have: a drag that outlived its widget made
  // the next BARE HOVER over a reopened handle jump by the stale startX.
  // Unmount needs nothing — the effect above removes its window listeners.

  /**
   * Play the selection — the widget's OWN audio element over the source file,
   * not the main player (2026-08-26). The whole point of the tool is to hear
   * the words the caption should sit on, and the player speaks OUTPUT time
   * over a video that may not even contain them any more; `/media/audio.wav`
   * is the whole recording, in the same source seconds everything else here
   * uses. That also deletes the four coupling blocks this used to need (a
   * seek+play, a frameupdate watcher to stop at the far edge, a mirror of the
   * player's own pause events, and a close-path pause) — an element that
   * plays a range is one `currentTime` write and one `timeupdate` test.
   */
  return { timingSecPerPx, timingHandleX, onTimingHandleDown };
}

export function useTranscriptTiming(props: TranscriptPanelProps, core: TranscriptCore) {
  const { liveLines, timingLines, edits, workdir } = props;
  const {
    timing,
    setTiming,
    timingPlaying,
    setTimingPlaying,
    timingLoop,
    setTimingPlayhead,
    setAudioState,
    audio,
    audioDuration,
    timingCanvasRef,
    timingAudioRef,
    timingDrag,
    setTimingDrag,
    closeTiming,
    selected,
    anySelectedAnchorless,
  } = core;
  const timedLineIndex = useMemo(
    () => postHideLineIndices(liveLines, timingLines),
    [liveLines, timingLines],
  );

  /** A RENDERED line's caption KEY — its post-hide line's first word's source
   * anchor, which is what every per-line caption record is keyed by. The one
   * translation each timing surface goes through (`postHideLineIndices`), so
   * the marker, the tint and the widget agree with the doc even when a hide
   * re-keyed the caption. */
  const lineKeyOf = (lineIndex: number): string | null => {
    const timed = timedLineIndex[lineIndex] ?? null;
    if (timed === null) return null;
    return captionAnchorOf(timingLines[timed]?.words[0]);
  };

  /**
   * What a CAPTION's stored timing record says, as the title suffix the words
   * of that caption carry — `undefined` when it carries none, which is also
   * the dotted-marker gate.
   *
   * A WINDOW WINS OVER A NUDGE when a line carries both, because that is the
   * order the render resolves them in (`applyCaptionLayers`: windows run last
   * and state an absolute answer). Saying "nudged by 120ms" over a caption
   * whose window has since been placed would describe a record that no longer
   * decides anything.
   */
  const timingMarkOfLine = (lineIndex: number): string | undefined => {
    const key = lineKeyOf(lineIndex);
    if (key === null) return undefined;
    const win = edits.doc.captionLineWindows[key];
    if (win !== undefined) {
      return `caption placed at ${win.srcStart.toFixed(2)}s–${win.srcEnd.toFixed(2)}s of the source (use Timing to change)`;
    }
    const nudge = edits.doc.captionLineTiming[key];
    return nudge === undefined
      ? undefined
      : // ms readout, the doc's own unit rounded for humans — `in` is the
        // caption's opening seam, `out` its closing one.
        `caption timing adjusted (${Math.round(nudge.lead * 1000)}ms in / ${Math.round(nudge.tail * 1000)}ms out, use Timing to change)`;
  };

  /** How many CAPTIONS the current selection covers — the gesture snaps to
   * whole lines, so the toolbar has to say so before the widget opens. */
  const selectedCaptionCount =
    selected.length === 0
      ? 0
      : selected[selected.length - 1]!.lineIndex - selected[0]!.lineIndex + 1;

  /**
   * Open the timing widget over the selected words' CAPTIONS. The §137
   * refusal stays at the gesture like every sibling
   * (`openRetype`/`openRangeEdit`): the button is disabled for anchorless
   * words, and the per-line guard below backstops it. The capture is the
   * `rangeEditing` idiom — the whole track frozen at the open, the drag target
   * resumed from the doc's existing windows so a second visit continues where
   * Apply left off.
   */
  const ensureAudioLoaded = (): void => {
    if (audio !== null) return;
    const targetWorkdir = workdir;
    void loadSourceAudio(targetWorkdir).then((a) => {
      if (a === null) return;
      setAudioState((prev) => ({
        workdir: targetWorkdir,
        audio: a,
        duration:
          a.sampleRate > 0
            ? a.channel.length / a.sampleRate
            : prev.workdir === targetWorkdir
              ? prev.duration
              : 0,
      }));
    });
  };

  const openTiming = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    const track = timingLines;
    const from = timedLineIndex[selected[0]!.lineIndex] ?? null;
    const to = timedLineIndex[selected[selected.length - 1]!.lineIndex] ?? null;
    if (from === null || to === null) return;
    const lines = collectTimingLines(track, from, to);
    if (lines === null) return;
    const first = lines[0]!;
    const last = lines[lines.length - 1]!;
    const span = { start: first.srcStart, end: last.srcEnd };
    ensureAudioLoaded();
    setTiming({
      track,
      from,
      to,
      span,
      newSpan: initialTimingSpan(span, first, last, audioDuration, edits.doc.captionLineWindows),
    });
  };

  /** The open widget's captions, derived from the CAPTURE so a completed
   * render cannot move them mid-drag. No neighbours: an absolute window shares
   * no seam with anything (`captionLineWindows`), so the group is the whole
   * subject of the gesture. */
  const timingCaptions = useMemo(() => {
    if (timing === null) return null;
    const lines: TimingLine[] = [];
    for (let i = timing.from; i <= timing.to; i++) {
      const line = timingLineAt(timing.track, i);
      // Unreachable — `openTiming` refuses an unanchorable group — but this
      // memo must not hand the entry builder a hole.
      if (line === null) return null;
      lines.push(line);
    }
    return lines;
  }, [timing]);

  /**
   * The entries this drag implies — derived ONCE and reused by the strip, the
   * readout, the overlap tint and Apply (`captionWindowEntries`' contract), so
   * the widget can never draw a placement the doc would not store.
   */
  const windowEntries = useMemo(() => {
    if (timing === null || timingCaptions === null) return null;
    return captionWindowEntries({
      lines: timingCaptions,
      span: timing.span,
      newSpan: timing.newSpan,
    });
  }, [timing, timingCaptions]);

  /**
   * Every caption line's EFFECTIVE source window: what the open drag proposes,
   * else what the doc stores, else the line's own derived extent. The one
   * table the strip's context ticks and the overlap tint both read — two
   * derivations is how the strip and the words would disagree about which
   * captions are in conflict.
   */
  const effectiveWindows = useMemo(
    () => computeEffectiveCaptionWindows(timingLines, edits.doc.captionLineWindows, windowEntries),
    [timingLines, edits.doc.captionLineWindows, windowEntries],
  );

  /** The captions sharing a moment with another one — amber in the strip AND
   * on their transcript words (`overlappingCaptionWindows`: reported, never
   * resolved; the neighbour is the user's to move). */
  const overlappingKeys = useMemo(
    () => overlappingCaptionWindows(effectiveWindows),
    [effectiveWindows],
  );

  /** How many captions the OPEN widget is placing — the readout's count and
   * every one of its titles' singular/plural, from the capture rather than
   * from the live selection (which a render could change under it). */
  const timedCaptionCount = timing === null ? 0 : timing.to - timing.from + 1;

  /** The audible stretch: the selection's source span ±10s, clamped into the
   * recording (`timingAudioWindow`). Taken from the CAPTURED span, never from
   * the live drag target, so the window does not creep away under a pan. */
  const timingWin = useMemo(
    () => (timing === null ? null : timingAudioWindow(timing.span, audioDuration)),
    [timing, audioDuration],
  );

  // A decoded waveform belongs to the project it was fetched under: a switch
  // (R17 §83, in-page) drops it, or the next widget would draw project A's
  // audio under project B's captions. The module cache is keyed the same way
  // (`loadSourceAudio`); this is the panel's own copy of it.

  // Kick the audio decode the first time the widget opens — not at mount,
  // because most sessions never open it and the decode holds the whole
  // channel in memory. The `<audio>` element streams the same file with Range
  // requests (edit.ts's `/media/` handler) and needs no decode at all; this is
  // for the PICTURE.

  /**
   * SOURCE seconds → x over the strip, the ONE mapping the draw, the handles,
   * the playhead and (inverted) the drag all use. No output-time conversion
   * anywhere in it: the waveform and the record speak the same clock now, so
   * the old strip's drift past a cut inside the window cannot happen.
   */
  const timingToX = (srcSec: number): number =>
    timingWin === null
      ? 0
      : ((srcSec - timingWin.start) / (timingWin.end - timingWin.start)) * TIMING_CANVAS_W;

  // Redraw the strip whenever the drag, the window or the decode changes. The
  // PLAYHEAD is deliberately not drawn here — it moves several times a second
  // and lives in its own absolutely-positioned element, so following it costs
  // no waveform redraw.
  const { timingSecPerPx, timingHandleX, onTimingHandleDown } = useTranscriptTimingEffects({
    timingCanvasRef,
    timing,
    timingWin,
    timingCaptions,
    effectiveWindows,
    overlappingKeys,
    audio,
    timingDrag,
    setTiming,
    setTimingDrag,
    timingToX,
  });
  const toggleTimingPlay = (): void => {
    const el = timingAudioRef.current;
    if (el === null || timing === null) return;
    if (timingPlaying) {
      el.pause();
      setTimingPlaying(false);
      setTimingPlayhead(null);
      return;
    }
    el.currentTime = timing.newSpan.start;
    // `play()` is a promise in browsers and can reject (an autoplay policy, a
    // 404 on the media) — and is a bare stub under jsdom, which implements no
    // playback at all. Neither may throw into a click handler with no error
    // boundary above it (`loadSourceAudio`'s posture: the audio is a help, not
    // a dependency).
    try {
      const started = el.play?.();
      if (started && typeof started.catch === "function") started.catch(() => {});
    } catch {
      /* nothing plays; the strip and the drag still work */
    }
    setTimingPlaying(true);
    setTimingPlayhead(timing.newSpan.start);
  };

  /**
   * The far edge, tested on the element's own clock: `timeupdate` fires a few
   * times a second, so the stop lands within a frame or two of the selection's
   * end — which is what the old frameupdate watcher did against the player,
   * minus the clock conversion. LOOP re-seeks instead of stopping, the "does
   * this land on the right words?" gesture.
   */
  const onTimingTimeUpdate = (): void => {
    const el = timingAudioRef.current;
    if (el === null || timing === null || !timingPlaying) return;
    if (el.currentTime < timing.newSpan.end) {
      setTimingPlayhead(el.currentTime);
      return;
    }
    if (timingLoop) {
      el.currentTime = timing.newSpan.start;
      setTimingPlayhead(timing.newSpan.start);
      return;
    }
    el.pause();
    setTimingPlaying(false);
    setTimingPlayhead(null);
  };

  // EVERY close path stops playback — Apply, Cancel, Escape and the
  // selection-change sweep all just `closeTiming()`, so the stop lives here
  // rather than being repeated at each of them. The element is left mounted
  // (it is cheap and streams on demand), so this is a pause, not an unmount.

  const applyWindows = (entries: NonNullable<typeof windowEntries>): void => {
    // The SAME entries the strip drew with (`windowEntries` feeds both), so
    // nothing can be persisted that the user was not shown. ONE bulk action,
    // however many captions: a placement is one gesture and must be one undo
    // step. A line back on its derived position comes through as `null` — the
    // reducer's DELETE, which is how a group dragged back to base clears
    // itself.
    edits.patchCaptionLineWindows(entries);
    // Close the widget but KEEP the selection — unlike the rewrite/delete
    // gestures, timing is often iterated on, and re-selecting the same words
    // to try again would be pure friction.
    closeTiming();
  };

  return {
    timedLineIndex,
    lineKeyOf,
    timingMarkOfLine,
    selectedCaptionCount,
    openTiming,
    timingCaptions,
    windowEntries,
    effectiveWindows,
    overlappingKeys,
    timedCaptionCount,
    timingWin,
    timingToX,
    timingSecPerPx,
    timingHandleX,
    onTimingHandleDown,
    toggleTimingPlay,
    onTimingTimeUpdate,
    applyWindows,
  };
}

export type TranscriptTiming = ReturnType<typeof useTranscriptTiming>;
