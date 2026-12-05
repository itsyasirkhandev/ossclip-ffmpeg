import type React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import type { CaptionKeyMigration, Redaction, Segment } from "@ossclip/core/browser";
import { useEdits } from "./useEdits";
import type { SfxLibrarySound, SfxPlan } from "./sfxLane";
import type { OverlayPlan, OverlayTrayRequest } from "./overlayLane";
import type { OverlayImageBoxHandle, OverlayRectPreview } from "./OverlayImageBox";
import type { GraphicPreview, RedactionPreview, Selection, VideoPreview } from "./Overlay";
import type { RunInfo } from "./Inspector";
import { EMPTY_LUT_MENU, type LutMenu } from "./colorPanel";
import type { DeletePlan } from "./deleteScene";
import type { DeleteWordsPlan } from "./deleteWords";
import type { RenderState } from "./renderStatus";
import { attachWindowDragListeners } from "./editorApi";
import { computeStageLayout } from "./stageLayout";
import {
  STAGE_PAD,
  TRANSCRIPT_WIDTH_KEY,
  clampTranscriptWidth,
  type RawRenderProps,
} from "./appTypes";

function useAppNoticeFlags(edits: ReturnType<typeof useEdits>) {
  // Finding 2, PLAN 2026-08-04 Task 4c fix wave: `beginRenderPoll` below is a
  // STABLE `useCallback` (created once at mount) that needs to read the
  // LIVE `edits.dirty` at the moment a render finishes, not whatever it was
  // when the callback was created — the exact stale-closure shape R16 §73
  // already burned this file on once (the ⌘+scroll zoom listener that read
  // a ref for the same reason). Updated every render, read only inside the
  // poll's success branch.
  const editsDirtyRef = useRef(edits.dirty);
  useEffect(() => {
    editsDirtyRef.current = edits.dirty;
  }, [edits.dirty]);
  // Shown once, after a Render, ONLY when it discarded local edits made
  // while it ran (Finding 2's decided resolution: reload from produce's own
  // write-back unconditionally, but say so out loud when that reload threw
  // something away rather than silently losing it).
  const [dirtyDiscardedNotice, setDirtyDiscardedNotice] = useState(false);
  // A Save (button or ⌘S) that landed while a render was running (Finding 1,
  // PLAN 2026-08-04 fix wave; scoped re-review). Dismissible and non-fatal —
  // `onSaveEffect`'s own doc comment (save.ts) has the full reasoning for why
  // this must never go through `setError`, which is the FATAL, full-screen
  // view below with no dismiss and no state reset.
  const [saveBlockedNotice, setSaveBlockedNotice] = useState(false);
  // A render that REFUSED to start — the /api/render 400 (custom out inside
  // the folder input, 2026-08-18 field cascade), a 409/412, or the pre-start
  // save failing. The `saveBlockedNotice` posture, and for its reason: a
  // refusal is routine and the editor must stay usable after it, so this is
  // a dismissible banner, never `setError`'s FATAL full-screen view. A
  // banner rather than an inline RenderModal error because the plain Render
  // button hits this path too, with no modal open to show anything in.
  const [renderRefusedNotice, setRenderRefusedNotice] = useState<string | null>(null);
  // A gesture the OLD clock cannot express (cut review step 4 follow-up,
  // WRITE direction): a ⌘B split or a cut aimed at REVIVED material — a
  // vetoed pause the last render cut away, so the moment has no old-clock
  // preimage for the doc's own time slots (`splits[].at`,
  // `cuts[].startSec/endSec` both speak the last render's output seconds).
  // Refused OUT LOUD rather than silently clamped to the seam — relocating a
  // user's split unasked is the silent-overwrite class the override doc
  // fights. Same posture as the two notices above, and for the same reason:
  // routine, dismissible, never `setError`'s fatal full-screen view.
  const [clockRefusedNotice, setClockRefusedNotice] = useState<string | null>(null);
  // Caption edits the §137 key migration could not place when this doc was
  // loaded. They are NOT in the doc any more (the migration reports rather
  // than guesses), so this state is the only record of them — set on every
  // load, including the reload a finished render triggers, so it never
  // describes the previous project.
  const [captionMigrationLoss, setCaptionMigrationLoss] = useState<
    CaptionKeyMigration["unresolved"]
  >([]);
  // Caption edits that were in the doc before a render and are not in the one
  // it reloaded (final review, Important 4). Separate state from the migration
  // losses above because it is a different event with a different sentence,
  // but rendered through the SAME banner: one place on screen answers "what
  // happened to my retypes?".
  const [renderCaptionLoss, setRenderCaptionLoss] = useState<string[]>([]);
  // The live caption map, for the render-completion diff. A ref for the same
  // reason `editsDirtyRef` above is one: `beginRenderPoll` is a stable
  // `useCallback` created at mount, so reading `edits.doc` through its closure
  // would compare the reloaded doc against the doc as it was when the editor
  // STARTED — the R16 §73 stale-closure shape this file has been burned on.
  const captionsRef = useRef(edits.doc.captions);
  useEffect(() => {
    captionsRef.current = edits.doc.captions;
  }, [edits.doc.captions]);
  // The drop notice the user has dismissed, as the exact list they dismissed
  // (see `showDropNotice` below for why it is not a boolean). Persisted per
  // browser (field report 2026-08-31: a refresh brought every dismissed
  // notice back) — the signature IS the dismissal, so a later DIFFERENT drop
  // list still raises the banner; storage failing just means session-only
  // dismissal, the old behavior.
  return { editsDirtyRef, dirtyDiscardedNotice, setDirtyDiscardedNotice, saveBlockedNotice, setSaveBlockedNotice, renderRefusedNotice, setRenderRefusedNotice, clockRefusedNotice, setClockRefusedNotice, captionMigrationLoss, setCaptionMigrationLoss, renderCaptionLoss, setRenderCaptionLoss, captionsRef };
}

