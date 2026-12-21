import type React from "react";
import { useCallback, useEffect, useRef } from "react";
import type { PlayerRef } from "@remotion/player";
import type { OverrideDoc, Redaction, Segment } from "@clipyk/core/browser";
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
  type RenderState,
} from "./renderStatus";
import { migrateLoadedDoc, renderLossNotices, vanishedCaptionEdits } from "./captionAnchors";
import { anchored, reportCaptionMigrationLoss, type RawRenderProps } from "./appTypes";
import type { AppBaseState } from "./useAppBaseState";

interface RawTranscriptBody {
  language?: string;
  words?: { text: string; start: number; end: number }[];
}

function normalizeTranscriptBody(
  t: RawTranscriptBody | null | undefined,
): { language: string; words: { text: string; start: number; end: number }[] } | null {
  if (!t || !Array.isArray(t.words)) return null;
  return { language: typeof t.language === "string" ? t.language : "en", words: t.words };
}

async function fetchNormalizedTranscript(): Promise<{
  language: string;
  words: { text: string; start: number; end: number }[];
} | null> {
  const fresh = await fetchJsonResponse<{ transcript?: RawTranscriptBody | null }>(
    "/api/transcript",
  );
  if (!fresh.ok) return null;
  return normalizeTranscriptBody(fresh.body.transcript);
}

function formatLoaderError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function extractMappingFromBody(
  body: { ok?: boolean; mapping?: { fromMs: number; toMs: number }[] } | undefined,
): { fromMs: number; toMs: number }[] | null {
  if (!body || !body.ok) return null;
  return body.mapping ?? [];
}

function extractRetranscribeMapping(res: {
  ok: boolean;
  body?: { ok?: boolean; mapping?: { fromMs: number; toMs: number }[] };
}): { fromMs: number; toMs: number }[] | null {
  if (!res.ok) return null;
  return extractMappingFromBody(res.body);
}

async function postRetranscribeRange(
  srcIn: number,
  srcOut: number,
): Promise<{ fromMs: number; toMs: number }[] | null> {
  const res = await fetchJsonResponse<{
    ok?: boolean;
    mapping?: { fromMs: number; toMs: number }[];
  }>("/api/retranscribe-range", { method: "POST", body: JSON.stringify({ srcIn, srcOut }) });
  return extractRetranscribeMapping(res);
}

