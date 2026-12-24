import type { z } from "zod/v4";
import { nextAddedId, sceneKeyRoot, type AddedScene } from "../added-scenes";
import { FrameStyleSchema, wallpaperFile } from "../frame-style";
import { OverrideDocSchema, type OverrideDoc } from "../overrides-doc-schema";
import { mintSplitId } from "../overrides-scene-schema";
import { clampRedactionRect, type Redaction } from "../redactions";
import type { ScreenFocusCue } from "../screen-focus";
import { mapFromKeptSpans } from "../timemap";
import { FeedbackPropEntrySchema, type FeedbackRevisionPlan } from "./feedback-plan-schema";

function parsePropValueJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function entriesToPropsRecord(
  entries: readonly z.infer<typeof FeedbackPropEntrySchema>[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const entry of entries) {
    out[entry.key] = parsePropValueJson(entry.valueJson);
  }
  return out;
}

function mergeElementPatches(
  existing: OverrideDoc["scenes"][string]["elements"],
  patches: FeedbackRevisionPlan["scenePatches"][number]["elementPatches"],
): OverrideDoc["scenes"][string]["elements"] {
  if (patches.length === 0) return existing;
  const next = { ...existing };
  for (const p of patches) {
    next[p.elementId] = {
      ...next[p.elementId],
      ...(p.dx !== undefined ? { dx: p.dx } : {}),
      ...(p.dy !== undefined ? { dy: p.dy } : {}),
      ...(p.scale !== undefined ? { scale: p.scale } : {}),
      ...(p.hidden !== undefined ? { hidden: p.hidden } : {}),
    };
  }
  return next;
}

