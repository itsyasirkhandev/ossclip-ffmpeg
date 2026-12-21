import type React from "react";
import { captionKeyFor, type CaptionLine } from "@clipyk/core/browser";
import { peaksForWindow } from "./waveform";
import {
  clampCaptionSpan,
  menuPlacement,
  TIMING_CANVAS_H,
  TIMING_CANVAS_W,
  timingAudioWindow,
  timingLineAt,
  wordIndexOfNode,
  type TimingLine,
} from "./transcriptPanelUtils";
import {
  currentMatchStyle,
  currentStyle,
  editedStyle,
  hiddenStyle,
  IDENTITY_SEC,
  word,
  matchStyle,
  overlappingWordStyle,
  selectedStyle,
  timedWordStyle,
} from "./transcriptPanelStyles";

function measureSelectionBounds(
  loSpan: HTMLElement | null,
  hiSpan: HTMLElement,
): { left: number; width: number } {
  const sameLine = loSpan !== null && loSpan.offsetTop === hiSpan.offsetTop;
  const left = sameLine ? Math.min(loSpan.offsetLeft, hiSpan.offsetLeft) : hiSpan.offsetLeft;
  const right = sameLine
    ? Math.max(loSpan.offsetLeft + loSpan.offsetWidth, hiSpan.offsetLeft + hiSpan.offsetWidth)
    : hiSpan.offsetLeft + hiSpan.offsetWidth;
  return { left, width: right - left };
}

function readMenuDimensions(menuEl: HTMLDivElement | null): { menuW: number; menuH: number } {
  return menuEl
    ? { menuW: menuEl.offsetWidth, menuH: menuEl.offsetHeight }
    : { menuW: 0, menuH: 0 };
}

function computeTranscriptMenuPos(
  bodyEl: HTMLDivElement | null,
  menuEl: HTMLDivElement | null,
  selLo: number | null,
  selHi: number | null,
): { top: number; left: number } | null {
  if (selLo === null || selHi === null || !bodyEl) return null;
  const loSpan = bodyEl.querySelector<HTMLElement>(`[data-testid="transcript-word-${selLo}"]`);
  const hiSpan = bodyEl.querySelector<HTMLElement>(`[data-testid="transcript-word-${selHi}"]`);
  if (!hiSpan) return null;
  const { left, width } = measureSelectionBounds(loSpan, hiSpan);
  return menuPlacement({
    anchorTop: hiSpan.offsetTop,
    anchorHeight: hiSpan.offsetHeight,
    anchorLeft: left,
    anchorWidth: width,
    ...readMenuDimensions(menuEl),
    scrollTop: bodyEl.scrollTop,
    clientWidth: bodyEl.clientWidth,
    clientHeight: bodyEl.clientHeight,
  });
}

export function syncTranscriptMenuPos(
  bodyEl: HTMLDivElement | null,
  menuEl: HTMLDivElement | null,
  selLo: number | null,
  selHi: number | null,
  setMenuPos: React.Dispatch<React.SetStateAction<{ top: number; left: number } | null>>,
): void {
  const next = computeTranscriptMenuPos(bodyEl, menuEl, selLo, selHi);
  if (next !== null) {
    setMenuPos((prev) =>
      prev !== null && prev.top === next.top && prev.left === next.left ? prev : next,
    );
  }
}

function drawTimingWaveformPeaks(
  ctx: CanvasRenderingContext2D,
  timingWin: { start: number; end: number },
  audio: { channel: Float32Array; sampleRate: number } | null,
): void {
  const bucketCount = Math.floor(TIMING_CANVAS_W / 2);
  const buckets =
    audio === null
      ? new Float32Array(bucketCount)
      : peaksForWindow(audio.channel, audio.sampleRate, timingWin.start, timingWin.end, bucketCount)
          .buckets;
  const mid = TIMING_CANVAS_H / 2;
  ctx.fillStyle = "#3E3E4C";
  for (let i = 0; i < buckets.length; i++) {
    const h = Math.max(1, buckets[i]! * (TIMING_CANVAS_H - 6));
    ctx.fillRect(i * 2, mid - h / 2, 1, h);
  }
}

function drawTimingNeighbors(
  ctx: CanvasRenderingContext2D,
  toX: (srcSec: number) => number,
  dragged: ReadonlySet<string>,
  effectiveWindows: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>,
  overlappingKeys: ReadonlySet<string>,
): void {
  for (const row of effectiveWindows) {
    if (dragged.has(row.key)) continue;
    const x = toX(row.srcStart);
    const w = Math.max(1, toX(row.srcEnd) - x);
    ctx.fillStyle = overlappingKeys.has(row.key)
      ? "rgba(240, 165, 60, 0.28)"
      : "rgba(255, 255, 255, 0.05)";
    ctx.fillRect(x, 0, w, TIMING_CANVAS_H);
  }
}

