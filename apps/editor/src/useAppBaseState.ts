import type React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import type { CaptionKeyMigration, Redaction, Segment } from "@clipyk/core/browser";
import type { AddGraphicCheck, AddGraphicWord } from "./addedGraphics";
import { unseenRefusal, useEdits } from "./useEdits";
import type { SfxLibrarySound, SfxPlan } from "./sfxLane";
import type { OverlayPlan, OverlayTrayRequest } from "./overlayLane";
import type { OverlayImageBoxHandle, OverlayRectPreview } from "./OverlayImageBox";
import type {
  ElementPreview,
  GraphicPreview,
  RedactionPreview,
  Selection,
  VideoPreview,
} from "./Overlay";
import type { RunInfo } from "./Inspector";
import { EMPTY_LUT_MENU, type LutMenu } from "./colorPanel";
import type { DeletePlan } from "./deleteScene";
import type { DeleteWordsPlan } from "./deleteWords";
import type { RenderState } from "./renderStatus";
import { attachWindowDragListeners } from "./editorApi";
import {
  STAGE_PAD,
  TRANSCRIPT_WIDTH_KEY,
  clampTranscriptWidth,
  type RawRenderProps,
} from "./appTypes";

type GraphicModalState =
  | {
      mode: "add";
      words: AddGraphicWord[];
      check: AddGraphicCheck;
      baseIds: string[];
      done: (added: boolean) => void;
    }
  | { mode: "edit"; rootId: string; opener: HTMLElement | null };

function useClockRefusedNotice(lastRefusal: ReturnType<typeof useEdits>["lastRefusal"]) {
  const [manualClockRefusedNotice, setManualClockRefusedNotice] = useState<string | null>(null);
  const [dismissedRefusalSeq, setDismissedRefusalSeq] = useState(0);
  const clockRefusedNotice =
    manualClockRefusedNotice ?? unseenRefusal(lastRefusal, dismissedRefusalSeq);
  const setClockRefusedNotice = useCallback(
    (next: string | null) => {
      setManualClockRefusedNotice(next);
      if (next === null && lastRefusal !== null) {
        setDismissedRefusalSeq(lastRefusal.seq);
      }
    },
    [lastRefusal],
  );
  return { clockRefusedNotice, setClockRefusedNotice };
}

function useAppNoticeFlags(edits: ReturnType<typeof useEdits>) {
  const editsDirtyRef = useRef(edits.dirty);
  useEffect(() => {
    editsDirtyRef.current = edits.dirty;
  }, [edits.dirty]);
  const [dirtyDiscardedNotice, setDirtyDiscardedNotice] = useState(false);
  const [saveBlockedNotice, setSaveBlockedNotice] = useState(false);
  const [renderRefusedNotice, setRenderRefusedNotice] = useState<string | null>(null);
  const { clockRefusedNotice, setClockRefusedNotice } = useClockRefusedNotice(edits.lastRefusal);
  const [captionMigrationLoss, setCaptionMigrationLoss] = useState<
    CaptionKeyMigration["unresolved"]
  >([]);
  const [renderCaptionLoss, setRenderCaptionLoss] = useState<string[]>([]);
  const captionsRef = useRef(edits.doc.captions);
  useEffect(() => {
    captionsRef.current = edits.doc.captions;
  }, [edits.doc.captions]);
  return {
    editsDirtyRef,
    dirtyDiscardedNotice,
    setDirtyDiscardedNotice,
    saveBlockedNotice,
    setSaveBlockedNotice,
    renderRefusedNotice,
    setRenderRefusedNotice,
    clockRefusedNotice,
    setClockRefusedNotice,
    captionMigrationLoss,
    setCaptionMigrationLoss,
    renderCaptionLoss,
    setRenderCaptionLoss,
    captionsRef,
  };
}

