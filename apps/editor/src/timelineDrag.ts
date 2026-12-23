import type React from "react";
import type { KeptSpan, Redaction, SceneCue } from "@clipyk/core/browser";
import { planSeamTrim, type SeamTrimResult } from "./seamTrim";
import { planTakeTrim, type TakeTrimResult } from "./takeTrim";
import { attachWindowDragListeners } from "./editorApi";
import type { OverlayMarker } from "./overlayLane";
import { nearestSfxWord, type SfxMarker, type SfxWordAnchor } from "./sfxLane";
import { applySnap, clampTiming, moveTiming, pinTiming, snapTargets, timeAtX } from "./timing";
import type { useEdits } from "./useEdits";
import { MOVE_THRESHOLD_PX, PAGE_COOLDOWN_MS, PAGE_EDGE_PX, SNAP_PX } from "./timelineStyles";

export interface DragState {
  sceneId: string;
  edge: "start" | "end";
  /**
   * The pointer's start position in CONTENT space (clientX minus the track's
   * live left edge), not viewport space (R15 §58): edge paging scrolls the
   * track under a stationary pointer, and a viewport-space delta would read
   * that as "no movement" — the page would advance the view but not the drag.
   */
  startContentX: number;
  origStart: number;
  origEnd: number;
}

/**
 * A press on a block body, before we know whether it is a click or a drag.
 * Below `MOVE_THRESHOLD_PX` of travel it stays a click (select ONLY — the
 * seek-on-click Task 4 added moved the playhead every time a scene was
 * selected for editing, field report 2026-08-07); past it, it becomes a
 * move drag that shifts the whole block (Task 6). The threshold is what
 * keeps a click that wobbles a pixel from silently writing a `timing`
 * override and pinning the scene.
 */
export interface BlockPress {
  sceneId: string;
  /** Viewport-space start, for the click-vs-drag travel threshold only. */
  startX: number;
  /** Content-space start — the delta the move actually uses (see DragState). */
  startContentX: number;
  moved: boolean;
  /**
   * A press on a PLAIN take: past the travel threshold it SCRUBS (the takes
   * cover most of the track, and they can't move — their window is derived)
   * instead of move-dragging. Threshold-gated like every other press so a
   * bare click selects WITHOUT seeking (field report 2026-08-07) — the old
   * seek-on-mousedown moved the playhead on every take selection.
   */
  scrub?: boolean;
}

/** Pixel width of the invisible hit zone at each block edge — wider than the
 * visible handle so a slightly-off grab still finds it. */

function resolveSfxDropWord(
  track: HTMLDivElement | null,
  clientX: number,
  durationSec: number,
  sfxWords: readonly SfxWordAnchor[],
): { word: number; atSec: number } | null {
  const r = track?.getBoundingClientRect();
  if (!r || durationSec <= 0) return null;
  const word = nearestSfxWord(sfxWords, timeAtX(clientX, r.left, r.width, durationSec));
  if (word === null) return null;
  const atSec = sfxWords.find((w) => w.word === word)?.atSec;
  return atSec === undefined ? null : { word, atSec };
}

function achievedSnapTarget(
  snappedAt: number | null,
  startSec: number,
  endSec: number,
): number | null {
  if (snappedAt === null) return null;
  const hit = Math.abs(startSec - snappedAt) < 1e-6 || Math.abs(endSec - snappedAt) < 1e-6;
  return hit ? snappedAt : null;
}

function computeBlurDragWindow(
  press: { mode: "move" | "start" | "end"; origStart: number; origEnd: number },
  deltaSec: number,
  durationSec: number,
): { outStart: number; outEnd: number } {
  const minDur = Math.min(0.1, durationSec);
  if (press.mode === "move") {
    const span = press.origEnd - press.origStart;
    const outStart = Math.max(0, Math.min(durationSec - span, press.origStart + deltaSec));
    return { outStart, outEnd: outStart + span };
  }
  if (press.mode === "start") {
    return {
      outStart: Math.max(0, Math.min(press.origEnd - minDur, press.origStart + deltaSec)),
      outEnd: press.origEnd,
    };
  }
  return {
    outStart: press.origStart,
    outEnd: Math.min(durationSec, Math.max(press.origStart + minDur, press.origEnd + deltaSec)),
  };
}

