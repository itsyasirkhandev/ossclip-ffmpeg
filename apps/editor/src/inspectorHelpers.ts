import { lookAt, type SrcRange, type TakeLook, type TimeMap } from "@clipyk/core/browser";
import {
  LOOK_NEEDS_CLOCK,
  lookCoalesceKey,
  pieceAnchor,
  pieceRanges,
  type LookUnit,
} from "./takeLookTarget";
import React from "react";
import {
  clampRedactionRect,
  cutRangeToOldClock,
  splitRootId,
  type Background,
  type GradientDirection,
  type SceneCue,
} from "@clipyk/core/browser";
import { sfxAudioUrl, type SfxLibrarySound } from "./sfxLane";
import {
  ALWAYS_PREIMAGE,
  bareValue,
  IDENTITY_FROM_LIVE,
  NOOP_REFUSED,
  numberInput,
  type BackgroundKind,
  type InspectorProps,
} from "./inspectorTypes";

export const blurActive = (): void => {
  (document.activeElement as HTMLElement | null)?.blur?.();
};

/** Display precision (§48): three decimals is enough for any real edit —
 * never the 13 digits of float dust a drag can produce. */
export const roundShown = (v: number): string => String(Math.round(v * 1000) / 1000);

/** Millisecond precision for a value about to be STORED (`cuts[].src`) — the
 * ⌘B rule (Overlay.tsx): rounds belong to the values being written, not to
 * the clock the gesture happened to be on. Also what makes the reducer's
 * src-equality dedupe an exact comparison rather than a tolerance. */
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * Play one sound through the edit server's own preview route.
 *
 * The URL is built by `sfxAudioUrl` (the pure half, tested), and only the
 * PLAY is here — the `openCommand`/`openInBrowser` split. Failures are
 * swallowed on purpose: a browser that refuses to start audio without a
 * gesture, or a pack file deleted since the library loaded (a 404), must cost
 * the click, never the panel. This stays the AUDITION affordance — "what does
 * this sound like" with the player parked — alongside the timeline's synced
 * preview (`useSfxPreview`, 2026-08-29), which answers the different question
 * of how it lands in the cut.
 */
export const previewSound = (soundId: string): void => {
  try {
    void new Audio(sfxAudioUrl(soundId)).play()?.catch(() => {});
  } catch {
    // no audio element, or the environment refuses one — nothing to report
  }
};

/**
 * The library dropdown's options, with the CURRENT sound guaranteed present.
 *
 * A placement can name a sound the library no longer has (a user pack removed
 * between produce and this session — `resolveSfxCues`' "unknown sound" drop).
 * Without its own option the select would render blank and the first change
 * event would silently rewrite the placement to whatever sorted first, so the
 * missing id is offered explicitly and says what it is.
 */
export const soundOptions = (
  library: readonly SfxLibrarySound[],
  current: string | null,
): React.ReactNode[] => {
  const options: React.ReactNode[] = library.map((s) =>
    React.createElement("option", { key: s.id, value: s.id }, `${s.id}: ${s.whenToUse}`),
  );
  if (current !== null && !library.some((s) => s.id === current)) {
    options.unshift(
      React.createElement(
        "option",
        { key: current, value: current },
        `${current} (not in the library)`,
      ),
    );
  }
  return options;
};

/**
 * "Add a sound" — the palette every USER-added placement comes from.
 *
 * Anchored to the word under the playhead, never to the playhead's second:
 * the doc stores a word index (recut-immune by construction,
 * `OverrideDocSchema.sfx`), and the output instant is re-derived on every run.
 * No word under the playhead ⇒ the button refuses out loud rather than
 * guessing an index — the `onClockRefused` posture, said in place.
 */

export const COLOR_PRESETS = [
  "#7C3AED",
  "#3B82F6",
  "#10B981",
  "#EF4444",
  "#F97316",
  "#EC4899",
  "#8B5CF6",
  "#14B8A6",
  "#EAB308",
  "#6366F1",
  "#6B7280",
  "#000000",
  "#FFFFFF",
  "#F43F5E",
  "#22C55E",
  "#0EA5E9",
  "#D946EF",
] as const;

export const directionThumbnailCss = (dir: GradientDirection): string => {
  if (dir === "circle-out") {
    return "radial-gradient(circle closest-side at center, #6b7280, #f3f4f6)";
  }
  if (dir === "circle-in") {
    return "radial-gradient(circle closest-side at center, #f3f4f6, #6b7280)";
  }
  return `linear-gradient(${dir}, #6b7280, #f3f4f6)`;
};