function useAppDismissals() {
  const [dismissedDrops, setDismissedDropsState] = useState<string | null>(() => {
    try {
      return localStorage.getItem("clipyk-dismissed-drops");
    } catch {
      return null;
    }
  });
  const setDismissedDrops = useCallback((sig: string | null) => {
    setDismissedDropsState(sig);
    try {
      if (sig === null) localStorage.removeItem("clipyk-dismissed-drops");
      else localStorage.setItem("clipyk-dismissed-drops", sig);
    } catch {
      // Blocked storage — the dismissal still holds for this session.
    }
  }, []);
  const [dismissedMigration, setDismissedMigrationState] = useState<string | null>(() => {
    try {
      return localStorage.getItem("clipyk-dismissed-migration");
    } catch {
      return null;
    }
  });
  const setDismissedMigration = useCallback((sig: string) => {
    setDismissedMigrationState(sig);
    try {
      localStorage.setItem("clipyk-dismissed-migration", sig);
    } catch {
      // Blocked storage — session-only dismissal, the old behavior.
    }
  }, []);
  return { dismissedDrops, setDismissedDrops, dismissedMigration, setDismissedMigration };
}

function useSfxLibraryState() {
  const [sfxLibrary, setSfxLibrary] = useState<SfxLibrarySound[]>([]);
  useEffect(() => {
    const onSfxChanged = (e: Event) => {
      const detail = (e as CustomEvent<SfxLibrarySound[] | undefined>).detail;
      if (Array.isArray(detail)) setSfxLibrary(detail);
    };
    window.addEventListener("clipyk:sfx-library-changed", onSfxChanged);
    return () => window.removeEventListener("clipyk:sfx-library-changed", onSfxChanged);
  }, []);
  return [sfxLibrary, setSfxLibrary] as const;
}

function useAppProjectData() {
  const [renderProps, setRenderProps] = useState<RawRenderProps | null>(null);
  const [runInfo, setRunInfo] = useState<RunInfo | null>(null);
  const [cleanupCutlist, setCleanupCutlist] = useState<Segment[]>([]);
  const [transcriptDoc, setTranscriptDoc] = useState<{
    language: string;
    words: { text: string; start: number; end: number }[];
  } | null>(null);
  const [sfxPlan, setSfxPlan] = useState<{
    sfx: SfxPlan | null;
    words: { text: string; start: number; end: number }[] | null;
  }>({ sfx: null, words: null });
  const [sfxLibrary, setSfxLibrary] = useSfxLibraryState();
  const [lutMenu, setLutMenu] = useState<LutMenu>(EMPTY_LUT_MENU);
  const [sfxSelection, setSfxSelection] = useState<string | null>(null);
  const [autoRedactions, setAutoRedactions] = useState<Redaction[]>([]);
  const [redactionSelection, setRedactionSelection] = useState<string | null>(null);
  const [zoomRegionSelection, setZoomRegionSelection] = useState<string | null>(null);
  const [redactionPreview, setRedactionPreview] = useState<RedactionPreview | null>(null);

  return {
    renderProps,
    setRenderProps,
    runInfo,
    setRunInfo,
    cleanupCutlist,
    setCleanupCutlist,
    transcriptDoc,
    setTranscriptDoc,
    sfxPlan,
    setSfxPlan,
    sfxLibrary,
    setSfxLibrary,
    lutMenu,
    setLutMenu,
    sfxSelection,
    setSfxSelection,
    autoRedactions,
    setAutoRedactions,
    redactionSelection,
    setRedactionSelection,
    zoomRegionSelection,
    setZoomRegionSelection,
    redactionPreview,
    setRedactionPreview,
  };
}

function parseSidebarWidth(raw: string | null): number {
  const v = Number(raw);
  if (!Number.isFinite(v)) return 260;
  return v >= 220 && v <= 560 ? v : 260;
}

function readStoredSidebarWidth(): number {
  try {
    return parseSidebarWidth(localStorage.getItem("clipyk-sidebar-w"));
  } catch {
    return 260;
  }
}