function pickNearestEdgeSnap(
  deltaSec: number,
  wantStart: number,
  wantEnd: number,
  snapStart: { sec: number; snapped: number | null },
  snapEnd: { sec: number; snapped: number | null },
): { correctedDelta: number; snappedAt: number | null } {
  const distStart = snapStart.snapped === null ? Infinity : Math.abs(snapStart.sec - wantStart);
  const distEnd = snapEnd.snapped === null ? Infinity : Math.abs(snapEnd.sec - wantEnd);
  if (distStart <= distEnd && snapStart.snapped !== null) {
    return { correctedDelta: deltaSec + (snapStart.sec - wantStart), snappedAt: snapStart.snapped };
  }
  if (snapEnd.snapped !== null) {
    return { correctedDelta: deltaSec + (snapEnd.sec - wantEnd), snappedAt: snapEnd.snapped };
  }
  return { correctedDelta: deltaSec, snappedAt: null };
}

function snapMovedBlockDelta(args: {
  cues: readonly SceneCue[];
  sceneId: string;
  deltaSec: number;
  rect: DOMRect | undefined;
  altKey: boolean;
  playheadSec: number;
  durationSec: number;
}): { correctedDelta: number; snappedAt: number | null } {
  const { cues, sceneId, deltaSec, rect, altKey, playheadSec, durationSec } = args;
  if (!rect || rect.width <= 0 || altKey) return { correctedDelta: deltaSec, snappedAt: null };
  const cue = cues.find((c) => c.id === sceneId);
  if (!cue) return { correctedDelta: deltaSec, snappedAt: null };
  const thresholdSec = SNAP_PX / (rect.width / durationSec);
  const targets = snapTargets(cues, sceneId, playheadSec, durationSec);
  const wantStart = cue.startSec + deltaSec;
  const wantEnd = cue.endSec + deltaSec;
  return pickNearestEdgeSnap(
    deltaSec,
    wantStart,
    wantEnd,
    applySnap(wantStart, targets, thresholdSec),
    applySnap(wantEnd, targets, thresholdSec),
  );
}

function snapEdgeDragWindow(args: {
  cues: readonly SceneCue[];
  drag: { sceneId: string; edge: "start" | "end"; origStart: number; origEnd: number };
  deltaSec: number;
  rectWidth: number;
  altKey: boolean;
  playheadSec: number;
  durationSec: number;
}): { wantStart: number; wantEnd: number; snappedAt: number | null } {
  const { cues, drag, deltaSec, rectWidth, altKey, playheadSec, durationSec } = args;
  let wantStart = drag.edge === "start" ? drag.origStart + deltaSec : drag.origStart;
  let wantEnd = drag.edge === "end" ? drag.origEnd + deltaSec : drag.origEnd;
  if (altKey || rectWidth <= 0) return { wantStart, wantEnd, snappedAt: null };
  const thresholdSec = SNAP_PX / (rectWidth / durationSec);
  const targets = snapTargets(cues, drag.sceneId, playheadSec, durationSec);
  const raw = drag.edge === "start" ? wantStart : wantEnd;
  const snap = applySnap(raw, targets, thresholdSec);
  if (drag.edge === "start") wantStart = snap.sec;
  else wantEnd = snap.sec;
  return { wantStart, wantEnd, snappedAt: snap.snapped };
}

function commitSfxDragPatch(
  sfxPress: { marker: SfxMarker; moved: boolean },
  drag: { key: string; word: number } | null,
  edits: ReturnType<typeof useEdits>,
): void {
  if (!sfxPress.moved || !drag || drag.key !== sfxPress.marker.key) return;
  const m = sfxPress.marker;
  if (drag.word === m.word) return;
  if (m.kind === "added") edits.patchSfxAdded(m.key, { word: drag.word });
  else if (m.planned) edits.patchSfx(m.key, { word: drag.word }, m.planned);
}

function commitBlurDragPatch(
  blurPress: { id: string; moved: boolean },
  drag: { id: string; outStart: number; outEnd: number } | null,
  redactions: readonly Redaction[],
  pinSourceSec: ((t: number) => number) | null | undefined,
  edits: ReturnType<typeof useEdits>,
): void {
  if (!blurPress.moved || !drag || drag.id !== blurPress.id) return;
  const base = redactions.find((r) => r.id === drag.id);
  if (!base) return;
  const toSrc = (t: number): number =>
    Math.round((pinSourceSec ? pinSourceSec(t) : t) * 1000) / 1000;
  const srcStart = Math.max(0, toSrc(drag.outStart));
  const rawEnd = toSrc(drag.outEnd);
  const minEnd = Math.round((srcStart + Math.max(0.1, drag.outEnd - drag.outStart)) * 1000) / 1000;
  const srcEnd = rawEnd > srcStart + 0.05 ? rawEnd : minEnd;
  edits.patchRedaction(drag.id, { srcStart, srcEnd }, base);
}