export const gradientPreviewCss = (start: string, end: string, dir: GradientDirection): string => {
  if (dir === "circle-out") {
    return `radial-gradient(circle closest-side at center, ${start}, ${end})`;
  }
  if (dir === "circle-in") {
    return `radial-gradient(circle closest-side at center, ${end}, ${start})`;
  }
  return `linear-gradient(${dir.replace(/^to /, "")}, ${start}, ${end})`;
};

/**
 * "Background & frame" — doc-global, so it lives on this same no-selection
 * panel next to the Color grade. The ABSENT key is the feature being off (a
 * pre-feature overrides.json must render byte-identically), and every
 * control is seeded from `defaultFrameStyle()`, so the first interaction
 * writes the whole ScreenArc default set at once rather than a
 * half-document.
 *
 * Four categories: Background first and OPEN by default — it holds the tabs
 * that turn the feature on, so it must never sit behind a closed header —
 * then Padding / Shadow / Border, each collapsible, each with its own
 * reset, each rendered ONLY while the feature is on. There is no "Off" tab:
 * picking a type enables, the footer's Remove disables.
 */

export function backgroundTabFor(type: Background["type"]): BackgroundKind {
  if (type === "image" || type === "color" || type === "gradient") return type;
  return "wallpaper";
}

function computeRedactionTimePatch(
  r: NonNullable<InspectorProps["selectedRedaction"]>,
  outStart: number | null,
  outEnd: number | null,
  toSrc: (outSec: number) => number,
  kind: "start" | "end",
  outSec: number,
): { srcStart?: number; srcEnd?: number } {
  if (outStart !== null && outEnd !== null) {
    if (kind === "start") {
      const srcStart = toSrc(Math.max(0, Math.min(outEnd - 0.1, outSec)));
      const srcEnd = r.srcEnd > srcStart + 0.05 ? r.srcEnd : round3(srcStart + 0.1);
      return { srcStart, srcEnd };
    }
    const srcEnd = toSrc(Math.max(outStart + 0.1, outSec));
    const srcStart = r.srcStart < srcEnd - 0.05 ? r.srcStart : round3(Math.max(0, srcEnd - 0.1));
    return { srcStart, srcEnd };
  }
  return kind === "start"
    ? { srcStart: round3(Math.max(0, Math.min(r.srcEnd - 0.1, outSec))) }
    : { srcEnd: round3(Math.max(r.srcStart + 0.1, outSec)) };
}

function roundRedactionRect(rect: { x: number; y: number; w: number; h: number }) {
  const next = clampRedactionRect(rect);
  return {
    x: Math.round(next.x * 10000) / 10000,
    y: Math.round(next.y * 10000) / 10000,
    w: Math.round(next.w * 10000) / 10000,
    h: Math.round(next.h * 10000) / 10000,
  };
}

function isPlayheadOutside(
  ph: number | undefined,
  outStart: number | null,
  outEnd: number | null,
): boolean {
  if (ph === undefined || outStart === null || outEnd === null) return false;
  return ph < outStart || ph > outEnd;
}

function resolveRedactionWindow(
  r: NonNullable<InspectorProps["selectedRedaction"]>,
  resolvedRedactions: NonNullable<InspectorProps["resolvedRedactions"]>,
  playheadSec: InspectorProps["playheadSec"],
) {
  const spans = resolvedRedactions.filter((x) => x.id === r.id);
  const first = spans[0];
  const last = spans[spans.length - 1];
  const outStart = first ? first.outStart : null;
  const outEnd = last ? last.outEnd : null;
  const ph = playheadSec ? playheadSec() : undefined;
  return {
    outStart,
    outEnd,
    ph,
    outOfWindow: isPlayheadOutside(ph, outStart, outEnd),
    displayStart: outStart ?? r.srcStart,
    displayEnd: outEnd ?? r.srcEnd,
  };
}