function useAppDismissals() {
  const [dismissedDrops, setDismissedDropsState] = useState<string | null>(() => {
    try {
      return localStorage.getItem("ossclip-dismissed-drops");
    } catch {
      return null;
    }
  });
  const setDismissedDrops = useCallback((sig: string | null) => {
    setDismissedDropsState(sig);
    try {
      if (sig === null) localStorage.removeItem("ossclip-dismissed-drops");
      else localStorage.setItem("ossclip-dismissed-drops", sig);
    } catch {
      // Blocked storage — the dismissal still holds for this session.
    }
  }, []);
  // Same persistence for the caption-migration banner — its lines are
  // recomputed from the doc on every load, so a state-only dismissal
  // resurfaced on refresh.
  const [dismissedMigration, setDismissedMigrationState] = useState<string | null>(() => {
    try {
      return localStorage.getItem("ossclip-dismissed-migration");
    } catch {
      return null;
    }
  });
  const setDismissedMigration = useCallback((sig: string) => {
    setDismissedMigrationState(sig);
    try {
      localStorage.setItem("ossclip-dismissed-migration", sig);
    } catch {
      // Blocked storage — session-only dismissal, the old behavior.
    }
  }, []);
  return { dismissedDrops, setDismissedDrops, dismissedMigration, setDismissedMigration };
}