function pickDefined<T extends Record<string, unknown>>(
  obj: T,
  keys: readonly (keyof T)[],
): Partial<T> {
  const out: Partial<T> = {};
  for (const key of keys) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

const SCENE_SCALAR_KEYS = [
  "component",
  "layout",
  "graphicRect",
  "captionY",
  "captionScale",
  "entrance",
  "transition",
  "textAnimation",
] as const;

function mergeSingleScenePatch(
  existing: OverrideDoc["scenes"][string],
  patch: FeedbackRevisionPlan["scenePatches"][number],
): OverrideDoc["scenes"][string] {
  const patchProps = entriesToPropsRecord(patch.propsEntries);
  const props =
    Object.keys(patchProps).length > 0 ? { ...existing.props, ...patchProps } : existing.props;
  const elements = mergeElementPatches(existing.elements, patch.elementPatches);
  const validTiming = patch.timing !== undefined && patch.timing.srcEnd > patch.timing.srcStart;
  const next: OverrideDoc["scenes"][string] = {
    ...existing,
    ...pickDefined(patch, SCENE_SCALAR_KEYS),
    ...(validTiming ? { timing: patch.timing } : {}),
    ...(patch.video !== undefined ? { video: { ...existing.video, ...patch.video } } : {}),
    ...(patch.pip !== undefined ? { pip: { ...existing.pip, ...patch.pip } } : {}),
    elements,
    props,
  };
  if (patch.hidden === true) next.hidden = true;
  else if (patch.hidden === false) delete next.hidden;
  return next;
}

function mergeScenePatches(
  scenes: OverrideDoc["scenes"],
  patches: FeedbackRevisionPlan["scenePatches"],
): OverrideDoc["scenes"] {
  const nextScenes: OverrideDoc["scenes"] = { ...scenes };
  for (const patch of patches) {
    const existing: OverrideDoc["scenes"][string] = nextScenes[patch.sceneId] ?? {
      props: {},
      elements: {},
    };
    nextScenes[patch.sceneId] = mergeSingleScenePatch(existing, patch);
  }
  return nextScenes;
}

function applyZoomChanges(
  existing: OverrideDoc["zoomRegions"],
  toAdd: FeedbackRevisionPlan["zoomRegionsToAdd"],
  toRemoveIds: readonly string[],
  stamp: string,
): OverrideDoc["zoomRegions"] {
  if (toAdd.length === 0 && toRemoveIds.length === 0) return existing;
  const removeSet = new Set(toRemoveIds);
  const kept = (existing ?? []).filter((z) => !removeSet.has(z.id));
  const added = toAdd
    .filter((z) => z.endSec > z.startSec)
    .map((z, i) => ({
      id: `zoom_fb_${stamp}_${i}`,
      startSec: z.startSec,
      endSec: z.endSec,
      x: z.x,
      y: z.y,
      scale: z.scale,
      speed: z.speed ?? ("mellow" as const),
      easing: z.easing ?? ("balanced" as const),
    }));
  return [...kept, ...added];
}

function appendRedactions(
  existing: OverrideDoc["redactions"],
  toAdd: FeedbackRevisionPlan["redactionsToAdd"],
  stamp: string,
): OverrideDoc["redactions"] {
  const added: Redaction[] = toAdd
    .filter((r) => r.srcEnd > r.srcStart)
    .map((r, i) => ({
      id: `redact_fb_${stamp}_${i}`,
      srcStart: r.srcStart,
      srcEnd: r.srcEnd,
      rect: clampRedactionRect(r.rect),
      style: r.style ?? "blur",
      source: "manual",
      ...(r.label !== undefined ? { label: r.label } : {}),
    }));
  return [...existing, ...added];
}

function appendScreenFocus(
  existing: OverrideDoc["screenFocus"],
  toAdd: FeedbackRevisionPlan["screenFocusToAdd"],
  stamp: string,
): OverrideDoc["screenFocus"] {
  if (toAdd.length === 0) return existing;
  const added: ScreenFocusCue[] = toAdd
    .filter((c) => c.srcEnd > c.srcStart)
    .map((c, i) => ({
      id: `focus_fb_${stamp}_${i}`,
      srcStart: c.srcStart,
      srcEnd: c.srcEnd,
      rect: clampRedactionRect(c.rect),
      kind: c.kind ?? "zoom+highlight",
      zoomScale: c.zoomScale ?? 1.6,
      highlightStyle: c.highlightStyle ?? "spotlight",
      color: c.color && /^#[0-9A-Fa-f]{6}$/.test(c.color) ? c.color : "#FACC15",
      easeSec: c.easeSec ?? 0.35,
      source: "manual",
      ...(c.reason !== undefined ? { reason: c.reason } : {}),
    }));
  return [...(existing ?? []), ...added];
}

function appendAddedScenes(
  doc: OverrideDoc,
  toAdd: FeedbackRevisionPlan["addedScenesToAdd"],
): AddedScene[] | undefined {
  const existing = [...(doc.addedScenes ?? [])];
  if (toAdd.length === 0) return doc.addedScenes;
  const taken = new Set<string>([
    ...existing.map((s) => s.id),
    ...Object.keys(doc.scenes).map(sceneKeyRoot),
  ]);
  for (const item of toAdd) {
    if (!(item.srcEnd > item.srcStart)) continue;
    const id = nextAddedId(taken);
    taken.add(id);
    existing.push({
      id,
      component: item.component,
      props: entriesToPropsRecord(item.propsEntries),
      srcStart: item.srcStart,
      srcEnd: item.srcEnd,
    });
  }
  return existing.length > 0 ? existing : undefined;
}

function resolveColorGradePatch(
  existing: OverrideDoc["colorGrade"],
  patch: FeedbackRevisionPlan["colorGrade"],
): OverrideDoc["colorGrade"] {
  if (patch === undefined) return existing;
  if (!patch.enabled) return false;
  const adjustments = {
    ...(patch.intensity !== undefined ? { intensity: patch.intensity } : {}),
    ...(patch.exposure !== undefined ? { exposure: patch.exposure } : {}),
    ...(patch.temperature !== undefined ? { temperature: patch.temperature } : {}),
    ...(patch.saturation !== undefined ? { saturation: patch.saturation } : {}),
    ...(patch.contrast !== undefined ? { contrast: patch.contrast } : {}),
  };
  if (patch.lut !== undefined) return { lut: patch.lut, ...adjustments };
  if (patch.preset !== undefined) return { preset: patch.preset, ...adjustments };
  if (typeof existing === "object" && existing !== null) return { ...existing, ...adjustments };
  return existing;
}

function resolveFrameBackgroundPatch(
  existing: NonNullable<OverrideDoc["frameStyle"]>["background"] | undefined,
  patch: NonNullable<FeedbackRevisionPlan["frameStylePatch"]>,
) {
  if (patch.backgroundType === undefined) return existing;
  if (patch.backgroundType === "none") return { type: "none" as const };
  if (patch.backgroundType === "color") {
    return { type: "color" as const, color: patch.backgroundColor ?? "#ffffff" };
  }
  if (patch.backgroundType === "wallpaper") {
    return { type: "wallpaper" as const, file: wallpaperFile(patch.wallpaperNumber ?? 1) };
  }
  return {
    type: "gradient" as const,
    start: patch.gradientStart ?? "#6366f1",
    end: patch.gradientEnd ?? "#9ca9ff",
    direction: patch.gradientDirection ?? ("to bottom" as const),
  };
}

function resolveFrameStylePatch(
  existing: OverrideDoc["frameStyle"],
  patch: FeedbackRevisionPlan["frameStylePatch"],
): OverrideDoc["frameStyle"] {
  if (patch === undefined) return existing;
  if (patch.reset) return undefined;
  const base = existing ?? FrameStyleSchema.parse({});
  const background = resolveFrameBackgroundPatch(base.background, patch);
  return FrameStyleSchema.parse({
    ...base,
    ...(background !== undefined ? { background } : {}),
    ...(patch.padding !== undefined ? { padding: patch.padding } : {}),
    ...(patch.radius !== undefined ? { radius: patch.radius } : {}),
    ...(patch.borderWidth !== undefined ? { borderWidth: patch.borderWidth } : {}),
    ...(patch.borderColor !== undefined ? { borderColor: patch.borderColor } : {}),
    ...(patch.shadowBlur !== undefined ? { shadowBlur: patch.shadowBlur } : {}),
    ...(patch.shadowOpacity !== undefined ? { shadowOpacity: patch.shadowOpacity } : {}),
  });
}

function applyCutsChanges(
  existing: OverrideDoc["cuts"],
  toAdd: FeedbackRevisionPlan["cutsToAdd"],
  toRemoveIndices: readonly number[],
  spans?: readonly { srcIn: number; srcOut: number; outIn: number; outOut: number }[],
): OverrideDoc["cuts"] {
  if (toAdd.length === 0 && toRemoveIndices.length === 0) return existing;
  const removeSet = new Set(toRemoveIndices);
  const kept = existing.filter((_, idx) => !removeSet.has(idx));
  const map = spans && spans.length > 0 ? mapFromKeptSpans(spans) : null;
  const added = toAdd
    .filter(
      (c) =>
        c.endSec > c.startSec ||
        (c.srcEnd !== undefined && c.srcStart !== undefined && c.srcEnd > c.srcStart),
    )
    .map((c) => {
      if (c.srcStart !== undefined && c.srcEnd !== undefined && c.srcEnd > c.srcStart) {
        return {
          startSec: c.startSec,
          endSec: c.endSec,
          src: { startSec: c.srcStart, endSec: c.srcEnd },
        };
      }
      if (map !== null) {
        const s0 = map.toSource(c.startSec);
        const s1 = map.toSource(c.endSec);
        if (s1 > s0)
          return { startSec: c.startSec, endSec: c.endSec, src: { startSec: s0, endSec: s1 } };
      }
      return { startSec: c.startSec, endSec: c.endSec };
    });
  return [...kept, ...added];
}

function applySplitsChanges(
  existing: OverrideDoc["splits"],
  toAdd: FeedbackRevisionPlan["splitsToAdd"],
): OverrideDoc["splits"] {
  if (toAdd.length === 0) return existing;
  const next = [...existing];
  for (const item of toAdd) {
    const id = mintSplitId(item.src, next);
    next.push({
      src: item.src,
      id,
      ...(item.ownFraming !== undefined ? { ownFraming: item.ownFraming } : {}),
    });
  }
  return next;
}

function applyCleanupPatch(
  existing: OverrideDoc["cleanup"],
  patch: FeedbackRevisionPlan["cleanupPatch"],
): OverrideDoc["cleanup"] {
  if (patch === undefined) return existing;
  const reasons = { ...existing.reasons };
  for (const item of patch.reasons) {
    if (item.keep) reasons[item.reason] = false;
    else delete reasons[item.reason];
  }
  return {
    reasons,
    kept: [...existing.kept, ...patch.keepRanges.filter((r) => r.srcOut > r.srcIn)],
    dismissed: [...existing.dismissed, ...patch.dismissRanges.filter((r) => r.srcOut > r.srcIn)],
  };
}

function applySfxChanges(
  existing: OverrideDoc["sfx"],
  sfxAdded: FeedbackRevisionPlan["sfxAdded"],
  sfxEdits: FeedbackRevisionPlan["sfxEdits"],
  stamp: string,
): OverrideDoc["sfx"] {
  if (sfxAdded.length === 0 && sfxEdits.length === 0) return existing;
  const edits = { ...existing?.edits };
  for (const e of sfxEdits) {
    edits[e.placementKey] = {
      ...edits[e.placementKey],
      ...(e.muted !== undefined ? { muted: e.muted } : {}),
      ...(e.gain !== undefined ? { gain: e.gain } : {}),
      ...(e.soundId !== undefined ? { soundId: e.soundId } : {}),
      ...(e.word !== undefined ? { word: e.word } : {}),
    };
  }
  const added = [
    ...(existing?.added ?? []),
    ...sfxAdded.map((a, i) => ({
      id: `sfx_fb_${stamp}_${i}`,
      soundId: a.soundId,
      word: a.word,
      ...(a.gain !== undefined ? { gain: a.gain } : {}),
    })),
  ];
  return { edits, added };
}

function applyOverlayChanges(
  existing: OverrideDoc["overlays"],
  overlayAdded: FeedbackRevisionPlan["overlayAdded"],
  overlayEdits: FeedbackRevisionPlan["overlayEdits"],
  stamp: string,
): OverrideDoc["overlays"] {
  if (overlayAdded.length === 0 && overlayEdits.length === 0) return existing;
  const edits = { ...existing?.edits };
  for (const e of overlayEdits) {
    edits[e.placementId] = {
      ...edits[e.placementId],
      ...pickDefined(e, ["removed", "look", "durationSec", "rect"]),
    };
  }
  const added = [
    ...(existing?.added ?? []),
    ...overlayAdded.map((a, i) => ({
      id: `ov_fb_${stamp}_${i}`,
      entryId: a.entryId,
      word: a.word,
      source: "user" as const,
      ...pickDefined(a, ["look", "durationSec", "rect"]),
    })),
  ];
  return {
    edits,
    added,
    entries: existing?.entries ?? [],
    ...(existing?.skippedSuggestions !== undefined
      ? { skippedSuggestions: existing.skippedSuggestions }
      : {}),
  };
}

function mergeTakeLooks(
  existing: OverrideDoc["takeLooks"],
  toAdd: FeedbackRevisionPlan["takeLooksToAdd"],
): OverrideDoc["takeLooks"] {
  if (toAdd.length === 0) return existing;
  const mapped = toAdd
    .filter((t) => t.srcOut > t.srcIn)
    .map((t) => ({
      srcIn: t.srcIn,
      srcOut: t.srcOut,
      look: {
        ...(t.layout !== undefined ? { layout: t.layout } : {}),
        ...(t.video !== undefined ? { video: t.video } : {}),
        ...(t.pip !== undefined ? { pip: t.pip } : {}),
        ...(t.captionY !== undefined ? { captionY: t.captionY } : {}),
        ...(t.captionScale !== undefined ? { captionScale: t.captionScale } : {}),
      },
    }));
  return [...(existing ?? []), ...mapped];
}

function mergeCaptionEdits(
  existing: OverrideDoc["captions"],
  edits: FeedbackRevisionPlan["captionEditsToAdd"],
): OverrideDoc["captions"] {
  if (edits.length === 0) return existing;
  const next = { ...existing };
  for (const edit of edits) next[edit.key] = { text: edit.text, was: edit.was };
  return next;
}

function mergeCaptionHides(
  existing: OverrideDoc["captionWordsHidden"],
  hides: FeedbackRevisionPlan["captionWordsToHide"],
): OverrideDoc["captionWordsHidden"] {
  if (hides.length === 0) return existing;
  const next = { ...existing };
  for (const hide of hides) next[hide.key] = { was: hide.was };
  return next;
}

function mergeCaptionLineTiming(
  existing: OverrideDoc["captionLineTiming"],
  patches: FeedbackRevisionPlan["captionLineTimingPatches"],
): OverrideDoc["captionLineTiming"] {
  if (patches.length === 0) return existing;
  const next = { ...existing };
  for (const p of patches) {
    if (Math.abs(p.lead) < 0.001 && Math.abs(p.tail) < 0.001) {
      delete next[p.lineKey];
    } else {
      next[p.lineKey] = { lead: p.lead, tail: p.tail };
    }
  }
  return next;
}

function mergeHiddenIds(
  existing: readonly string[] | undefined,
  toAdd: readonly string[],
): string[] | undefined {
  if (toAdd.length === 0) return existing ? [...existing] : undefined;
  return [...new Set([...(existing ?? []), ...toAdd])];
}

function setIfDefined(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) target[key] = value;
}

