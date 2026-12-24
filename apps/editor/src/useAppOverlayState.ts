import { useCallback, useEffect, useMemo } from "react";
import { overlayGeometryFor, overlaysWithoutRoom } from "@clipyk/scenes";
import type {
  OverlayEntrySnapshot,
  OverlayPlacement,
  OverlayRect,
  OverrideDoc,
} from "@clipyk/core/browser";
import { fetchJsonResponse } from "./editorApi";
import { nearestSfxWord, sfxWordAnchors, type SfxMarker, type SfxWordAnchor } from "./sfxLane";
import {
  overlayLaneMarkers,
  overlayPreview,
  overlaySeekSec,
  overlaySoundKey,
  suggestionChips,
} from "./overlayLane";
import { matchSummary } from "./overlayTrayModel";
import type { PlayerProductionProps } from "./appTypes";
import type { AppBaseState } from "./useAppBaseState";
import { safeSpansMap, type useAppLiveMemos } from "./useAppLiveMemos";

interface OverlayMatchOutcome {
  message: string;
  skippedRemoved: number;
}

interface OverlayMatchResponse {
  error?: string;
  placements: OverlayPlacement[];
  entries: OverlayEntrySnapshot[];
  restoredIds?: string[];
  skipped: number;
  skippedPlaced?: number;
  skippedRemoved?: number;
  dropped: { entryId: string; word: number; reason: string }[];
}

function formatOverlayMatchFailure(status: number, errBody: { error?: string } | null): string {
  const detail = errBody && errBody.error ? errBody.error : `request failed (${status})`;
  return `could not match: ${detail}`;
}

async function fetchOverlayMatchResult(
  overlays: OverrideDoc["overlays"],
  includeRemoved: boolean,
): Promise<{ ok: true; body: OverlayMatchResponse } | { ok: false; message: string }> {
  const res = await fetchJsonResponse<OverlayMatchResponse>("/api/overlays/match", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ overlays, ...(includeRemoved ? { includeRemoved: true } : {}) }),
  });
  if (!res.ok || !res.body) {
    return { ok: false, message: formatOverlayMatchFailure(res.status, res.body ?? null) };
  }
  return { ok: true, body: res.body };
}

function toOverlayMatchError(err: unknown): string {
  return `could not match: ${err instanceof Error ? err.message : String(err)}`;
}

function useAppOverlayData(b: AppBaseState, liveM: ReturnType<typeof useAppLiveMemos>) {
  const {
    edits,
    renderProps,
    sfxLibrary,
    overlayPlan,
    overlaySelection,
    logoPopover,
    setLogoPopover,
    overlayRectPreview,
  } = b;
  const { liveRecut, live } = liveM;

  const rulerMap = useMemo(
    () => liveRecut?.newMap ?? safeSpansMap(renderProps?.spans),
    [liveRecut, renderProps],
  );
  const overlayWords = useMemo<SfxWordAnchor[]>(
    () => (overlayPlan.words === null ? [] : sfxWordAnchors(overlayPlan.words, rulerMap)),
    [overlayPlan.words, rulerMap],
  );
  const overlayMarkers = useMemo(
    () =>
      overlayPlan.words === null
        ? []
        : overlayLaneMarkers(overlayPlan.overlays, edits.doc.overlays, overlayPlan.words, rulerMap),
    [overlayPlan, edits.doc.overlays, rulerMap],
  );
  const logoChips = useMemo(
    () =>
      overlayPlan.words === null
        ? []
        : suggestionChips(
            overlayPlan.overlays?.suggestions ?? [],
            edits.doc.overlays,
            overlayPlan.words,
            rulerMap,
          ),
    [overlayPlan, edits.doc.overlays, rulerMap],
  );
  const openLogoChip = useMemo(
    () => (logoPopover === null ? null : (logoChips.find((c) => c.id === logoPopover.id) ?? null)),
    [logoChips, logoPopover],
  );
  useEffect(() => {
    if (logoPopover !== null && openLogoChip === null) setLogoPopover(null);
  }, [logoPopover, openLogoChip, setLogoPopover]);

  const selectedOverlay = useMemo(
    () => overlayMarkers.find((m) => m.id === overlaySelection) ?? null,
    [overlayMarkers, overlaySelection],
  );
  const overlayLive = useMemo(
    () =>
      overlayPlan.words === null
        ? { cues: [], sounds: [] }
        : overlayPreview(
            overlayPlan.overlays,
            edits.doc.overlays,
            overlayPlan.words,
            rulerMap,
            sfxLibrary,
          ),
    [overlayPlan, edits.doc.overlays, rulerMap, sfxLibrary],
  );
  const overlayCuesLive = useMemo(() => {
    const p = overlayRectPreview;
    return p
      ? overlayLive.cues.map((c) => (c.id === p.id ? { ...c, rect: p.rect } : c))
      : overlayLive.cues;
  }, [overlayLive, overlayRectPreview]);

  const overlayNoRoom = useMemo(() => {
    if (live === null || overlayCuesLive.length === 0) return new Set<string>();
    const frame = { width: live.settings.width, height: live.settings.height };
    const geometry = overlayGeometryFor({
      captionLines: live.captionLines,
      sceneCues: live.sceneCues,
      sourceTextRegions: live.sourceTextRegions ?? [],
      captionsHidden: live.captionsHidden,
      frame,
      captionTheme: live.captionTheme,
      face: live.face,
      watermark: live.watermark === true,
    });
    return overlaysWithoutRoom(overlayCuesLive, geometry, frame, live.settings.fps);
  }, [live, overlayCuesLive]);

  const overlaySoundsLive = useMemo(
    () =>
      overlayNoRoom.size === 0
        ? overlayLive.sounds
        : overlayLive.sounds.filter(
            (s) => ![...overlayNoRoom].some((id) => s.key === overlaySoundKey(id)),
          ),
    [overlayLive, overlayNoRoom],
  );

  const playerProps = useMemo<PlayerProductionProps | null>(() => {
    if (live === null) return null;
    const { overlayCues: _baked, ...rest } = live;
    const overlayCues = overlayCuesLive.filter((c) => !overlayNoRoom.has(c.id));
    return overlayCues.length === 0 ? rest : { ...rest, overlayCues };
  }, [live, overlayCuesLive, overlayNoRoom]);

  return {
    overlayWords,
    overlayMarkers,
    logoChips,
    openLogoChip,
    selectedOverlay,
    overlayNoRoom,
    overlaySoundsLive,
    playerProps,
  };
}