function useAppProjectData() {
  const [renderProps, setRenderProps] = useState<RawRenderProps | null>(null);
  // Run provenance/cost for the Inspector's no-selection view (R21 §104).
  const [runInfo, setRunInfo] = useState<RunInfo | null>(null);
  // Produce's labeled cutlist PROPOSAL (cut review steps 2+3) — read-only
  // display data, fetched per project open like `runInfo` above, NOT part of
  // `edits`: it is the pipeline's record of what it PROPOSED to remove; the
  // user's response to it lives in `edits.doc.cleanup` (the veto layer), and
  // the two only meet through `applyCleanupChoices`/`vetoedRemovals` — the
  // same pure functions produce renders with. Timeline draws it as
  // reason-coloured seams; CleanupPanel derives its per-reason checkboxes.
  const [cleanupCutlist, setCleanupCutlist] = useState<Segment[]>([]);
  // The full transcript, SOURCE-timed words (cut-review rework follow-up):
  // the live memo rebuilds the caption track over revived material with
  // produce's own buildCaptionLines, and render-props' captionLines only
  // cover what the last render kept. Null until loaded / when absent —
  // captions over revived material then stay absent, never a crash.
  const [transcriptDoc, setTranscriptDoc] = useState<{
    language: string;
    words: { text: string; start: number; end: number }[];
  } | null>(null);
  /**
   * The sound-effect plan and the word space it is written in (Phase 4,
   * 2026-08-29) — `/api/sfx/plan`, read-only display data fetched per project
   * open like `cleanupCutlist` above. The user's response to it lives in
   * `edits.doc.sfx`, and the two only meet in `sfxLaneMarkers`, the editor's
   * side of the merge `applySfxOverrides` renders with.
   *
   * `words` is deliberately NOT `transcriptDoc` above: that one is
   * transcript.json, the RAW words produce wrote before it repaired anything,
   * and a placement's `word` indexes the REPAIRED array (the route's header
   * owns the whole argument). Two word lists, two index spaces, and mixing
   * them would put every marker on the wrong word.
   */
  const [sfxPlan, setSfxPlan] = useState<{
    sfx: SfxPlan | null;
    words: { text: string; start: number; end: number }[] | null;
  }>({ sfx: null, words: null });
  /** `/api/sfx/library` — the swap dropdown's and palette's options. */
  const [sfxLibrary, setSfxLibrary] = useState<SfxLibrarySound[]>([]);
  /** `/api/luts` — the Color section's .cube menu plus the config default
   * grade. Machine-global like the sfx library, refreshed on each project
   * load for the same edit-config-while-open reason. */
  const [lutMenu, setLutMenu] = useState<LutMenu>(EMPTY_LUT_MENU);
  /** The selected SFX marker's doc key. Its own state, not `selection`: a
   * marker is not a scene cue and has no `sceneId` to borrow — the two
   * namespaces stay exclusive through `selectScene`/`selectSfx` below. */
  const [sfxSelection, setSfxSelection] = useState<string | null>(null);
  const [autoRedactions, setAutoRedactions] = useState<Redaction[]>([]);
  const [redactionSelection, setRedactionSelection] = useState<string | null>(null);
  const [redactionPreview, setRedactionPreview] = useState<RedactionPreview | null>(null);

  /**
   * One range re-decode in flight at a time, client side (Phase A,
   * 2026-08-26). The server single-flights too (409), but a chip that fires
   * a doomed request is a request whose failure the user then reads about
   * for nothing — and a ref, not state, because nothing renders from it.
   */
  return { renderProps, setRenderProps, runInfo, setRunInfo, cleanupCutlist, setCleanupCutlist, transcriptDoc, setTranscriptDoc, sfxPlan, setSfxPlan, sfxLibrary, setSfxLibrary, lutMenu, setLutMenu, sfxSelection, setSfxSelection, autoRedactions, setAutoRedactions, redactionSelection, setRedactionSelection, redactionPreview, setRedactionPreview };
}

function useAppSelectionState(setSfxSelection: (k: string | null) => void, setRedactionSelection: (id: string | null) => void, setOverlaySelection: (id: string | null) => void) {
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  // Sidebar width (field report 2026-08-31): user-draggable, persisted as a
  // per-browser convenience. Guarded read — storage can throw or be empty.
  const [sidebarW, setSidebarW] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("ossclip-sidebar-w"));
      return Number.isFinite(v) && v >= 220 && v <= 560 ? v : 260;
    } catch {
      return 260;
    }
  });
  /**
   * ONE selection at a time across the two namespaces (Phase 4): picking a
   * scene or an element drops the SFX marker, and picking a marker drops the
   * scene. The Inspector shows exactly one panel, so two live selections would
   * leave a stale one silently winning it — and the marker panel is the first
   * branch, so a forgotten marker key would shadow every scene the user
   * selected afterwards.
   */
  const selectScene = useCallback((sel: Selection | null) => {
    setSelection(sel);
    setSfxSelection(null);
    setRedactionSelection(null);
    setOverlaySelection(null);
  }, [setSfxSelection, setRedactionSelection, setOverlaySelection]);
  const selectSfx = useCallback((key: string | null) => {
    setSfxSelection(key);
    if (key !== null) {
      setSelection(null);
      setRedactionSelection(null);
      setOverlaySelection(null);
    }
  }, [setSfxSelection, setRedactionSelection, setOverlaySelection]);
  const selectRedaction = useCallback((id: string | null) => {
    setRedactionSelection(id);
    if (id !== null) {
      setSelection(null);
      setSfxSelection(null);
      setOverlaySelection(null);
    }
  }, [setRedactionSelection, setSfxSelection, setOverlaySelection]);
  const selectOverlay = useCallback((id: string | null) => {
    setOverlaySelection(id);
    if (id !== null) {
      setSelection(null);
      setSfxSelection(null);
      setRedactionSelection(null);
    }
  }, [setOverlaySelection, setSfxSelection, setRedactionSelection]);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  // A live, uncommitted framing tweak (PLAN Task B3): the stage drag and the
  // Inspector's zoom slider both write it, the live memo applies it last, and
  // it clears the moment the real patch lands in the edit layer.
  const [videoPreview, setVideoPreview] = useState<VideoPreview | null>(null);
  // Open project (R17 §83): the picker shows when a bare `ossclip edit` has
  // no workdir yet (required — there is nothing behind it) or when the top
  // bar's Open button raises it to switch. `required` is derived: no loaded
  // production means nothing to dismiss back to.
  return { error, setError, selection, setSelection, sidebarW, setSidebarW, selectScene, selectSfx, selectRedaction, selectOverlay, playing, setPlaying, rate, setRate, videoPreview, setVideoPreview };
}