function useAppSelectionState(
  setSfxSelection: (k: string | null) => void,
  setRedactionSelection: (id: string | null) => void,
  setOverlaySelection: (id: string | null) => void,
) {
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [sidebarW, setSidebarW] = useState<number>(readStoredSidebarWidth);
  const selectScene = useCallback(
    (sel: Selection | null) => {
      setSelection(sel);
      setSfxSelection(null);
      setRedactionSelection(null);
      setOverlaySelection(null);
    },
    [setSfxSelection, setRedactionSelection, setOverlaySelection],
  );
  const selectSfx = useCallback(
    (key: string | null) => {
      setSfxSelection(key);
      if (key !== null) {
        setSelection(null);
        setRedactionSelection(null);
        setOverlaySelection(null);
      }
    },
    [setSfxSelection, setRedactionSelection, setOverlaySelection],
  );
  const selectRedaction = useCallback(
    (id: string | null) => {
      setRedactionSelection(id);
      if (id !== null) {
        setSelection(null);
        setSfxSelection(null);
        setOverlaySelection(null);
      }
    },
    [setRedactionSelection, setSfxSelection, setOverlaySelection],
  );
  const selectOverlay = useCallback(
    (id: string | null) => {
      setOverlaySelection(id);
      if (id !== null) {
        setSelection(null);
        setSfxSelection(null);
        setRedactionSelection(null);
      }
    },
    [setOverlaySelection, setSfxSelection, setRedactionSelection],
  );
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [videoPreviewState, setVideoPreviewState] = useState<{
    gen: number;
    val: VideoPreview | null;
  }>({ gen: 0, val: null });
  return {
    error,
    setError,
    selection,
    setSelection,
    sidebarW,
    setSidebarW,
    selectScene,
    selectSfx,
    selectRedaction,
    selectOverlay,
    playing,
    setPlaying,
    rate,
    setRate,
    videoPreviewState,
    setVideoPreviewState,
  };
}

function useAppPickerAndRenderState() {
  const [showPicker, setShowPicker] = useState(false);
  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [workdirPath, setWorkdirPath] = useState<string | null>(null);
  const loadedWorkdirRef = useRef<string | null>(null);
  const [canRender, setCanRender] = useState(false);
  const [render, setRender] = useState<RenderState | null>(null);
  const [showRenderModal, setShowRenderModal] = useState(false);
  const [defaultOutPath, setDefaultOutPath] = useState<string | undefined>();
  const [graphicPreviewState, setGraphicPreviewState] = useState<{
    gen: number;
    val: GraphicPreview | null;
  }>({ gen: 0, val: null });
  const [elementPreviewState, setElementPreviewState] = useState<{
    gen: number;
    val: ElementPreview | null;
  }>({ gen: 0, val: null });
  return {
    showPicker,
    setShowPicker,
    recentProjects,
    setRecentProjects,
    workdirPath,
    setWorkdirPath,
    loadedWorkdirRef,
    canRender,
    setCanRender,
    render,
    setRender,
    showRenderModal,
    setShowRenderModal,
    defaultOutPath,
    setDefaultOutPath,
    graphicPreviewState,
    setGraphicPreviewState,
    elementPreviewState,
    setElementPreviewState,
  };
}

