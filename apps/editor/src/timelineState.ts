import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import type {
  KeptSpan,
  Redaction,
  ResolvedRedaction,
  ResolvedScreenFocus,
  SceneCue,
  Segment,
  TimeMap,
  ZoomRegion,
} from "@clipyk/core/browser";
import { type RemovalSeam } from "./cleanup";
import type { OverlayMarker, SuggestionChip } from "./overlayLane";
import type { Selection } from "./Overlay";
import { selectedPiece } from "./takeLookTarget";
import type { SfxMarker, SfxWordAnchor } from "./sfxLane";
import type { SfxPlaybackMarker } from "./sfxPlayback";
import {
  setupTimelineDragListeners,
  type BlockPress,
  type BlurDragState,
  type BlurPressState,
  type DragPreviewState,
  type DragState,
  type OverlayDragState,
  type OverlayPressState,
  type SeamTrimDragState,
  type SeamTrimPreviewState,
  type SfxDragState,
  type TakeTrimDragState,
  type TakeTrimPreviewState,
  type SfxPressState,
} from "./timelineDrag";
import { useSfxPreview, useTakeThumbs } from "./timelineMediaHooks";
import { clampZoom, timeAtX, zoomedScrollLeft } from "./timing";
import type { useEdits } from "./useEdits";
import { NO_SOUNDS } from "./timelineStyles";

/** One `doc.cuts` entry, as far as the Timeline needs it — mirrors
 * `OverrideDoc["cuts"][number]` structurally without importing the whole
 * schema module into a presentation component. */
export interface CutEntry {
  startSec: number;
  endSec: number;
  /** Present once produce has actually resolved and applied this cut (PLAN
   * 2026-08-04 Task 4c fix wave, review finding 1) — see the two rendering
   * modes below `cuts.map` for why this key changes what gets drawn. */
  src?: { startSec: number; endSec: number };
}