function isEdgeDragMoved(
  preview: { sceneId: string; startSec: number; endSec: number } | null,
  drag: { sceneId: string; origStart: number; origEnd: number },
): boolean {
  if (!preview || preview.sceneId !== drag.sceneId) return false;
  return preview.startSec !== drag.origStart || preview.endSec !== drag.origEnd;
}

export type DragPreviewState = {
  sceneId: string;
  startSec: number;
  endSec: number;
  snapped: number | null;
} | null;
export type SfxPressState = { marker: SfxMarker; startX: number; moved: boolean };
export type SfxDragState = { key: string; word: number; atSec: number };
export type OverlayPressState = { marker: OverlayMarker; startX: number; moved: boolean };
export type OverlayDragState = { id: string; word: number; atSec: number };
export type BlurPressState = {
  id: string;
  idx: number;
  mode: "move" | "start" | "end";
  startX: number;
  origStart: number;
  origEnd: number;
  moved: boolean;
};
export type BlurDragState = { id: string; idx: number; outStart: number; outEnd: number };
export type TakeTrimDragState = {
  sceneId: string;
  pieceStart: number;
  edge: "start" | "end";
  startContentX: number;
  take: { startSec: number; endSec: number };
  takeSrcStart: number;
  result: TakeTrimResult | null;
};
export type TakeTrimPreviewState = {
  sceneId: string;
  pieceStart: number;
  startSec: number;
  endSec: number;
} | null;
export type SeamTrimDragState = {
  index: number;
  side: "start" | "end";
  src: { startSec: number; endSec: number };
  spans: readonly KeptSpan[];
  seamSec: number;
  startContentX: number;
  result: SeamTrimResult | null;
};
export type SeamTrimPreviewState = {
  index: number;
  seamSec: number;
  deltaSec: number;
  mode: "cut" | "restore" | null;
} | null;

