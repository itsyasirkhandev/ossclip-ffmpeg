import type React from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { PlayerRef } from "@remotion/player";
import {
  mapFromKeptSpans,
  mapsClose,
  sceneKeyRoot,
  sceneStartSeconds,
  type CaptionLine,
  type OverrideDoc,
  type Redaction,
  type SceneCue,
  type TimeMap,
  type Word,
} from "@clipyk/core/browser";
import { addBaseIds, addGraphicCheck, type AddGraphicWord } from "./addedGraphics";
import { editModalInput, graphicModalStale } from "./graphicEditorModel";
import { sfxLaneMarkers, sfxWordAnchors, type SfxWordAnchor } from "./sfxLane";
import { onSaveEffect } from "./save";
import { ghostCues as computeGhostCues } from "./ghosts";
import { pieceRanges, pieceSelection, revalidateSelection, selectedPiece } from "./takeLookTarget";
import { identitySec, type PlayerProductionProps, type RawRenderProps } from "./appTypes";
import { useAppBaseState, type AppBaseState } from "./useAppBaseState";
import { useAppProductionLoader } from "./useAppProductionLoader";
import { useAppOverlayState } from "./useAppOverlayState";
import { generateAutoZoomRegions, ZOOM_REGION_DEFAULTS } from "@clipyk/core/browser";
import { useAppCaptionMemos, useAppRedactionMemos } from "./useAppAuxMemos";
import { safeSpansMap, useAppLiveMemos } from "./useAppLiveMemos";

function isNonPlainCueWithDuration(cue: SceneCue | undefined): cue is SceneCue {
  if (!cue) return false;
  return cue.kind !== "plain" && cue.endSec > cue.startSec;
}

function defaultBlurWindow(tOut: number, dur: number): { outStart: number; outEnd: number } {
  const outStart = dur > 3 ? Math.max(0, Math.min(tOut, dur - 3)) : 0;
  const outEnd = dur > 0 ? Math.min(dur, Math.max(outStart + 0.5, outStart + 3)) : outStart + 3;
  return { outStart, outEnd };
}

function resolveBlurOutputWindow(
  live: PlayerProductionProps,
  tOut: number,
): { outStart: number; outEnd: number } {
  const activeCue = live.sceneCues.find((c) => tOut >= c.startSec && tOut < c.endSec);
  if (isNonPlainCueWithDuration(activeCue)) {
    return { outStart: activeCue.startSec, outEnd: activeCue.endSec };
  }
  return defaultBlurWindow(tOut, live.outputDurationSec);
}

function computeNewBlurSourceWindow(
  live: PlayerProductionProps,
  tOut: number,
  toSourceSec: ((sec: number) => number) | null,
): { srcStart: number; srcEnd: number } {
  const { outStart, outEnd } = resolveBlurOutputWindow(live, tOut);
  const rawStart = toSourceSec ? toSourceSec(outStart) : outStart;
  const rawEnd = toSourceSec ? toSourceSec(outEnd) : outEnd;
  const srcStart = Math.round(Math.max(0, rawStart) * 1000) / 1000;
  const fallbackEnd = Math.round((srcStart + Math.max(0.5, outEnd - outStart)) * 1000) / 1000;
  const srcEnd = rawEnd > rawStart + 0.05 ? Math.round(rawEnd * 1000) / 1000 : fallbackEnd;
  return { srcStart, srcEnd };
}

function nextUnusedBlurId(autoRedactions: Redaction[], doc: OverrideDoc): string {
  const used = new Set<string>([
    ...autoRedactions.map((r) => r.id),
    ...doc.redactions.map((r) => r.id),
    ...(doc.hiddenRedactions ?? []),
  ]);
  let idx = 1;
  while (used.has(`blur-${idx}`)) idx += 1;
  return `blur-${idx}`;
}

function resolveSfxClockMap(
  liveRecut: { newMap: TimeMap } | null,
  renderProps: RawRenderProps | null,
): TimeMap | null {
  if (liveRecut) return liveRecut.newMap;
  return safeSpansMap(renderProps ? renderProps.spans : undefined);
}

