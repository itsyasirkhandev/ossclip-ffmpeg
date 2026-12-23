import type { EditAction } from "./useEditsTypes.js";
import { clampRedactionRect, type OverrideDoc, type Redaction } from "@clipyk/core/browser";
import type { EditHandlerMap } from "./useEditsTypes.js";

function redactionsEqual(a: Redaction, b: Redaction): boolean {
  return (
    a.srcStart === b.srcStart &&
    a.srcEnd === b.srcEnd &&
    a.style === b.style &&
    a.label === b.label &&
    a.rect.x === b.rect.x &&
    a.rect.y === b.rect.y &&
    a.rect.w === b.rect.w &&
    a.rect.h === b.rect.h
  );
}

function withOptionalHiddenRedactions(
  doc: OverrideDoc,
  nextHidden: string[] | undefined,
): OverrideDoc {
  const out: OverrideDoc = { ...doc };
  if (nextHidden && nextHidden.length > 0) out.hiddenRedactions = nextHidden;
  else delete out.hiddenRedactions;
  return out;
}

function resolveRedactionLabel(
  patchLabel: string | undefined,
  prevLabel: string | undefined,
): string | undefined {
  if (patchLabel === undefined) return prevLabel;
  return patchLabel.trim() ? patchLabel : undefined;
}

function buildPatchedRedaction(
  existing: Redaction,
  patch: Extract<EditAction, { type: "patchRedaction" }>["patch"],
): Redaction {
  const srcStart = Math.max(0, patch.srcStart ?? existing.srcStart);
  const rawEnd = Math.max(0, patch.srcEnd ?? existing.srcEnd);
  const srcEnd = rawEnd > srcStart ? rawEnd : srcStart + 0.05;
  const label = resolveRedactionLabel(patch.label, existing.label);
  return {
    id: existing.id,
    srcStart,
    srcEnd,
    rect: patch.rect ? clampRedactionRect(patch.rect) : existing.rect,
    style: patch.style ?? existing.style,
    ...(label !== undefined ? { label } : {}),
    source: "manual",
  };
}

function replaceOrAppendRedaction(list: Redaction[], idx: number, next: Redaction): Redaction[] {
  return idx >= 0 ? list.map((x, i) => (i === idx ? next : x)) : [...list, next];
}

export const cleanupAndRedactionHandlers: EditHandlerMap<
  | "setReasonEnabled"
  | "toggleKept"
  | "dismissRemoval"
  | "restoreDismissed"
  | "addRedaction"
  | "patchRedaction"
  | "removeRedaction"
  | "restoreRedaction"
  | "resetRedaction"
> = {
  setReasonEnabled: (state, action, commit) => {
    const { reasons } = state.doc.cleanup;
    if (action.enabled) {
      if (!(action.reason in reasons)) return state;
      const { [action.reason]: _dropped, ...rest } = reasons;
      return commit({ ...state.doc, cleanup: { ...state.doc.cleanup, reasons: rest } });
    }
    if (reasons[action.reason] === false) return state;
    return commit({
      ...state.doc,
      cleanup: { ...state.doc.cleanup, reasons: { ...reasons, [action.reason]: false } },
    });
  },

  toggleKept: (state, action, commit) => {
    if (!(action.srcOut > action.srcIn)) return state;
    const { kept } = state.doc.cleanup;
    const rest = kept.filter((k) => !(k.srcIn < action.srcOut && k.srcOut > action.srcIn));
    const cleanup =
      rest.length < kept.length
        ? { ...state.doc.cleanup, kept: rest }
        : { ...state.doc.cleanup, kept: [...kept, { srcIn: action.srcIn, srcOut: action.srcOut }] };
    return commit({ ...state.doc, cleanup });
  },

  dismissRemoval: (state, action, commit) => {
    if (!(action.srcOut > action.srcIn)) return state;
    const { kept, dismissed } = state.doc.cleanup;
    if (dismissed.some((d) => d.srcIn < action.srcOut && d.srcOut > action.srcIn)) return state;
    return commit({
      ...state.doc,
      cleanup: {
        ...state.doc.cleanup,
        kept: kept.filter((k) => !(k.srcIn < action.srcOut && k.srcOut > action.srcIn)),
        dismissed: [...dismissed, { srcIn: action.srcIn, srcOut: action.srcOut }],
      },
    });
  },

  restoreDismissed: (state, action, commit) => {
    const { dismissed } = state.doc.cleanup;
    const rest = dismissed.filter((d) => !(d.srcIn < action.srcOut && d.srcOut > action.srcIn));
    if (rest.length === dismissed.length) return state;
    return commit({ ...state.doc, cleanup: { ...state.doc.cleanup, dismissed: rest } });
  },

  addRedaction: (state, action, commit) => {
    const r: Redaction = {
      ...action.redaction,
      rect: clampRedactionRect(action.redaction.rect),
    };
    if (!(r.srcEnd > r.srcStart)) return state;
    const filtered = state.doc.redactions.filter((x) => x.id !== r.id);
    const nextHidden = state.doc.hiddenRedactions?.filter((id) => id !== r.id);
    return commit(
      withOptionalHiddenRedactions({ ...state.doc, redactions: [...filtered, r] }, nextHidden),
    );
  },

  patchRedaction: (state, action, commit) => {
    const idx = state.doc.redactions.findIndex((x) => x.id === action.id);
    const existing = idx >= 0 ? state.doc.redactions[idx]! : action.base;
    if (!existing) return state;
    const next = buildPatchedRedaction(existing, action.patch);
    if (idx >= 0 && redactionsEqual(existing, next)) return state;
    const nextRedactions = replaceOrAppendRedaction(state.doc.redactions, idx, next);
    return commit({ ...state.doc, redactions: nextRedactions }, action.coalesce);
  },

  removeRedaction: (state, action, commit) => {
    const nextRedactions = state.doc.redactions.filter((x) => x.id !== action.id);
    const removedManual = nextRedactions.length !== state.doc.redactions.length;
    const alreadyHidden = state.doc.hiddenRedactions?.includes(action.id) ?? false;
    if (!removedManual && (!action.isAuto || alreadyHidden)) return state;
    const doc: OverrideDoc = { ...state.doc, redactions: nextRedactions };
    if (action.isAuto && !alreadyHidden) {
      doc.hiddenRedactions = [...(state.doc.hiddenRedactions ?? []), action.id];
    }
    return commit(doc);
  },

  restoreRedaction: (state, action, commit) => {
    const cur = state.doc.hiddenRedactions;
    if (!cur || !cur.includes(action.id)) return state;
    const nextHidden = cur.filter((id) => id !== action.id);
    return commit(withOptionalHiddenRedactions(state.doc, nextHidden));
  },

  resetRedaction: (state, action, commit) => {
    const nextRedactions = state.doc.redactions.filter((x) => x.id !== action.id);
    const nextHidden = state.doc.hiddenRedactions?.filter((id) => id !== action.id);
    const changedManual = nextRedactions.length !== state.doc.redactions.length;
    const changedHidden = (nextHidden?.length ?? 0) !== (state.doc.hiddenRedactions?.length ?? 0);
    if (!changedManual && !changedHidden) return state;
    return commit(
      withOptionalHiddenRedactions({ ...state.doc, redactions: nextRedactions }, nextHidden),
    );
  },
};
