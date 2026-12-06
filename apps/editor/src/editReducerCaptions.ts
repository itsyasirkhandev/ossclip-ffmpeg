import type { EditState } from "./useEditsTypes.js";
import {
  captionEditWas,
  captionKeyFor,
  captionRangeEditWas,
  isLegacyCaptionKey,
  rekeyCaptionRecords,
  type OverrideDoc,
} from "@ossclip/core/browser";
import type { EditHandlerMap } from "./useEditsTypes.js";


function scrubRecordInInterval<T>(
  record: Record<string, T>,
  lo: number,
  hi: number,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => {
      if (isLegacyCaptionKey(key)) return true;
      const ms = Number(key.slice(1));
      return ms < lo || ms > hi;
    }),
  );
}

function applySingleCaptionRange(
  doc: OverrideDoc,
  fromSrcStart: number,
  toSrcStart: number,
  text: string,
  rawWas: string,
): { doc: OverrideDoc; changed: boolean } {
  const fromKey = captionKeyFor(fromSrcStart);
  const toKey = captionKeyFor(toSrcStart);
  const was = captionRangeEditWas(doc.captionRangeEdits, fromKey, toKey, rawWas);
  if (text === was) {
    const rest = doc.captionRangeEdits.filter((e) => e.fromKey !== fromKey || e.toKey !== toKey);
    if (rest.length === doc.captionRangeEdits.length) return { doc, changed: false };
    return { doc: { ...doc, captionRangeEdits: rest }, changed: true };
  }
  const fromMs = Math.round(fromSrcStart * 1000);
  const toMs = Math.round(toSrcStart * 1000);
  const lo = Math.min(fromMs, toMs);
  const hi = Math.max(fromMs, toMs);
  const captionRangeEdits = [
    ...doc.captionRangeEdits.filter((e) => {
      const eLo = Math.min(Number(e.fromKey.slice(1)), Number(e.toKey.slice(1)));
      const eHi = Math.max(Number(e.fromKey.slice(1)), Number(e.toKey.slice(1)));
      return eHi < lo || eLo > hi;
    }),
    { fromKey, toKey, text, was },
  ];
  return {
    changed: true,
    doc: {
      ...doc,
      captions: scrubRecordInInterval(doc.captions, lo, hi),
      captionWordsHidden: scrubRecordInInterval(doc.captionWordsHidden, lo, hi),
      captionLineTiming: scrubRecordInInterval(doc.captionLineTiming, lo, hi),
      captionLineWindows: scrubRecordInInterval(doc.captionLineWindows, lo, hi),
      captionRangeEdits,
    },
  };
}

function mergeHiddenCaptionWords(
  existing: OverrideDoc["captionWordsHidden"],
  words: readonly { srcStart: number; was: string }[],
): { hidden: OverrideDoc["captionWordsHidden"]; added: boolean } {
  const hidden = { ...existing };
  let added = false;
  for (const w of words) {
    const key = captionKeyFor(w.srcStart);
    if (key in hidden) continue;
    hidden[key] = { was: w.was };
    added = true;
  }
  return { hidden, added };
}

function applyCaptionLineTimingEntry(
  timing: EditState["doc"]["captionLineTiming"],
  entry: { srcStart: number; lead: number; tail: number },
): EditState["doc"]["captionLineTiming"] | null {
  const key = captionKeyFor(entry.srcStart);
  if (Math.abs(entry.lead) < 0.001 && Math.abs(entry.tail) < 0.001) {
    if (!(key in timing)) return null;
    const { [key]: _dropped, ...rest } = timing;
    return rest;
  }
  const prev = timing[key];
  if (prev !== undefined && prev.lead === entry.lead && prev.tail === entry.tail) return null;
  return { ...timing, [key]: { lead: entry.lead, tail: entry.tail } };
}