function useAppSfxMemos(
  b: AppBaseState,
  liveM: ReturnType<typeof useAppLiveMemos>,
  red: ReturnType<typeof useAppRedactionMemos>,
) {
  const {
    renderProps,
    edits,
    sfxPlan,
    sfxSelection,
    autoRedactions,
    redactionSelection,
    zoomRegionSelection,
    setZoomRegionSelection,
    playerRef,
    selectRedaction,
  } = b;
  const { liveRecut, clock, live } = liveM;
  const { mergedRedactions } = red;
  const sfxWords = useMemo<SfxWordAnchor[]>(() => {
    if (!sfxPlan.words || sfxPlan.words.length === 0) return [];
    return sfxWordAnchors(sfxPlan.words, resolveSfxClockMap(liveRecut, renderProps));
  }, [sfxPlan, liveRecut, renderProps]);
  const sfxSceneStarts = useMemo(() => sceneStartSeconds(live?.sceneCues ?? []), [live]);
  const sfxMarkers = useMemo(
    () => sfxLaneMarkers(sfxPlan.sfx, edits.doc.sfx, sfxWords, sfxSceneStarts),
    [sfxPlan.sfx, edits.doc.sfx, sfxWords, sfxSceneStarts],
  );
  const selectedSfx = useMemo(
    () => sfxMarkers.find((m) => m.key === sfxSelection) ?? null,
    [sfxMarkers, sfxSelection],
  );
  const selectedRedaction = useMemo(
    () => mergedRedactions.find((r) => r.id === redactionSelection) ?? null,
    [mergedRedactions, redactionSelection],
  );
  const addBlurAtPlayhead = useCallback(() => {
    if (!live) return;
    const tOut = (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
    const { srcStart, srcEnd } = computeNewBlurSourceWindow(live, tOut, clock.toSourceSec);
    const id = nextUnusedBlurId(autoRedactions, edits.doc);
    edits.addRedaction({
      id,
      srcStart,
      srcEnd,
      rect: { x: 0.25, y: 0.42, w: 0.5, h: 0.1 },
      style: "blur",
      source: "manual",
    });
    selectRedaction(id);
  }, [live, clock, autoRedactions, edits, selectRedaction, playerRef]);
  const zoomRegions = useMemo(() => edits.doc.zoomRegions ?? [], [edits.doc.zoomRegions]);
  const selectedZoomRegion = useMemo(
    () => zoomRegions.find((r) => r.id === zoomRegionSelection) ?? null,
    [zoomRegions, zoomRegionSelection],
  );
  const addZoomAtPlayhead = useCallback(() => {
    if (!live) return;
    const tOut = (playerRef.current?.getCurrentFrame() ?? 0) / live.settings.fps;
    const startSec = Math.max(0, Math.round(tOut * 100) / 100);
    const endSec = Math.min(live.outputDurationSec, Math.round((startSec + 2.5) * 100) / 100);
    if (endSec <= startSec + 0.2) return;
    const existingIds = new Set(zoomRegions.map((r) => r.id));
    let n = zoomRegions.length + 1;
    while (existingIds.has(`zoom-${n}`)) n += 1;
    const id = `zoom-${n}`;
    edits.addZoomRegion({
      id,
      startSec,
      endSec,
      ...ZOOM_REGION_DEFAULTS,
    });
    setZoomRegionSelection(id);
  }, [live, playerRef, zoomRegions, edits, setZoomRegionSelection]);

  const runAutoZoom = useCallback(() => {
    if (!live) return;
    const generated = generateAutoZoomRegions(live.sceneCues ?? [], live.outputDurationSec);
    if (generated.length === 0) return;
    edits.setZoomRegions(generated);
    setZoomRegionSelection(generated[0]!.id);
  }, [live, edits, setZoomRegionSelection]);

  return {
    sfxWords,
    sfxSceneStarts,
    sfxMarkers,
    selectedSfx,
    selectedRedaction,
    selectedZoomRegion,
    addBlurAtPlayhead,
    addZoomAtPlayhead,
    runAutoZoom,
  };
}

function buildAddGraphicCheck(
  liveRetimed: ReturnType<typeof useAppLiveMemos>["liveRetimed"],
  toLive: (sec: number) => number,
  words: readonly AddGraphicWord[],
  sfxWords: readonly Word[] | null,
) {
  const cues = liveRetimed ? liveRetimed.props.sceneCues : [];
  const clock = liveRetimed ? liveRetimed.cueClock : null;
  const toPlayerSec = liveRetimed && liveRetimed.transcript ? identitySec : toLive;
  const deferred = !liveRetimed || liveRetimed.oldClock === null || sfxWords === null;
  return addGraphicCheck({ words, cues, clock, toPlayerSec, deferred });
}

function resolveGraphicEditInput(
  graphicModal: AppBaseState["graphicModal"],
  liveRetimed: ReturnType<typeof useAppLiveMemos>["liveRetimed"],
  doc: OverrideDoc,
  words: readonly Word[] | null,
) {
  if (!graphicModal || graphicModal.mode !== "edit" || !liveRetimed) return null;
  return editModalInput({
    rootId: graphicModal.rootId,
    cues: liveRetimed.props.sceneCues,
    base: liveRetimed.previewBase,
    doc,
    words,
    liveMap: liveRetimed.cueClock,
  });
}

function useAppGraphicModal(b: AppBaseState, liveM: ReturnType<typeof useAppLiveMemos>) {
  const { renderProps, edits, sfxPlan, playerRef, graphicModal, setGraphicModal } = b;
  const { liveRetimed, clock } = liveM;

  const requestAddGraphic = useCallback(
    (words: AddGraphicWord[], done: (added: boolean) => void): void => {
      const check = buildAddGraphicCheck(liveRetimed, clock.toLive, words, sfxPlan.words);
      playerRef.current?.pause();
      setGraphicModal({ mode: "add", words, check, baseIds: addBaseIds(renderProps), done });
    },
    [liveRetimed, clock.toLive, sfxPlan.words, renderProps, playerRef, setGraphicModal],
  );

  const openGraphicEditor = useCallback(
    (sceneId: string) => {
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      playerRef.current?.pause();
      setGraphicModal({ mode: "edit", rootId: sceneKeyRoot(sceneId), opener });
    },
    [playerRef, setGraphicModal],
  );

  const graphicEditInput = useMemo(
    () => resolveGraphicEditInput(graphicModal, liveRetimed, edits.doc, sfxPlan.words),
    [graphicModal, liveRetimed, edits.doc, sfxPlan.words],
  );

  useEffect(() => {
    if (graphicModal === null) return;
    if (!graphicModalStale(graphicModal.mode, liveRetimed !== null, graphicEditInput !== null))
      return;
    setGraphicModal(null);
    if (graphicModal.mode === "add") graphicModal.done(false);
  }, [graphicModal, liveRetimed, graphicEditInput, setGraphicModal]);

  const canEditGraphic = useCallback(
    (sceneId: string): boolean => {
      if (!liveRetimed) return false;
      return (
        editModalInput({
          rootId: sceneKeyRoot(sceneId),
          cues: liveRetimed.props.sceneCues,
          base: liveRetimed.previewBase,
          doc: edits.doc,
          words: null,
          liveMap: null,
        }) !== null
      );
    },
    [liveRetimed, edits.doc],
  );

  return { requestAddGraphic, openGraphicEditor, graphicEditInput, canEditGraphic };
}

function isSameRenderSession(
  prev: { props: RawRenderProps; map: TimeMap } | null,
  renderProps: RawRenderProps,
  player: PlayerRef | null,
): prev is { props: RawRenderProps; map: TimeMap } {
  if (!prev || !player) return false;
  return prev.props === renderProps;
}

function mapSourceToNextOutput(nextMap: TimeMap, src: number): number {
  return nextMap.toOutput(src) ?? nextMap.toOutputClamped(src);
}

function remapPlayheadIfClockChanged(
  prev: { props: RawRenderProps; map: TimeMap } | null,
  renderProps: RawRenderProps,
  nextMap: TimeMap,
  player: PlayerRef | null,
): void {
  if (!isSameRenderSession(prev, renderProps, player)) return;
  if (mapsClose(prev.map, nextMap, 1e-6)) return;
  const fps = renderProps.settings.fps;
  const src = prev.map.toSource(player!.getCurrentFrame() / fps);
  player!.seekTo(Math.round(mapSourceToNextOutput(nextMap, src) * fps));
}

function syncPlayheadAcrossRecut(
  clockRef: React.MutableRefObject<{ props: RawRenderProps; map: TimeMap } | null>,
  renderProps: RawRenderProps | null,
  liveRecut: { oldMap: TimeMap; newMap: TimeMap } | null,
  player: PlayerRef | null,
): void {
  if (!renderProps) {
    clockRef.current = null;
    return;
  }
  const nextMap = liveRecut ? liveRecut.newMap : mapFromKeptSpans(renderProps.spans ?? []);
  const prev = clockRef.current;
  clockRef.current = { props: renderProps, map: nextMap };
  remapPlayheadIfClockChanged(prev, renderProps, nextMap, player);
}

function buildRenderRequestBody(customOut?: string, replan?: boolean): string {
  return JSON.stringify({
    ...(customOut ? { out: customOut } : {}),
    ...(replan === true ? { replan: true } : {}),
  });
}

async function parseRenderStartError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `render failed to start: ${res.status}`;
}