function useAppPickerAndRenderState() {
  const [showPicker, setShowPicker] = useState(false);
  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [workdirPath, setWorkdirPath] = useState<string | null>(null);
  /** The workdir the LAST `/api/production` load ran against — a ref, not
   * state, because `loadProduction` has to read it inside its own async body
   * before the render that a `setState` would schedule. It exists solely so
   * the render-status resume can tell a mount from a project SWITCH
   * (`resumedRenderStateApplies`). */
  const loadedWorkdirRef = useRef<string | null>(null);
  // Render-from-the-editor (R11 Task 4): whether the server has a recorded
  // invocation to replay, and the in-flight run's state while it does.
  const [canRender, setCanRender] = useState(false);
  // The state shape lives in renderStatus.ts beside `resumeRenderState`,
  // which rebuilds it after a page reload — one definition, not a drifting
  // inline copy (2026-08-18).
  const [render, setRender] = useState<RenderState | null>(null);
  const [showRenderModal, setShowRenderModal] = useState(false);
  const [defaultOutPath, setDefaultOutPath] = useState<string | undefined>();
  // Same lifecycle for the graphic-box transform (R11 Task 2).
  const [graphicPreview, setGraphicPreview] = useState<GraphicPreview | null>(null);
  return { showPicker, setShowPicker, recentProjects, setRecentProjects, workdirPath, setWorkdirPath, loadedWorkdirRef, canRender, setCanRender, render, setRender, showRenderModal, setShowRenderModal, defaultOutPath, setDefaultOutPath, graphicPreview, setGraphicPreview };
}

