import {
  emptyOverrideDoc,
  type CaptionThemeId,
  type ElementTransform,
  type EntrancePreset,
  type SceneTransition,
  type TextAnimation,
  type ZoomRegion,
  type Layout,
  type OverlayEntrySnapshot,
  type OverlayPlacement,
  type OverlayRect,
  type OverrideDoc,
  type Redaction,
  type RedactionRect,
  type RedactionStyle,
  type RemovalReason,
  type SceneComponentId,
  type SceneTiming,
  type SrcRange,
  type StampMove,
  type TakeLook,
} from "@clipyk/core/browser";

/** A hand-set graphic slot, frame fractions (R11 Task 2). */
export interface GraphicRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditState {
  doc: OverrideDoc;
  /** Snapshots, newest last. Undo is free because the doc is plain JSON. */
  past: OverrideDoc[];
  /** Undone snapshots, next-to-redo last (R17 §80). */
  future: OverrideDoc[];
  dirty: boolean;
  /** History length at the last save, so undoing past it re-marks dirty. */
  savedAt: number;
  /** The last commit's coalesce key + time — see COALESCE_MS. */
  lastCoalesce: { key: string; at: number } | null;
  /** The last write the reducer refused; hook state only (never dirties or undoes). */
  lastRefusal: { message: string; seq: number } | null;
  /** Incremented by every `load` so App and Overlay drop stale in-flight gestures/previews. */
  loadCount: number;
}

export const COALESCE_MS = 600;

export const REFUSED_LOOK_WRITE =
  "Can't save that look on this take. Select the take again and retry.";
export const REFUSED_LEGACY_LOOK =
  "Can't save that look until this take is synced. Render once and try again.";

export const unseenRefusal = (last: EditState["lastRefusal"], shownSeq: number): string | null =>
  last !== null && last.seq !== shownSeq ? last.message : null;

export type AddAddedScene = {
  type: "addAddedScene";
  component: string;
  props: Record<string, unknown>;
  srcStart: number;
  srcEnd: number;
  baseIds: readonly string[];
  scenePatch?: { timing?: SceneTiming };
};

