import type React from "react";
import { SPLIT_MIN_PIECE_SEC, type TimeMap } from "@clipyk/core/browser";
import { pieceSelection, walkPiece } from "./takeLookTarget";
import { deletePlanFor } from "./deleteScene";
import type { CaptionEditState, OverlayProps, Selection } from "./overlayTypes";

export interface KeyDownCtx {
  select: (next: Selection | null) => void;
  edits: OverlayProps["edits"];
  captionEdit: CaptionEditState | null;
  onSave: OverlayProps["onSave"];
  playerRef: OverlayProps["playerRef"];
  stageRef: OverlayProps["stageRef"];
  onTransport: OverlayProps["onTransport"];
  cue: OverlayProps["cue"];
  cues: OverlayProps["cues"];
  settings: OverlayProps["settings"];
  onToggleHelp: OverlayProps["onToggleHelp"];
  onRequestDelete: OverlayProps["onRequestDelete"];
  fromLive: (sec: number) => number;
  hasOldClockPreimage: (liveSec: number) => boolean;
  toSourceSec: ((liveSec: number) => number) | null;
  onClockRefused: (message: string) => void;
  autoRedactionIds: OverlayProps["autoRedactionIds"];
  onSelectRedaction: OverlayProps["onSelectRedaction"];
  selectionRef: React.MutableRefObject<Selection | null>;
  redactionSelectionRef: React.MutableRefObject<string | null>;
  lookMode: boolean;
  cueClock: TimeMap | null;
}

function isTypingContext(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

function isTextEntry(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement) return true;
  if (active instanceof HTMLElement && active.isContentEditable) return true;
  return (
    active instanceof HTMLInputElement &&
    !["range", "checkbox", "radio", "button"].includes(active.type)
  );
}

function yieldFocus(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && !isTextEntry()) active.blur();
}

function isProseFocused(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

function commitSplitAt(ctx: KeyDownCtx, t: number): void {
  const target = ctx.cues.find(
    (c) => t >= c.startSec + SPLIT_MIN_PIECE_SEC && t <= c.endSec - SPLIT_MIN_PIECE_SEC,
  );
  if (!target) return;
  const src = ctx.toSourceSec === null ? undefined : Math.round(ctx.toSourceSec(t) * 1000) / 1000;
  const at = ctx.hasOldClockPreimage(t) ? Math.round(ctx.fromLive(t) * 1000) / 1000 : undefined;
  if (at === undefined && src === undefined) {
    ctx.onClockRefused(
      "Can't split here: this moment isn't anchorable yet. Render once and try again.",
    );
    return;
  }
  ctx.edits.addSplit({ at, src, targetId: target.id });
}

function handleSplitKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isProseFocused()) return;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  e.preventDefault();
  const player = ctx.playerRef.current;
  if (!player) return;
  commitSplitAt(ctx, player.getCurrentFrame() / ctx.settings.fps);
}

function handleModArrowKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  e.preventDefault();
  const player = ctx.playerRef.current;
  if (!player) return;
  const t = player.getCurrentFrame() / ctx.settings.fps;
  const idx = ctx.cues.findIndex((c) => t >= c.startSec && t < c.endSec);
  const target = ctx.cues[(idx === -1 ? 0 : idx) + (e.key === "ArrowRight" ? 1 : -1)];
  if (!target) return;
  player.seekTo(Math.round(target.startSec * ctx.settings.fps));
  ctx.select(
    ctx.lookMode ? pieceSelection(target, ctx.cueClock) : { sceneId: target.id, elementId: null },
  );
}

function handleModifierShortcut(ctx: KeyDownCtx, e: KeyboardEvent): boolean {
  const lower = e.key.toLowerCase();
  if (lower === "z") {
    e.preventDefault();
    if (e.shiftKey) ctx.edits.redo();
    else ctx.edits.undo();
    return true;
  }
  if (lower === "y") {
    e.preventDefault();
    ctx.edits.redo();
    return true;
  }
  if (lower === "s") {
    e.preventDefault();
    ctx.onSave();
    return true;
  }
  if (lower === "b") {
    handleSplitKey(ctx, e);
    return true;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    handleModArrowKey(ctx, e);
    return true;
  }
  return false;
}

function handleSpaceKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.tagName === "BUTTON" &&
    ctx.stageRef.current?.contains(active)
  ) {
    return;
  }
  yieldFocus();
  e.preventDefault();
  ctx.playerRef.current?.toggle();
}

function resolveLookModeAltTarget(
  ctx: KeyDownCtx,
  sel: Selection | null,
  step: 1 | -1,
): Selection | null {
  if (sel) return walkPiece(ctx.cues, sel, step, ctx.cueClock);
  const start = ctx.cues[step === 1 ? 0 : ctx.cues.length - 1];
  return start ? pieceSelection(start, ctx.cueClock) : null;
}

function resolveLegacyAltTarget(
  cues: KeyDownCtx["cues"],
  sel: Selection | null,
  step: 1 | -1,
): Selection | null {
  if (!sel) {
    const edge = cues[step === 1 ? 0 : cues.length - 1];
    return edge ? { sceneId: edge.id, elementId: null } : null;
  }
  const idx = cues.findIndex((c) => c.id === sel.sceneId);
  const next = idx === -1 ? undefined : cues[idx + step];
  return next ? { sceneId: next.id, elementId: null } : null;
}

function handleAltArrowKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  const sel = ctx.selectionRef.current;
  const step: 1 | -1 = e.key === "ArrowRight" ? 1 : -1;
  const target = ctx.lookMode
    ? resolveLookModeAltTarget(ctx, sel, step)
    : resolveLegacyAltTarget(ctx.cues, sel, step);
  if (!target) return;
  e.preventDefault();
  ctx.select(target);
}

function tryDeleteSelectedRedaction(ctx: KeyDownCtx, e: KeyboardEvent): boolean {
  const activeRedId = ctx.redactionSelectionRef.current;
  if (!activeRedId || !ctx.onSelectRedaction) return false;
  e.preventDefault();
  ctx.edits.removeRedaction(activeRedId, ctx.autoRedactionIds?.has(activeRedId));
  ctx.onSelectRedaction(null);
  return true;
}

function handleDeleteKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTypingContext() || tryDeleteSelectedRedaction(ctx, e)) return;
  const sel = ctx.selectionRef.current;
  if (!sel || sel.elementId !== null || ctx.cue?.id !== sel.sceneId) return;
  const plan = deletePlanFor(ctx.cue, ctx.edits.doc);
  if (!plan) return;
  e.preventDefault();
  ctx.onRequestDelete(plan);
}

function handlePlainArrowKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (e.altKey) {
    handleAltArrowKey(ctx, e);
    return;
  }
  if (isTypingContext()) return;
  e.preventDefault();
  const player = ctx.playerRef.current;
  if (player)
    player.seekTo(Math.max(0, player.getCurrentFrame() + (e.key === "ArrowRight" ? 1 : -1)));
}

function handleTransportKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (isTextEntry()) return;
  yieldFocus();
  e.preventDefault();
  ctx.onTransport(e.key.toUpperCase() as "J" | "K" | "L");
}

function handleUtilityKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (!e.altKey && e.key === "?" && !isTypingContext()) {
    e.preventDefault();
    ctx.onToggleHelp();
    return;
  }
  if (e.key === "Delete" || e.key === "Backspace") handleDeleteKey(ctx, e);
}

function handlePlainKey(ctx: KeyDownCtx, e: KeyboardEvent): void {
  if (e.key === " ") {
    handleSpaceKey(ctx, e);
    return;
  }
  if (["j", "k", "l"].includes(e.key.toLowerCase())) {
    handleTransportKey(ctx, e);
    return;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    handlePlainArrowKey(ctx, e);
    return;
  }
  handleUtilityKey(ctx, e);
}

export function setupOverlayKeyDown(ctx: KeyDownCtx): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (ctx.captionEdit !== null) return;
    if (e.key === "Escape") {
      if (isTypingContext()) (document.activeElement as HTMLElement | null)?.blur();
      else ctx.select(null);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      handleModifierShortcut(ctx, e);
      return;
    }
    handlePlainKey(ctx, e);
  };
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}