export interface TimelineProps {
  /** The LIVE (override-applied) cues — same array the Player renders from. */
  cues: readonly SceneCue[];
  /**
   * User cuts (`doc.cuts`, PLAN 2026-08-04 Task 4c). Two rendering modes,
   * keyed on `src` (review fix wave, finding 1) — see the `cuts.map` below
   * for the full reasoning. Optional and defaulted so every existing caller
   * (and test) that predates this prop keeps compiling unchanged.
   */
  cuts?: readonly CutEntry[];
  /**
   * The CURRENT render-props' spans (source↔output mapping) — needed only to
   * place an ALREADY-APPLIED cut's seam marker at its true position in
   * today's output via `sourceToOutputClamped`. Optional/defaulted to `[]`
   * for the same back-compat reason as `cuts`; harmless when omitted — an
   * applied cut with no spans to place it against draws NO seam at all
   * (the `cuts.map` guard below skips it outright), never a misleading one
   * at `sourceToOutputClamped`'s empty-array fallback position (0%, the
   * timeline's very start — not a real answer, just where the lookup gives
   * up; a clickable Restore target there would be actively wrong, worse
   * than no seam, per the re-review's Minor).
   */
  spans?: readonly KeptSpan[];
  /**
   * Produce's labeled cutlist PROPOSAL (`production.cutlistProposed`, via
   * GET /api/cleanup) — cut review step 2's seams, toggleable since step 3.
   * Every `remove` span draws as a reason-coloured seam marker at its output
   * position; clicking a vetoable one toggles its veto (`edits.toggleKept`),
   * and a vetoed seam renders hollow. Since step 4 the `spans`/`durationSec`
   * this component receives are the LIVE (post-veto) ones, so a vetoed
   * seam's position is inside the revived material the player now plays.
   * Optional/defaulted like `cuts`/`spans` so existing callers keep
   * compiling unchanged.
   */
  cleanup?: readonly Segment[];
  durationSec: number;
  fps: number;
  playerRef: React.RefObject<PlayerRef | null>;
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
  edits: ReturnType<typeof useEdits>;
  cueClock?: TimeMap | null;
  /** The served video URL (R20 §97) — feeds the take filmstrips. Optional:
   * without it (or when the file 404s) blocks simply stay flat panels. */
  videoSrc?: string;
  /** Output→source time, through the spans — a filmstrip frame must come
   * from the SOURCE second actually playing at that point of the cut. */
  toSourceSec?: (outSec: number) => number;
  /**
   * LIVE-clock output seconds → SOURCE seconds, for the timing PIN a drag
   * commits (`SceneTimingSchema`; Inspector's prop of the same name is the
   * cut writers' version of this). App threads
   * `previewClockMappers(liveRecut).toSourceSec`, which is exact under a
   * live veto and the spans' own conversion without one.
   *
   * Deliberately NOT `toSourceSec` above, close as the two look: that one is
   * the FILMSTRIP's lookup and answers the first span's `srcIn` for any time
   * outside the spans, because a thumbnail is allowed to fall back to
   * something plausible. A pin is the doc's authoritative anchor, so it gets
   * the clock's own conversion or none at all (`pinTiming` falls back to a
   * legacy old-clock write when this is absent).
   */
  pinSourceSec?: ((sec: number) => number) | null;
  /**
   * OLD-clock output seconds → the live (player) clock this ruler draws
   * (cut review step 4 follow-up, the struck band's DISPLAY half): a
   * NOT-YET-APPLIED cut's `startSec`/`endSec` speak the LAST RENDER's own
   * output seconds (the `OverrideDocSchema.cuts` contract the writers now
   * hold to), but under a live cleanup veto `durationSec`/`spans` here are
   * the re-cut NEW clock — unmapped, a band past a revived pause strikes
   * through content the revived seconds off its true window. App threads
   * `previewClockMappers(liveRecut).toLive`, exact for every live veto
   * (vetoes only ADD time back). Identity default, same back-compat rule as
   * `toSourceSec`; the APPLIED-cut seam never needs it — that one places by
   * `src` through the live `spans` already.
   */
  toLive?: (sec: number) => number;
  /**
   * "This source range is now playing again" (Phase A, 2026-08-26) — called
   * AFTER the keep/dismiss dispatch that revived it, so App can re-decode
   * the span and correct the caption stamps whisper got wrong over material
   * the first pass had cut.
   *
   * ONLY WHEN MATERIAL CAME BACK. A click on an ALREADY-vetoed seam
   * re-removes it, and re-decoding audio that is about to leave the cut
   * again is work whose result nothing can display — worse, it would fire a
   * request on every toggle of a chip the user is flipping back and forth.
   * The `seam.vetoed` guard at the call sites is that rule.
   * Optional/defaulted, the `toSourceSec` back-compat rule: every existing
   * caller (and test) predating it keeps compiling.
   */
  onRevived?: (srcIn: number, srcOut: number) => void;
  /**
   * The sound-effect lane (Phase 4, 2026-08-29): the plan ∩ overrides merge,
   * already resolved to output instants (`sfxLaneMarkers`).
   *
   * NULL/absent means this production has no `sfx` plan at all, and the lane
   * is not drawn — no row, no palette, nothing: produce only applies the
   * override layer when a plan exists (`if (sfxPlan)`, produce.ts), so an
   * effect added here would be silently dropped at render time. An EMPTY array
   * is a different fact — a plan whose placements are all on cut words — and
   * still draws the (empty) lane, so the feature stays where the user left it.
   */
  sfxMarkers?: readonly SfxMarker[] | null;
  /** Snap targets for a marker drag: every transcript word still in the
   * output, at its output instant (`sfxWordAnchors`). A drag with none of
   * these to land on writes nothing — a marker is anchored to a WORD, never to
   * a second. */
  sfxWords?: readonly SfxWordAnchor[];
  /** The selected marker's doc key, or null — the SFX namespace's half of the
   * one-selection-at-a-time rule App owns. */
  sfxSelected?: string | null;
  onSelectSfx?: (key: string | null) => void;
  redactions?: readonly Redaction[];
  resolvedRedactions?: readonly ResolvedRedaction[];
  redactionSelected?: string | null;
  onSelectRedaction?: (id: string | null) => void;
  zoomRegions?: readonly ZoomRegion[];
  screenFocus?: readonly ResolvedScreenFocus[];
  zoomRegionSelected?: string | null;
  onSelectZoomRegion?: (id: string | null) => void;
  onAddZoom?: () => void;
  onAutoZoom?: () => void;
  overlayMarkers?: readonly OverlayMarker[] | null;
  overlayWords?: readonly SfxWordAnchor[];
  overlaySelected?: string | null;
  onSelectOverlay?: (id: string | null) => void;
  overlaySounds?: readonly SfxPlaybackMarker[];
  onAddOverlayAt?: (sec: number) => void;
  onFindOverlayMatches?: (opts?: {
    includeRemoved?: boolean;
  }) => Promise<string | { message: string; skippedRemoved: number }>;
  suggestionChips?: readonly SuggestionChip[];
  onOpenSuggestion?: (id: string, anchor: { left: number; top: number }) => void;
}

