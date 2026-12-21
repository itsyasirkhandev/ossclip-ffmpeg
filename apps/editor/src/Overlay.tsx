import React, { useCallback, useEffect, useRef, useState } from "react";
import { safeAreaFor } from "@clipyk/renderer/composition";
import { captionSrcFromAttribute } from "./captionAnchors";
import { type Guide } from "./guides";
import { findEditableFrom, rectOf, sceneRectOf } from "./hitTest";
import { setupOverlayKeyDown } from "./overlayKeyboardHandlers";
import { setupOverlayDragListeners, setupOverlayMouseDown } from "./overlayPointerHandlers";
import { elementBelow } from "./overlayUtils";
import { CaptionEditInput, RedactionOverlayBox, SelectionOverlayBox } from "./OverlayChrome";
import {
  ALWAYS_TRUE,
  EMPTY_REDACTIONS,
  findRedactionAt,
  IDENTITY_FROM_LIVE,
  NOOP_CLOCK_REFUSED,
  sameRect,
  type BoxHandle,
  type CaptionEditState,
  type ElementDragState,
  type ElementPreview,
  type ElResizeState,
  type GraphicPreview,
  type OverlayProps,
  type PipDragState,
  type RectDragState,
  type RedactionDragState,
  type RedactionPreview,
  type Selection,
  type VideoDragState,
  type VideoPreview,
} from "./overlayTypes";

export type {
  BoxHandle,
  ElementPreview,
  GraphicPreview,
  OverlayProps,
  RedactionPreview,
  Selection,
  VideoPreview,
};

function measureCanvasBox(
  stage: HTMLElement | null,
  scale: number | undefined,
  settings: OverlayProps["settings"],
) {
  const host =
    stage?.querySelector(".__remotion-player")?.getBoundingClientRect() ??
    stage?.getBoundingClientRect();
  if (!host || !scale || scale <= 0) return null;
  const w = settings.width * scale;
  const h = settings.height * scale;
  return { left: host.left + (host.width - w) / 2, top: host.top + (host.height - h) / 2, w, h };
}