function applyVisibilityFlags(
  candidate: Record<string, unknown>,
  plan: FeedbackRevisionPlan,
): void {
  if (plan.captionsHidden === true) candidate.captionsHidden = true;
  else if (plan.captionsHidden === false) delete candidate.captionsHidden;
  if (plan.graphicsHidden === true) candidate.graphicsHidden = true;
  else if (plan.graphicsHidden === false) delete candidate.graphicsHidden;
  if (plan.frameStylePatch?.reset) delete candidate.frameStyle;
}

let feedbackStampSeq = 0;

function nextFeedbackStamp(): string {
  feedbackStampSeq += 1;
  return `${Date.now().toString(36)}_${feedbackStampSeq.toString(36)}`;
}

export function applyFeedbackRevisionPlan(
  doc: OverrideDoc,
  plan: FeedbackRevisionPlan,
  spans?: readonly { srcIn: number; srcOut: number; outIn: number; outOut: number }[],
): OverrideDoc {
  const stamp = nextFeedbackStamp();
  const candidate: Record<string, unknown> = {
    ...doc,
    scenes: mergeScenePatches(doc.scenes, plan.scenePatches),
    captions: mergeCaptionEdits(doc.captions, plan.captionEditsToAdd),
    captionWordsHidden: mergeCaptionHides(doc.captionWordsHidden, plan.captionWordsToHide),
    captionRangeEdits: [...doc.captionRangeEdits, ...plan.captionRangeEditsToAdd],
    captionLineTiming: mergeCaptionLineTiming(doc.captionLineTiming, plan.captionLineTimingPatches),
    cuts: applyCutsChanges(doc.cuts, plan.cutsToAdd, plan.cutsToRemoveIndices, spans),
    splits: applySplitsChanges(doc.splits, plan.splitsToAdd),
    cleanup: applyCleanupPatch(doc.cleanup, plan.cleanupPatch),
  };
  setIfDefined(candidate, "captionTheme", plan.captionTheme);
  setIfDefined(candidate, "colorGrade", resolveColorGradePatch(doc.colorGrade, plan.colorGrade));
  setIfDefined(
    candidate,
    "frameStyle",
    resolveFrameStylePatch(doc.frameStyle, plan.frameStylePatch),
  );
  if (plan.themePatch !== undefined) candidate.theme = { ...doc.theme, ...plan.themePatch };
  setIfDefined(
    candidate,
    "zoomRegions",
    applyZoomChanges(doc.zoomRegions, plan.zoomRegionsToAdd, plan.zoomRegionIdsToRemove, stamp),
  );
  if (plan.redactionsToAdd.length > 0)
    candidate.redactions = appendRedactions(doc.redactions, plan.redactionsToAdd, stamp);
  setIfDefined(
    candidate,
    "hiddenRedactions",
    mergeHiddenIds(doc.hiddenRedactions, plan.hiddenRedactionsToAdd),
  );
  setIfDefined(
    candidate,
    "screenFocus",
    appendScreenFocus(doc.screenFocus, plan.screenFocusToAdd, stamp),
  );
  setIfDefined(
    candidate,
    "hiddenScreenFocus",
    mergeHiddenIds(doc.hiddenScreenFocus, plan.hiddenScreenFocusToAdd),
  );
  setIfDefined(candidate, "addedScenes", appendAddedScenes(doc, plan.addedScenesToAdd));
  setIfDefined(candidate, "takeLooks", mergeTakeLooks(doc.takeLooks, plan.takeLooksToAdd));
  setIfDefined(candidate, "sfx", applySfxChanges(doc.sfx, plan.sfxAdded, plan.sfxEdits, stamp));
  setIfDefined(
    candidate,
    "overlays",
    applyOverlayChanges(doc.overlays, plan.overlayAdded, plan.overlayEdits, stamp),
  );
  applyVisibilityFlags(candidate, plan);
  return OverrideDocSchema.parse(candidate);
}