export const IDENTITY_TO_LIVE = (sec: number): number => sec;
const EMPTY_SFX_WORDS: NonNullable<TimelineProps["sfxWords"]> = [];
export const EMPTY_REDACTIONS: NonNullable<TimelineProps["redactions"]> = [];
export const EMPTY_RESOLVED_REDACTIONS: NonNullable<TimelineProps["resolvedRedactions"]> = [];
export const EMPTY_SPANS: Exclude<TimelineProps["spans"], null | undefined> = [];
export const EMPTY_CUTS: NonNullable<TimelineProps["cuts"]> = [];
export const EMPTY_CLEANUP: Exclude<TimelineProps["cleanup"], null | undefined> = [];
function setupTimelineWheel(
  scroller: HTMLDivElement | null,
  zoomRef: React.MutableRefObject<number>,
  applyZoom: (next: number, anchorClientX?: number) => void,
): (() => void) | void {
  if (!scroller) return;
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      applyZoom(zoomRef.current * Math.exp(-e.deltaY * 0.01), e.clientX);
    } else if (scroller.scrollWidth > scroller.clientWidth) {
      e.preventDefault();
      scroller.scrollLeft += e.deltaY + e.deltaX;
    }
  };
  scroller.addEventListener("wheel", onWheel, { passive: false });
  return () => scroller.removeEventListener("wheel", onWheel);
}

function subscribePlayerFrame(
  player: PlayerRef | null,
  setFrame: (frame: number) => void,
): (() => void) | void {
  if (!player) return;
  setFrame(player.getCurrentFrame());
  const onFrame = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
  player.addEventListener("frameupdate", onFrame);
  return () => player.removeEventListener("frameupdate", onFrame);
}

function scrollPlayheadIntoView(
  scroller: HTMLDivElement | null,
  frame: number,
  fps: number,
  durationSec: number,
): void {
  if (!scroller || durationSec <= 0 || scroller.scrollWidth <= scroller.clientWidth) return;
  const x = (frame / fps / durationSec) * scroller.scrollWidth;
  const { scrollLeft, clientWidth } = scroller;
  if (x < scrollLeft || x > scrollLeft + clientWidth) {
    scroller.scrollLeft = Math.max(
      0,
      Math.min(scroller.scrollWidth - clientWidth, x - clientWidth * 0.1),
    );
  }
}

function scrollSelectionIntoView(
  scroller: HTMLDivElement | null,
  sceneId: string,
  piece: SceneCue | null,
): void {
  const selector =
    piece !== null
      ? `[data-testid="timeline-block-${piece.id}"][data-piece-start="${piece.startSec.toFixed(3)}"]`
      : `[data-testid="timeline-block-${sceneId}"]`;
  const block = scroller?.querySelector<HTMLElement>(selector);
  block?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
}

function useTimelineCoreRefs(playerRef: TimelineProps["playerRef"]) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const scrubbingRef = useRef(false);
  const blockPressRef = useRef<BlockPress | null>(null);
  const lastPageRef = useRef(0);
  const [frame, setFrame] = useState(0);
  const frameRef = useRef(frame);
  useEffect(() => {
    frameRef.current = frame;
  }, [frame]);
  useEffect(() => subscribePlayerFrame(playerRef.current, setFrame), [playerRef]);
  return { trackRef, dragRef, scrubbingRef, blockPressRef, lastPageRef, frame, setFrame, frameRef };
}

function useTimelineOverlayState() {
  const overlayPressRef = useRef<OverlayPressState | null>(null);
  const [overlayDrag, setOverlayDrag] = useState<OverlayDragState | null>(null);
  const overlayDragRef = useRef(overlayDrag);
  useEffect(() => {
    overlayDragRef.current = overlayDrag;
  }, [overlayDrag]);
  const [overlayMenu, setOverlayMenu] = useState<{ x: number; y: number; sec: number } | null>(
    null,
  );
  const [overlayMatching, setOverlayMatching] = useState(false);
  const [overlayMatchStatus, setOverlayMatchStatus] = useState<string | null>(null);
  const [overlaySkippedRemoved, setOverlaySkippedRemoved] = useState(0);
  return {
    overlayPressRef,
    overlayDrag,
    setOverlayDrag,
    overlayDragRef,
    overlayMenu,
    setOverlayMenu,
    overlayMatching,
    setOverlayMatching,
    overlayMatchStatus,
    setOverlayMatchStatus,
    overlaySkippedRemoved,
    setOverlaySkippedRemoved,
  };
}