function useAppStageRefs() {
  const stageRef = useRef<HTMLDivElement>(null!);
  const playerRef = useRef<PlayerRef>(null);
  // The preview fills the stage area (R15 §55a): its size derives from the
  // container, not a constant — 380px was chosen when every clip was a 9:16
  // sliver, and left a landscape preview 214px tall on a 2000px window.
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const stageResizeObsRef = useRef<ResizeObserver | null>(null);
  const [stageAvail, setStageAvail] = useState<{ w: number; h: number } | null>(null);
  // The stage area node, as STATE (R16 §73): the area does not exist until
  // the production has loaded (the loading/error returns render without it),
  // so anything attaching to it must re-run when it actually mounts. The
  // §55a ResizeObserver learned this through a callback ref; the view-zoom
  // wheel listener below still hung off a mount-time effect that ran against
  // null — which is why ⌘+scroll on the preview NEVER worked.
  const [stageAreaEl, setStageAreaEl] = useState<HTMLDivElement | null>(null);
  const stageAreaRefCb = useCallback((el: HTMLDivElement | null) => {
    stageAreaRef.current = el;
    setStageAreaEl(el);
    stageResizeObsRef.current?.disconnect();
    stageResizeObsRef.current = null;
    if (!el) return;
    const measure = () => {
      // Measure offsetWidth/offsetHeight (layout box, unaffected by transient
      // scrollbar tracks) so a scrollbar never shrinks the target and starts a
      // ResizeObserver oscillation loop.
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
  // View zoom (§55b) — a LOOKING control, never an EDIT: it changes the
  // Player's actual rendered width inside the scrolling stage area, so the
  // Player's own getScale() stays the one true page-px-per-composition-px
  // factor and every drag/handle keeps landing where it is dropped. (A CSS
  // transform on top of the Player would silently break that mapping.)
  return { stageRef, playerRef, stageAreaRef, stageResizeObsRef, stageAvail, setStageAvail, stageAreaEl, stageAreaRefCb };
}

function useAppViewZoom(stageAreaRef: React.RefObject<HTMLDivElement | null>, stageAreaEl: HTMLDivElement | null) {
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
  const applyViewZoom = useCallback((next: number, anchor?: { x: number; y: number }) => {
    const el = stageAreaRef.current;
    // Below 1 is allowed (R17 §82): shrinking under the fitted size gives
    // room to see the whole frame small and pan/arrange around it.
    const clamped = Math.min(8, Math.max(0.25, next));
    const prev = viewZoomRef.current;
    if (el && clamped !== prev) {
      const r = el.getBoundingClientRect();
      viewAnchorRef.current = {
        prev,
        ax: (anchor?.x ?? r.left + r.width / 2) - r.left,
        ay: (anchor?.y ?? r.top + r.height / 2) - r.top,
        sl: el.scrollLeft,
        st: el.scrollTop,
      };
    }
    setViewZoom(clamped);
  }, [stageAreaRef]);
  // Applied AFTER the wider player has rendered — scrollLeft set before that
  // clamps against the old content size (the R14 §53 lesson, same shape).
  useLayoutEffect(() => {
    const el = stageAreaRef.current;
    const a = viewAnchorRef.current;
    if (!el || !a) return;
    viewAnchorRef.current = null;
    const ratio = viewZoom / a.prev;
    el.scrollLeft = (a.sl + a.ax) * ratio - a.ax;
    el.scrollTop = (a.st + a.ay) * ratio - a.ay;
  }, [viewZoom, stageAreaRef]);
  // Ctrl/cmd+wheel zooms the VIEW about the cursor — the same gesture the
  // timeline already owns, and native+non-passive for the same reason (a
  // passive listener cannot preventDefault the browser's pinch-zoom).
  // Depends on the ELEMENT STATE, not the ref (§73): keyed on the ref, this
  // ran once during the loading screen, attached to nothing, and the
  // shortcut was dead in every session.
  useEffect(() => {
    const el = stageAreaEl;
    if (!el) return;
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
  // Alt-drag (or middle-drag) pans the magnified view. The Overlay ignores
  // Alt/middle presses entirely, so the split with EDIT drags is a modifier,
  // not a guess — a plain drag still edits, and only a plain drag does.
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
  // The transcript view (R15 §59) — a panel, toggled from the top bar. Its
  // width is draggable via the divider (R16 §65) and remembered across
  // sessions; the stage's ResizeObserver refits the preview as it moves.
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
  // The keybinds reference (R16 §63) — "?" or the top-bar button.
  return { showTranscript, setShowTranscript, transcriptWidth, setTranscriptWidth, dividerDragRef };
}

function useAppModalFlags() {
  const [showShortcuts, setShowShortcuts] = useState(false);
  // The AI thumbnail panel (2026-08-17). Not part of useEdits/overrides on
  // purpose: the thumbnail round-trips through the workdir's approval file
  // (thumbnail-concept-approved.json — the contract the CLI's thumbnailStep
  // honors on replay), not overrides.json, so the panel talks to its own
  // endpoints and owns no doc state (see ThumbnailPanel.tsx).
  const [showThumbnail, setShowThumbnail] = useState(false);
  // The SEO pack panel (2026-08-17) — the same approval-file posture, aimed
  // at youtube-pack-approved.json (see YoutubePanel.tsx). Both panels open
  // from the ONE "YouTube ▾" top-bar menu; the menu renders even when both
  // are unavailable — each panel explains its own state, which is simpler
  // than the top bar second-guessing two availability calls.
  const [showYoutubeSeo, setShowYoutubeSeo] = useState(false);
  const [showYoutubeMenu, setShowYoutubeMenu] = useState(false);
  // The cover panel (2026-08-19) — same posture again, aimed at the workdir's
  // cover.json (see CoverPanel.tsx). Its OWN top-bar button, deliberately not
  // an item in the YouTube menu: a cover is written on every produce whether
  // or not --youtube ran, and filing it under YouTube would tell users it
  // belongs to a feature they may never turn on.
  const [showCover, setShowCover] = useState(false);
  // The publish panel (2026-08-26) — server-owned state like the three
  // panels above (see PublishPanel.tsx / /api/publish in edit.ts). Its own
  // top-bar button, not a YouTube-menu item: it posts to EVERY connected
  // platform, and filing it under YouTube would say otherwise.
  const [showPublish, setShowPublish] = useState(false);
  // The cleanup review panel (cut review step 3) — UNLIKE the three panels
  // above it edits the overrides doc (cleanup.reasons through useEdits), so
  // undo/redo/dirty/save all apply to its checkboxes; only the open/closed
  // state lives here.
  const [showCleanup, setShowCleanup] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  useEffect(() => {
    if (!showYoutubeMenu) return;
    // Esc closes the menu the way it closes the panels (capture-phase, so
    // the app-level shortcuts under it never see the press).
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setShowYoutubeMenu(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [showYoutubeMenu]);
  // The pending Delete/Backspace confirmation (§139), or null. The PLAN is
  // held, not the scene id: it was computed against the doc at the moment the
  // key was pressed, and re-deriving it on every render would let an
  // undo landing behind the open dialog change which options it is offering.
  const [deletePlan, setDeletePlan] = useState<DeletePlan | null>(null);
  // The transcript's pending word-delete confirmation (§59b revisited) —
  // the PLAN is held for the same reason as `deletePlan` above: it was
  // computed against the doc at the gesture, and re-deriving it per render
  // would let an undo behind the open dialog change its options.
  const [deleteWordsPlan, setDeleteWordsPlan] = useState<DeleteWordsPlan | null>(null);
  // Render log visibility (R17 §84): the status row always shows; the pinned
  // lines and the scrollable tail collapse behind the chevron.
  const [logsOpen, setLogsOpen] = useState(true);

  // J/K/L transport (PLAN Task 2): the reducer owns the ladder; this owns the
  // side effects. `playing` is the Player's own event-mirrored state, so the
  // reducer always sees the transport as it actually is.
  return { showShortcuts, setShowShortcuts, showThumbnail, setShowThumbnail, showYoutubeSeo, setShowYoutubeSeo, showYoutubeMenu, setShowYoutubeMenu, showCover, setShowCover, showPublish, setShowPublish, showCleanup, setShowCleanup, showLibrary, setShowLibrary, deletePlan, setDeletePlan, deleteWordsPlan, setDeleteWordsPlan, logsOpen, setLogsOpen };
}

function useAppUiState(setSfxSelection: (k: string | null) => void, setRedactionSelection: (id: string | null) => void, setOverlaySelection: (id: string | null) => void) {
  const sel = useAppSelectionState(setSfxSelection, setRedactionSelection, setOverlaySelection);
  const picker = useAppPickerAndRenderState();
  const stage = useAppStageRefs();
  const zoom = useAppViewZoom(stage.stageAreaRef, stage.stageAreaEl);
  const trans = useAppTranscriptPane();
  const modals = useAppModalFlags();
  return { ...sel, ...picker, ...stage, ...zoom, ...trans, ...modals };
}

function useAppOverlayBaseState() {
  const [overlayPlan, setOverlayPlan] = useState<{
    overlays: OverlayPlan | null;
    words: { text: string; start: number; end: number }[] | null;
  }>({ overlays: null, words: null });
  const [overlaySelection, setOverlaySelection] = useState<string | null>(null);
  const [overlayTray, setOverlayTray] = useState<OverlayTrayRequest | null>(null);
  const openOverlayTray = useCallback((req: OverlayTrayRequest) => setOverlayTray(req), []);
  const [logoPopover, setLogoPopover] = useState<{ id: string; left: number; top: number } | null>(null);
  const [overlayRectPreview, setOverlayRectPreview] = useState<OverlayRectPreview | null>(null);
  const overlayImageBoxRef = useRef<OverlayImageBoxHandle>(null);
  return { overlayPlan, setOverlayPlan, overlaySelection, setOverlaySelection, overlayTray, setOverlayTray, openOverlayTray, logoPopover, setLogoPopover, overlayRectPreview, setOverlayRectPreview, overlayImageBoxRef };
}

export function useAppBaseState() {
  const edits = useEdits();
  const notices = useAppNoticeFlags(edits);
  const dismissals = useAppDismissals();
  const proj = useAppProjectData();
  const ov = useAppOverlayBaseState();
  const ui = useAppUiState(proj.setSfxSelection, proj.setRedactionSelection, ov.setOverlaySelection);
  return { edits, ...notices, ...dismissals, ...proj, ...ov, ...ui };
}
export type AppBaseState = ReturnType<typeof useAppBaseState>;