export function prepareRedactionView(
  r: NonNullable<InspectorProps["selectedRedaction"]>,
  props: InspectorProps,
) {
  const {
    edits,
    resolvedRedactions = [],
    autoRedactionIds,
    manualRedactionIds,
    onSelectRedaction,
    onSeekSec,
    toSourceSec = null,
    playheadSec,
  } = props;
  const isAuto = Boolean(autoRedactionIds?.has(r.id));
  const isEditedAuto = isAuto && Boolean(manualRedactionIds?.has(r.id));
  const win = resolveRedactionWindow(r, resolvedRedactions, playheadSec);
  const toSrc = (outSec: number): number =>
    round3(Math.max(0, toSourceSec ? toSourceSec(outSec) : outSec));
  const commitTime = (kind: "start" | "end", outSec: number): void => {
    const patch = computeRedactionTimePatch(r, win.outStart, win.outEnd, toSrc, kind, outSec);
    edits.patchRedaction(r.id, patch, r, `redaction:${r.id}:time`);
  };
  const commitRect = (key: "x" | "y" | "w" | "h", v: number): void => {
    edits.patchRedaction(
      r.id,
      { rect: roundRedactionRect({ ...r.rect, [key]: v }) },
      r,
      `redaction:${r.id}:${key}`,
    );
  };
  return {
    r,
    edits,
    onSelectRedaction,
    onSeekSec,
    isAuto,
    isEditedAuto,
    ...win,
    commitTime,
    commitRect,
  };
}

function strikethroughLineValue(line: { struck?: boolean; mark?: string }): string {
  if (line.struck) return "struck";
  if (line.mark && line.mark !== "none") return line.mark;
  return "plain";
}

export function resolveStrikethroughLine(
  cue: NonNullable<InspectorProps["cue"]>,
  elementId: string,
): { lines: unknown[]; idx: number; value: string } | null {
  if (cue.component !== "StrikethroughReveal") return null;
  const m = /^line-(\d+)$/.exec(elementId);
  const lines = cue.props?.lines;
  if (!m || !Array.isArray(lines)) return null;
  const idx = Number(m[1]);
  const line = lines[idx] as { text: string; struck?: boolean; mark?: string } | undefined;
  if (!line) return null;
  return { lines, idx, value: strikethroughLineValue(line) };
}

export type ChecklistItemState = "check" | "cross" | "pending";

function isChecklistItemState(v: unknown): v is ChecklistItemState {
  return v === "check" || v === "cross" || v === "pending";
}

export function resolveChecklistItemState(
  cue: NonNullable<InspectorProps["cue"]>,
  elementId: string,
): { items: unknown[]; idx: number; value: ChecklistItemState } | null {
  if (cue.component !== "ValidationChecklist") return null;
  const m = /^item-(\d+)$/.exec(elementId);
  const items = cue.props?.items;
  if (!m || !Array.isArray(items)) return null;
  const idx = Number(m[1]);
  const item = items[idx];
  if (typeof item !== "object" || item === null) return null;
  const state = (item as Record<string, unknown>).state;
  return { items, idx, value: isChecklistItemState(state) ? state : "check" };
}

export function readVideoFramingValues(video: SceneCue["video"]) {
  return {
    scale: video?.scale ?? 1,
    dx: video?.dx ?? 0,
    dy: video?.dy ?? 0,
    autoZoom: video?.autoZoom !== false,
  };
}

export function commitSceneChunkCut(args: {
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  fromLive: (sec: number) => number;
  hasOldClockPreimage: (liveSec: number) => boolean;
  toSourceSec: ((liveSec: number) => number) | null;
  onClockRefused: (message: string) => void;
}): void {
  const { cue, edits, fromLive, hasOldClockPreimage, toSourceSec, onClockRefused } = args;
  const range = cutRangeToOldClock({ fromLive, hasOldClockPreimage }, cue.startSec, cue.endSec);
  if (toSourceSec !== null) {
    const src = {
      startSec: round3(toSourceSec(cue.startSec)),
      endSec: round3(toSourceSec(cue.endSec)),
    };
    const record =
      range.kind === "degenerate"
        ? { startSec: fromLive(cue.startSec), endSec: fromLive(cue.endSec) }
        : { startSec: range.startSec, endSec: range.endSec };
    edits.cutChunk(record.startSec, record.endSec, src);
    return;
  }
  if (range.kind === "degenerate") {
    onClockRefused(
      "Can't cut this window: it isn't in the last render yet. Render once (or re-remove the pause) to cut it.",
    );
    return;
  }
  if (range.kind === "shrunk") console.warn(`clipyk cut preview: ${range.report}`);
  edits.cutChunk(range.startSec, range.endSec);
}

export function findRestorableScenes(
  isPlain: boolean,
  deletedScenes: NonNullable<InspectorProps["deletedScenes"]>,
  cue: NonNullable<InspectorProps["cue"]>,
) {
  if (!isPlain) return [];
  return deletedScenes.filter((g) => {
    const mid = (g.startSec + g.endSec) / 2;
    return mid >= cue.startSec && mid < cue.endSec;
  });
}

