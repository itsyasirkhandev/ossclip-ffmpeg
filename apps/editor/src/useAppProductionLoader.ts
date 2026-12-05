import type React from "react";
import { useCallback, useEffect, useRef } from "react";
import type { OverrideDoc, Redaction, Segment } from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import { fetchJsonResponse } from "./editorApi";
import { transportReduce, type TransportKey } from "./transport";
import type { SfxLibrarySound, SfxPlan } from "./sfxLane";
import type { OverlayPlan } from "./overlayLane";
import type { RunInfo } from "./Inspector";
import { EMPTY_LUT_MENU, type LutMenu } from "./colorPanel";
import {
  renderCompleteReload,
  resumedRenderStateApplies,
  resumeRenderState,
} from "./renderStatus";
import {
  migrateLoadedDoc,
  renderLossNotices,
  vanishedCaptionEdits,
} from "./captionAnchors";
import {
  anchored,
  reportCaptionMigrationLoss,
  type RawRenderProps,
} from "./appTypes";
import type { AppBaseState } from "./useAppBaseState";

async function fetchNormalizedTranscript(): Promise<{
  language: string;
  words: { text: string; start: number; end: number }[];
} | null> {
  const fresh = await fetchJsonResponse<{
    transcript?: { language?: string; words?: { text: string; start: number; end: number }[] } | null;
  }>("/api/transcript");
  if (!fresh.ok) return null;
  const t = fresh.body.transcript;
  if (!t || !Array.isArray(t.words)) return null;
  return { language: typeof t.language === "string" ? t.language : "en", words: t.words };
}