function useTimelineAuxState() {
  const [chipMenu, setChipMenu] = useState<{ x: number; y: number; seam: RemovalSeam } | null>(
    null,
  );
  const sfxPressRef = useRef<SfxPressState | null>(null);
  const [sfxDrag, setSfxDrag] = useState<SfxDragState | null>(null);
  const sfxDragRef = useRef(sfxDrag);
  useEffect(() => {
    sfxDragRef.current = sfxDrag;
  }, [sfxDrag]);
  const blurPressRef = useRef<BlurPressState | null>(null);
  const [blurDrag, setBlurDrag] = useState<BlurDragState | null>(null);
  const blurDragRef = useRef(blurDrag);
  useEffect(() => {
    blurDragRef.current = blurDrag;
  }, [blurDrag]);
  const ov = useTimelineOverlayState();
  return {
    chipMenu,
    setChipMenu,
    sfxPressRef,
    sfxDrag,
    setSfxDrag,
    sfxDragRef,
    ...ov,
    blurPressRef,
    blurDrag,
    setBlurDrag,
    blurDragRef,
  };
}

function useTimelineZoom() {
  const [zoom, setZoom] = useState(1);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const zoomAnchorRef = useRef<{ prevZoom: number; anchorX: number } | null>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  const applyZoom = useCallback((next: number, anchorClientX?: number) => {
    const scroller = scrollerRef.current;
    const clamped = clampZoom(next);
    const prev = zoomRef.current;
    if (clamped !== prev && scroller) {
      const r = scroller.getBoundingClientRect();
      zoomAnchorRef.current = {
        prevZoom: prev,
        anchorX: anchorClientX !== undefined ? anchorClientX - r.left : r.width / 2,
      };
    }
    setZoom(clamped);
  }, []);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const anchor = zoomAnchorRef.current;
    if (!scroller || !anchor) return;
    zoomAnchorRef.current = null;
    scroller.scrollLeft = zoomedScrollLeft(
      anchor.prevZoom,
      zoom,
      scroller.clientWidth,
      scroller.scrollLeft,
      anchor.anchorX,
    );
  }, [zoom]);
  useEffect(() => setupTimelineWheel(scrollerRef.current, zoomRef, applyZoom), [applyZoom]);
  return { zoom, setZoom, scrollerRef, applyZoom };
}

function useTimelineMedia(props: TimelineProps) {
  const {
    cues,
    videoSrc,
    toSourceSec,
    playerRef,
    fps,
    sfxMarkers = null,
    overlaySounds = NO_SOUNDS,
  } = props;
  const takeThumbTimes = React.useMemo(
    () =>
      toSourceSec
        ? cues
            .filter((c) => c.kind === "plain")
            .map((c) => toSourceSec((c.startSec + c.endSec) / 2))
        : [],
    [cues, toSourceSec],
  );
  const takeThumbs = useTakeThumbs(videoSrc, takeThumbTimes);
  const [sfxPreview, setSfxPreview] = useState(true);
  const previewMarkers = React.useMemo<readonly SfxPlaybackMarker[] | null>(() => {
    if (sfxMarkers === null && overlaySounds.length === 0) return null;
    return [...(sfxMarkers ?? []), ...overlaySounds].toSorted((a, b) => a.atSec - b.atSec);
  }, [sfxMarkers, overlaySounds]);
  useSfxPreview(playerRef, fps, previewMarkers, sfxPreview);
  return { takeThumbs, sfxPreview, setSfxPreview };
}

function readTrackContentX(
  trackRef: React.RefObject<HTMLDivElement | null>,
  e: React.MouseEvent,
): number | null {
  e.stopPropagation();
  e.preventDefault();
  const track = trackRef.current;
  return track ? e.clientX - track.getBoundingClientRect().left : null;
}