export function collectHiddenElements(
  elements: SceneCue["elements"],
  sceneId: string,
  scenes: InspectorProps["edits"]["doc"]["scenes"],
): Array<{ id: string; owningSceneId: string }> {
  return Object.entries(elements ?? {})
    .filter(([, e]) => e.hidden === true)
    .map(([id]) => {
      const ownHidden = scenes[sceneId]?.elements[id]?.hidden === true;
      return { id, owningSceneId: ownHidden ? sceneId : splitRootId(sceneId) };
    });
}

export function resolveClockCallbacks(props: InspectorProps) {
  return {
    fromLive: props.fromLive ?? IDENTITY_FROM_LIVE,
    hasOldClockPreimage: props.hasOldClockPreimage ?? ALWAYS_PREIMAGE,
    onClockRefused: props.onClockRefused ?? NOOP_REFUSED,
  };
}

function formatProducerSuffix(
  producer: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["producer"] | null,
): string | null {
  if (!producer) return null;
  const models = producer.models.length > 0 ? ` (${producer.models.join(", ")})` : "";
  const cached = producer.cached ? " · reused from cache" : "";
  const at = producer.at ? ` · ${new Date(producer.at).toLocaleString()}` : "";
  return models + cached + at;
}

function formatUsageCostLine(
  totals: NonNullable<NonNullable<InspectorProps["runInfo"]>["usage"]>["totals"] | null,
): string | null {
  if (!totals || totals.equivalentUsd === null) return null;
  if (totals.allUnbilled) {
    return `~$${totals.equivalentUsd.toFixed(2)} of API-rate work, covered by the subscription`;
  }
  return totals.billedUsd !== null
    ? `~$${totals.billedUsd.toFixed(2)} charged at API rates`
    : `~$${totals.equivalentUsd.toFixed(2)} at API rates`;
}

export function formatRunInfoView(
  runInfo: InspectorProps["runInfo"],
  producer: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["producer"] | null,
  totals: NonNullable<NonNullable<InspectorProps["runInfo"]>["usage"]>["totals"] | null,
  clip: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["clip"] | null,
  mmss: (sec: number) => string,
) {
  const totalsLine = totals
    ? `${totals.calls} LLM call${totals.calls === 1 ? "" : "s"} · ${totals.inputTokens.toLocaleString()} in / ${totals.outputTokens.toLocaleString()} out tokens${totals.anyEstimated ? " (partly estimated)" : ""}`
    : null;
  const srcDur = runInfo?.production?.sourceDuration;
  const clipLine = clip
    ? `clip: ${mmss(clip.startSec)}–${mmss(clip.endSec)}${srcDur ? ` of ${mmss(srcDur)}` : ""} (--clip ${clip.targetSec})`
    : null;
  return {
    producerSuffix: formatProducerSuffix(producer),
    totalsLine,
    costLine: formatUsageCostLine(totals),
    clipLine,
  };
}

export const mmss = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

export function unpackRunInfo(runInfo: InspectorProps["runInfo"]) {
  return {
    totals: runInfo?.usage?.totals ?? null,
    producer: runInfo?.production?.producer ?? null,
    clip: runInfo?.production?.clip ?? null,
  };
}

export function computeScrubStep(dragStep?: number, min?: number, max?: number): number {
  if (dragStep !== undefined) return dragStep;
  return min !== undefined && max !== undefined ? (max - min) / 240 : 0.5;
}

export function numberFieldInputStyle(
  bare: boolean | undefined,
  editing: boolean,
  scrubbing: boolean,
): React.CSSProperties {
  return {
    ...(bare ? bareValue : numberInput),
    ...(editing ? {} : { cursor: "ew-resize", touchAction: "none" }),
    ...(scrubbing ? { color: "#FFE14D", ...(bare ? {} : { borderColor: "#FFE14D" }) } : {}),
  };
}

export function parseNumberFieldInput(raw: string, lo: number, hi: number): number | null {
  const text = raw.trim();
  if (text === "") return null;
  const parsed = Number(text.replace(",", "."));
  if (!Number.isFinite(parsed)) return null;
  return Math.min(hi, Math.max(lo, parsed));
}