async function postRenderStart(customOut?: string, replan?: boolean): Promise<void> {
  const res = await fetch("/api/render", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: buildRenderRequestBody(customOut, replan),
  });
  if (!res.ok) throw new Error(await parseRenderStartError(res));
}

function toControllerError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function collectAnchorWords(
  captionLines: readonly CaptionLine[],
  startSec: number,
  endSec: number,
): string[] {
  return captionLines
    .filter((l) => l.start < endSec && l.end > startSec)
    .flatMap((l) => l.words)
    .filter((w) => w.start < endSec && w.end > startSec)
    .map((w) => w.text);
}

function formatAnchorSnippet(words: readonly string[]): string | undefined {
  if (words.length === 0) return undefined;
  const joined = words.join(" ");
  return joined.length > 90 ? `${joined.slice(0, 90)}…` : joined;
}

function resolveSelectedCue(
  selection: AppBaseState["selection"],
  live: PlayerProductionProps | null,
  ghostCues: readonly SceneCue[],
  lookMode: boolean,
  cueClock: TimeMap | null,
): SceneCue | null {
  if (!selection) return null;
  if (lookMode && selection.pieceExtent !== undefined) {
    return selectedPiece(live?.sceneCues ?? [], selection, cueClock);
  }
  return (
    live?.sceneCues.find((c) => c.id === selection.sceneId) ??
    ghostCues.find((c) => c.id === selection.sceneId) ??
    null
  );
}