function drawTimingActiveSpan(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  conflicted: boolean,
): void {
  ctx.fillStyle = conflicted ? "rgba(240, 165, 60, 0.28)" : "rgba(255, 225, 77, 0.22)";
  ctx.fillRect(x0, 0, Math.max(1, x1 - x0), TIMING_CANVAS_H);
  ctx.fillStyle = conflicted ? "#F0A53C" : "#FFE14D";
  ctx.fillRect(x0 - 1, 0, 2, TIMING_CANVAS_H);
  ctx.fillRect(x1 - 1, 0, 2, TIMING_CANVAS_H);
}

export function drawTimingCanvas(
  canvas: HTMLCanvasElement | null,
  timing: { newSpan: { start: number; end: number } } | null,
  timingWin: { start: number; end: number } | null,
  timingCaptions: ReadonlyArray<{ key: string }> | null,
  effectiveWindows: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>,
  overlappingKeys: ReadonlySet<string>,
  audio: { channel: Float32Array; sampleRate: number } | null,
): void {
  const ctx = canvas?.getContext?.("2d") ?? null;
  if (!timing || !timingWin || !ctx) return;
  const toX = (srcSec: number): number =>
    ((srcSec - timingWin.start) / (timingWin.end - timingWin.start)) * TIMING_CANVAS_W;
  ctx.fillStyle = "#0F0F14";
  ctx.fillRect(0, 0, TIMING_CANVAS_W, TIMING_CANVAS_H);
  drawTimingWaveformPeaks(ctx, timingWin, audio);
  const captions = timingCaptions ?? [];
  drawTimingNeighbors(
    ctx,
    toX,
    new Set(captions.map((l) => l.key)),
    effectiveWindows,
    overlappingKeys,
  );
  const conflicted = captions.some((l) => overlappingKeys.has(l.key));
  drawTimingActiveSpan(ctx, toX(timing.newSpan.start), toX(timing.newSpan.end), conflicted);
}

function wordBaseTitle(
  w: { live: string; base: string; synthetic: boolean },
  hidden: boolean,
  rangeEntry: { was: string } | undefined,
): string {
  if (hidden) return "hidden from captions (select and Restore)";
  if (rangeEntry !== undefined) {
    return `part of a rewritten range (was “${rangeEntry.was}”), select it and use Edit`;
  }
  if (w.synthetic) return `rewritten (was “${w.base}”), select and Edit to change`;
  if (w.live !== w.base) return `edited (was “${w.base}”), double-click to retype`;
  return "click to jump · double-click to retype";
}

function wordStateStyle(args: {
  edited: boolean;
  hidden: boolean;
  timed: boolean;
  overlapping: boolean;
  isCurrent: boolean;
  isSelected: boolean;
  isMatch: boolean;
  isCurrentMatch: boolean;
}): React.CSSProperties {
  const layers: Array<[boolean, React.CSSProperties]> = [
    [args.timed, timedWordStyle],
    [args.hidden, hiddenStyle],
    [args.edited, editedStyle],
    [args.overlapping, overlappingWordStyle],
    [args.isCurrent, currentStyle],
    [args.isSelected, selectedStyle],
    [args.isMatch, matchStyle],
    [args.isCurrentMatch, currentMatchStyle],
  ];
  const out: React.CSSProperties = { ...word };
  for (const [on, style] of layers) {
    if (on) Object.assign(out, style);
  }
  return out;
}

export function computeWordPresentation(args: {
  w: { live: string; base: string; synthetic: boolean };
  hidden: boolean;
  rangeEntry: { was: string } | undefined;
  timedEntry: string | undefined;
  overlapping: boolean;
  isCurrent: boolean;
  isSelected: boolean;
  isMatch: boolean;
  isCurrentMatch: boolean;
}): { title: string; style: React.CSSProperties } {
  const { w, hidden, rangeEntry, timedEntry, overlapping } = args;
  const baseTitle = wordBaseTitle(w, hidden, rangeEntry);
  const timedSuffix = timedEntry === undefined ? "" : ` · ${timedEntry}`;
  const overlapSuffix = overlapping ? " · overlaps another caption" : "";
  return {
    title: `${baseTitle}${timedSuffix}${overlapSuffix}`,
    style: wordStateStyle({
      edited: w.live !== w.base || w.synthetic,
      hidden,
      timed: timedEntry !== undefined,
      overlapping,
      isCurrent: args.isCurrent,
      isSelected: args.isSelected,
      isMatch: args.isMatch,
      isCurrentMatch: args.isCurrentMatch,
    }),
  };
}

export function formatTimingSpanLabel(
  start: number,
  end: number,
  count: number,
  overlaps: boolean,
): string {
  const plural = count === 1 ? "" : "s";
  return `${start.toFixed(2)}s – ${end.toFixed(2)}s · ${count} caption${plural}${overlaps ? " · overlaps" : ""}`;
}

export function timingOverlayTitles(single: boolean) {
  return single
    ? {
        band: "Drag to move this caption onto the audio it belongs to, its duration intact",
        lead: "Drag to move when this caption comes in",
        tail: "Drag to move when this caption goes out",
      }
    : {
        band: "Drag to move these captions onto the audio they belong to, every duration intact",
        lead: "Drag to move when the first caption comes in",
        tail: "Drag to move when the last caption goes out",
      };
}