function useAppOverlayActions(
  b: AppBaseState,
  fps: number,
  sfxMarkers: SfxMarker[],
  overlayWords: SfxWordAnchor[],
  overlayMarkers: ReturnType<typeof overlayLaneMarkers>,
) {
  const {
    edits,
    playerRef,
    selectSfx,
    selectOverlay,
    overlayTray,
    setOverlayTray,
    openOverlayTray,
    setLogoPopover,
    overlayImageBoxRef,
  } = b;

  const seekToSec = useCallback(
    (sec: number) => {
      const player = playerRef.current;
      if (!player || fps <= 0) return;
      player.seekTo(Math.max(0, Math.round(sec * fps)));
    },
    [playerRef, fps],
  );
  const selectSfxAndSeek = useCallback(
    (key: string | null) => {
      selectSfx(key);
      const m = key === null ? undefined : sfxMarkers.find((x) => x.key === key);
      if (m) seekToSec(m.atSec);
    },
    [selectSfx, sfxMarkers, seekToSec],
  );
  const selectOverlayAndSeek = useCallback(
    (id: string | null) => {
      selectOverlay(id);
      const m = id === null ? undefined : overlayMarkers.find((x) => x.id === id);
      if (m) seekToSec(overlaySeekSec(m));
    },
    [selectOverlay, overlayMarkers, seekToSec],
  );
  const onOverlayPress = useCallback(
    (id: string, x: number, y: number) => {
      selectOverlay(id);
      overlayImageBoxRef.current?.beginMove(id, x, y);
    },
    [selectOverlay, overlayImageBoxRef],
  );
  const commitOverlayRect = useCallback(
    (id: string, rect: OverlayRect) => edits.patchOverlay(id, { rect }),
    [edits],
  );
  const addOverlayAt = useCallback(
    (sec: number) => {
      const word = nearestSfxWord(overlayWords, sec);
      if (word !== null) openOverlayTray({ mode: "add", word });
    },
    [overlayWords, openOverlayTray],
  );
  const onOverlayStaged = useCallback(
    (entry: OverlayEntrySnapshot) => {
      if (overlayTray === null) return;
      if (overlayTray.mode === "add")
        edits.addOverlay(entry, overlayTray.word, "user", overlayTray.fromSuggestion);
      else edits.swapOverlay(overlayTray.id, entry);
      setOverlayTray(null);
    },
    [overlayTray, edits, setOverlayTray],
  );
  const closeOverlayTray = useCallback(() => setOverlayTray(null), [setOverlayTray]);
  const openLogoSuggestion = useCallback(
    (id: string, anchor: { left: number; top: number }) => setLogoPopover({ id, ...anchor }),
    [setLogoPopover],
  );
  const closeLogoPopover = useCallback(() => setLogoPopover(null), [setLogoPopover]);
  const findOverlayMatches = useCallback(
    async (opts?: { includeRemoved?: boolean }): Promise<OverlayMatchOutcome> => {
      try {
        const result = await fetchOverlayMatchResult(
          edits.doc.overlays,
          opts?.includeRemoved === true,
        );
        if (!result.ok) return { message: result.message, skippedRemoved: 0 };
        edits.addOverlayMatches(
          result.body.placements,
          result.body.entries,
          result.body.restoredIds,
        );
        return {
          message: matchSummary(result.body),
          skippedRemoved: result.body.skippedRemoved ?? 0,
        };
      } catch (e) {
        return { message: toOverlayMatchError(e), skippedRemoved: 0 };
      }
    },
    [edits],
  );

  return {
    selectSfxAndSeek,
    selectOverlayAndSeek,
    onOverlayPress,
    commitOverlayRect,
    addOverlayAt,
    onOverlayStaged,
    closeOverlayTray,
    openLogoSuggestion,
    closeLogoPopover,
    findOverlayMatches,
  };
}

export function useAppOverlayState(
  b: AppBaseState,
  liveM: ReturnType<typeof useAppLiveMemos>,
  sfxMarkers: SfxMarker[],
) {
  const data = useAppOverlayData(b, liveM);
  const fps = liveM.live ? liveM.live.settings.fps : 0;
  const actions = useAppOverlayActions(b, fps, sfxMarkers, data.overlayWords, data.overlayMarkers);
  return { ...data, ...actions };
}
