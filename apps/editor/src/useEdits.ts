import { useReducer, useRef } from "react";
import {
  isLookPieceKey,
  stampSceneAnchors,
  type CaptionThemeId,
  type ElementTransform,
  type EntrancePreset,
  type SceneTransition,
  type TextAnimation,
  type ZoomRegion,
  type Layout,
  type OverlayEntrySnapshot,
  type OverlayPlacement,
  type OverrideDoc,
  type Redaction,
  type RedactionRect,
  type RedactionStyle,
  type RemovalReason,
  type SceneComponentId,
  type SceneCue,
  type SceneTiming,
  type SrcRange,
  type StampMove,
  type TakeLook,
} from "@clipyk/core/browser";
import { captionEditHandlers } from "./editReducerCaptions.js";
import { cleanupAndRedactionHandlers } from "./editReducerCleanupAndRedactions.js";
import { mediaEditHandlers } from "./editReducerMedia.js";
import { mintAddedSceneId, sceneEditHandlers } from "./editReducerScene.js";
import {
  COALESCE_MS,
  commitEdit,
  initialEditState,
  REFUSED_LEGACY_LOOK,
  REFUSED_LOOK_WRITE,
  refuseEdit,
  unseenRefusal,
  type AddAddedScene,
  type EditAction,
  type EditHandlerMap,
  type EditState,
  type GraphicRect,
} from "./useEditsTypes.js";

export {
  COALESCE_MS,
  initialEditState,
  REFUSED_LEGACY_LOOK,
  REFUSED_LOOK_WRITE,
  unseenRefusal,
  type AddAddedScene,
  type EditAction,
  type EditState,
  type GraphicRect,
};

const EDIT_HANDLERS: EditHandlerMap = {
  ...sceneEditHandlers,
  ...captionEditHandlers,
  ...cleanupAndRedactionHandlers,
  ...mediaEditHandlers,
};

const ID_KEYED_LOOK_ACTIONS = new Set<EditAction["type"]>([
  "patchVideo",
  "clearVideo",
  "patchPip",
  "clearPip",
  "patchLayout",
  "patchCaptionY",
  "patchCaptionScale",
  "clearCaptionStyle",
]);

function idKeyedLookTarget(action: EditAction): string | null {
  if (!ID_KEYED_LOOK_ACTIONS.has(action.type)) return null;
  return "sceneId" in action && typeof action.sceneId === "string" ? action.sceneId : null;
}

export function editReducer(state: EditState, action: EditAction): EditState {
  const lookTarget = idKeyedLookTarget(action);
  if (lookTarget !== null && state.doc.takeLooks !== undefined && isLookPieceKey(lookTarget)) {
    return refuseEdit(state, REFUSED_LOOK_WRITE);
  }
  const handler = EDIT_HANDLERS[action.type] as (
    s: EditState,
    a: EditAction,
    commit: (doc: OverrideDoc, coalesce?: string) => EditState,
  ) => EditState;
  return handler(state, action, (doc, coalesce) => commitEdit(state, doc, coalesce));
}

/**
 * The hook the App consumes: reducer state plus named helpers, so components
 * dispatch by calling a function rather than constructing action objects.
 */