function useAppStageRefs() {
  const stageRef = useRef<HTMLDivElement>(null!);
  const playerRef = useRef<PlayerRef>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const stageResizeObsRef = useRef<ResizeObserver | null>(null);
  const [stageAvail, setStageAvail] = useState<{ w: number; h: number } | null>(null);
  const [stageAreaEl, setStageAreaEl] = useState<HTMLDivElement | null>(null);
  const stageAreaRefCb = useCallback((el: HTMLDivElement | null) => {
    stageAreaRef.current = el;
    setStageAreaEl(el);
    stageResizeObsRef.current?.disconnect();
    stageResizeObsRef.current = null;
    if (!el) return;
    const measure = () => {
      const nextW = Math.max(0, el.offsetWidth - STAGE_PAD * 2);
      const nextH = Math.max(0, el.offsetHeight - STAGE_PAD * 2);
      setStageAvail((prev) =>
        prev && prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    stageResizeObsRef.current = ro;
  }, []);
  return {
    stageRef,
    playerRef,
    stageAreaRef,
    stageResizeObsRef,
    stageAvail,
    setStageAvail,
    stageAreaEl,
    stageAreaRefCb,
  };
}

function computeViewAnchor(el: HTMLDivElement, prev: number, anchor?: { x: number; y: number }) {
  const r = el.getBoundingClientRect();
  const ax = (anchor ? anchor.x : r.left + r.width / 2) - r.left;
  const ay = (anchor ? anchor.y : r.top + r.height / 2) - r.top;
  return { prev, ax, ay, sl: el.scrollLeft, st: el.scrollTop };
}

function useAppViewZoom(
  stageAreaRef: React.RefObject<HTMLDivElement | null>,
  stageAreaEl: HTMLDivElement | null,
) {
  const [viewZoom, setViewZoom] = useState(1);
  const viewZoomRef = useRef(viewZoom);
  useEffect(() => {
    viewZoomRef.current = viewZoom;
  }, [viewZoom]);
  const viewAnchorRef = useRef<{
    prev: number;
    ax: number;
    ay: number;
    sl: number;
    st: number;
  } | null>(null);
  const applyViewZoom = useCallback(
    (next: number, anchor?: { x: number; y: number }) => {
      const el = stageAreaRef.current;
      const clamped = Math.min(8, Math.max(0.25, next));
      const prev = viewZoomRef.current;
      if (el && clamped !== prev) {
        viewAnchorRef.current = computeViewAnchor(el, prev, anchor);
      }
      setViewZoom(clamped);
    },
    [stageAreaRef],
  );
  useLayoutEffect(() => {
    const el = stageAreaRef.current;
    const a = viewAnchorRef.current;
    if (!el || !a) return;
    viewAnchorRef.current = null;
    const ratio = viewZoom / a.prev;
    el.scrollLeft = (a.sl + a.ax) * ratio - a.ax;
    el.scrollTop = (a.st + a.ay) * ratio - a.ay;
  }, [viewZoom, stageAreaRef]);
  useEffect(() => {
    const el = stageAreaEl;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      applyViewZoom(viewZoomRef.current * Math.exp(-e.deltaY * 0.01), {
        x: e.clientX,
        y: e.clientY,
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [stageAreaEl, applyViewZoom]);
  const viewPanRef = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const pan = viewPanRef.current;
      const el = stageAreaRef.current;
      if (!pan || !el) return;
      el.scrollLeft = pan.sl - (e.clientX - pan.x);
      el.scrollTop = pan.st - (e.clientY - pan.y);
    };
    const onUp = () => {
      viewPanRef.current = null;
    };
    return attachWindowDragListeners(onMove, onUp);
  }, [stageAreaRef]);
  return { viewZoom, setViewZoom, viewZoomRef, applyViewZoom, viewPanRef };
}

function useAppTranscriptPane() {
  const [showTranscript, setShowTranscript] = useState(false);
  const [transcriptWidth, setTranscriptWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem(TRANSCRIPT_WIDTH_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampTranscriptWidth(stored) : 300;
  });
  const transcriptWidthRef = useRef(transcriptWidth);
  useEffect(() => {
    transcriptWidthRef.current = transcriptWidth;
  }, [transcriptWidth]);
  const dividerDragRef = useRef<{ startX: number; startW: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dividerDragRef.current;
      if (!drag) return;
      setTranscriptWidth(clampTranscriptWidth(drag.startW + (e.clientX - drag.startX)));
    };
    const onUp = () => {
      if (!dividerDragRef.current) return;
      dividerDragRef.current = null;
      window.localStorage.setItem(TRANSCRIPT_WIDTH_KEY, String(transcriptWidthRef.current));
    };
    return attachWindowDragListeners(onMove, onUp);
  }, []);
  return { showTranscript, setShowTranscript, transcriptWidth, setTranscriptWidth, dividerDragRef };
}

