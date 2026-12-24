import type {
  OverlayEntrySnapshot,
  OverlayPlacement,
  OverrideDoc,
  SfxAddedPlacement,
  SfxPlacementEdit,
} from "@clipyk/core/browser";
import type { CommitFn, EditAction, EditHandlerMap, EditState } from "./useEditsTypes.js";

type OverlaySlot = NonNullable<OverrideDoc["overlays"]>;

const sfxSlot = (
  doc: OverrideDoc,
): { edits: Record<string, SfxPlacementEdit>; added: SfxAddedPlacement[] } =>
  doc.sfx ?? { edits: {}, added: [] };

const withSfx = (
  doc: OverrideDoc,
  next: { edits: Record<string, SfxPlacementEdit>; added: SfxAddedPlacement[] },
): OverrideDoc => {
  if (Object.keys(next.edits).length > 0 || next.added.length > 0) return { ...doc, sfx: next };
  if (doc.sfx === undefined) return doc;
  const { sfx: _dropped, ...rest } = doc;
  return rest;
};

function mintAddedId(
  rawId: string,
  word: number,
  existing: readonly { id: string }[],
  fallback: string,
): string {
  const slug = rawId.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  const base = `${slug === "" ? fallback : slug}-${Math.max(0, Math.trunc(word))}`;
  const used = new Set(existing.map((item) => item.id));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

function mintSfxAddedId(
  soundId: string,
  word: number,
  existing: readonly { id: string }[],
): string {
  return mintAddedId(soundId, word, existing, "sfx");
}

function mintOverlayAddedId(
  entryId: string,
  word: number,
  existing: readonly { id: string }[],
): string {
  return mintAddedId(entryId, word, existing, "overlay");
}

const overlaySlot = (doc: OverrideDoc): OverlaySlot =>
  doc.overlays ?? { edits: {}, added: [], entries: [] };

const hasOverlayContent = (slot: OverlaySlot): boolean =>
  Object.keys(slot.edits).length > 0 ||
  slot.added.length > 0 ||
  slot.entries.length > 0 ||
  (slot.skippedSuggestions?.length ?? 0) > 0;

const withOverlays = (doc: OverrideDoc, slot: OverlaySlot): OverrideDoc => {
  const next =
    slot.skippedSuggestions?.length === 0
      ? (({ skippedSuggestions: _empty, ...rest }) => rest)(slot)
      : slot;
  if (hasOverlayContent(next)) return { ...doc, overlays: next };
  if (doc.overlays === undefined) return doc;
  const { overlays: _dropped, ...rest } = doc;
  return rest;
};

const replaceAddedOverlay = (
  added: readonly OverlayPlacement[],
  index: number,
  patch: Partial<OverlayPlacement>,
): OverlayPlacement[] => added.map((item, idx) => (idx === index ? { ...item, ...patch } : item));

const upsertEntries = (
  entries: readonly OverlayEntrySnapshot[],
  incoming: readonly OverlayEntrySnapshot[],
): OverlayEntrySnapshot[] => {
  const out = [...entries];
  for (const e of incoming) {
    const at = out.findIndex((x) => x.id === e.id);
    if (at === -1) out.push(e);
    else out[at] = e;
  }
  return out;
};

function clearOverlayField(
  state: EditState,
  id: string,
  field: "durationSec" | "rect",
  commit: CommitFn,
): EditState {
  const slot = overlaySlot(state.doc);
  const i = slot.added.findIndex((a) => a.id === id);
  if (i !== -1) {
    const prev = slot.added[i]!;
    if (prev[field] === undefined) return state;
    const { [field]: _gone, ...rest } = prev;
    const added = slot.added.slice();
    added[i] = rest;
    return commit(withOverlays(state.doc, { ...slot, added }));
  }
  const prev = slot.edits[id];
  if (prev?.[field] === undefined) return state;
  const { [field]: _gone, ...rest } = prev;
  const edits = { ...slot.edits };
  if (Object.keys(rest).length === 0) delete edits[id];
  else edits[id] = rest;
  return commit(withOverlays(state.doc, { ...slot, edits }));
}

function overlayValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function applySfxField<K extends "word" | "soundId" | "gain">(
  next: SfxPlacementEdit,
  key: K,
  patchVal: SfxPlacementEdit[K] | undefined,
  plannedVal: SfxPlacementEdit[K],
): void {
  if (patchVal === undefined) return;
  if (patchVal === plannedVal) delete next[key];
  else next[key] = patchVal;
}

function buildNextSfxEdit(
  prev: SfxPlacementEdit | undefined,
  action: Extract<EditAction, { type: "patchSfx" }>,
): SfxPlacementEdit {
  const next: SfxPlacementEdit = { ...prev };
  applySfxField(next, "word", action.patch.word, action.planned.word);
  applySfxField(next, "soundId", action.patch.soundId, action.planned.soundId);
  applySfxField(next, "gain", action.patch.gain, action.planned.gain ?? 1);
  return next;
}

function shouldClearRemovedKey(
  key: string,
  restoreSet: ReadonlySet<string>,
  entryIds: ReadonlySet<string>,
): boolean {
  if (restoreSet.has(key)) return true;
  const at = key.lastIndexOf("@");
  return at !== -1 && entryIds.has(key.slice(0, at));
}

function stripRemovedOverlayEdits(
  edits: NonNullable<OverrideDoc["overlays"]>["edits"],
  restoredIds: readonly string[],
  entryIds: ReadonlySet<string>,
): NonNullable<OverrideDoc["overlays"]>["edits"] {
  const restoreSet = new Set(restoredIds);
  let changed = false;
  const next = { ...edits };
  for (const [key, edit] of Object.entries(edits)) {
    if (edit.removed !== true || !shouldClearRemovedKey(key, restoreSet, entryIds)) continue;
    changed = true;
    const { removed: _drop, ...rest } = edit;
    if (Object.keys(rest).length === 0) delete next[key];
    else next[key] = rest;
  }
  return changed ? next : edits;
}

export const mediaEditHandlers: EditHandlerMap<
  | "patchSfx"
  | "muteSfx"
  | "restoreSfx"
  | "addSfx"
  | "patchSfxAdded"
  | "removeSfxAdded"
  | "patchOverlay"
  | "resetOverlayDuration"
  | "resetOverlayRect"
  | "removeOverlay"
  | "restoreOverlay"
  | "addOverlay"
  | "skipSuggestion"
  | "unskipSuggestion"
  | "addOverlayMatches"
  | "clearRemovedOverlayEntry"
  | "swapOverlay"
  | "addZoomRegion"
  | "patchZoomRegion"
  | "deleteZoomRegion"
  | "setZoomRegions"
> = {
  patchSfx: (state, action, commit) => {
    const slot = sfxSlot(state.doc);
    const prev = slot.edits[action.key];
    const next = buildNextSfxEdit(prev, action);
    const same =
      prev !== undefined &&
      prev.word === next.word &&
      prev.soundId === next.soundId &&
      prev.gain === next.gain &&
      prev.muted === next.muted;
    if (same) return state;
    const edits = { ...slot.edits };
    if (Object.keys(next).length === 0) {
      if (prev === undefined) return state;
      delete edits[action.key];
    } else {
      edits[action.key] = next;
    }
    return commit(withSfx(state.doc, { ...slot, edits }), action.coalesce);
  },

  muteSfx: (state, action, commit) => {
    const slot = sfxSlot(state.doc);
    const prev = slot.edits[action.key];
    if (prev?.muted === true) return state;
    return commit(
      withSfx(state.doc, {
        ...slot,
        edits: { ...slot.edits, [action.key]: { ...prev, muted: true } },
      }),
    );
  },

  restoreSfx: (state, action, commit) => {
    const slot = sfxSlot(state.doc);
    const prev = slot.edits[action.key];
    if (prev?.muted !== true) return state;
    const { muted: _dropped, ...rest } = prev;
    const edits = { ...slot.edits };
    if (Object.keys(rest).length === 0) delete edits[action.key];
    else edits[action.key] = rest;
    return commit(withSfx(state.doc, { ...slot, edits }));
  },

  addSfx: (state, action, commit) => {
    const slot = sfxSlot(state.doc);
    return commit(
      withSfx(state.doc, {
        ...slot,
        added: [
          ...slot.added,
          {
            id: mintSfxAddedId(action.soundId, action.word, slot.added),
            soundId: action.soundId,
            word: action.word,
            ...(action.gain !== undefined ? { gain: action.gain } : {}),
          },
        ],
      }),
    );
  },

  patchSfxAdded: (state, action, commit) => {
    const slot = sfxSlot(state.doc);
    const i = slot.added.findIndex((a) => a.id === action.id);
    if (i === -1) return state;
    const prev = slot.added[i]!;
    const next: SfxAddedPlacement = {
      ...prev,
      ...(action.patch.soundId !== undefined ? { soundId: action.patch.soundId } : {}),
      ...(action.patch.word !== undefined ? { word: action.patch.word } : {}),
      ...(action.patch.gain !== undefined ? { gain: action.patch.gain } : {}),
    };
    if (next.soundId === prev.soundId && next.word === prev.word && next.gain === prev.gain) {
      return state;
    }
    const added = slot.added.slice();
    added[i] = next;
    return commit(withSfx(state.doc, { ...slot, added }), action.coalesce);
  },

  removeSfxAdded: (state, action, commit) => {
    const slot = sfxSlot(state.doc);
    const added = slot.added.filter((a) => a.id !== action.id);
    if (added.length === slot.added.length) return state;
    return commit(withSfx(state.doc, { ...slot, added }));
  },

  patchOverlay: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const sent = Object.fromEntries(
      Object.entries(action.patch).filter(([, v]) => v !== undefined),
    ) as Extract<EditAction, { type: "patchOverlay" }>["patch"];
    const fields = Object.keys(sent) as (keyof typeof sent)[];
    if (fields.length === 0) return state;
    const coalesce = action.coalesce
      ? `overlay:${action.id}:${fields.toSorted().join(",")}`
      : undefined;
    const unchanged = (prev: Partial<Record<keyof typeof sent, unknown>>): boolean =>
      fields.every((k) => overlayValuesEqual(prev[k], sent[k]));
    const addedIdx = slot.added.findIndex((a) => a.id === action.id);
    if (addedIdx !== -1) {
      if (unchanged(slot.added[addedIdx]!)) return state;
      return commit(
        withOverlays(state.doc, {
          ...slot,
          added: replaceAddedOverlay(slot.added, addedIdx, sent),
        }),
        coalesce,
      );
    }
    const prevEdit = slot.edits[action.id];
    if (prevEdit !== undefined && unchanged(prevEdit)) return state;
    const editsMap = { ...slot.edits, [action.id]: { ...prevEdit, ...sent } };
    return commit(withOverlays(state.doc, { ...slot, edits: editsMap }), coalesce);
  },

  resetOverlayDuration: (state, action, commit) =>
    clearOverlayField(state, action.id, "durationSec", commit),

  resetOverlayRect: (state, action, commit) => clearOverlayField(state, action.id, "rect", commit),

  removeOverlay: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const added = slot.added.find((a) => a.id === action.id);
    if (added) {
      const edits = { ...slot.edits };
      delete edits[action.id];
      if (added.source === "match") {
        const key = `${added.entryId}@${added.word}`;
        edits[key] = { ...edits[key], removed: true };
      }
      return commit(
        withOverlays(state.doc, {
          ...slot,
          added: slot.added.filter((a) => a.id !== action.id),
          edits,
        }),
      );
    }
    const prev = slot.edits[action.id];
    if (prev?.removed === true) return state;
    return commit(
      withOverlays(state.doc, {
        ...slot,
        edits: { ...slot.edits, [action.id]: { ...prev, removed: true } },
      }),
    );
  },

  restoreOverlay: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const prev = slot.edits[action.id];
    if (prev?.removed !== true) return state;
    const { removed: _r, ...rest } = prev;
    const edits = { ...slot.edits };
    if (Object.keys(rest).length === 0) delete edits[action.id];
    else edits[action.id] = rest;
    return commit(withOverlays(state.doc, { ...slot, edits }));
  },

  addOverlay: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    return commit(
      withOverlays(state.doc, {
        ...slot,
        added: [
          ...slot.added,
          {
            id: mintOverlayAddedId(action.entry.id, action.word, slot.added),
            entryId: action.entry.id,
            word: action.word,
            source: action.source ?? "user",
            ...(action.fromSuggestion !== undefined
              ? { fromSuggestion: action.fromSuggestion }
              : {}),
          },
        ],
        entries: upsertEntries(slot.entries, [action.entry]),
      }),
    );
  },

  skipSuggestion: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const skipped = slot.skippedSuggestions ?? [];
    if (skipped.includes(action.id)) return state;
    return commit(
      withOverlays(state.doc, { ...slot, skippedSuggestions: [...skipped, action.id] }),
    );
  },

  unskipSuggestion: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const skipped = slot.skippedSuggestions ?? [];
    if (!skipped.includes(action.id)) return state;
    return commit(
      withOverlays(state.doc, {
        ...slot,
        skippedSuggestions: skipped.filter((id) => id !== action.id),
      }),
    );
  },

  addOverlayMatches: (state, action, commit) => {
    const restoredIds = action.restoredIds ?? [];
    if (action.placements.length === 0 && restoredIds.length === 0) return state;
    const slot = overlaySlot(state.doc);
    const added = [...slot.added];
    const matchedEntries = new Set<string>();
    for (const p of action.placements) {
      matchedEntries.add(p.entryId);
      added.push({ ...p, id: mintOverlayAddedId(p.entryId, p.word, added) });
    }
    const edits = stripRemovedOverlayEdits(slot.edits, restoredIds, matchedEntries);
    return commit(
      withOverlays(state.doc, {
        ...slot,
        edits,
        added,
        entries: upsertEntries(slot.entries, action.entries),
      }),
    );
  },

  clearRemovedOverlayEntry: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const edits = stripRemovedOverlayEdits(slot.edits, [], new Set([action.entryId]));
    if (edits === slot.edits) return state;
    return commit(withOverlays(state.doc, { ...slot, edits }));
  },

  swapOverlay: (state, action, commit) => {
    const slot = overlaySlot(state.doc);
    const entries = upsertEntries(slot.entries, [action.entry]);
    const sameEntries = JSON.stringify(entries) === JSON.stringify(slot.entries);
    const addedIdx = slot.added.findIndex((a) => a.id === action.id);
    if (addedIdx !== -1) {
      if (slot.added[addedIdx]!.entryId === action.entry.id && sameEntries) return state;
      const nextAdded = replaceAddedOverlay(slot.added, addedIdx, { entryId: action.entry.id });
      return commit(withOverlays(state.doc, { ...slot, added: nextAdded, entries }));
    }
    const currentEdit = slot.edits[action.id];
    if (currentEdit?.entryId === action.entry.id && sameEntries) return state;
    return commit(
      withOverlays(state.doc, {
        ...slot,
        entries,
        edits: { ...slot.edits, [action.id]: { ...currentEdit, entryId: action.entry.id } },
      }),
    );
  },

  addZoomRegion: (state, action, commit) => {
    const existing = state.doc.zoomRegions ?? [];
    return commit({ ...state.doc, zoomRegions: [...existing, action.region] });
  },

  patchZoomRegion: (state, action, commit) => {
    const existing = state.doc.zoomRegions ?? [];
    const next = existing.map((r) => (r.id === action.id ? { ...r, ...action.patch } : r));
    return commit({ ...state.doc, zoomRegions: next }, action.coalesce);
  },

  deleteZoomRegion: (state, action, commit) => {
    const existing = state.doc.zoomRegions ?? [];
    const next = existing.filter((r) => r.id !== action.id);
    if (next.length === 0) {
      const { zoomRegions: _dropped, ...rest } = state.doc;
      return commit(rest);
    }
    return commit({ ...state.doc, zoomRegions: next });
  },

  setZoomRegions: (state, action, commit) => {
    if (action.regions.length === 0) {
      const { zoomRegions: _dropped, ...rest } = state.doc;
      return commit(rest);
    }
    return commit({ ...state.doc, zoomRegions: action.regions });
  },
};