export function useEdits() {
  const [state, dispatch] = useReducer(editReducer, undefined, initialEditState);
  const cuesRef = useRef<readonly SceneCue[]>([]);

  const save = async (): Promise<void> => {
    const stamped = stampSceneAnchors(state.doc, cuesRef.current);
    const res = await fetch("/api/overrides", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(stamped),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? "save failed");
    }
    dispatch({ type: "saved" });
  };

  return {
    doc: state.doc,
    dirty: state.dirty,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    lastRefusal: state.lastRefusal,
    loadCount: state.loadCount,
    load: (doc: OverrideDoc) => dispatch({ type: "load", doc }),
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
    save,
    syncCues: (cues: readonly SceneCue[]) => {
      cuesRef.current = cues;
    },
    patchProps: (
      sceneId: string,
      patch: Record<string, unknown>,
      coalesceOrOpts?:
        | string
        | { coalesce?: string; timing?: SceneTiming; clearKeys?: readonly string[] },
    ) => {
      const opts =
        typeof coalesceOrOpts === "string" ? { coalesce: coalesceOrOpts } : coalesceOrOpts;
      dispatch({
        type: "patchProps",
        sceneId,
        patch,
        ...(opts?.coalesce !== undefined ? { coalesce: opts.coalesce } : {}),
        ...(opts?.timing !== undefined ? { timing: opts.timing } : {}),
        ...(opts?.clearKeys !== undefined ? { clearKeys: opts.clearKeys } : {}),
      });
    },
    clearSceneProp: (sceneId: string, key: string) =>
      dispatch({ type: "clearSceneProp", sceneId, key }),
    patchElement: (
      sceneId: string,
      elementId: string,
      patch: ElementTransform,
      coalesce?: string,
    ) => dispatch({ type: "patchElement", sceneId, elementId, patch, coalesce }),
    clearElement: (sceneId: string, elementId: string) =>
      dispatch({ type: "clearElement", sceneId, elementId }),
    hideElement: (sceneId: string, elementId: string) =>
      dispatch({ type: "hideElement", sceneId, elementId }),
    restoreElement: (sceneId: string, elementId: string) =>
      dispatch({ type: "restoreElement", sceneId, elementId }),
    patchTiming: (sceneId: string, timing: SceneTiming) =>
      dispatch({ type: "patchTiming", sceneId, timing }),
    clearTiming: (sceneId: string) => dispatch({ type: "clearTiming", sceneId }),
    patchVideo: (
      sceneId: string,
      patch: { scale?: number; dy?: number; dx?: number; autoZoom?: boolean; volume?: number },
      coalesce?: string,
    ) => dispatch({ type: "patchVideo", sceneId, patch, coalesce }),
    clearVideo: (sceneId: string) => dispatch({ type: "clearVideo", sceneId }),
    patchPip: (
      sceneId: string,
      patch: { cornerRadius?: number; x?: number; y?: number },
      coalesce?: string,
    ) => dispatch({ type: "patchPip", sceneId, patch, coalesce }),
    clearPip: (sceneId: string) => dispatch({ type: "clearPip", sceneId }),
    patchCaptionY: (sceneId: string, y: number, coalesce?: string) =>
      dispatch({ type: "patchCaptionY", sceneId, y, coalesce }),
    patchCaptionScale: (sceneId: string, scale: number, coalesce?: string) =>
      dispatch({ type: "patchCaptionScale", sceneId, scale, coalesce }),
    clearCaptionStyle: (sceneId: string) => dispatch({ type: "clearCaptionStyle", sceneId }),
    patchCaptionStyleAll: (
      sceneIds: string[],
      style: { y?: number; scale?: number },
      takeRanges: SrcRange[][] = [],
    ) => dispatch({ type: "patchCaptionStyleAll", sceneIds, takeRanges, ...style }),
    patchTakeLook: (ranges: SrcRange[], patch: TakeLook, coalesce?: string) =>
      dispatch({ type: "patchTakeLook", ranges, patch, coalesce }),
    clearTakeLookFields: (ranges: SrcRange[], fields: (keyof TakeLook)[]) =>
      dispatch({ type: "clearTakeLookFields", ranges, fields }),
    addSplit: (split: { at?: number; src?: number; targetId?: string }) =>
      dispatch({ type: "addSplit", at: split.at, src: split.src, targetId: split.targetId }),
    setCaptionsHidden: (hidden: boolean) => dispatch({ type: "setCaptionsHidden", hidden }),
    setCaptionTheme: (value: CaptionThemeId | undefined) =>
      dispatch({ type: "setCaptionTheme", value }),
    setGraphicsHidden: (hidden: boolean) => dispatch({ type: "setGraphicsHidden", hidden }),
    setColorGrade: (value: OverrideDoc["colorGrade"], coalesce?: string) =>
      dispatch({ type: "setColorGrade", value, coalesce }),
    setRelight: (value: OverrideDoc["relight"], coalesce?: string) =>
      dispatch({ type: "setRelight", value, coalesce }),
    setFrameStyle: (value: OverrideDoc["frameStyle"], coalesce?: string) =>
      dispatch({ type: "setFrameStyle", value, coalesce }),
    hideScene: (sceneId: string) => dispatch({ type: "hideScene", sceneId }),
    restoreScene: (sceneId: string) => dispatch({ type: "restoreScene", sceneId }),
    cutChunk: (startSec: number, endSec: number, src?: { startSec: number; endSec: number }) =>
      dispatch({ type: "cutChunk", startSec, endSec, src }),
    restoreChunk: (index: number) => dispatch({ type: "restoreChunk", index }),
    resizeCut: (index: number, src: { startSec: number; endSec: number }) =>
      dispatch({ type: "resizeCut", index, src }),
    patchGraphicRect: (sceneId: string, rect: GraphicRect, coalesce?: string) =>
      dispatch({ type: "patchGraphicRect", sceneId, rect, coalesce }),
    clearGraphicRect: (sceneId: string) => dispatch({ type: "clearGraphicRect", sceneId }),
    patchComponent: (sceneId: string, component: SceneComponentId) =>
      dispatch({ type: "patchComponent", sceneId, component }),
    patchLayout: (sceneId: string, layout: Layout) =>
      dispatch({ type: "patchLayout", sceneId, layout }),
    patchEntrance: (sceneId: string, entrance: EntrancePreset) =>
      dispatch({ type: "patchEntrance", sceneId, entrance }),
    patchTransition: (sceneId: string, transition: SceneTransition) =>
      dispatch({ type: "patchTransition", sceneId, transition }),
    patchTextAnimation: (sceneId: string, textAnimation: TextAnimation) =>
      dispatch({ type: "patchTextAnimation", sceneId, textAnimation }),
    addZoomRegion: (region: ZoomRegion) => dispatch({ type: "addZoomRegion", region }),
    patchZoomRegion: (id: string, patch: Partial<ZoomRegion>, coalesce?: string) =>
      dispatch({ type: "patchZoomRegion", id, patch, coalesce }),
    deleteZoomRegion: (id: string) => dispatch({ type: "deleteZoomRegion", id }),
    setZoomRegions: (regions: ZoomRegion[]) => dispatch({ type: "setZoomRegions", regions }),
    patchCaption: (srcStart: number, text: string, was: string) =>
      dispatch({ type: "patchCaption", srcStart, text, was }),
    patchCaptionRange: (fromSrcStart: number, toSrcStart: number, text: string, was: string) =>
      dispatch({ type: "patchCaptionRange", fromSrcStart, toSrcStart, text, was }),
    patchCaptionAllOccurrences: (entries: Array<{ srcStart: number; was: string }>, text: string) =>
      dispatch({ type: "patchCaptionAllOccurrences", entries, text }),
    patchCaptionRangeAllOccurrences: (
      entries: Array<{ fromSrcStart: number; toSrcStart: number; was: string }>,
      text: string,
    ) => dispatch({ type: "patchCaptionRangeAllOccurrences", entries, text }),
    patchCaptionLineTiming: (entries: Array<{ srcStart: number; lead: number; tail: number }>) =>
      dispatch({ type: "patchCaptionLineTiming", entries }),
    patchCaptionLineWindows: (
      entries: Array<{ srcStart: number; window: { srcStart: number; srcEnd: number } | null }>,
    ) => dispatch({ type: "patchCaptionLineWindows", entries }),
    hideCaptionWords: (words: Array<{ srcStart: number; was: string }>) =>
      dispatch({ type: "hideCaptionWords", words }),
    restoreCaptionWords: (srcStarts: number[]) =>
      dispatch({ type: "restoreCaptionWords", srcStarts }),
    cutWords: (
      words: Array<{ srcStart: number; was: string }>,
      windows: Array<{
        startSec: number;
        endSec: number;
        src?: { startSec: number; endSec: number };
      }>,
    ) => dispatch({ type: "cutWords", words, windows }),
    setReasonEnabled: (reason: RemovalReason, enabled: boolean) =>
      dispatch({ type: "setReasonEnabled", reason, enabled }),
    toggleKept: (srcIn: number, srcOut: number) => dispatch({ type: "toggleKept", srcIn, srcOut }),
    dismissRemoval: (srcIn: number, srcOut: number) =>
      dispatch({ type: "dismissRemoval", srcIn, srcOut }),
    restoreDismissed: (srcIn: number, srcOut: number) =>
      dispatch({ type: "restoreDismissed", srcIn, srcOut }),
    rekeyCaptionKeys: (mapping: readonly StampMove[]) =>
      dispatch({ type: "rekeyCaptionKeys", mapping }),
    patchSfx: (
      key: string,
      patch: { word?: number; soundId?: string; gain?: number },
      planned: { word: number; soundId: string; gain?: number },
      coalesce?: string,
    ) => dispatch({ type: "patchSfx", key, patch, planned, coalesce }),
    muteSfx: (key: string) => dispatch({ type: "muteSfx", key }),
    restoreSfx: (key: string) => dispatch({ type: "restoreSfx", key }),
    addSfx: (soundId: string, word: number, gain?: number) =>
      dispatch({ type: "addSfx", soundId, word, gain }),
    patchSfxAdded: (
      id: string,
      patch: { word?: number; soundId?: string; gain?: number },
      coalesce?: string,
    ) => dispatch({ type: "patchSfxAdded", id, patch, coalesce }),
    removeSfxAdded: (id: string) => dispatch({ type: "removeSfxAdded", id }),
    patchOverlay: (
      id: string,
      patch: Extract<EditAction, { type: "patchOverlay" }>["patch"],
      coalesce?: boolean,
    ) => dispatch({ type: "patchOverlay", id, patch, coalesce }),
    resetOverlayDuration: (id: string) => dispatch({ type: "resetOverlayDuration", id }),
    resetOverlayRect: (id: string) => dispatch({ type: "resetOverlayRect", id }),
    removeOverlay: (id: string) => dispatch({ type: "removeOverlay", id }),
    restoreOverlay: (id: string) => dispatch({ type: "restoreOverlay", id }),
    addOverlay: (
      entry: OverlayEntrySnapshot,
      word: number,
      source?: "user" | "match",
      fromSuggestion?: string,
    ) => dispatch({ type: "addOverlay", entry, word, source, fromSuggestion }),
    skipSuggestion: (id: string) => dispatch({ type: "skipSuggestion", id }),
    unskipSuggestion: (id: string) => dispatch({ type: "unskipSuggestion", id }),
    addOverlayMatches: (
      placements: OverlayPlacement[],
      entries: OverlayEntrySnapshot[],
      restoredIds?: string[],
    ) =>
      dispatch({
        type: "addOverlayMatches",
        placements,
        entries,
        ...(restoredIds?.length ? { restoredIds } : {}),
      }),
    clearRemovedOverlayEntry: (entryId: string) =>
      dispatch({ type: "clearRemovedOverlayEntry", entryId }),
    swapOverlay: (id: string, entry: OverlayEntrySnapshot) =>
      dispatch({ type: "swapOverlay", id, entry }),
    addRedaction: (redaction: Redaction) => dispatch({ type: "addRedaction", redaction }),
    patchRedaction: (
      id: string,
      patch: {
        srcStart?: number;
        srcEnd?: number;
        rect?: RedactionRect;
        style?: RedactionStyle;
        label?: string;
      },
      base?: Redaction,
      coalesce?: string,
    ) => dispatch({ type: "patchRedaction", id, patch, base, coalesce }),
    removeRedaction: (id: string, isAuto?: boolean) =>
      dispatch({ type: "removeRedaction", id, isAuto }),
    restoreRedaction: (id: string) => dispatch({ type: "restoreRedaction", id }),
    resetRedaction: (id: string) => dispatch({ type: "resetRedaction", id }),
    addAddedScene: (input: Omit<AddAddedScene, "type">): string => {
      const id = mintAddedSceneId(state.doc, input.baseIds);
      dispatch({ type: "addAddedScene", ...input });
      return id;
    },
    removeAddedScene: (id: string) => dispatch({ type: "removeAddedScene", id }),
    patchTheme: (patch: Record<string, unknown>) => dispatch({ type: "patchTheme", patch }),
  };
}