function useTimelineTrimControls(
  trackRef: React.RefObject<HTMLDivElement | null>,
  pinSourceSec: ((sec: number) => number) | null,
) {
  const takeTrimRef = useRef<TakeTrimDragState | null>(null);
  const [takeTrimPreview, setTakeTrimPreview] = useState<TakeTrimPreviewState>(null);
  const seamTrimRef = useRef<SeamTrimDragState | null>(null);
  const [seamTrimPreview, setSeamTrimPreview] = useState<SeamTrimPreviewState>(null);

  const beginTakeTrim = useCallback(
    (cue: SceneCue, edge: "start" | "end") => (e: React.MouseEvent) => {
      const startContentX = readTrackContentX(trackRef, e);
      if (startContentX === null || !pinSourceSec) return;
      const takeSrcStart = pinSourceSec(cue.startSec + 1e-3) - 1e-3;
      takeTrimRef.current = {
        sceneId: cue.id,
        pieceStart: cue.startSec,
        edge,
        startContentX,
        take: { startSec: cue.startSec, endSec: cue.endSec },
        takeSrcStart,
        result: null,
      };
      setTakeTrimPreview({
        sceneId: cue.id,
        pieceStart: cue.startSec,
        startSec: cue.startSec,
        endSec: cue.endSec,
      });
    },
    [trackRef, pinSourceSec],
  );

  const beginSeamTrim = useCallback(
    (
      index: number,
      side: "start" | "end",
      src: { startSec: number; endSec: number },
      spans: readonly KeptSpan[],
      seamSec: number,
    ) =>
      (e: React.MouseEvent) => {
        const startContentX = readTrackContentX(trackRef, e);
        if (startContentX === null) return;
        seamTrimRef.current = {
          index,
          side,
          src: { startSec: src.startSec, endSec: src.endSec },
          spans,
          seamSec,
          startContentX,
          result: null,
        };
        setSeamTrimPreview({ index, seamSec, deltaSec: 0, mode: null });
      },
    [trackRef],
  );

  return {
    takeTrimRef,
    takeTrimPreview,
    setTakeTrimPreview,
    beginTakeTrim,
    seamTrimRef,
    seamTrimPreview,
    setSeamTrimPreview,
    beginSeamTrim,
  };
}

function resolveLookPiece(
  lookMode: boolean,
  cues: readonly SceneCue[],
  selection: Selection | null,
  cueClock: TimeMap | null,
): SceneCue | null | undefined {
  return lookMode && selection?.pieceExtent !== undefined
    ? selectedPiece(cues, selection, cueClock)
    : undefined;
}

function useTimelineAutoScroll(args: {
  core: ReturnType<typeof useTimelineCoreRefs>;
  scrollerRef: React.RefObject<HTMLDivElement>;
  fps: number;
  durationSec: number;
  selection: Selection | null;
  lookMode: boolean;
  cues: readonly SceneCue[];
  cueClock: TimeMap | null;
}) {
  const { core, scrollerRef, fps, durationSec, selection, lookMode, cues, cueClock } = args;
  const selectionCtxRef = useRef({ lookMode, cues, cueClock });

  useEffect(() => {
    selectionCtxRef.current = { lookMode, cues, cueClock };
  }, [lookMode, cues, cueClock]);

  useEffect(() => {
    const busy =
      core.scrubbingRef.current ||
      core.blockPressRef.current !== null ||
      core.dragRef.current !== null;
    if (!busy) scrollPlayheadIntoView(scrollerRef.current, core.frame, fps, durationSec);
  }, [
    core.frame,
    fps,
    durationSec,
    core.scrubbingRef,
    core.blockPressRef,
    core.dragRef,
    scrollerRef,
  ]);

  useEffect(() => {
    const busy =
      core.scrubbingRef.current ||
      core.blockPressRef.current !== null ||
      core.dragRef.current !== null;
    if (!busy && selection) {
      const ctx = selectionCtxRef.current;
      const piece =
        ctx.lookMode && selection.pieceExtent !== undefined
          ? selectedPiece(ctx.cues, selection, ctx.cueClock)
          : null;
      scrollSelectionIntoView(scrollerRef.current, selection.sceneId, piece);
    }
  }, [selection, core.scrubbingRef, core.blockPressRef, core.dragRef, scrollerRef]);
}

