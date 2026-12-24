import {
  clearElementTransform,
  clearGraphicRect,
  clearTakeLookFields,
  clearTiming,
  effectiveOverride,
  isEmptyEntry,
  isLookPieceKey,
  isPlainTakeKey,
  mintSplitId,
  nextAddedId,
  normalizeTakeLooks,
  ownFramingSplitIds,
  restoreElement,
  sceneKeyRoot,
  setElementTransform,
  setTakeLook,
  splitRootId,
  withAddedScenes,
  type OverrideDoc,
  type SceneOverride,
  type TakeLook,
  type TakeLookEntry,
} from "@clipyk/core/browser";
import {
  REFUSED_LEGACY_LOOK,
  refuseEdit,
  withScene,
  type EditAction,
  type EditHandlerMap,
  type EditState,
} from "./useEditsTypes.js";

/**
 * Mints the next `added-<n>` id across the doc's existing `addedScenes`,
 * every `scenes` key root, and the base cue / issue ids from render-props.
 */
export function mintAddedSceneId(doc: OverrideDoc, baseIds: readonly string[]): string {
  return nextAddedId([
    ...(doc.addedScenes ?? []).map((e) => e.id),
    ...Object.keys(doc.scenes).map(sceneKeyRoot),
    ...baseIds,
  ]);
}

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

function applyCaptionStyleToScenes(
  base: OverrideDoc["scenes"],
  ids: readonly string[],
  patch: Pick<TakeLook, "captionY" | "captionScale">,
): OverrideDoc["scenes"] {
  const scenes = { ...base };
  for (const id of ids) {
    scenes[id] = { ...(scenes[id] ?? { props: {}, elements: {} }), ...patch };
  }
  return scenes;
}

function applyCaptionStyleToTakes(
  looks: readonly TakeLookEntry[],
  takeRanges: ReadonlyArray<ReadonlyArray<{ srcIn: number; srcOut: number }>>,
  patch: TakeLook,
): TakeLookEntry[] {
  let out: TakeLookEntry[] = [...looks];
  for (const ranges of takeRanges) out = setTakeLook(out, [...ranges], patch);
  return out;
}

function sameLooks(a: readonly TakeLookEntry[], b: readonly TakeLookEntry[]): boolean {
  return JSON.stringify(normalizeTakeLooks([...a])) === JSON.stringify(normalizeTakeLooks([...b]));
}

function copyLegacySplitFraming(
  doc: OverrideDoc,
  targetId: string,
  splitId: string,
): OverrideDoc["scenes"] {
  const halfKey = `${splitRootId(targetId)}@${splitId}`;
  const from = effectiveOverride(doc.scenes, targetId, ownFramingSplitIds(doc.splits));
  const {
    video: _staleVideo,
    pip: _stalePip,
    ...kept
  } = doc.scenes[halfKey] ?? {
    props: {},
    elements: {},
  };
  const half: SceneOverride = {
    ...kept,
    ...(from?.video ? { video: { ...from.video } } : {}),
    ...(from?.pip ? { pip: { ...from.pip } } : {}),
  };
  const { [halfKey]: _old, ...others } = doc.scenes;
  return isEmptyEntry(half) ? others : { ...doc.scenes, [halfKey]: half };
}

function commitScenePatch(
  state: EditState,
  sceneId: string,
  update: (scene: ReturnType<typeof withScene>) => ReturnType<typeof withScene>,
  commit: (doc: EditState["doc"], coalesce?: string) => EditState,
  coalesce?: string,
): EditState {
  const scene = withScene(state.doc, sceneId);
  return commit(
    { ...state.doc, scenes: { ...state.doc.scenes, [sceneId]: update(scene) } },
    coalesce,
  );
}