function useAppSyncEffects(args: {
  dropNoticeSignature: string;
  retimeReportSignature: string;
  syncCues: AppBaseState["edits"]["syncCues"];
  liveCues: SceneCue[] | undefined;
  renderProps: AppBaseState["renderProps"];
  liveRecut: ReturnType<typeof useAppLiveMemos>["liveRecut"];
  playerRef: AppBaseState["playerRef"];
}) {
  const {
    dropNoticeSignature,
    retimeReportSignature,
    syncCues,
    liveCues,
    renderProps,
    liveRecut,
    playerRef,
  } = args;

  useEffect(() => {
    if (!dropNoticeSignature) return;
    for (const line of dropNoticeSignature.split("\n")) console.warn(`clipyk §137: ${line}`);
  }, [dropNoticeSignature]);

  const syncCuesRef = useRef(syncCues);
  useEffect(() => {
    syncCuesRef.current = syncCues;
  });
  useEffect(() => {
    if (liveCues) syncCuesRef.current(liveCues);
  }, [liveCues]);

  useEffect(() => {
    if (!retimeReportSignature) return;
    for (const line of retimeReportSignature.split("\n")) {
      console.warn(`clipyk cut preview: ${line}`);
    }
  }, [retimeReportSignature]);

  const playheadClockRef = useRef<{ props: RawRenderProps; map: TimeMap } | null>(null);
  useEffect(() => {
    syncPlayheadAcrossRecut(playheadClockRef, renderProps, liveRecut, playerRef.current);
  }, [liveRecut, renderProps, playerRef]);
}