async function runRetranscribeRange(
  srcIn: number,
  srcOut: number,
  edits: ReturnType<typeof useEdits>,
  setTranscriptDoc: AppBaseState["setTranscriptDoc"],
): Promise<void> {
  try {
    const mapping = await postRetranscribeRange(srcIn, srcOut);
    if (mapping === null) return;
    edits.rekeyCaptionKeys(mapping);
    const next = await fetchNormalizedTranscript();
    if (next) setTranscriptDoc(next);
  } catch (err) {
    console.warn(`re-transcribe failed: ${formatLoaderError(err)}`);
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
  const {
    captionsRef,
    setRenderCaptionLoss,
    setCaptionMigrationLoss,
    setDirtyDiscardedNotice,
    editsDirtyRef,
    edits,
  } = b;
  const reload = renderCompleteReload(overrides, editsDirtyRef.current);
  if (reload.load) {
    const before = captionsRef.current;
    const migrated = migrateLoadedDoc(reload.load, props);
    edits.load(migrated.doc);
    reportCaptionMigrationLoss(migrated.unresolved);
    setCaptionMigrationLoss(migrated.unresolved);
    const lost = renderLossNotices(vanishedCaptionEdits(before, migrated.doc.captions));
    for (const l of lost) console.warn(`clipyk §137: ${l}`);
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

function isRenderStillActive(body: RenderStatusResponse): boolean {
  return body.running || body.exitCode === null;
}

function updateInProgressRender(b: AppBaseState, body: RenderStatusResponse): void {
  const lines = body.lines ?? [];
  b.setRender((prev) => ({
    running: body.running,
    lines,
    startedAt: body.startedAt ?? prev?.startedAt,
  }));
}

function setFailedRenderState(b: AppBaseState, body: RenderStatusResponse): void {
  b.setRender({
    running: false,
    lines: body.lines ?? [],
    failed: body.exitCode ?? undefined,
    cancelled: body.cancelled,
  });
}

async function applyRenderPollBody(
  b: AppBaseState,
  pollRef: React.MutableRefObject<number | null>,
  body: RenderStatusResponse,
): Promise<void> {
  if (isRenderStillActive(body)) {
    updateInProgressRender(b, body);
    return;
  }
  clearPollInterval(pollRef);
  if (body.exitCode === 0) {
    await handleRenderPollSucceeded(b, body);
    return;
  }
  setFailedRenderState(b, body);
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
  void fetch("/api/usage")
    .then(async (r) => b.setRunInfo(r.ok ? ((await r.json()) as RunInfo) : null))
    .catch(() => b.setRunInfo(null));
  void fetch("/api/cleanup")
    .then(async (r) =>
      b.setCleanupCutlist(
        r.ok ? (((await r.json()) as { cutlist?: Segment[] }).cutlist ?? []) : [],
      ),
    )
    .catch(() => b.setCleanupCutlist([]));
  void fetchNormalizedTranscript()
    .then((doc) => b.setTranscriptDoc(doc))
    .catch(() => b.setTranscriptDoc(null));
  void fetch("/api/sfx/plan")
    .then(async (r) =>
      b.setSfxPlan(
        r.ok
          ? ((await r.json()) as {
              sfx: SfxPlan | null;
              words: { text: string; start: number; end: number }[] | null;
            })
          : { sfx: null, words: null },
      ),
    )
    .catch(() => b.setSfxPlan({ sfx: null, words: null }));
  void fetch("/api/sfx/library")
    .then(async (r) =>
      b.setSfxLibrary(
        r.ok ? (((await r.json()) as { sounds?: SfxLibrarySound[] }).sounds ?? []) : [],
      ),
    )
    .catch(() => b.setSfxLibrary([]));
  void fetch("/api/overlays/plan")
    .then(async (r) =>
      b.setOverlayPlan(
        r.ok
          ? ((await r.json()) as {
              overlays: OverlayPlan | null;
              words: { text: string; start: number; end: number }[] | null;
            })
          : { overlays: null, words: null },
      ),
    )
    .catch(() => b.setOverlayPlan({ overlays: null, words: null }));
  void fetch("/api/luts")
    .then(async (r) => b.setLutMenu(r.ok ? ((await r.json()) as LutMenu) : EMPTY_LUT_MENU))
    .catch(() => b.setLutMenu(EMPTY_LUT_MENU));
}

function applyResumedRenderState(
  b: AppBaseState,
  resumed: RenderState,
  beginRenderPoll: () => void,
): void {
  b.setRender(resumed);
  if (resumed.running) beginRenderPoll();
  else b.setLogsOpen(false);
}

async function resumeProjectRenderStatus(
  b: AppBaseState,
  prevWorkdir: string | null,
  nextWorkdir: string | null,
  beginRenderPoll: () => void,
): Promise<void> {
  const s = await fetch("/api/render/status");
  if (!s.ok) return;
  if (!resumedRenderStateApplies(prevWorkdir, nextWorkdir)) return;
  const resumed = resumeRenderState((await s.json()) as RenderStatusResponse);
  if (resumed) applyResumedRenderState(b, resumed, beginRenderPoll);
}

interface ProductionResponseBody {
  renderProps?: RawRenderProps;
  overrides?: OverrideDoc;
  autoRedactions?: Redaction[];
  canRender?: boolean;
  defaultOutPath?: string;
  workdir?: string;
  noWorkdir?: boolean;
  recent?: string[];
}

function clearTransientOverlaySelections(b: AppBaseState): void {
  b.setSfxSelection(null);
  b.setRedactionSelection(null);
  b.setRedactionPreview(null);
  b.setOverlaySelection(null);
  b.setOverlayTray(null);
  b.setLogoPopover(null);
  b.setOverlayRectPreview(null);
}

function applyLoadedProjectBody(
  b: AppBaseState,
  body: ProductionResponseBody,
): { prevWorkdir: string | null; nextWorkdir: string | null } {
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
  clearTransientOverlaySelections(b);
  return { prevWorkdir, nextWorkdir };
}

function applyProductionHeaderMeta(b: AppBaseState, body: ProductionResponseBody): void {
  if (body.defaultOutPath) b.setDefaultOutPath(body.defaultOutPath);
  b.setRecentProjects(body.recent ?? []);
}

async function runLoadProduction(b: AppBaseState, beginRenderPoll: () => void): Promise<void> {
  const res = await fetch("/api/production");
  if (!res.ok) throw new Error(`GET /api/production failed: ${res.status}`);
  const body = (await res.json()) as ProductionResponseBody;
  applyProductionHeaderMeta(b, body);
  if (body.noWorkdir) {
    b.setCaptionMigrationLoss([]);
    b.setRenderCaptionLoss([]);
    b.setShowPicker(true);
    return;
  }
  const { prevWorkdir, nextWorkdir } = applyLoadedProjectBody(b, body);
  await resumeProjectRenderStatus(b, prevWorkdir, nextWorkdir, beginRenderPoll);
}

function syncPlayerPlayback(player: PlayerRef, nextPlaying: boolean, wasPlaying: boolean): void {
  if (nextPlaying === wasPlaying) return;
  if (nextPlaying) player.play();
  else player.pause();
}

function shouldAbortDirtyProjectSwitch(dirty: boolean): boolean {
  if (!dirty) return false;
  return !window.confirm("Unsaved edits will be lost. Switch projects anyway?");
}

async function postSwitchWorkdir(path: string): Promise<string | null> {
  const res = await fetchJsonResponse<{ error?: string }>("/api/workdir", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (res.ok) return null;
  return res.body?.error ?? `open failed: ${res.status}`;
}

function resetStateForProjectSwitch(b: AppBaseState): void {
  b.setSelection(null);
  clearTransientOverlaySelections(b);
  b.setAutoRedactions([]);
  b.setVideoPreview(null);
  b.setGraphicPreview(null);
  b.setRender(null);
  b.setViewZoom(1);
  b.setRenderProps(null);
  b.setShowPicker(false);
}

export function useAppProductionLoader(b: AppBaseState) {
  const {
    edits,
    setTranscriptDoc,
    setError,
    setPlaying,
    setRate,
    playing,
    rate,
    playerRef,
    stageAreaEl,
  } = b;
  const retranscribeBusy = useRef(false);
  const renderPollRef = useRef<number | null>(null);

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
      if (player) syncPlayerPlayback(player, next.playing, playing);
    },
    [rate, playing, setRate, playerRef],
  );

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return undefined;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    player.addEventListener("play", onPlay);
    player.addEventListener("pause", onPause);
    return () => {
      player.removeEventListener("play", onPlay);
      player.removeEventListener("pause", onPause);
    };
  }, [stageAreaEl, playerRef, setPlaying]);

  const baseRef = useRef(b);
  useEffect(() => {
    baseRef.current = b;
  });

  const beginRenderPoll = useCallback(function startRenderPoll() {
    if (renderPollRef.current !== null) return;
    const poll = window.setInterval(() => {
      void runRenderPollTick(baseRef.current, renderPollRef, startRenderPoll);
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
    void loadProduction().catch((err) => setError(formatLoaderError(err)));
  }, [loadProduction, setError]);

  const openProject = useCallback(
    async (path: string): Promise<string | null> => {
      if (shouldAbortDirtyProjectSwitch(edits.dirty)) return null;
      try {
        const err = await postSwitchWorkdir(path);
        if (err !== null) return err;
        resetStateForProjectSwitch(baseRef.current);
        await loadProduction();
        return null;
      } catch (err) {
        return formatLoaderError(err);
      }
    },
    [edits.dirty, loadProduction],
  );

  return { retranscribeRange, onTransport, beginRenderPoll, loadProduction, openProject };
}