export function setupTimelineDragListeners(ctx: {
  cues: readonly SceneCue[];
  durationSec: number;
  edits: ReturnType<typeof useEdits>;
  seekTrack: (clientX: number) => void;
  fps: number;
  pinSourceSec?: ((sec: number) => number) | null;
  sfxWords: readonly SfxWordAnchor[];
  redactions: readonly Redaction[];
  trackRef: React.RefObject<HTMLDivElement | null>;
  dragRef: React.MutableRefObject<DragState | null>;
  scrubbingRef: React.MutableRefObject<boolean>;
  blockPressRef: React.MutableRefObject<BlockPress | null>;
  frameRef: React.MutableRefObject<number>;
  sfxPressRef: React.MutableRefObject<SfxPressState | null>;
  sfxDragRef: React.MutableRefObject<SfxDragState | null>;
  overlayPressRef: React.MutableRefObject<OverlayPressState | null>;
  overlayDragRef: React.MutableRefObject<OverlayDragState | null>;
  setOverlayDrag: React.Dispatch<React.SetStateAction<OverlayDragState | null>>;
  overlayWords: readonly SfxWordAnchor[];
  blurPressRef: React.MutableRefObject<BlurPressState | null>;
  blurDragRef: React.MutableRefObject<BlurDragState | null>;
  setSfxDrag: React.Dispatch<React.SetStateAction<SfxDragState | null>>;
  setBlurDrag: React.Dispatch<React.SetStateAction<BlurDragState | null>>;
  setDragPreview: React.Dispatch<React.SetStateAction<DragPreviewState>>;
  takeTrimRef: React.MutableRefObject<TakeTrimDragState | null>;
  setTakeTrimPreview: React.Dispatch<React.SetStateAction<TakeTrimPreviewState>>;
  seamTrimRef: React.MutableRefObject<SeamTrimDragState | null>;
  setSeamTrimPreview: React.Dispatch<React.SetStateAction<SeamTrimPreviewState>>;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  lastPageRef: React.MutableRefObject<number>;
}): () => void {
  const {
    blockPressRef,
    blurDragRef,
    blurPressRef,
    cues,
    dragRef,
    durationSec,
    edits,
    fps,
    frameRef,
    lastPageRef,
    overlayDragRef,
    overlayPressRef,
    overlayWords,
    pinSourceSec,
    redactions,
    scrollerRef,
    scrubbingRef,
    seamTrimRef,
    seekTrack,
    setBlurDrag,
    setDragPreview,
    setOverlayDrag,
    setSeamTrimPreview,
    setSfxDrag,
    setTakeTrimPreview,
    sfxDragRef,
    sfxPressRef,
    sfxWords,
    takeTrimRef,
    trackRef,
  } = ctx;
  const pageAtEdge = (clientX: number): void => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    const now = Date.now();
    if (now - lastPageRef.current < PAGE_COOLDOWN_MS) return;
    const r = scroller.getBoundingClientRect();
    const max = scroller.scrollWidth - scroller.clientWidth;
    if (clientX >= r.right - PAGE_EDGE_PX && scroller.scrollLeft < max) {
      scroller.scrollLeft = Math.min(max, scroller.scrollLeft + scroller.clientWidth);
      lastPageRef.current = now;
    } else if (clientX <= r.left + PAGE_EDGE_PX && scroller.scrollLeft > 0) {
      scroller.scrollLeft = Math.max(0, scroller.scrollLeft - scroller.clientWidth);
      lastPageRef.current = now;
    }
  };
  const isGestureLive = (): boolean => {
    const flags = [
      scrubbingRef.current,
      Boolean(blockPressRef.current?.moved),
      Boolean(sfxPressRef.current?.moved),
      Boolean(overlayPressRef.current?.moved),
      dragRef.current !== null,
      takeTrimRef.current !== null,
      seamTrimRef.current !== null,
    ];
    return flags.some(Boolean);
  };

  const moveSfx = (e: MouseEvent): boolean => {
    const sfxPress = sfxPressRef.current;
    if (!sfxPress) return false;
    if (!sfxPress.moved && Math.abs(e.clientX - sfxPress.startX) < MOVE_THRESHOLD_PX) return true;
    sfxPress.moved = true;
    const hit = resolveSfxDropWord(trackRef.current, e.clientX, durationSec, sfxWords);
    if (hit) setSfxDrag({ key: sfxPress.marker.key, word: hit.word, atSec: hit.atSec });
    return true;
  };

  const moveOverlay = (e: MouseEvent): boolean => {
    const overlayPress = overlayPressRef.current;
    if (!overlayPress) return false;
    if (!overlayPress.moved && Math.abs(e.clientX - overlayPress.startX) < MOVE_THRESHOLD_PX)
      return true;
    overlayPress.moved = true;
    const hit = resolveSfxDropWord(trackRef.current, e.clientX, durationSec, overlayWords);
    if (hit) setOverlayDrag({ id: overlayPress.marker.id, word: hit.word, atSec: hit.atSec });
    return true;
  };

  const moveBlur = (e: MouseEvent): boolean => {
    const blurPress = blurPressRef.current;
    if (!blurPress || durationSec <= 0) return false;
    if (!blurPress.moved && Math.abs(e.clientX - blurPress.startX) < MOVE_THRESHOLD_PX) return true;
    blurPress.moved = true;
    const r = trackRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return true;
    const deltaSec = ((e.clientX - blurPress.startX) / r.width) * durationSec;
    const next = computeBlurDragWindow(blurPress, deltaSec, durationSec);
    setBlurDrag({ id: blurPress.id, idx: blurPress.idx, ...next });
    return true;
  };

  const moveBlock = (e: MouseEvent): boolean => {
    const press = blockPressRef.current;
    if (!press || durationSec <= 0) return false;
    if (!press.moved && Math.abs(e.clientX - press.startX) < MOVE_THRESHOLD_PX) return true;
    press.moved = true;
    if (press.scrub) {
      seekTrack(e.clientX);
      return true;
    }
    const r = trackRef.current?.getBoundingClientRect();
    const deltaSec = r ? ((e.clientX - r.left - press.startContentX) / r.width) * durationSec : 0;
    const { correctedDelta, snappedAt } = snapMovedBlockDelta({
      cues,
      sceneId: press.sceneId,
      deltaSec,
      rect: r,
      altKey: e.altKey,
      playheadSec: frameRef.current / fps,
      durationSec,
    });
    const shifted = moveTiming(cues, press.sceneId, correctedDelta, durationSec);
    if (shifted) {
      setDragPreview({
        sceneId: press.sceneId,
        ...shifted,
        snapped: achievedSnapTarget(snappedAt, shifted.startSec, shifted.endSec),
      });
    }
    return true;
  };

  const moveEdge = (e: MouseEvent): void => {
    const drag = dragRef.current;
    const r = trackRef.current?.getBoundingClientRect();
    if (!drag || durationSec <= 0 || !r) return;
    const deltaSec = ((e.clientX - r.left - drag.startContentX) / r.width) * durationSec;
    const { wantStart, wantEnd, snappedAt } = snapEdgeDragWindow({
      cues,
      drag,
      deltaSec,
      rectWidth: r.width,
      altKey: e.altKey,
      playheadSec: frameRef.current / fps,
      durationSec,
    });
    const clamped = clampTiming(cues, drag.sceneId, wantStart, wantEnd, durationSec);
    setDragPreview({
      sceneId: drag.sceneId,
      ...clamped,
      snapped: achievedSnapTarget(snappedAt, clamped.startSec, clamped.endSec),
    });
  };

  const moveSeamTrim = (e: MouseEvent): boolean => {
    const seamTrim = seamTrimRef.current;
    if (!seamTrim) return false;
    const tr = trackRef.current?.getBoundingClientRect();
    if (!tr || durationSec <= 0 || tr.width <= 0) return true;
    const deltaSec = ((e.clientX - tr.left - seamTrim.startContentX) / tr.width) * durationSec;
    const result = planSeamTrim({
      side: seamTrim.side,
      index: seamTrim.index,
      src: seamTrim.src,
      spans: seamTrim.spans,
      deltaSec,
    });
    seamTrim.result = result;
    setSeamTrimPreview({
      index: seamTrim.index,
      seamSec: seamTrim.seamSec,
      deltaSec: result.deltaSec,
      mode: result.mode,
    });
    return true;
  };

  const moveTakeTrim = (e: MouseEvent): boolean => {
    const trim = takeTrimRef.current;
    if (!trim) return false;
    const tr = trackRef.current?.getBoundingClientRect();
    if (!tr || durationSec <= 0 || tr.width <= 0) return true;
    const delta = ((e.clientX - tr.left - trim.startContentX) / tr.width) * durationSec;
    const edgeSec = trim.edge === "end" ? trim.take.endSec : trim.take.startSec;
    const result = planTakeTrim({
      edge: trim.edge,
      take: trim.take,
      takeSrcStart: trim.takeSrcStart,
      wantSec: edgeSec + delta,
      cuts: edits.doc.cuts,
    });
    trim.result = result;
    setTakeTrimPreview({
      sceneId: trim.sceneId,
      pieceStart: trim.pieceStart,
      startSec: result.startSec,
      endSec: result.endSec,
    });
    return true;
  };

  const moveScrub = (e: MouseEvent): boolean => {
    if (!scrubbingRef.current) return false;
    seekTrack(e.clientX);
    return true;
  };

  const onMove = (e: MouseEvent) => {
    if (isGestureLive()) pageAtEdge(e.clientX);
    const handlers = [
      moveSfx,
      moveOverlay,
      moveBlur,
      moveScrub,
      moveBlock,
      moveSeamTrim,
      moveTakeTrim,
    ];
    if (handlers.some((handle) => handle(e))) return;
    moveEdge(e);
  };

  const finishSfxUp = (): boolean => {
    const sfxPress = sfxPressRef.current;
    if (!sfxPress) return false;
    sfxPressRef.current = null;
    const drag = sfxDragRef.current;
    setSfxDrag(null);
    commitSfxDragPatch(sfxPress, drag, edits);
    return true;
  };

  const finishOverlayUp = (): boolean => {
    const overlayPress = overlayPressRef.current;
    if (!overlayPress) return false;
    overlayPressRef.current = null;
    const drag = overlayDragRef.current;
    setOverlayDrag(null);
    if (
      overlayPress.moved &&
      drag &&
      drag.id === overlayPress.marker.id &&
      drag.word !== overlayPress.marker.word
    ) {
      edits.patchOverlay(overlayPress.marker.id, { word: drag.word });
    }
    return true;
  };

  const finishBlurUp = (): boolean => {
    const blurPress = blurPressRef.current;
    if (!blurPress) return false;
    blurPressRef.current = null;
    const drag = blurDragRef.current;
    setBlurDrag(null);
    commitBlurDragPatch(blurPress, drag, redactions, pinSourceSec, edits);
    return true;
  };

  const finishBlockUp = (): boolean => {
    const press = blockPressRef.current;
    if (!press) return false;
    blockPressRef.current = null;
    if (press.moved && !press.scrub) {
      setDragPreview((preview) => {
        if (preview && preview.sceneId === press.sceneId) {
          edits.patchTiming(
            press.sceneId,
            pinTiming(preview.startSec, preview.endSec, pinSourceSec),
          );
        }
        return null;
      });
    }
    return true;
  };

  const commitCutTrimPlan = (
    plan:
      | { kind: "add"; startSec: number; endSec: number; src: { startSec: number; endSec: number } }
      | { kind: "resize"; index: number; src: { startSec: number; endSec: number } }
      | { kind: "remove"; index: number }
      | null,
  ): void => {
    if (plan === null) return;
    if (plan.kind === "add") edits.cutChunk(plan.startSec, plan.endSec, plan.src);
    else if (plan.kind === "resize") edits.resizeCut(plan.index, plan.src);
    else edits.restoreChunk(plan.index);
  };

  const finishSeamTrimUp = (): boolean => {
    const seamTrim = seamTrimRef.current;
    if (!seamTrim) return false;
    seamTrimRef.current = null;
    setSeamTrimPreview(null);
    commitCutTrimPlan(seamTrim.result?.plan ?? null);
    return true;
  };

  const finishTakeTrimUp = (): boolean => {
    const trim = takeTrimRef.current;
    if (!trim) return false;
    takeTrimRef.current = null;
    setTakeTrimPreview(null);
    commitCutTrimPlan(trim.result?.plan ?? null);
    return true;
  };

  const onUp = () => {
    scrubbingRef.current = false;
    if (finishSfxUp() || finishOverlayUp() || finishBlurUp() || finishBlockUp()) return;
    if (finishSeamTrimUp() || finishTakeTrimUp()) return;
    const drag = dragRef.current;
    if (!drag) return;
    setDragPreview((preview) => {
      if (isEdgeDragMoved(preview, drag)) {
        edits.patchTiming(
          drag.sceneId,
          pinTiming(preview!.startSec, preview!.endSec, pinSourceSec),
        );
      }
      return null;
    });
    dragRef.current = null;
  };
  return attachWindowDragListeners(onMove, onUp);
}