function useAppLifecycle(
  b: AppBaseState,
  loader: ReturnType<typeof useAppProductionLoader>,
  liveM: ReturnType<typeof useAppLiveMemos>,
) {
  const {
    edits,
    renderProps,
    selection,
    playerRef,
    render,
    setSaveBlockedNotice,
    setRenderRefusedNotice,
    setRender,
    setLogsOpen,
    setError,
  } = b;
  const { beginRenderPoll } = loader;
  const { liveRecut, clock, liveRetimed, live, dropNoticeSignature } = liveM;
  const lookMode = edits.doc.takeLooks !== undefined;
  const cueClock = liveRetimed?.cueClock ?? null;
  const retimeReportSignature = (liveRetimed?.reports ?? []).join("\n");

  useAppSyncEffects({
    dropNoticeSignature,
    retimeReportSignature,
    syncCues: edits.syncCues,
    liveCues: live?.sceneCues,
    renderProps,
    liveRecut,
    playerRef,
  });

  const onSave = (): void => {
    onSaveEffect({
      dirty: edits.dirty,
      renderRunning: render?.running === true,
      save: edits.save,
      onBlocked: () => setSaveBlockedNotice(true),
      onSaveError: (message) => setError(message),
    });
  };

  const onRender = useCallback(
    async (customOut?: string, replan?: boolean): Promise<void> => {
      try {
        if (edits.dirty) await edits.save();
        await postRenderStart(customOut, replan);
        setRender({ running: true, lines: [], startedAt: Date.now() });
        setLogsOpen(true);
        setRenderRefusedNotice(null);
        beginRenderPoll();
      } catch (err) {
        setRenderRefusedNotice(toControllerError(err));
      }
    },
    [edits, beginRenderPoll, setRender, setLogsOpen, setRenderRefusedNotice],
  );

  const ghostCues = useMemo<SceneCue[]>(() => {
    if (!renderProps || !liveRetimed) return [];
    return computeGhostCues(liveRetimed.previewBase, edits.doc, clock.toLive, liveRetimed.oldClock);
  }, [renderProps, liveRetimed, edits.doc, clock]);

  const selectedCue = useMemo(
    () => resolveSelectedCue(selection, live, ghostCues, lookMode, cueClock),
    [live, selection, ghostCues, lookMode, cueClock],
  );

  const allTakeRanges = useMemo(
    () =>
      lookMode && live && cueClock !== null
        ? live.sceneCues.filter((c) => c.kind === "plain").map((c) => pieceRanges(c, cueClock))
        : [],
    [lookMode, live, cueClock],
  );

  const anchorText = useMemo(() => {
    if (!selectedCue || !live) return undefined;
    return formatAnchorSnippet(
      collectAnchorWords(live.captionLines, selectedCue.startSec, selectedCue.endSec),
    );
  }, [selectedCue, live]);

  return {
    onSave,
    onRender,
    ghostCues,
    selectedCue,
    anchorText,
    cueClock,
    allTakeRanges,
    lookMode,
  };
}

function findCoveringCueForGhost(
  sceneId: string,
  ghostCues: readonly SceneCue[],
  sceneCues: readonly SceneCue[],
): SceneCue | undefined {
  const ghost = ghostCues.find((c) => c.id === sceneId);
  if (!ghost) return undefined;
  const mid = (ghost.startSec + ghost.endSec) / 2;
  return sceneCues.find((c) => c.startSec <= mid && mid < c.endSec);
}

function isHiddenSelection(
  selection: AppBaseState["selection"],
  scenes: OverrideDoc["scenes"],
): selection is NonNullable<AppBaseState["selection"]> {
  if (!selection) return false;
  return scenes[selection.sceneId]?.hidden === true;
}

export function useAppController() {
  const b = useAppBaseState();
  const loader = useAppProductionLoader(b);
  const cap = useAppCaptionMemos(b);
  const red = useAppRedactionMemos(b);
  const liveM = useAppLiveMemos(b, cap, red);
  const sfx = useAppSfxMemos(b, liveM, red);
  const ov = useAppOverlayState(b, liveM, sfx.sfxMarkers);
  const life = useAppLifecycle(b, loader, liveM);
  const graphic = useAppGraphicModal(b, liveM);
  const { setSelection } = b;
  const liveCues = liveM.live?.sceneCues;
  useEffect(() => {
    if (!life.lookMode || liveCues === undefined) return;
    setSelection((prev) =>
      prev === null ? prev : revalidateSelection(prev, liveCues, life.cueClock),
    );
  }, [liveCues, life.cueClock, life.lookMode, setSelection]);
  useEffect(() => {
    if (!liveM.live || !isHiddenSelection(b.selection, b.edits.doc.scenes)) return;
    const covering = findCoveringCueForGhost(
      b.selection.sceneId,
      life.ghostCues,
      liveM.live.sceneCues,
    );
    setSelection(
      covering
        ? life.lookMode
          ? pieceSelection(covering, life.cueClock)
          : { sceneId: covering.id, elementId: null }
        : null,
    );
  }, [
    b.selection,
    liveM.live,
    b.edits.doc.scenes,
    life.ghostCues,
    life.lookMode,
    life.cueClock,
    setSelection,
  ]);
  return { ...b, ...loader, ...cap, ...red, ...liveM, ...sfx, ...ov, ...life, ...graphic };
}

export type AppState = ReturnType<typeof useAppController>;
export type LiveProduction = NonNullable<AppState["live"]>;