export interface SceneLookWriters {
  writeLayout: (layout: SceneCue["layout"]) => void;
  writeVideo: (
    patch: { scale?: number; dx?: number; dy?: number; autoZoom?: boolean; volume?: number },
    unit: LookUnit,
    legacyKey?: string,
  ) => void;
  clearVideo: () => void;
  previewVideo: (patch: { scale?: number; dx?: number; dy?: number }) => void;
  writePip: (
    patch: { cornerRadius?: number; x?: number; y?: number },
    unit: LookUnit,
    legacyKey: string,
  ) => void;
  clearPip: () => void;
  writeCaptionY: (y: number) => void;
  writeCaptionScale: (scale: number) => void;
  clearCaptionStyle: () => void;
  captionOverrideDoc: TakeLook | undefined;
  applyCaptionsToAll: (effY: number, effScale: number) => void;
}

export function createSceneLookWriters(args: {
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  cueClock: TimeMap | null;
  allSceneIds: string[];
  sceneCues: readonly SceneCue[];
  allTakeRanges: SrcRange[][];
  onVideoPreview: InspectorProps["onVideoPreview"];
  onClockRefused: (message: string) => void;
}): SceneLookWriters {
  const {
    selection,
    cue,
    edits,
    cueClock,
    allSceneIds,
    sceneCues,
    allTakeRanges,
    onVideoPreview,
    onClockRefused,
  } = args;
  const lookPiece = cue.kind === "plain" && edits.doc.takeLooks !== undefined;
  const lookRanges = lookPiece ? pieceRanges(cue, cueClock) : [];
  const pieceExtent = lookPiece ? pieceAnchor(cue, cueClock) : null;

  const lookReady = (): boolean => {
    if (lookRanges.length > 0) return true;
    onClockRefused(LOOK_NEEDS_CLOCK);
    return false;
  };
  const lookPatch = (patch: TakeLook, unit: LookUnit, coalesce: boolean): void => {
    if (!lookReady()) return;
    edits.patchTakeLook(
      lookRanges,
      patch,
      coalesce ? lookCoalesceKey(lookRanges, unit) : undefined,
    );
  };
  const lookClear = (fields: (keyof TakeLook)[]): void => {
    if (!lookReady()) return;
    edits.clearTakeLookFields(lookRanges, fields);
  };

  return {
    writeLayout: (layout) =>
      lookPiece
        ? lookPatch({ layout }, "layout", false)
        : edits.patchLayout(selection.sceneId, layout),
    writeVideo: (patch, unit, legacyKey) => {
      if (lookPiece) lookPatch({ video: patch }, unit, legacyKey !== undefined);
      else edits.patchVideo(selection.sceneId, patch, legacyKey);
    },
    clearVideo: () => {
      if (lookPiece) lookClear(["video"]);
      else edits.clearVideo(selection.sceneId);
    },
    previewVideo: (patch) =>
      onVideoPreview({
        sceneId: selection.sceneId,
        patch,
        ...(pieceExtent !== null ? { pieceExtent } : {}),
      }),
    writePip: (patch, unit, legacyKey) => {
      if (lookPiece) lookPatch({ pip: patch }, unit, true);
      else edits.patchPip(selection.sceneId, patch, legacyKey);
    },
    clearPip: () => {
      if (lookPiece) lookClear(["pip"]);
      else edits.clearPip(selection.sceneId);
    },
    writeCaptionY: (y) => {
      if (lookPiece) lookPatch({ captionY: y }, "captionY", true);
      else edits.patchCaptionY(selection.sceneId, y, `captionY:${selection.sceneId}`);
    },
    writeCaptionScale: (scale) => {
      if (lookPiece) lookPatch({ captionScale: scale }, "captionScale", true);
      else edits.patchCaptionScale(selection.sceneId, scale, `captionScale:${selection.sceneId}`);
    },
    clearCaptionStyle: () => {
      if (lookPiece) lookClear(["captionY", "captionScale"]);
      else edits.clearCaptionStyle(selection.sceneId);
    },
    captionOverrideDoc: lookPiece
      ? lookAt(edits.doc.takeLooks ?? [], lookRanges)
      : edits.doc.scenes[selection.sceneId],
    applyCaptionsToAll: (effY, effScale) => {
      if (edits.doc.takeLooks === undefined) {
        edits.patchCaptionStyleAll(allSceneIds, { y: effY, scale: effScale });
        return;
      }
      const plainIds = new Set(sceneCues.filter((c) => c.kind === "plain").map((c) => c.id));
      const graphicIds = allSceneIds.filter((id) => !plainIds.has(id));
      edits.patchCaptionStyleAll(graphicIds, { y: effY, scale: effScale }, allTakeRanges);
      if (cueClock === null && plainIds.size > 0) onClockRefused(LOOK_NEEDS_CLOCK);
    },
  };
}