export function useTimelineState(props: TimelineProps) {
  const {
    cues,
    durationSec,
    fps,
    playerRef,
    selection,
    edits,
    cueClock = null,
    pinSourceSec = null,
    sfxWords = EMPTY_SFX_WORDS,
    overlayWords = EMPTY_SFX_WORDS,
    redactions = EMPTY_REDACTIONS,
  } = props;
  const lookMode = edits.doc.takeLooks !== undefined;
  const lookPiece = resolveLookPiece(lookMode, cues, selection, cueClock);
  const core = useTimelineCoreRefs(playerRef);
  const aux = useTimelineAuxState();
  const zoomState = useTimelineZoom();
  const media = useTimelineMedia(props);
  const [dragPreview, setDragPreview] = useState<DragPreviewState>(null);
  const trim = useTimelineTrimControls(core.trackRef, pinSourceSec);

  useTimelineAutoScroll({
    core,
    scrollerRef: zoomState.scrollerRef,
    fps,
    durationSec,
    selection,
    lookMode,
    cues,
    cueClock,
  });

  const seekTrack = useCallback(
    (clientX: number) => {
      const track = core.trackRef.current;
      if (!track || durationSec <= 0) return;
      const r = track.getBoundingClientRect();
      playerRef.current?.seekTo(Math.round(timeAtX(clientX, r.left, r.width, durationSec) * fps));
    },
    [playerRef, durationSec, fps, core.trackRef],
  );

  const beginEdgeDrag = useCallback(
    (cue: SceneCue, edge: "start" | "end") => (e: React.MouseEvent) => {
      const startContentX = readTrackContentX(core.trackRef, e);
      if (startContentX === null) return;
      core.dragRef.current = {
        sceneId: cue.id,
        edge,
        startContentX,
        origStart: cue.startSec,
        origEnd: cue.endSec,
      };
      setDragPreview({
        sceneId: cue.id,
        startSec: cue.startSec,
        endSec: cue.endSec,
        snapped: null,
      });
    },
    [core.trackRef, core.dragRef],
  );

  useEffect(
    () =>
      setupTimelineDragListeners({
        cues,
        durationSec,
        edits,
        seekTrack,
        fps,
        pinSourceSec,
        sfxWords,
        redactions,
        trackRef: core.trackRef,
        dragRef: core.dragRef,
        scrubbingRef: core.scrubbingRef,
        blockPressRef: core.blockPressRef,
        frameRef: core.frameRef,
        sfxPressRef: aux.sfxPressRef,
        sfxDragRef: aux.sfxDragRef,
        overlayPressRef: aux.overlayPressRef,
        overlayDragRef: aux.overlayDragRef,
        setOverlayDrag: aux.setOverlayDrag,
        overlayWords,
        blurPressRef: aux.blurPressRef,
        blurDragRef: aux.blurDragRef,
        setSfxDrag: aux.setSfxDrag,
        setBlurDrag: aux.setBlurDrag,
        setDragPreview,
        takeTrimRef: trim.takeTrimRef,
        setTakeTrimPreview: trim.setTakeTrimPreview,
        seamTrimRef: trim.seamTrimRef,
        setSeamTrimPreview: trim.setSeamTrimPreview,
        scrollerRef: zoomState.scrollerRef,
        lastPageRef: core.lastPageRef,
      }),
    [
      cues,
      durationSec,
      edits,
      seekTrack,
      fps,
      pinSourceSec,
      sfxWords,
      overlayWords,
      redactions,
      aux.overlayPressRef,
      aux.overlayDragRef,
      aux.setOverlayDrag,
      core.trackRef,
      core.dragRef,
      core.scrubbingRef,
      core.blockPressRef,
      core.frameRef,
      core.lastPageRef,
      aux.sfxPressRef,
      aux.sfxDragRef,
      aux.blurPressRef,
      aux.blurDragRef,
      aux.setSfxDrag,
      aux.setBlurDrag,
      trim.takeTrimRef,
      trim.setTakeTrimPreview,
      trim.seamTrimRef,
      trim.setSeamTrimPreview,
      zoomState.scrollerRef,
    ],
  );

  return {
    ...core,
    ...aux,
    ...zoomState,
    ...media,
    ...trim,
    lookMode,
    lookPiece,
    dragPreview,
    setDragPreview,
    seekTrack,
    beginEdgeDrag,
  };
}
export type TimelineState = ReturnType<typeof useTimelineState>;