function trackElementRect(
  measure: () => DOMRect | null,
  setRect: (next: DOMRect | null) => void,
): () => void {
  let raf: number;
  let prev: DOMRect | null | undefined;
  const tick = () => {
    const next = measure();
    if (prev === undefined || !sameRect(prev, next)) {
      prev = next;
      setRect(next);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

function trackSelectionRect(
  stageRef: React.RefObject<HTMLElement>,
  selection: Selection | null,
  setRect: (next: DOMRect | null) => void,
): (() => void) | void {
  if (!selection) {
    setRect(null);
    return;
  }
  return trackElementRect(() => {
    const stage = stageRef.current;
    if (!stage) return null;
    return selection.elementId
      ? rectOf(stage, selection.sceneId, selection.elementId)
      : sceneRectOf(stage, selection.sceneId);
  }, setRect);
}

function trackRedactionRect(
  stageRef: React.RefObject<HTMLElement>,
  redactionSelection: string | null,
  setRect: (next: DOMRect | null) => void,
): (() => void) | void {
  if (!redactionSelection) {
    setRect(null);
    return;
  }
  return trackElementRect(() => {
    const stage = stageRef.current;
    if (!stage) return null;
    const r =
      stage
        .querySelector<HTMLElement>(`[data-redaction-id="${redactionSelection}"]`)
        ?.getBoundingClientRect() ?? null;
    return r && r.width > 0 && r.height > 0 ? r : null;
  }, setRect);
}

function editorOwnsPointerDown(
  stage: HTMLElement,
  e: PointerEvent,
  selectionRef: React.RefObject<Selection | null>,
  boxRef: React.RefObject<HTMLDivElement>,
  redactionSelectionRef: React.RefObject<string | null>,
  redactionBoxRef: React.RefObject<HTMLDivElement>,
): boolean {
  const target = e.target as Node;
  if (selectionRef.current?.elementId && boxRef.current?.contains(target)) return true;
  if (redactionSelectionRef.current && redactionBoxRef.current?.contains(target)) return true;
  const below = elementBelow(e.clientX, e.clientY);
  return (
    findRedactionAt(stage, e.clientX, e.clientY) !== null ||
    findEditableFrom(below) !== null ||
    below?.closest("[data-edit-overlay]") != null
  );
}

function setupPointerDownCapture(
  stageRef: React.RefObject<HTMLElement>,
  selectionRef: React.RefObject<Selection | null>,
  boxRef: React.RefObject<HTMLDivElement>,
  redactionSelectionRef: React.RefObject<string | null>,
  redactionBoxRef: React.RefObject<HTMLDivElement>,
): () => void {
  const onPointerDownCapture = (e: PointerEvent) => {
    const stage = stageRef.current;
    if (!stage || !stage.contains(e.target as Node) || e.altKey || e.button !== 0) return;
    if (
      editorOwnsPointerDown(stage, e, selectionRef, boxRef, redactionSelectionRef, redactionBoxRef)
    ) {
      e.stopPropagation();
    }
  };
  window.addEventListener("pointerdown", onPointerDownCapture, true);
  return () => window.removeEventListener("pointerdown", onPointerDownCapture, true);
}

function setupCaptionDoubleClick(
  stageRef: React.RefObject<HTMLElement>,
  setCaptionEdit: (next: CaptionEditState | null) => void,
): () => void {
  const onDoubleClick = (e: MouseEvent) => {
    const stage = stageRef.current;
    if (!stage || !stage.contains(e.target as Node)) return;
    const word = elementBelow(e.clientX, e.clientY)?.closest<HTMLElement>("[data-caption-word]");
    if (!word) return;
    e.preventDefault();
    const srcStart = captionSrcFromAttribute(word.dataset.captionSrc);
    const was = word.dataset.captionText ?? "";
    if (srcStart === null || !was) return;
    setCaptionEdit({ srcStart, was, draft: was, rect: word.getBoundingClientRect() });
  };
  window.addEventListener("dblclick", onDoubleClick);
  return () => window.removeEventListener("dblclick", onDoubleClick);
}

function useOverlayMediaDragRefs() {
  const redactionBoxRef = useRef<HTMLDivElement>(null);
  const redactionDragRef = useRef<RedactionDragState | null>(null);
  const redactionRafRef = useRef(0);
  const videoDragRef = useRef<VideoDragState | null>(null);
  const videoRafRef = useRef(0);
  const pipDragRef = useRef<PipDragState | null>(null);
  const pipRafRef = useRef(0);
  return {
    redactionBoxRef,
    redactionDragRef,
    redactionRafRef,
    videoDragRef,
    videoRafRef,
    pipDragRef,
    pipRafRef,
  };
}

function useOverlayDragRefs() {
  const media = useOverlayMediaDragRefs();
  const rectDragRef = useRef<RectDragState | null>(null);
  const rectRafRef = useRef(0);
  const rectMoveAltKeyRef = useRef<boolean | null>(null);
  const elResizeRef = useRef<ElResizeState | null>(null);
  const dragRef = useRef<ElementDragState | null>(null);
  const elementRafRef = useRef(0);
  const boxRef = useRef<HTMLDivElement>(null);
  return {
    ...media,
    rectDragRef,
    rectRafRef,
    rectMoveAltKeyRef,
    elResizeRef,
    dragRef,
    elementRafRef,
    boxRef,
  };
}

const ZERO_OFFSET = { dx: 0, dy: 0 };
const EMPTY_GUIDES: Guide[] = [];

function useGenState<T>(
  loadCount: number,
  fallback: T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [slot, setSlot] = useState<{ gen: number; val: T }>({ gen: loadCount, val: fallback });
  const setValue: React.Dispatch<React.SetStateAction<T>> = useCallback(
    (next) =>
      setSlot((prev) => {
        const cur = prev.gen === loadCount ? prev.val : fallback;
        const val = typeof next === "function" ? (next as (p: T) => T)(cur) : next;
        return { gen: loadCount, val };
      }),
    [loadCount, fallback],
  );
  return [slot.gen === loadCount ? slot.val : fallback, setValue];
}

function useOverlayVisualState(loadCount: number) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [redactionBoxRect, setRedactionBoxRect] = useState<DOMRect | null>(null);
  const [rectDragging, setRectDragging] = useGenState<boolean>(loadCount, false);
  const [elDragging, setElDragging] = useGenState<boolean>(loadCount, false);
  const [guides, setGuides] = useGenState<Guide[]>(loadCount, EMPTY_GUIDES);
  const [elResizeFactor, setElResizeFactor] = useGenState<number | null>(loadCount, null);
  const [captionEdit, setCaptionEdit] = useState<CaptionEditState | null>(null);
  const [dragOffset, setDragOffset] = useGenState<{ dx: number; dy: number }>(
    loadCount,
    ZERO_OFFSET,
  );
  return {
    rect,
    setRect,
    redactionBoxRect,
    setRedactionBoxRect,
    rectDragging,
    setRectDragging,
    elDragging,
    setElDragging,
    guides,
    setGuides,
    elResizeFactor,
    setElResizeFactor,
    captionEdit,
    setCaptionEdit,
    dragOffset,
    setDragOffset,
  };
}

function useOverlayTrackEffects(
  stageRef: React.RefObject<HTMLElement>,
  selection: Selection | null,
  setRect: (next: DOMRect | null) => void,
  redactionSelection: string | null,
  setRedactionBoxRect: (next: DOMRect | null) => void,
  selectionRef: React.RefObject<Selection | null>,
  boxRef: React.RefObject<HTMLDivElement>,
  redactionSelectionRef: React.RefObject<string | null>,
  redactionBoxRef: React.RefObject<HTMLDivElement>,
  setCaptionEdit: (next: CaptionEditState | null) => void,
) {
  useEffect(() => trackSelectionRect(stageRef, selection, setRect), [stageRef, selection, setRect]);
  useEffect(
    () => trackRedactionRect(stageRef, redactionSelection, setRedactionBoxRect),
    [stageRef, redactionSelection, setRedactionBoxRect],
  );
  useEffect(
    () =>
      setupPointerDownCapture(
        stageRef,
        selectionRef,
        boxRef,
        redactionSelectionRef,
        redactionBoxRef,
      ),
    [stageRef, selectionRef, boxRef, redactionSelectionRef, redactionBoxRef],
  );
  useEffect(() => setupCaptionDoubleClick(stageRef, setCaptionEdit), [stageRef, setCaptionEdit]);
}

function useOverlaySelectionRefs(
  selection: Selection | null,
  onSelect: OverlayProps["onSelect"],
  redactionSelection: string | null,
) {
  const redactionSelectionRef = useRef(redactionSelection);
  useEffect(() => {
    redactionSelectionRef.current = redactionSelection;
  }, [redactionSelection]);
  const selectionRef = useRef(selection);
  const select = useCallback(
    (next: Selection | null) => {
      selectionRef.current = next;
      onSelect(next);
    },
    [onSelect],
  );
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);
  return { redactionSelectionRef, selectionRef, select };
}

function useOverlayState({
  stageRef,
  selection,
  onSelect,
  edits,
  onSave,
  settings,
  playerRef,
  onTransport,
  onVideoPreview,
  onGraphicPreview,
  onElementPreview,
  cue,
  cues,
  onToggleHelp,
  onRequestDelete,
  fromLive = IDENTITY_FROM_LIVE,
  hasOldClockPreimage = ALWAYS_TRUE,
  toSourceSec = null,
  onClockRefused = NOOP_CLOCK_REFUSED,
  onOverlayPress,
  redactionSelection = null,
  onSelectRedaction,
  activeRedactions = EMPTY_REDACTIONS,
  autoRedactionIds,
  onRedactionPreview,
  cueClock = null,
}: OverlayProps) {
  const lookMode = edits.doc.takeLooks !== undefined;
  const {
    redactionBoxRef,
    redactionDragRef,
    redactionRafRef,
    videoDragRef,
    videoRafRef,
    pipDragRef,
    pipRafRef,
    rectDragRef,
    rectRafRef,
    rectMoveAltKeyRef,
    elResizeRef,
    dragRef,
    elementRafRef,
    boxRef,
  } = useOverlayDragRefs();
  const {
    rect,
    setRect,
    redactionBoxRect,
    setRedactionBoxRect,
    rectDragging,
    setRectDragging,
    elDragging,
    setElDragging,
    guides,
    setGuides,
    elResizeFactor,
    setElResizeFactor,
    captionEdit,
    setCaptionEdit,
    dragOffset,
    setDragOffset,
  } = useOverlayVisualState(edits.loadCount);
  const { redactionSelectionRef, selectionRef, select } = useOverlaySelectionRefs(
    selection,
    onSelect,
    redactionSelection,
  );

  /**
   * The canvas's page-px box. The Player letterboxes its canvas centred
   * inside its container, so the origin is the container centre minus half
   * the scaled composition; `getScale()` is the authoritative size factor
   * (the same reasoning as `pageToComposition` below).
   */
  const canvasBox = useCallback(
    () => measureCanvasBox(stageRef.current, playerRef.current?.getScale(), settings),
    [stageRef, playerRef, settings],
  );

  useOverlayTrackEffects(
    stageRef,
    selection,
    setRect,
    redactionSelection,
    setRedactionBoxRect,
    selectionRef,
    boxRef,
    redactionSelectionRef,
    redactionBoxRef,
    setCaptionEdit,
  );

  // The hit layer itself is `pointer-events: none` (see the returned JSX)
  // so it never blocks the Player's own controls: a click on play/pause or
  // the scrub bar lands on the Player's real DOM, not on this overlay, and
  // therefore never bubbles through a handler attached to the overlay's own
  // node. So selection is driven by a `window`-level `mousedown` listener
  // instead, which inspects `e.target`/coordinates but never calls
  // `preventDefault`/`stopPropagation` on the mouse events — the native
  // click underneath still fires normally for everything the capture
  // listener above chose not to swallow.

  useEffect(
    () =>
      setupOverlayMouseDown({
        stageRef,
        boxRef,
        redactionBoxRef,
        redactionSelectionRef,
        redactionDragRef,
        videoDragRef,
        pipDragRef,
        rectDragRef,
        rectMoveAltKeyRef,
        elResizeRef,
        dragRef,
        selectionRef,
        select,
        setRectDragging,
        setElResizeFactor,
        setDragOffset,
        onElementPreview,
        edits,
        canvasBox,
        cues,
        settings,
        activeRedactions,
        onSelectRedaction,
        onOverlayPress,
        lookMode,
        cueClock,
        playerRef,
        onClockRefused,
      }),
    [
      stageRef,
      select,
      selectionRef,
      redactionSelectionRef,
      edits,
      canvasBox,
      cues,
      settings,
      activeRedactions,
      onSelectRedaction,
      onOverlayPress,
      lookMode,
      cueClock,
      playerRef,
      onClockRefused,
      boxRef,
      redactionBoxRef,
      redactionDragRef,
      videoDragRef,
      pipDragRef,
      rectDragRef,
      rectMoveAltKeyRef,
      elResizeRef,
      dragRef,
      setRectDragging,
      setElResizeFactor,
      setDragOffset,
      onElementPreview,
    ],
  );

  useEffect(() => {
    videoDragRef.current = null;
    pipDragRef.current = null;
    rectDragRef.current = null;
    elResizeRef.current = null;
    dragRef.current = null;
  }, [edits.loadCount, videoDragRef, pipDragRef, rectDragRef, elResizeRef, dragRef]);

  useEffect(
    () =>
      setupOverlayDragListeners({
        stageRef,
        playerRef,
        redactionDragRef,
        redactionRafRef,
        videoDragRef,
        videoRafRef,
        pipDragRef,
        pipRafRef,
        rectDragRef,
        rectRafRef,
        rectMoveAltKeyRef,
        elResizeRef,
        dragRef,
        elementRafRef,
        selectionRef,
        setRectDragging,
        setElDragging,
        setGuides,
        setElResizeFactor,
        setDragOffset,
        edits,
        settings,
        onVideoPreview,
        onGraphicPreview,
        onElementPreview,
        onRedactionPreview,
        canvasBox,
        cues,
      }),
    [
      edits,
      stageRef,
      settings,
      playerRef,
      onVideoPreview,
      onGraphicPreview,
      onElementPreview,
      onRedactionPreview,
      canvasBox,
      cues,
      selectionRef,
      redactionDragRef,
      redactionRafRef,
      videoDragRef,
      videoRafRef,
      pipDragRef,
      pipRafRef,
      rectDragRef,
      rectRafRef,
      rectMoveAltKeyRef,
      elResizeRef,
      dragRef,
      elementRafRef,
      setRectDragging,
      setElDragging,
      setGuides,
      setElResizeFactor,
      setDragOffset,
    ],
  );

  // Element INLINE editing is gone (R12 §49, the author's call): the
  // floating input painted over the element while the un-edited render was
  // still visible behind it, so you judged a mixture of old pixels and new
  // value. Text edits live in the Inspector's panel now — which also covers
  // the array-backed line-N/node-N/message-N ids via buildArrayPatch, so
  // nothing the double-click could reach was lost. Caption words keep THEIR
  // double-click below: that flow edits a different document (the caption
  // stream), positions beside the word rather than over a graphic, and §49
  // explicitly left it as its own decision.

  // Double-click on a caption word opens an in-place retype (PLAN Task 7,
  // scope (a): 1:1 text swap, timing untouched). Window-level because the
  // caption spans live inside the Player's DOM, not the overlay's. Resolved
  // through the `elementBelow` WALK, not a bare elementFromPoint (R15 §57):
  // the Player's transport strip keeps pointer events even while faded out,
  // and in a short preview (landscape at the old fixed width) it covered the
  // exact band captions sit in — the bare hit returned the transport's div
  // and the retype never opened. The walk drills through pointer-eating
  // layers but STOPS at real controls (buttons, inputs), so a double-click
  // on the transport's own buttons stays the Player's (§57b).

  useEffect(
    () =>
      setupOverlayKeyDown({
        select,
        edits,
        captionEdit,
        onSave,
        playerRef,
        stageRef,
        onTransport,
        cue,
        cues,
        settings,
        onToggleHelp,
        onRequestDelete,
        fromLive,
        hasOldClockPreimage,
        toSourceSec,
        onClockRefused,
        autoRedactionIds,
        onSelectRedaction,
        selectionRef,
        redactionSelectionRef,
        lookMode,
        cueClock,
      }),
    [
      select,
      edits,
      captionEdit,
      onSave,
      playerRef,
      stageRef,
      onTransport,
      cue,
      cues,
      settings,
      onToggleHelp,
      onRequestDelete,
      fromLive,
      hasOldClockPreimage,
      toSourceSec,
      onClockRefused,
      autoRedactionIds,
      onSelectRedaction,
      selectionRef,
      redactionSelectionRef,
      onOverlayPress,
      lookMode,
      cueClock,
    ],
  );

  return {
    rect,
    redactionBoxRect,
    redactionBoxRef,
    rectDragging,
    elDragging,
    guides,
    elResizeFactor,
    captionEdit,
    setCaptionEdit,
    dragOffset,
    boxRef,
  };
}

export const Overlay: React.FC<OverlayProps> = (props) => {
  const {
    rect,
    redactionBoxRect,
    redactionBoxRef,
    rectDragging,
    elDragging,
    guides,
    elResizeFactor,
    captionEdit,
    setCaptionEdit,
    dragOffset,
    boxRef,
  } = useOverlayState(props);
  const { selection, edits, settings, cue, redactionSelection = null } = props;
  const showSafeArea = dragOffset.dx !== 0 || dragOffset.dy !== 0 || elDragging || rectDragging;
  const safeArea = showSafeArea ? safeAreaFor(settings) : null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {safeArea ? (
        <div
          data-testid="safe-area-guide"
          style={{
            position: "absolute",
            left: `${safeArea.left * 100}%`,
            top: `${safeArea.top * 100}%`,
            right: `${safeArea.right * 100}%`,
            bottom: `${safeArea.bottom * 100}%`,
            border: "1px dashed rgba(255, 225, 77, 0.45)",
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.18)",
            pointerEvents: "none",
          }}
        />
      ) : null}
      {guides.map((g) => (
        <div
          key={g.axis}
          data-testid={`guide-${g.axis}`}
          style={{
            position: "absolute",
            pointerEvents: "none",
            background: "#FFE14D",
            ...(g.axis === "x"
              ? { left: `${g.at * 100}%`, top: 0, bottom: 0, width: 1 }
              : { top: `${g.at * 100}%`, left: 0, right: 0, height: 1 }),
          }}
        />
      ))}
      {rect && selection ? (
        <SelectionOverlayBox
          boxRef={boxRef}
          rect={rect}
          selection={selection}
          dragOffset={dragOffset}
          elResizeFactor={elResizeFactor}
          cue={cue}
        />
      ) : null}
      {redactionBoxRect && redactionSelection ? (
        <RedactionOverlayBox
          redactionBoxRef={redactionBoxRef}
          redactionBoxRect={redactionBoxRect}
          redactionSelection={redactionSelection}
        />
      ) : null}
      {captionEdit ? (
        <CaptionEditInput
          captionEdit={captionEdit}
          onDraftChange={(draft) => setCaptionEdit((prev) => (prev ? { ...prev, draft } : null))}
          onCommit={(trimmed) => edits.patchCaption(captionEdit.srcStart, trimmed, captionEdit.was)}
          onCancel={() => setCaptionEdit(null)}
        />
      ) : null}
    </div>
  );
};
