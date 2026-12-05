import {
  clearElementTransform,
  clearGraphicRect,
  clearTiming,
  mintSplitId,
  restoreElement,
  setElementTransform,
} from "@ossclip/core/browser";
import { withScene, type EditAction, type EditHandlerMap, type EditState } from "./useEditsTypes.js";


function isDuplicateSplit(
  existing: readonly { at?: number; src?: number }[],
  action: Extract<EditAction, { type: "addSplit" }>,
): boolean {
  return existing.some((s) => {
    if (action.src !== undefined && s.src !== undefined) {
      return Math.abs(s.src - action.src) < 0.001;
    }
    if (action.at !== undefined && s.at !== undefined) {
      return Math.abs(s.at - action.at) < 0.001;
    }
    return false;
  });
}

function commitScenePatch(
  state: EditState,
  sceneId: string,
  update: (scene: ReturnType<typeof withScene>) => ReturnType<typeof withScene>,
  commit: (doc: EditState["doc"], coalesce?: string) => EditState,
  coalesce?: string,
): EditState {
  const scene = withScene(state.doc, sceneId);
  return commit({ ...state.doc, scenes: { ...state.doc.scenes, [sceneId]: update(scene) } }, coalesce);
}

function updateOptionalDocField<K extends "colorGrade" | "frameStyle">(
  state: EditState,
  field: K,
  value: EditState["doc"][K],
  coalesce: string | undefined,
  commit: (doc: EditState["doc"], coalesce?: string) => EditState,
): EditState {
  if (value === undefined) {
    if (state.doc[field] === undefined) return state;
    const { [field]: _dropped, ...rest } = state.doc;
    return commit(rest as EditState["doc"]);
  }
  if (JSON.stringify(value) === JSON.stringify(state.doc[field])) return state;
  return commit({ ...state.doc, [field]: value }, coalesce);
}