export const captionEditHandlers: EditHandlerMap<
  | "patchCaption"
  | "patchCaptionRange"
  | "patchCaptionAllOccurrences"
  | "patchCaptionRangeAllOccurrences"
  | "patchCaptionLineTiming"
  | "patchCaptionLineWindows"
  | "hideCaptionWords"
  | "restoreCaptionWords"
  | "cutWords"
  | "rekeyCaptionKeys"
  | "setCaptionTheme"> = {
  patchCaption: (state, action, commit) => {
    const key = captionKeyFor(action.srcStart);
    const was = captionEditWas(state.doc.captions, key, action.was);
    if (action.text === was) {
      const { [key]: _dropped, ...rest } = state.doc.captions;
      return commit({ ...state.doc, captions: rest });
    }
    return commit({
      ...state.doc,
      captions: { ...state.doc.captions, [key]: { text: action.text, was } },
    });
  },

  patchCaptionRange: (state, action, commit) => {
    const text = action.text.trim();
    if (!text) return state;
    const { doc, changed } = applySingleCaptionRange(
      state.doc,
      action.fromSrcStart,
      action.toSrcStart,
      text,
      action.was,
    );
    return changed ? commit(doc) : state;
  },

  patchCaptionAllOccurrences: (state, action, commit) => {
    let captions = state.doc.captions;
    let changed = false;
    for (const entry of action.entries) {
      const key = captionKeyFor(entry.srcStart);
      const was = captionEditWas(captions, key, entry.was);
      if (action.text === was) {
        if (!(key in captions)) continue;
        const { [key]: _dropped, ...rest } = captions;
        captions = rest;
        changed = true;
        continue;
      }
      const prev = captions[key];
      if (prev !== undefined && prev.text === action.text && prev.was === was) continue;
      captions = { ...captions, [key]: { text: action.text, was } };
      changed = true;
    }
    return changed ? commit({ ...state.doc, captions }) : state;
  },

  patchCaptionRangeAllOccurrences: (state, action, commit) => {
    const text = action.text.trim();
    if (!text) return state;
    let doc = state.doc;
    let changed = false;
    for (const entry of action.entries) {
      const res = applySingleCaptionRange(
        doc,
        entry.fromSrcStart,
        entry.toSrcStart,
        text,
        entry.was,
      );
      if (res.changed) {
        doc = res.doc;
        changed = true;
      }
    }
    return changed ? commit(doc) : state;
  },

  patchCaptionLineTiming: (state, action, commit) => {
    let timing = state.doc.captionLineTiming;
    let changed = false;
    for (const entry of action.entries) {
      const next = applyCaptionLineTimingEntry(timing, entry);
      if (next !== null) {
        timing = next;
        changed = true;
      }
    }
    return changed ? commit({ ...state.doc, captionLineTiming: timing }) : state;
  },

  patchCaptionLineWindows: (state, action, commit) => {
    let windows = state.doc.captionLineWindows;
    let changed = false;
    for (const entry of action.entries) {
      const key = captionKeyFor(entry.srcStart);
      if (entry.window === null) {
        if (!(key in windows)) continue;
        const { [key]: _dropped, ...rest } = windows;
        windows = rest;
        changed = true;
        continue;
      }
      const prev = windows[key];
      if (
        prev !== undefined &&
        prev.srcStart === entry.window.srcStart &&
        prev.srcEnd === entry.window.srcEnd
      ) {
        continue;
      }
      windows = { ...windows, [key]: { ...entry.window } };
      changed = true;
    }
    return changed ? commit({ ...state.doc, captionLineWindows: windows }) : state;
  },

  hideCaptionWords: (state, action, commit) => {
    const { hidden, added } = mergeHiddenCaptionWords(state.doc.captionWordsHidden, action.words);
    return added ? commit({ ...state.doc, captionWordsHidden: hidden }) : state;
  },

  restoreCaptionWords: (state, action, commit) => {
    const hidden = { ...state.doc.captionWordsHidden };
    let removed = false;
    for (const srcStart of action.srcStarts) {
      const key = captionKeyFor(srcStart);
      if (!(key in hidden)) continue;
      delete hidden[key];
      removed = true;
    }
    return removed ? commit({ ...state.doc, captionWordsHidden: hidden }) : state;
  },

  cutWords: (state, action, commit) => {
    const { hidden } = mergeHiddenCaptionWords(state.doc.captionWordsHidden, action.words);
    let cuts = state.doc.cuts;
    for (const win of action.windows) {
      cuts = cuts.filter((c) =>
        c.src === undefined
          ? c.startSec !== win.startSec || c.endSec !== win.endSec
          : win.src === undefined ||
            c.src.startSec !== win.src.startSec ||
            c.src.endSec !== win.src.endSec,
      );
    }
    return commit({
      ...state.doc,
      captionWordsHidden: hidden,
      cuts: [
        ...cuts,
        ...action.windows.map((win) => ({
          startSec: win.startSec,
          endSec: win.endSec,
          ...(win.src ? { src: win.src } : {}),
        })),
      ],
    });
  },

  rekeyCaptionKeys: (state, action, commit) => {
    if (action.mapping.length === 0) return state;
    const { doc, reports } = rekeyCaptionRecords(state.doc, action.mapping);
    for (const line of reports) console.warn(`caption re-key: ${line}`);
    return commit(doc);
  },

  setCaptionTheme: (state, action, commit) => {
    if (action.value === state.doc.captionTheme) return state;
    if (action.value === undefined) {
      const { captionTheme: _dropped, ...rest } = state.doc;
      return commit(rest);
    }
    return commit({ ...state.doc, captionTheme: action.value });
  },
};