function nudgeBlurRedaction(
  r: { id: string; outStart: number; outEnd: number },
  mode: "move" | "start" | "end",
  deltaSec: number,
  durationSec: number,
  redactions: readonly { id: string; startSec?: number; endSec?: number }[],
  pinSourceSec: ((sec: number) => number) | null | undefined,
  edits: {
    patchRedaction: (id: string, patch: { srcStart: number; srcEnd: number }, base: any) => void;
  },
): void {
  if (durationSec <= 0) return;
  const base = redactions.find((m) => m.id === r.id);
  if (!base) return;
  const minDur = Math.min(0.1, durationSec);
  let outStart = r.outStart;
  let outEnd = r.outEnd;
  if (mode === "move") {
    const span = r.outEnd - r.outStart;
    outStart = Math.max(0, Math.min(durationSec - span, r.outStart + deltaSec));
    outEnd = outStart + span;
  } else if (mode === "start") {
    outStart = Math.max(0, Math.min(r.outEnd - minDur, r.outStart + deltaSec));
  } else {
    outEnd = Math.min(durationSec, Math.max(r.outStart + minDur, r.outEnd + deltaSec));
  }
  const toSrc = (t: number): number =>
    Math.round((pinSourceSec ? pinSourceSec(t) : t) * 1000) / 1000;
  const srcStart = Math.max(0, toSrc(outStart));
  const rawEnd = toSrc(outEnd);
  const minEnd = Math.round((srcStart + Math.max(0.1, outEnd - outStart)) * 1000) / 1000;
  const srcEnd = rawEnd > srcStart + 0.05 ? rawEnd : minEnd;
  edits.patchRedaction(r.id, { srcStart, srcEnd }, base);
}

export function handleBlurBlockKey(
  e: { key: string; shiftKey: boolean; preventDefault: () => void; stopPropagation: () => void },
  r: { id: string; outStart: number; outEnd: number },
  mode: "move" | "start" | "end",
  durationSec: number,
  redactions: readonly { id: string; startSec?: number; endSec?: number }[],
  pinSourceSec: ((sec: number) => number) | null | undefined,
  edits: {
    patchRedaction: (id: string, patch: { srcStart: number; srcEnd: number }, base: any) => void;
  },
  onSelectRedaction?: (id: string) => void,
): void {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    e.stopPropagation();
    onSelectRedaction?.(r.id);
    return;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 0.5 : 0.1;
    nudgeBlurRedaction(
      r,
      mode,
      e.key === "ArrowLeft" ? -step : step,
      durationSec,
      redactions,
      pinSourceSec,
      edits,
    );
  }
}
