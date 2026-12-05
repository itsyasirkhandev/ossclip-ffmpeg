import type React from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { PlayerRef } from "@remotion/player";
import {
  mapFromKeptSpans,
  mapsClose,
  sceneStartSeconds,
  type OverrideDoc,
  type Redaction,
  type SceneCue,
  type TimeMap,
} from "@ossclip/core/browser";
import {
  sfxLaneMarkers,
  sfxWordAnchors,
  type SfxWordAnchor,
} from "./sfxLane";
import { onSaveEffect } from "./save";
import { ghostCues as computeGhostCues } from "./ghosts";
import type { PlayerProductionProps, RawRenderProps } from "./appTypes";
import { useAppBaseState, type AppBaseState } from "./useAppBaseState";
import { useAppProductionLoader } from "./useAppProductionLoader";
import { useAppOverlayState } from "./useAppOverlayState";
import {
  safeSpansMap,
  useAppCaptionMemos,
  useAppLiveMemos,
  useAppRedactionMemos,
} from "./useAppLiveMemos";

function resolveBlurOutputWindow(
  live: PlayerProductionProps,
  tOut: number,
): { outStart: number; outEnd: number } {
  const activeCue = live.sceneCues.find((c) => tOut >= c.startSec && tOut < c.endSec);
  if (activeCue && activeCue.kind !== "plain" && activeCue.endSec > activeCue.startSec) {
    return { outStart: activeCue.startSec, outEnd: activeCue.endSec };
  }
  const dur = live.outputDurationSec;
  const outStart = dur > 3 ? Math.max(0, Math.min(tOut, dur - 3)) : 0;
  const outEnd = dur > 0 ? Math.min(dur, Math.max(outStart + 0.5, outStart + 3)) : outStart + 3;
  return { outStart, outEnd };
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

function useAppSfxMemos(b: AppBaseState, liveM: ReturnType<typeof useAppLiveMemos>, red: ReturnType<typeof useAppRedactionMemos>) {
  const { renderProps, edits, sfxPlan, sfxSelection, autoRedactions, redactionSelection, playerRef, selectRedaction } = b;
  const { liveRecut, clock, live } = liveM;
  const { mergedRedactions } = red;
  const sfxWords = useMemo<SfxWordAnchor[]>(() => {
    if (!sfxPlan.words?.length) return [];
    return sfxWordAnchors(sfxPlan.words, liveRecut?.newMap ?? safeSpansMap(renderProps?.spans));
  }, [sfxPlan, liveRecut, renderProps]);
  /**
   * Scene id → its LIVE start second, for the scene-anchored markers
   * (2026-08-29).
   *
   * `live.sceneCues` is the list the player is actually drawing — this
   * session's moves, trims, splits and deletes already merged by the live
   * memo — so a diamond follows its graphic AS the user drags it, not after
   * the next produce. Produce builds the same map from ITS final cue list
   * with the same function (`sceneStartSeconds`); two derivations of "where
   * does scene-3 start" is how the preview and the render would disagree.
   */
  const sfxSceneStarts = useMemo(
    () => sceneStartSeconds(live?.sceneCues ?? []),
    [live],
  );
  const sfxMarkers = useMemo(
    // `sfx: null` (no plan) yields no markers AND no lane — the Timeline prop
    // is null in that case, which is a different fact from an empty array
    // (see its prop doc).
    () => sfxLaneMarkers(sfxPlan.sfx, edits.doc.sfx, sfxWords, sfxSceneStarts),
    [sfxPlan.sfx, edits.doc.sfx, sfxWords, sfxSceneStarts],
  );
  // The selected marker, resolved off the SAME list the lane draws: a key
  // whose placement a re-plan (or a delete) removed simply resolves to null
  // and the panel falls back — no stale marker can be edited into a doc entry
  // nothing draws.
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
  // The dismissal is aimed at ONE list, not at the notice forever: a later,
  // DIFFERENT drop raises it again. Held as the dismissed list itself rather
  // than a boolean for exactly that (§137 Task 6 review, Important 4 — a
  // `duplicate-anchor` entry cannot be cleared by retyping, so a
  // non-dismissible banner can strand a user permanently).
  // Durable alongside the banner, same reasoning as the migration losses: the
  // banner can be dismissed, the log cannot. Keyed on the signature so it says
  // each distinct set once rather than on every render.
  return { sfxWords, sfxSceneStarts, sfxMarkers, selectedSfx, selectedRedaction, addBlurAtPlayhead };
}

function remapPlayheadIfClockChanged(
  prev: { props: RawRenderProps; map: TimeMap } | null,
  renderProps: RawRenderProps,
  nextMap: TimeMap,
  player: PlayerRef | null,
): void {
  if (!prev || prev.props !== renderProps || !player) return;
  if (mapsClose(prev.map, nextMap, 1e-6)) return;
  const fps = renderProps.settings.fps;
  const src = prev.map.toSource(player.getCurrentFrame() / fps);
  const out = nextMap.toOutput(src) ?? nextMap.toOutputClamped(src);
  player.seekTo(Math.round(out * fps));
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

function useAppLifecycle(b: AppBaseState, loader: ReturnType<typeof useAppProductionLoader>, liveM: ReturnType<typeof useAppLiveMemos>, sfx: ReturnType<typeof useAppSfxMemos>) {
  const { edits, renderProps, selection, playerRef, render, setSaveBlockedNotice, setRenderRefusedNotice, setRender, setLogsOpen, setError, setSelection, setSfxSelection, setRedactionSelection, sfxSelection, redactionSelection, setVideoPreview, setGraphicPreview, setRedactionPreview } = b;
  const { beginRenderPoll, retranscribeRange } = loader;
  const { liveRecut, clock, liveRetimed, live, dropNoticeSignature } = liveM;
  const { sfxMarkers } = sfx;
  useEffect(() => {
    if (!dropNoticeSignature) return;
    for (const line of dropNoticeSignature.split("\n")) console.warn(`ossclip §137: ${line}`);
  }, [dropNoticeSignature]);

  const syncCuesRef = useRef(edits.syncCues);
  useEffect(() => { syncCuesRef.current = edits.syncCues; });
  const liveCues = live?.sceneCues;
  useEffect(() => {
    if (liveCues) syncCuesRef.current(liveCues);
  }, [liveCues]);

  const retimeReportSignature = (liveRetimed?.reports ?? []).join("\n");
  useEffect(() => {
    if (!retimeReportSignature) return;
    for (const line of retimeReportSignature.split("\n")) console.warn(`ossclip cut preview: ${line}`);
  }, [retimeReportSignature]);

  // Playhead continuity across a clock change (cut review step 4): the
  // player's current frame is an OLD-clock output time the moment a veto
  // toggles — past a revived pause it names a different source instant, and
  // it can even exceed the new duration when a veto is retracted. Mapping it
  // through the same old → source → new path the props took keeps the user's
  // position on the SAME MATERIAL instead of jumping wildly — the difference
  // between "preview" and "glitch". The ref pairs the map with the
  // renderProps it belongs to: a project switch or a render-complete reload
  // is a NEW timeline, not a re-cut of the old one, and must not seek.
  const playheadClockRef = useRef<{ props: RawRenderProps; map: TimeMap } | null>(null);
  useEffect(() => {
    syncPlayheadAcrossRecut(playheadClockRef, renderProps, liveRecut, playerRef.current);
  }, [liveRecut, renderProps, playerRef]);

  const onSave = (): void => {
    // Finding 1, PLAN 2026-08-04 fix wave final review (scoped re-review
    // fixed a regression here — see `onSaveEffect`'s own doc comment,
    // save.ts, for the full reasoning): this is the thin I/O wrapper both
    // the Save button and ⌘S (Overlay.tsx) go through. `onBlocked` is a
    // dismissible notice, NEVER `setError` — that path is FATAL (the
    // full-screen view below).
    onSaveEffect({
      dirty: edits.dirty,
      renderRunning: render?.running === true,
      save: edits.save,
      onBlocked: () => setSaveBlockedNotice(true),
      onSaveError: (message) => setError(message),
    });
  };

  // Render (R11 Task 4.4): save first when dirty — a render of unsaved edits
  // is the trap worth designing out — then POST and poll. On success the new
  // renderProps swap in while the CURRENT override doc, undo history and
  // selection are all KEPT (no edits.load — the server's doc is exactly what
  // was just saved). On failure the log panel stays up with the tail.
  const onRender = useCallback(
    async (customOut?: string, replan?: boolean): Promise<void> => {
      try {
        if (edits.dirty) await edits.save();
        const res = await fetch("/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // `replan` asks the server for a FRESH LLM plan; without it the
          // render pins the plan on screen, so a re-render reproduces what
          // was reviewed instead of renumbering scenes and orphaning edits
          // (renderReplayArgs, 2026-08-29).
          body: JSON.stringify({
            ...(customOut ? { out: customOut } : {}),
            ...(replan === true ? { replan: true } : {}),
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `render failed to start: ${res.status}`);
        }
        setRender({ running: true, lines: [], startedAt: Date.now() });
        // A NEW run opens its own log (§147). The collapse above this in
        // loadProduction is applied BY THE APP to a restored terminal run, and
        // without this it silently governed the next run too: click Render and
        // you got a spinner with no output, collapsed on behalf of a finished
        // run you had already dismissed. Collapse is per-run state, exactly as
        // the restore path's own comment argues — a fresh run is a fresh
        // context, and the chevron is still there to fold it away again.
        setLogsOpen(true);
        setRenderRefusedNotice(null);
        beginRenderPoll();
      } catch (err) {
        // Non-fatal by design (2026-08-18): the 400 the render endpoint
        // returns for an out inside the folder input used to route through
        // `setError` — the FATAL full-screen view — turning a refusal that
        // exists to PROTECT the project into a dead editor. The notice's own
        // doc comment (by its useState above) has the banner-vs-modal call.
        setRenderRefusedNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [edits, beginRenderPoll, setRender, setLogsOpen, setRenderRefusedNotice],
  );

  // Deleted scenes, at their override-applied timing — the Timeline draws
  // them as restorable ghosts (PLAN Task C5), and selecting one resolves to
  // this list so the Inspector can offer Restore even though the live cues
  // no longer contain it.
  const ghostCues = useMemo<SceneCue[]>(() => {
    if (!renderProps) return [];
    const baseCues = (renderProps.baseSceneCues ?? renderProps.sceneCues ?? []).filter(
      (c) => c.kind !== "plain",
    );
    // Finding 2, PLAN 2026-08-04 fix wave final review: `ghostCues`'s own
    // doc comment (ghosts.ts) has the full reasoning — this used to filter
    // for `hidden` on the PRE-split cues, so a hidden `id@<split id>` half (a
    // sanctioned gesture since Task 1) never matched anything and had no
    // ghost, no Restore, no way back but hand-editing overrides.json.
    // `clock.toLive` (step 4 follow-up): the base cues are old-clock times,
    // and the Timeline draws these bands on the live (possibly re-cut)
    // timeline — unmapped, every ghost past a revived pause sat the revived
    // seconds off its true window.
    return computeGhostCues(baseCues, edits.doc, clock.toLive);
  }, [renderProps, edits.doc, clock]);

  const selectedCue = useMemo(
    () =>
      selection
        ? live?.sceneCues.find((c) => c.id === selection.sceneId) ??
          ghostCues.find((c) => c.id === selection.sceneId) ??
          null
        : null,
    [live, selection, ghostCues],
  );

  // A deleted scene is no longer selectable (field report 2026-08-31): its
  // window belongs to the take `fillPlainCues` minted, and edits keyed to
  // the DELETED id land nowhere the player reads — the Inspector's sliders
  // moved and nothing changed on stage. So a selection resolving to a hidden
  // scene remaps to the live cue covering its window (the take), where the
  // same controls actually work; Restore rides that take's panel. Runs for a
  // fresh delete (selection was on the scene when the modal committed) and
  // for a stale selection restored from any earlier state.


  // The words the selected cue is on screen FOR — "tracking transcript" as a
  // checkable fact rather than a claim (PLAN Task 6). Captions are the words
  // in output time, so the cue's window selects exactly its anchor text.
  const anchorText = useMemo(() => {
    if (!selectedCue || !live) return undefined;
    const words = live.captionLines
      .filter((l) => l.start < selectedCue.endSec && l.end > selectedCue.startSec)
      .flatMap((l) => l.words)
      .filter((w) => w.start < selectedCue.endSec && w.end > selectedCue.startSec)
      .map((w) => w.text);
    if (words.length === 0) return undefined;
    const joined = words.join(" ");
    return joined.length > 90 ? `${joined.slice(0, 90)}…` : joined;
  }, [selectedCue, live]);

  return { onSave, onRender, ghostCues, selectedCue, anchorText };
}

export function useAppController() {
  const b = useAppBaseState();
  const loader = useAppProductionLoader(b);
  const cap = useAppCaptionMemos(b);
  const red = useAppRedactionMemos(b);
  const liveM = useAppLiveMemos(b, cap, red);
  const sfx = useAppSfxMemos(b, liveM, red);
  const ov = useAppOverlayState(b, liveM, sfx.sfxMarkers);
  const life = useAppLifecycle(b, loader, liveM, sfx);
  useEffect(() => {
    if (!b.selection || !liveM.live) return;
    if (b.edits.doc.scenes[b.selection.sceneId]?.hidden !== true) return;
    const ghost = life.ghostCues.find((c) => c.id === b.selection!.sceneId);
    const mid = ghost ? (ghost.startSec + ghost.endSec) / 2 : null;
    const covering =
      mid !== null
        ? liveM.live.sceneCues.find((c) => c.startSec <= mid && mid < c.endSec)
        : undefined;
    b.setSelection(covering ? { sceneId: covering.id, elementId: null } : null);
  }, [b.selection, liveM.live, b.edits.doc.scenes, life.ghostCues, b.setSelection]);
  return { ...b, ...loader, ...cap, ...red, ...liveM, ...sfx, ...ov, ...life };
}

export type AppState = ReturnType<typeof useAppController>;
export type LiveProduction = NonNullable<AppState["live"]>;