function updateOptionalDocField<K extends "colorGrade" | "frameStyle" | "relight">(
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

function toggleHiddenFlag(
  state: EditState,
  field: "captionsHidden" | "graphicsHidden",
  hidden: boolean,
  commit: (doc: EditState["doc"], coalesce?: string) => EditState,
): EditState {
  if (hidden === (state.doc[field] === true)) return state;
  if (hidden) return commit({ ...state.doc, [field]: true });
  const { [field]: _dropped, ...rest } = state.doc;
  return commit(rest);
}

function buildCaptionStylePatch(y: number | undefined, scale: number | undefined): TakeLook {
  return {
    ...(y !== undefined ? { captionY: y } : {}),
    ...(scale !== undefined ? { captionScale: scale } : {}),
  };
}

function shouldOwnLegacySplitFraming(doc: OverrideDoc, targetId: string | undefined): boolean {
  return doc.takeLooks === undefined && targetId !== undefined && isPlainTakeKey(targetId);
}

function buildSplitEntry(
  id: string,
  at: number | undefined,
  src: number | undefined,
  ownsFraming: boolean,
): OverrideDoc["splits"][number] {
  return {
    ...(at !== undefined ? { at } : {}),
    ...(src !== undefined ? { src } : {}),
    id,
    ...(ownsFraming ? { ownFraming: true } : {}),
  };
}

function compareSplitAnchor(
  a: OverrideDoc["splits"][number],
  b: OverrideDoc["splits"][number],
): number {
  return (a.at ?? a.src ?? 0) - (b.at ?? b.src ?? 0);
}

export const sceneEditHandlers: EditHandlerMap<
  | "load"
  | "patchProps"
  | "clearSceneProp"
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
  | "patchTakeLook"
  | "clearTakeLookFields"
  | "addSplit"
  | "setCaptionsHidden"
  | "setGraphicsHidden"
  | "setColorGrade"
  | "setRelight"
  | "setFrameStyle"
  | "hideScene"
  | "restoreScene"
  | "cutChunk"
  | "restoreChunk"
  | "resizeCut"
  | "patchComponent"
  | "patchLayout"
  | "patchEntrance"
  | "patchTransition"
  | "patchTextAnimation"
  | "patchGraphicRect"
  | "clearGraphicRect"
  | "addAddedScene"
  | "removeAddedScene"
  | "patchTheme"
  | "undo"
  | "redo"
  | "saved"
> = {
  load: (state, action) => ({
    doc: action.doc,
    past: [],
    future: [],
    dirty: false,
    savedAt: 0,
    lastCoalesce: null,
    lastRefusal: state.lastRefusal,
    loadCount: state.loadCount + 1,
  }),

  patchProps: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => {
        const props = { ...s.props, ...action.patch };
        for (const key of action.clearKeys ?? []) delete props[key];
        return {
          ...s,
          props,
          ...(action.timing !== undefined ? { timing: action.timing } : {}),
        };
      },
      commit,
      action.coalesce,
    ),

  clearSceneProp: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (scene === undefined || !(action.key in scene.props)) return state;
    const { [action.key]: _dropped, ...props } = scene.props;
    return commit({
      ...state.doc,
      scenes: { ...state.doc.scenes, [action.sceneId]: { ...scene, props } },
    });
  },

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
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, video: { ...s.video, ...action.patch } }),
      commit,
      action.coalesce,
    ),

  clearVideo: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (!scene?.video) return state;
    const { video: _dropped, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  patchPip: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, pip: { ...s.pip, ...action.patch } }),
      commit,
      action.coalesce,
    ),

  clearPip: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (!scene?.pip) return state;
    const { pip: _dropped, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  patchCaptionY: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, captionY: action.y }),
      commit,
      action.coalesce,
    ),

  patchCaptionScale: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, captionScale: action.scale }),
      commit,
      action.coalesce,
    ),

  clearCaptionStyle: (state, action, commit) => {
    const scene = state.doc.scenes[action.sceneId];
    if (scene?.captionY === undefined && scene?.captionScale === undefined) return state;
    const { captionY: _y, captionScale: _s, ...rest } = scene;
    return commit({ ...state.doc, scenes: { ...state.doc.scenes, [action.sceneId]: rest } });
  },

  patchCaptionStyleAll: (state, action, commit) => {
    const looks = state.doc.takeLooks;
    const patch = buildCaptionStylePatch(action.y, action.scale);
    const ids =
      looks !== undefined ? action.sceneIds.filter((id) => !isLookPieceKey(id)) : action.sceneIds;
    const scenes = applyCaptionStyleToScenes(state.doc.scenes, ids, patch);
    if (looks === undefined) return commit({ ...state.doc, scenes });
    const takeLooks = applyCaptionStyleToTakes(looks, action.takeRanges ?? [], patch);
    const lookChanged = !sameLooks(takeLooks, looks);
    if (ids.length === 0 && !lookChanged) return state;
    return commit({ ...state.doc, scenes, ...(lookChanged ? { takeLooks } : {}) });
  },

  patchTakeLook: (state, action, commit) => {
    const looks = state.doc.takeLooks;
    if (looks === undefined) return refuseEdit(state, REFUSED_LEGACY_LOOK);
    const takeLooks = setTakeLook(looks, action.ranges, action.patch);
    if (sameLooks(takeLooks, looks)) return state;
    return commit({ ...state.doc, takeLooks }, action.coalesce);
  },

  clearTakeLookFields: (state, action, commit) => {
    const looks = state.doc.takeLooks;
    if (looks === undefined) return refuseEdit(state, REFUSED_LEGACY_LOOK);
    const takeLooks = clearTakeLookFields(looks, action.ranges, action.fields);
    if (sameLooks(takeLooks, looks)) return state;
    return commit({ ...state.doc, takeLooks });
  },

  addSplit: (state, action, commit) => {
    if (action.at === undefined && action.src === undefined) return state;
    if (isDuplicateSplit(state.doc.splits, action)) return state;
    const id = mintSplitId(action.src ?? action.at!, state.doc.splits);
    const ownsFraming = shouldOwnLegacySplitFraming(state.doc, action.targetId);
    const scenes = ownsFraming
      ? copyLegacySplitFraming(state.doc, action.targetId!, id)
      : state.doc.scenes;
    const entry = buildSplitEntry(id, action.at, action.src, ownsFraming);
    return commit({
      ...state.doc,
      scenes,
      splits: [...state.doc.splits, entry].toSorted(compareSplitAnchor),
    });
  },

  setCaptionsHidden: (state, action, commit) =>
    toggleHiddenFlag(state, "captionsHidden", action.hidden, commit),

  setGraphicsHidden: (state, action, commit) =>
    toggleHiddenFlag(state, "graphicsHidden", action.hidden, commit),

  setColorGrade: (state, action, commit) =>
    updateOptionalDocField(state, "colorGrade", action.value, action.coalesce, commit),

  setRelight: (state, action, commit) =>
    updateOptionalDocField(state, "relight", action.value, action.coalesce, commit),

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

  resizeCut: (state, action, commit) => {
    const cut = state.doc.cuts[action.index];
    if (cut === undefined || cut.src === undefined) return state;
    if (!(action.src.endSec > action.src.startSec)) return state;
    if (cut.src.startSec === action.src.startSec && cut.src.endSec === action.src.endSec)
      return state;
    const cuts = state.doc.cuts.map((c, i) =>
      i === action.index ? { ...c, src: { ...action.src } } : c,
    );
    return commit({ ...state.doc, cuts });
  },

  patchComponent: (state, action, commit) =>
    commitScenePatch(state, action.sceneId, (s) => ({ ...s, component: action.component }), commit),

  patchEntrance: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, entrance: action.entrance === "default" ? undefined : action.entrance }),
      commit,
    ),

  patchTransition: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, transition: action.transition === "none" ? undefined : action.transition }),
      commit,
    ),

  patchTextAnimation: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({
        ...s,
        textAnimation: action.textAnimation === "default" ? undefined : action.textAnimation,
      }),
      commit,
    ),

  patchLayout: (state, action, commit) => {
    const { graphicRect: _stale, ...scene } = withScene(state.doc, action.sceneId);
    return commit({
      ...state.doc,
      scenes: { ...state.doc.scenes, [action.sceneId]: { ...scene, layout: action.layout } },
    });
  },

  patchGraphicRect: (state, action, commit) =>
    commitScenePatch(
      state,
      action.sceneId,
      (s) => ({ ...s, graphicRect: action.rect }),
      commit,
      action.coalesce,
    ),

  clearGraphicRect: (state, action, commit) => commit(clearGraphicRect(state.doc, action.sceneId)),

  addAddedScene: (state, action, commit) => {
    const entry = {
      id: mintAddedSceneId(state.doc, action.baseIds),
      component: action.component,
      props: action.props,
      srcStart: action.srcStart,
      srcEnd: action.srcEnd,
    };
    const withEntry = withAddedScenes(state.doc, [...(state.doc.addedScenes ?? []), entry]);
    const timing = action.scenePatch?.timing;
    if (timing === undefined) return commit(withEntry);
    return commit({
      ...withEntry,
      scenes: {
        ...withEntry.scenes,
        [entry.id]: { props: {}, elements: {}, timing },
      },
    });
  },

  removeAddedScene: (state, action, commit) => {
    const list = state.doc.addedScenes ?? [];
    const kept = list.filter((e) => e.id !== action.id);
    const scenes = Object.fromEntries(
      Object.entries(state.doc.scenes).filter(([key]) => sceneKeyRoot(key) !== action.id),
    );
    const keysGone = Object.keys(scenes).length !== Object.keys(state.doc.scenes).length;
    if (kept.length === list.length && !keysGone) return state;
    return commit(withAddedScenes({ ...state.doc, scenes }, kept));
  },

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
      lastRefusal: state.lastRefusal,
      loadCount: state.loadCount,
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
      lastRefusal: state.lastRefusal,
      loadCount: state.loadCount,
    };
  },

  saved: (state) => ({ ...state, dirty: false, savedAt: state.past.length }),
};