function useAppModalFlags() {
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showThumbnail, setShowThumbnail] = useState(false);
  const [showYoutubeSeo, setShowYoutubeSeo] = useState(false);
  const [showYoutubeMenu, setShowYoutubeMenu] = useState(false);
  const [showCover, setShowCover] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [showCleanup, setShowCleanup] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  useEffect(() => {
    if (!showYoutubeMenu) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setShowYoutubeMenu(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [showYoutubeMenu]);
  const [deletePlan, setDeletePlan] = useState<DeletePlan | null>(null);
  const [deleteWordsPlan, setDeleteWordsPlan] = useState<DeleteWordsPlan | null>(null);
  const [logsOpen, setLogsOpen] = useState(true);

  return {
    showShortcuts,
    setShowShortcuts,
    showThumbnail,
    setShowThumbnail,
    showYoutubeSeo,
    setShowYoutubeSeo,
    showYoutubeMenu,
    setShowYoutubeMenu,
    showCover,
    setShowCover,
    showPublish,
    setShowPublish,
    showCleanup,
    setShowCleanup,
    showLibrary,
    setShowLibrary,
    deletePlan,
    setDeletePlan,
    deleteWordsPlan,
    setDeleteWordsPlan,
    logsOpen,
    setLogsOpen,
  };
}

function useAppUiState(
  setSfxSelection: (k: string | null) => void,
  setRedactionSelection: (id: string | null) => void,
  setOverlaySelection: (id: string | null) => void,
) {
  const sel = useAppSelectionState(setSfxSelection, setRedactionSelection, setOverlaySelection);
  const picker = useAppPickerAndRenderState();
  const stage = useAppStageRefs();
  const zoom = useAppViewZoom(stage.stageAreaRef, stage.stageAreaEl);
  const trans = useAppTranscriptPane();
  const modals = useAppModalFlags();
  const [graphicModal, setGraphicModal] = useState<GraphicModalState | null>(null);
  return {
    ...sel,
    ...picker,
    ...stage,
    ...zoom,
    ...trans,
    ...modals,
    graphicModal,
    setGraphicModal,
  };
}

function useAppOverlayBaseState() {
  const [overlayPlan, setOverlayPlan] = useState<{
    overlays: OverlayPlan | null;
    words: { text: string; start: number; end: number }[] | null;
  }>({ overlays: null, words: null });
  const [overlaySelection, setOverlaySelection] = useState<string | null>(null);
  const [overlayTray, setOverlayTray] = useState<OverlayTrayRequest | null>(null);
  const openOverlayTray = useCallback((req: OverlayTrayRequest) => setOverlayTray(req), []);
  const [logoPopover, setLogoPopover] = useState<{ id: string; left: number; top: number } | null>(
    null,
  );
  const [overlayRectPreview, setOverlayRectPreview] = useState<OverlayRectPreview | null>(null);
  const overlayImageBoxRef = useRef<OverlayImageBoxHandle>(null);
  return {
    overlayPlan,
    setOverlayPlan,
    overlaySelection,
    setOverlaySelection,
    overlayTray,
    setOverlayTray,
    openOverlayTray,
    logoPopover,
    setLogoPopover,
    overlayRectPreview,
    setOverlayRectPreview,
    overlayImageBoxRef,
  };
}

export function useAppBaseState() {
  const edits = useEdits();
  const notices = useAppNoticeFlags(edits);
  const dismissals = useAppDismissals();
  const proj = useAppProjectData();
  const ov = useAppOverlayBaseState();
  const ui = useAppUiState(
    proj.setSfxSelection,
    proj.setRedactionSelection,
    ov.setOverlaySelection,
  );
  const { setVideoPreviewState, setGraphicPreviewState, setElementPreviewState } = ui;
  const videoPreview =
    ui.videoPreviewState.gen === edits.loadCount ? ui.videoPreviewState.val : null;
  const setVideoPreview = useCallback(
    (val: VideoPreview | null) => setVideoPreviewState({ gen: edits.loadCount, val }),
    [edits.loadCount, setVideoPreviewState],
  );
  const graphicPreview =
    ui.graphicPreviewState.gen === edits.loadCount ? ui.graphicPreviewState.val : null;
  const setGraphicPreview = useCallback(
    (val: GraphicPreview | null) => setGraphicPreviewState({ gen: edits.loadCount, val }),
    [edits.loadCount, setGraphicPreviewState],
  );
  const elementPreview =
    ui.elementPreviewState.gen === edits.loadCount ? ui.elementPreviewState.val : null;
  const setElementPreview = useCallback(
    (val: ElementPreview | null) => setElementPreviewState({ gen: edits.loadCount, val }),
    [edits.loadCount, setElementPreviewState],
  );
  return {
    edits,
    ...notices,
    ...dismissals,
    ...proj,
    ...ov,
    ...ui,
    videoPreview,
    setVideoPreview,
    graphicPreview,
    setGraphicPreview,
    elementPreview,
    setElementPreview,
  };
}
export type AppBaseState = ReturnType<typeof useAppBaseState>;