export function clearNativeSelectionInRoot(root: HTMLElement): void {
  const native = window.getSelection();
  if (native?.anchorNode && root.contains(native.anchorNode)) {
    native.removeAllRanges();
  }
}

function isNodeInsideInput(node: Node): boolean {
  const el = node.nodeType === 3 ? node.parentElement : (node as Element);
  return Boolean(el?.closest?.("input, textarea"));
}

function getNonCollapsedSelection(): Selection | null {
  const selection = document.getSelection?.() ?? null;
  return selection && !selection.isCollapsed ? selection : null;
}

function areNodesSelectableInBody(
  bodyEl: HTMLDivElement,
  anchorNode: Node | null,
  focusNode: Node | null,
): boolean {
  if (!anchorNode || !focusNode) return false;
  if (isNodeInsideInput(focusNode)) return false;
  return bodyEl.contains(anchorNode) && bodyEl.contains(focusNode);
}

function readBodySelectionNodes(
  bodyEl: HTMLDivElement | null,
): { selection: Selection; anchorNode: Node; focusNode: Node } | null {
  if (!bodyEl) return null;
  const selection = getNonCollapsedSelection();
  if (!selection) return null;
  const { anchorNode, focusNode } = selection;
  if (!areNodesSelectableInBody(bodyEl, anchorNode, focusNode)) return null;
  return { selection, anchorNode: anchorNode!, focusNode: focusNode! };
}

export function resolveMouseSelectionRange(
  bodyEl: HTMLDivElement | null,
  detail: number,
): { anchor: number; focus: number; selection: Selection } | null {
  const nodes = readBodySelectionNodes(bodyEl);
  if (nodes === null) return null;
  const from = wordIndexOfNode(nodes.anchorNode);
  const to = wordIndexOfNode(nodes.focusNode);
  if (from === null || to === null) return null;
  if (detail >= 2 && from === to) return null;
  return { anchor: Math.min(from, to), focus: Math.max(from, to), selection: nodes.selection };
}

export function isSingleUncoveredWordRewrite(
  open: { covered: boolean; fromSrcStart: number; toSrcStart: number },
  text: string,
): boolean {
  const tokens = text.split(/\s+/).filter(Boolean);
  return !open.covered && open.fromSrcStart === open.toSrcStart && tokens.length === 1;
}

export function collectTimingLines(
  track: readonly CaptionLine[],
  from: number,
  to: number,
): TimingLine[] | null {
  const lines: TimingLine[] = [];
  for (let i = from; i <= to; i++) {
    const line = timingLineAt(track, i);
    if (line === null) return null;
    lines.push(line);
  }
  return lines;
}

export function initialTimingSpan(
  span: { start: number; end: number },
  first: TimingLine,
  last: TimingLine,
  audioDuration: number,
  stored: Record<string, { srcStart: number; srcEnd: number }>,
): { start: number; end: number } {
  const win = timingAudioWindow(span, audioDuration);
  return clampCaptionSpan(
    {
      start: stored[first.key]?.srcStart ?? span.start,
      end: stored[last.key]?.srcEnd ?? span.end,
    },
    win.start,
    win.end,
  );
}

function buildProposedWindowMap(
  windowEntries: ReadonlyArray<{
    srcStart: number;
    window: { srcStart: number; srcEnd: number } | null;
  }> | null,
): Map<string, { srcStart: number; srcEnd: number }> {
  const proposed = new Map<string, { srcStart: number; srcEnd: number }>();
  if (windowEntries === null) return proposed;
  for (const e of windowEntries) {
    if (e.window !== null) proposed.set(captionKeyFor(e.srcStart), e.window);
  }
  return proposed;
}

export function computeEffectiveCaptionWindows(
  timingLines: readonly CaptionLine[],
  storedWindows: Record<string, { srcStart: number; srcEnd: number }>,
  windowEntries: ReadonlyArray<{
    srcStart: number;
    window: { srcStart: number; srcEnd: number } | null;
  }> | null,
): Array<{ key: string; srcStart: number; srcEnd: number }> {
  const proposed = buildProposedWindowMap(windowEntries);
  const rows: Array<{ key: string; srcStart: number; srcEnd: number }> = [];
  for (let i = 0; i < timingLines.length; i++) {
    const line = timingLineAt(timingLines, i);
    if (line === null) continue;
    const win = proposed.get(line.key) ?? storedWindows[line.key];
    rows.push({
      key: line.key,
      srcStart: win?.srcStart ?? line.srcStart,
      srcEnd: win?.srcEnd ?? line.srcEnd,
    });
  }
  return rows;
}

export function handleWordSpanKeyDown(e: React.KeyboardEvent<HTMLSpanElement>): void {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    e.currentTarget.click();
  }
}

export function buildWordContextMenuProps(
  onWordContextMenu: ((e: React.MouseEvent, sec: number) => void) | undefined,
  toPlayerSec: ((sec: number) => number) | undefined,
  wordStart: number,
): { onContextMenu?: (e: React.MouseEvent) => void } {
  if (!onWordContextMenu) return {};
  return {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const mapSec = toPlayerSec ?? IDENTITY_SEC;
      onWordContextMenu(e, mapSec(wordStart));
    },
  };
}