export type EditAction =
  | { type: "load"; doc: OverrideDoc }
  | {
      type: "patchProps";
      sceneId: string;
      patch: Record<string, unknown>;
      coalesce?: string;
      timing?: SceneTiming;
      clearKeys?: readonly string[];
    }
  | { type: "clearSceneProp"; sceneId: string; key: string }
  | {
      type: "patchElement";
      sceneId: string;
      elementId: string;
      patch: ElementTransform;
      coalesce?: string;
    }
  | { type: "clearElement"; sceneId: string; elementId: string }
  | { type: "hideElement"; sceneId: string; elementId: string }
  | { type: "restoreElement"; sceneId: string; elementId: string }
  | { type: "patchTiming"; sceneId: string; timing: SceneTiming }
  | {
      type: "patchVideo";
      sceneId: string;
      patch: { scale?: number; dy?: number; dx?: number; autoZoom?: boolean; volume?: number };
      coalesce?: string;
    }
  | { type: "clearVideo"; sceneId: string }
  | {
      type: "patchPip";
      sceneId: string;
      patch: { cornerRadius?: number; x?: number; y?: number };
      coalesce?: string;
    }
  | { type: "clearPip"; sceneId: string }
  | { type: "patchCaptionY"; sceneId: string; y: number; coalesce?: string }
  | { type: "patchCaptionScale"; sceneId: string; scale: number; coalesce?: string }
  | { type: "clearCaptionStyle"; sceneId: string }
  | {
      type: "patchCaptionStyleAll";
      sceneIds: string[];
      takeRanges?: SrcRange[][];
      y?: number;
      scale?: number;
    }
  | { type: "patchTakeLook"; ranges: SrcRange[]; patch: TakeLook; coalesce?: string }
  | { type: "clearTakeLookFields"; ranges: SrcRange[]; fields: (keyof TakeLook)[] }
  | { type: "addSplit"; at?: number; src?: number; targetId?: string }
  | { type: "clearTiming"; sceneId: string }
  | { type: "setCaptionsHidden"; hidden: boolean }
  | { type: "setCaptionTheme"; value: CaptionThemeId | undefined }
  | { type: "setGraphicsHidden"; hidden: boolean }
  | { type: "setColorGrade"; value: OverrideDoc["colorGrade"]; coalesce?: string }
  | { type: "setRelight"; value: OverrideDoc["relight"]; coalesce?: string }
  | { type: "setFrameStyle"; value: OverrideDoc["frameStyle"]; coalesce?: string }
  | { type: "hideScene"; sceneId: string }
  | { type: "restoreScene"; sceneId: string }
  | {
      type: "cutChunk";
      startSec: number;
      endSec: number;
      src?: { startSec: number; endSec: number };
    }
  | { type: "restoreChunk"; index: number }
  | { type: "resizeCut"; index: number; src: { startSec: number; endSec: number } }
  | { type: "patchGraphicRect"; sceneId: string; rect: GraphicRect; coalesce?: string }
  | { type: "clearGraphicRect"; sceneId: string }
  | { type: "patchComponent"; sceneId: string; component: SceneComponentId }
  | { type: "patchLayout"; sceneId: string; layout: Layout }
  | { type: "patchEntrance"; sceneId: string; entrance: EntrancePreset }
  | { type: "patchTransition"; sceneId: string; transition: SceneTransition }
  | { type: "patchTextAnimation"; sceneId: string; textAnimation: TextAnimation }
  | { type: "patchCaption"; srcStart: number; text: string; was: string }
  | {
      type: "patchCaptionRange";
      fromSrcStart: number;
      toSrcStart: number;
      text: string;
      was: string;
    }
  | {
      type: "patchCaptionAllOccurrences";
      entries: Array<{ srcStart: number; was: string }>;
      text: string;
    }
  | {
      type: "patchCaptionRangeAllOccurrences";
      entries: Array<{ fromSrcStart: number; toSrcStart: number; was: string }>;
      text: string;
    }
  | {
      type: "patchCaptionLineTiming";
      entries: Array<{ srcStart: number; lead: number; tail: number }>;
    }
  | {
      type: "patchCaptionLineWindows";
      entries: Array<{
        srcStart: number;
        window: { srcStart: number; srcEnd: number } | null;
      }>;
    }
  | { type: "hideCaptionWords"; words: Array<{ srcStart: number; was: string }> }
  | { type: "restoreCaptionWords"; srcStarts: number[] }
  | {
      type: "cutWords";
      words: Array<{ srcStart: number; was: string }>;
      windows: Array<{
        startSec: number;
        endSec: number;
        src?: { startSec: number; endSec: number };
      }>;
    }
  | { type: "setReasonEnabled"; reason: RemovalReason; enabled: boolean }
  | { type: "toggleKept"; srcIn: number; srcOut: number }
  | { type: "dismissRemoval"; srcIn: number; srcOut: number }
  | { type: "restoreDismissed"; srcIn: number; srcOut: number }
  | { type: "rekeyCaptionKeys"; mapping: readonly StampMove[] }
  | {
      type: "patchSfx";
      key: string;
      patch: { word?: number; soundId?: string; gain?: number };
      planned: { word: number; soundId: string; gain?: number };
      coalesce?: string;
    }
  | { type: "muteSfx"; key: string }
  | { type: "restoreSfx"; key: string }
  | { type: "addSfx"; soundId: string; word: number; gain?: number }
  | {
      type: "patchSfxAdded";
      id: string;
      patch: { word?: number; soundId?: string; gain?: number };
      coalesce?: string;
    }
  | { type: "removeSfxAdded"; id: string }
  | {
      type: "patchOverlay";
      id: string;
      patch: {
        entryId?: string;
        word?: number;
        look?: "overlay" | "card";
        durationSec?: number;
        sound?: string | null;
        rect?: OverlayRect;
      };
      coalesce?: boolean;
    }
  | { type: "resetOverlayDuration"; id: string }
  | { type: "resetOverlayRect"; id: string }
  | { type: "removeOverlay"; id: string }
  | { type: "restoreOverlay"; id: string }
  | {
      type: "addOverlay";
      entry: OverlayEntrySnapshot;
      word: number;
      source?: "user" | "match";
      fromSuggestion?: string;
    }
  | { type: "skipSuggestion"; id: string }
  | { type: "unskipSuggestion"; id: string }
  | {
      type: "addOverlayMatches";
      placements: OverlayPlacement[];
      entries: OverlayEntrySnapshot[];
      restoredIds?: string[];
    }
  | { type: "clearRemovedOverlayEntry"; entryId: string }
  | { type: "swapOverlay"; id: string; entry: OverlayEntrySnapshot }
  | { type: "addRedaction"; redaction: Redaction }
  | {
      type: "patchRedaction";
      id: string;
      patch: {
        srcStart?: number;
        srcEnd?: number;
        rect?: RedactionRect;
        style?: RedactionStyle;
        label?: string;
      };
      base?: Redaction;
      coalesce?: string;
    }
  | { type: "removeRedaction"; id: string; isAuto?: boolean }
  | { type: "restoreRedaction"; id: string }
  | { type: "resetRedaction"; id: string }
  | AddAddedScene
  | { type: "removeAddedScene"; id: string }
  | { type: "patchTheme"; patch: Record<string, unknown> }
  | { type: "addZoomRegion"; region: ZoomRegion }
  | { type: "patchZoomRegion"; id: string; patch: Partial<ZoomRegion>; coalesce?: string }
  | { type: "deleteZoomRegion"; id: string }
  | { type: "setZoomRegions"; regions: ZoomRegion[] }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "saved" };

export const initialEditState = (): EditState => ({
  doc: emptyOverrideDoc(),
  past: [],
  future: [],
  dirty: false,
  savedAt: 0,
  lastCoalesce: null,
  lastRefusal: null,
  loadCount: 0,
});

export type CommitFn = (doc: OverrideDoc, coalesce?: string) => EditState;

export type EditHandlerMap<K extends EditAction["type"] = EditAction["type"]> = {
  [T in K]: (
    state: EditState,
    action: Extract<EditAction, { type: T }>,
    commit: CommitFn,
  ) => EditState;
};

export const withScene = (doc: OverrideDoc, id: string) =>
  doc.scenes[id] ?? { props: {}, elements: {} };

export function refuseEdit(state: EditState, message: string): EditState {
  return {
    ...state,
    lastRefusal: { message, seq: (state.lastRefusal?.seq ?? 0) + 1 },
  };
}

export function commitEdit(state: EditState, doc: OverrideDoc, coalesce?: string): EditState {
  const now = Date.now();
  const merge =
    coalesce !== undefined &&
    state.lastCoalesce !== null &&
    state.lastCoalesce.key === coalesce &&
    now - state.lastCoalesce.at < COALESCE_MS;
  return {
    doc,
    past: merge ? state.past : [...state.past, state.doc],
    future: [],
    dirty: true,
    savedAt: state.savedAt,
    lastCoalesce: coalesce !== undefined ? { key: coalesce, at: now } : null,
    lastRefusal: state.lastRefusal,
    loadCount: state.loadCount,
  };
}