export const sceneEditHandlers: EditHandlerMap<
  | "load"
  | "patchProps"
  | "patchElement"
  | "clearElement"
  | "hideElement"
  | "restoreElement"
  | "patchTiming"
  | "clearTiming"
  | "patchVideo"
  | "clearVideo"
  | "patchPip"
  | "clearPip"
  | "patchCaptionY"
  | "patchCaptionScale"
  | "clearCaptionStyle"
  | "patchCaptionStyleAll"
  | "addSplit"
  | "setCaptionsHidden"
  | "setColorGrade"
  | "setFrameStyle"
  | "hideScene"
  | "restoreScene"
  | "cutChunk"
  | "restoreChunk"
  | "patchComponent"
  | "patchLayout"
  | "patchGraphicRect"
  | "clearGraphicRect"
  | "patchTheme"
  | "undo"
  | "redo"
  | "saved"> = {
  load: (_state, action) => ({
    doc: action.doc,
    past: [],
    future: [],
    dirty: false,
    savedAt: 0,
    lastCoalesce: null,
  }),

  patchProps: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, props: { ...s.props, ...action.patch } }), commit, action.coalesce),

  patchElement: (state, action, commit) =>
    commit(
      setElementTransform(state.doc, action.sceneId, action.elementId, action.patch),
      action.coalesce,
    ),

  clearElement: (state, action, commit) =>
    commit(clearElementTransform(state.doc, action.sceneId, action.elementId)),

  hideElement: (state, action, commit) =>
    commit(setElementTransform(state.doc, action.sceneId, action.elementId, { hidden: true })),

  restoreElement: (state, action, commit) => {
    const entry = state.doc.scenes[action.sceneId]?.elements[action.elementId];
    if (!entry?.hidden) return state;
    return commit(restoreElement(state.doc, action.sceneId, action.elementId));
  },

  patchTiming: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, timing: action.timing }), commit),

  clearTiming: (state, action, commit) => commit(clearTiming(state.doc, action.sceneId)),

  patchVideo: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, video: { ...s.video, ...action.patch } }), commit, action.coalesce),

  clearVideo: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (!scene?.video) return state;
    const { video: _dropped, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  patchPip: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, pip: { ...s.pip, ...action.patch } }), commit, action.coalesce),

  clearPip: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (!scene?.pip) return state;
    const { pip: _dropped, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  patchCaptionY: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, captionY: action.y }), commit, action.coalesce),

  patchCaptionScale: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, captionScale: action.scale }), commit, action.coalesce),

  clearCaptionStyle: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (scene?.captionY === undefined && scene?.captionScale === undefined) return state;
    const { captionY: _y, captionScale: _s, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  patchCaptionStyleAll: (state, action, commit) => {
    const scenes = { ...state.doc.scenes };
    for (const id of action.sceneIds) {
      const scene = scenes[id] ?? { props: {}, elements: {} };
      scenes[id] = {
        ...scene,
        ...(action.y !== undefined ? { captionY: action.y } : {}),
        ...(action.scale !== undefined ? { captionScale: action.scale } : {}),
      };
    }
    return commit({ ...state.doc, scenes });
  },

  addSplit: (state, action, commit) => {
    if (action.at === undefined && action.src === undefined) return state;
    if (isDuplicateSplit(state.doc.splits, action)) return state;
    return commit({
      ...state.doc,
      splits: [
        ...state.doc.splits,
        {
          ...(action.at !== undefined ? { at: action.at } : {}),
          ...(action.src !== undefined ? { src: action.src } : {}),
          id: mintSplitId(action.src ?? action.at!, state.doc.splits),
        },
      ].sort((a, b) => (a.at ?? a.src ?? 0) - (b.at ?? b.src ?? 0)),
    });
  },

  setCaptionsHidden: (state, action, commit) => {
    if (action.hidden === (state.doc.captionsHidden === true)) return state;
    if (action.hidden) return commit({ ...state.doc, captionsHidden: true });
    const { captionsHidden: _dropped, ...rest } = state.doc;
    return commit(rest);
  },

  setColorGrade: (state, action, commit) =>
    updateOptionalDocField(state, "colorGrade", action.value, action.coalesce, commit),

  setFrameStyle: (state, action, commit) =>
    updateOptionalDocField(state, "frameStyle", action.value, action.coalesce, commit),

  hideScene: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, hidden: true }), commit),

  restoreScene: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (!scene?.hidden) return state;
    const { hidden: _dropped, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  cutChunk: (state, action, commit) => {
    const cuts = state.doc.cuts.filter((c) =>
      c.src === undefined
        ? c.startSec !== action.startSec || c.endSec !== action.endSec
        : action.src === undefined ||
          c.src.startSec !== action.src.startSec ||
          c.src.endSec !== action.src.endSec,
    );
    return commit({
      ...state.doc,
      cuts: [
        ...cuts,
        {
          startSec: action.startSec,
          endSec: action.endSec,
          ...(action.src ? { src: action.src } : {}),
        },
      ],
    });
  },

  restoreChunk: (state, action, commit) => {
    if (action.index < 0 || action.index >= state.doc.cuts.length) return state;
    const cuts = state.doc.cuts.filter((_, i) => i !== action.index);
    return commit({ ...state.doc, cuts });
  },

  patchComponent: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, component: action.component }), commit),

  patchLayout: (state, action, commit) => {
    const { graphicRect: _stale, ...scene } = withScene(state.doc, action.sceneId);
    return commit({
      ...state.doc,
      scenes: { ...state.doc.scenes, [action.sceneId]: { ...scene, layout: action.layout } },
    });
  },

  patchGraphicRect: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, graphicRect: action.rect }), commit, action.coalesce),

  clearGraphicRect: (state, action, commit) => commit(clearGraphicRect(state.doc, action.sceneId)),

  patchTheme: (state, action, commit) =>
    commit({ ...state.doc, theme: { ...state.doc.theme, ...action.patch } }),

  undo: (state) => {
    if (state.past.length === 0) return state;
    const doc = state.past[state.past.length - 1]!;
    const past = state.past.slice(0, -1);
    return {
      doc,
      past,
      future: [...state.future, state.doc],
      savedAt: state.savedAt,
      dirty: past.length !== state.savedAt,
      lastCoalesce: null,
    };
  },

  redo: (state) => {
    if (state.future.length === 0) return state;
    const doc = state.future[state.future.length - 1]!;
    const past = [...state.past, state.doc];
    return {
      doc,
      past,
      future: state.future.slice(0, -1),
      savedAt: state.savedAt,
      dirty: past.length !== state.savedAt,
      lastCoalesce: null,
    };
  },

  saved: (state) => ({ ...state, dirty: false, savedAt: state.past.length }),
};