async function runRetranscribeRange(
  srcIn: number,
  srcOut: number,
  edits: ReturnType<typeof useEdits>,
  setTranscriptDoc: AppBaseState["setTranscriptDoc"],
): Promise<void> {
  try {
    const res = await fetchJsonResponse<{ ok?: boolean; mapping?: { fromMs: number; toMs: number }[] }>(
      "/api/retranscribe-range",
      { method: "POST", body: JSON.stringify({ srcIn, srcOut }) },
    );
    if (!res.ok || !res.body?.ok) return;
    edits.rekeyCaptionKeys(res.body.mapping ?? []);
    const next = await fetchNormalizedTranscript();
    if (next) setTranscriptDoc(next);
  } catch (err) {
    console.warn(`re-transcribe failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

interface RenderStatusResponse {
  running: boolean;
  exitCode: number | null;
  lines?: string[];
  startedAt?: number | null;
  cancelled?: boolean;
}

function applyRenderReloadOverrides(
  b: AppBaseState,
  overrides: OverrideDoc | undefined,
  props: RawRenderProps,
): void {
  const { captionsRef, setRenderCaptionLoss, setCaptionMigrationLoss, setDirtyDiscardedNotice, editsDirtyRef, edits } = b;
  const reload = renderCompleteReload(overrides, editsDirtyRef.current);
  if (reload.load) {
    const before = captionsRef.current;
    const migrated = migrateLoadedDoc(reload.load, props);
    edits.load(migrated.doc);
    reportCaptionMigrationLoss(migrated.unresolved);
    setCaptionMigrationLoss(migrated.unresolved);
    const lost = renderLossNotices(vanishedCaptionEdits(before, migrated.doc.captions));
    for (const l of lost) console.warn(`ossclip §137: ${l}`);
    setRenderCaptionLoss(lost);
  } else {
    setCaptionMigrationLoss([]);
    setRenderCaptionLoss([]);
  }
  if (reload.notifyDiscard) setDirtyDiscardedNotice(true);
}

async function handleRenderPollSucceeded(
  b: AppBaseState,
  body: RenderStatusResponse,
): Promise<void> {
  const p = await fetch("/api/production");
  if (!p.ok) return;
  const prod = (await p.json()) as {
    renderProps: RawRenderProps;
    overrides?: OverrideDoc;
    autoRedactions?: Redaction[];
    canRender?: boolean;
  };
  const props = anchored(prod.renderProps);
  b.setRenderProps(props);
  b.setAutoRedactions(prod.autoRedactions ?? []);
  b.setCanRender(Boolean(prod.canRender));
  applyRenderReloadOverrides(b, prod.overrides, props);
  b.setRender((prev) => ({
    running: false,
    lines: body.lines ?? [],
    succeeded: true,
    startedAt: body.startedAt ?? prev?.startedAt,
    finishedAt: Date.now(),
  }));
  void fetch("/api/reveal-output", { method: "POST" }).catch(() => {});
}

function clearPollInterval(pollRef: React.MutableRefObject<number | null>): void {
  if (pollRef.current === null) return;
  window.clearInterval(pollRef.current);
  pollRef.current = null;
}

async function applyRenderPollBody(
  b: AppBaseState,
  pollRef: React.MutableRefObject<number | null>,
  body: RenderStatusResponse,
): Promise<void> {
  if (body.running || body.exitCode === null) {
    b.setRender((prev) => ({
      running: body.running,
      lines: body.lines ?? [],
      startedAt: body.startedAt ?? prev?.startedAt,
    }));
    return;
  }
  clearPollInterval(pollRef);
  if (body.exitCode === 0) {
    await handleRenderPollSucceeded(b, body);
    return;
  }
  b.setRender({ running: false, lines: body.lines ?? [], failed: body.exitCode, cancelled: body.cancelled });
}

async function runRenderPollTick(
  b: AppBaseState,
  pollRef: React.MutableRefObject<number | null>,
  beginRenderPoll: () => void,
): Promise<void> {
  try {
    const s = await fetch("/api/render/status");
    if (!s.ok) return;
    await applyRenderPollBody(b, pollRef, (await s.json()) as RenderStatusResponse);
  } catch {
    if (pollRef.current === null) beginRenderPoll();
  }
}

function loadAuxiliaryProjectEndpoints(b: AppBaseState): void {
  void fetch("/api/usage").then(async (r) => b.setRunInfo(r.ok ? ((await r.json()) as RunInfo) : null)).catch(() => b.setRunInfo(null));
  void fetch("/api/cleanup").then(async (r) => b.setCleanupCutlist(r.ok ? (((await r.json()) as { cutlist?: Segment[] }).cutlist ?? []) : [])).catch(() => b.setCleanupCutlist([]));
  void fetchNormalizedTranscript().then((doc) => b.setTranscriptDoc(doc)).catch(() => b.setTranscriptDoc(null));
  void fetch("/api/sfx/plan").then(async (r) => b.setSfxPlan(r.ok ? ((await r.json()) as { sfx: SfxPlan | null; words: { text: string; start: number; end: number }[] | null }) : { sfx: null, words: null })).catch(() => b.setSfxPlan({ sfx: null, words: null }));
  void fetch("/api/sfx/library").then(async (r) => b.setSfxLibrary(r.ok ? (((await r.json()) as { sounds?: SfxLibrarySound[] }).sounds ?? []) : [])).catch(() => b.setSfxLibrary([]));
  void fetch("/api/overlays/plan").then(async (r) => b.setOverlayPlan(r.ok ? ((await r.json()) as { overlays: OverlayPlan | null; words: { text: string; start: number; end: number }[] | null }) : { overlays: null, words: null })).catch(() => b.setOverlayPlan({ overlays: null, words: null }));
  void fetch("/api/luts").then(async (r) => b.setLutMenu(r.ok ? ((await r.json()) as LutMenu) : EMPTY_LUT_MENU)).catch(() => b.setLutMenu(EMPTY_LUT_MENU));
}

async function resumeProjectRenderStatus(
  b: AppBaseState,
  prevWorkdir: string | null,
  nextWorkdir: string | null,
  beginRenderPoll: () => void,
): Promise<void> {
  const s = await fetch("/api/render/status");
  if (!s.ok) return;
  const status = (await s.json()) as RenderStatusResponse;
  const resumed = resumedRenderStateApplies(prevWorkdir, nextWorkdir) ? resumeRenderState(status) : null;
  if (!resumed) return;
  b.setRender(resumed);
  if (resumed.running) beginRenderPoll();
  else b.setLogsOpen(false);
}

async function runLoadProduction(b: AppBaseState, beginRenderPoll: () => void): Promise<void> {
  const res = await fetch("/api/production");
  if (!res.ok) throw new Error(`GET /api/production failed: ${res.status}`);
  const body = (await res.json()) as {
    renderProps?: RawRenderProps;
    overrides?: OverrideDoc;
    autoRedactions?: Redaction[];
    canRender?: boolean;
    defaultOutPath?: string;
    workdir?: string;
    noWorkdir?: boolean;
    recent?: string[];
  };
  if (body.defaultOutPath) b.setDefaultOutPath(body.defaultOutPath);
  b.setRecentProjects(body.recent ?? []);
  if (body.noWorkdir) {
    b.setCaptionMigrationLoss([]);
    b.setRenderCaptionLoss([]);
    b.setShowPicker(true);
    return;
  }
  const props = anchored(body.renderProps!);
  b.setRenderProps(props);
  b.setAutoRedactions(body.autoRedactions ?? []);
  const prevWorkdir = b.loadedWorkdirRef.current;
  const nextWorkdir = body.workdir ?? null;
  b.loadedWorkdirRef.current = nextWorkdir;
  b.setWorkdirPath(nextWorkdir);
  b.setCanRender(Boolean(body.canRender));
  const migrated = migrateLoadedDoc(body.overrides!, props);
  b.edits.load(migrated.doc);
  reportCaptionMigrationLoss(migrated.unresolved);
  b.setCaptionMigrationLoss(migrated.unresolved);
  b.setRenderCaptionLoss([]);
  loadAuxiliaryProjectEndpoints(b);
  b.setSfxSelection(null);
  b.setRedactionSelection(null);
  b.setRedactionPreview(null);
  b.setOverlaySelection(null);
  b.setOverlayTray(null);
  b.setLogoPopover(null);
  b.setOverlayRectPreview(null);
  await resumeProjectRenderStatus(b, prevWorkdir, nextWorkdir, beginRenderPoll);
}

export function useAppProductionLoader(b: AppBaseState) {
  const { edits, editsDirtyRef, setDirtyDiscardedNotice, setCaptionMigrationLoss, setRenderCaptionLoss, captionsRef, setRenderProps, setRunInfo, setCleanupCutlist, setTranscriptDoc, setSfxPlan, setSfxLibrary, setLutMenu, setAutoRedactions, setRedactionPreview, setError, setSelection, setSfxSelection, setRedactionSelection, setOverlaySelection, setOverlayTray, setLogoPopover, setOverlayRectPreview, setPlaying, setRate, playing, rate, setVideoPreview, setShowPicker, setRecentProjects, setWorkdirPath, loadedWorkdirRef, setCanRender, setRender, setDefaultOutPath, setGraphicPreview, playerRef, stageAreaEl, setViewZoom, setLogsOpen, setRenderRefusedNotice } = b;
  const retranscribeBusy = useRef(false);
  const renderPollRef = useRef<number | null>(null);
  /**
   * Re-decode the source range a keep/dismissal just revived, and move the
   * caption records onto the corrected stamps.
   *
   * FIRE-AND-FORGET on purpose: the veto is already committed and the
   * preview already plays the revived material — the re-stamp is an
   * improvement that lands when it lands. Every failure path is a
   * `console.warn` and nothing else: the editor keeps working on the old
   * stamps, which is exactly what it did before this endpoint existed.
   *
   * The re-key is dispatched BEFORE the transcript refetch, and both are
   * needed: the mapping moves the user's caption EDITS onto the new anchors,
   * and the refetched transcript is what the live caption memo re-derives
   * the line windows from (`rebuildCaptionTrack`).
   */
  const retranscribeRange = useCallback(
    (srcIn: number, srcOut: number): void => {
      if (retranscribeBusy.current) return;
      retranscribeBusy.current = true;
      void runRetranscribeRange(srcIn, srcOut, edits, setTranscriptDoc).finally(() => {
        retranscribeBusy.current = false;
      });
    },
    [edits, setTranscriptDoc],
  );
  const onTransport = useCallback(
    (key: TransportKey) => {
      const next = transportReduce({ rate, playing }, key);
      setRate(next.rate);
      const player = playerRef.current;
      if (!player) return;
      if (next.playing && !playing) player.play();
      if (!next.playing && playing) player.pause();
    },
    [rate, playing, setRate, playerRef],
  );

  // Mirror the Player's transport state onto the stage as `data-playing`.
  // This is the PLAYER's intent, straight from its own play/pause events —
  // the honest observable for "did that click/keystroke toggle playback",
  // independent of whether the environment's browser can even decode the
  // preview media (the e2e's headless Chromium ships no H.264).
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    player.addEventListener("play", onPlay);
    player.addEventListener("pause", onPause);
    return () => {
      player.removeEventListener("play", onPlay);
      player.removeEventListener("pause", onPause);
    };
    // Re-attach once the Player has mounted/unmounted with the stage container
    // (playerRef fills on the first render that renders stageAreaEl).
  }, [stageAreaEl, playerRef, setPlaying]);

  const baseRef = useRef(b);
  useEffect(() => { baseRef.current = b; });

  const beginRenderPoll = useCallback(() => {
    if (renderPollRef.current !== null) return;
    const poll = window.setInterval(() => {
      void runRenderPollTick(baseRef.current, renderPollRef, beginRenderPoll);
    }, 1000);
    renderPollRef.current = poll;
  }, []);

  useEffect(
    () => () => {
      if (renderPollRef.current !== null) window.clearInterval(renderPollRef.current);
    },
    [],
  );

  const loadProduction = useCallback(async (): Promise<void> => {
    await runLoadProduction(baseRef.current, beginRenderPoll);
  }, [beginRenderPoll]);

  useEffect(() => {
    void loadProduction().catch((err) =>
      setError(err instanceof Error ? err.message : String(err)),
    );
  }, [loadProduction, setError]);

  // Switch/open a project (R17 §83): POST the path, then reset everything
  // that belonged to the OLD project and load the new one. Returns an error
  // string for the picker to show, or null on success.
  const openProject = useCallback(
    async (path: string): Promise<string | null> => {
      // Switching abandons unsaved edits — the new overrides replace the doc
      // wholesale, so say so while there is still a way back.
      if (
        edits.dirty &&
        !window.confirm("Unsaved edits will be lost. Switch projects anyway?")
      ) {
        return null;
      }
      try {
        const res = await fetch("/api/workdir", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          return body.error ?? `open failed: ${res.status}`;
        }
        setSelection(null);
        setSfxSelection(null);
        setRedactionSelection(null);
        setRedactionPreview(null);
        setOverlaySelection(null);
        setOverlayTray(null);
        setLogoPopover(null);
        setOverlayRectPreview(null);
        setAutoRedactions([]);
        setVideoPreview(null);
        setGraphicPreview(null);
        setRender(null);
        setViewZoom(1);
        setRenderProps(null);
        setShowPicker(false);
        await loadProduction();
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    [edits.dirty, loadProduction, setAutoRedactions, setGraphicPreview, setRedactionPreview, setRedactionSelection, setOverlaySelection, setOverlayTray, setLogoPopover, setOverlayRectPreview, setRender, setRenderProps, setSelection, setSfxSelection, setShowPicker, setVideoPreview, setViewZoom],
  );

  // The retyped caption words, applied once (§137). Hoisted out of the `live`
  // memo below because `dropped` has to LEAVE this function: the old code
  // called `applyCaptionEdits(...).lines` inline and discarded the report,
  // which is precisely why an edit that could not be anchored just reverted
  // in front of the user with nothing said.
  return { retranscribeRange, onTransport, beginRenderPoll, loadProduction, openProject };
}

