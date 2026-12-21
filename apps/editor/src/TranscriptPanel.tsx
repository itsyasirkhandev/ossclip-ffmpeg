import React, { useState } from "react";
import { ContextMenu } from "./ContextMenu";
import { createTranscriptEditActions, handleTranscriptBodyKeyDown } from "./transcriptPanelActions";
import { useTranscriptCore } from "./transcriptPanelCore";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import { body, IDENTITY_SEC, panel } from "./transcriptPanelStyles";
import { useTranscriptTiming } from "./transcriptPanelTiming";
import { TranscriptHeader, TranscriptWordItem } from "./TranscriptPanelHeader";
import { TranscriptRangePopover, TranscriptSelectionMenu } from "./TranscriptPanelMenus";
import { TranscriptTimingSection } from "./TranscriptPanelTimingSection";

export type { TranscriptPanelProps };

interface ListboxKeyCtx {
  words: ReturnType<typeof useTranscriptCore>["words"];
  panelDir: "ltr" | "rtl";
  activeWordIndex: number | null;
  sel: ReturnType<typeof useTranscriptCore>["sel"];
  currentIndex: number | null;
  bodyRef: ReturnType<typeof useTranscriptCore>["bodyRef"];
  toPlayerSec?: (sec: number) => number;
  playerRef: TranscriptPanelProps["playerRef"];
  fps: number;
  setActiveWordIndex: (idx: number | null) => void;
  setSel: ReturnType<typeof useTranscriptCore>["setSel"];
  openRangeEdit: () => void;
  openRetype: (w: ReturnType<typeof useTranscriptCore>["words"][number]) => void;
}

function scrollWordIntoView(bodyEl: HTMLDivElement | null, index: number): void {
  const el = bodyEl?.querySelector<HTMLElement>(`[data-testid="transcript-word-${index}"]`);
  el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

function resolveBaseWordIndex(ctx: ListboxKeyCtx): number {
  if (ctx.activeWordIndex !== null) return ctx.activeWordIndex;
  if (ctx.sel !== null) return ctx.sel.focus;
  return ctx.currentIndex ?? 0;
}

function handleListboxArrow(e: React.KeyboardEvent, ctx: ListboxKeyCtx): void {
  e.preventDefault();
  e.stopPropagation();
  const dir = ctx.panelDir === "rtl" ? -1 : 1;
  const delta = e.key === "ArrowRight" ? dir : -dir;
  const base = resolveBaseWordIndex(ctx);
  const next = Math.max(0, Math.min(ctx.words.length - 1, base + delta));
  ctx.setActiveWordIndex(next);
  if (e.shiftKey) {
    ctx.setSel({ anchor: ctx.sel ? ctx.sel.anchor : base, focus: next });
  }
  scrollWordIntoView(ctx.bodyRef.current, next);
}

function handleListboxSpace(e: React.KeyboardEvent, ctx: ListboxKeyCtx): void {
  e.preventDefault();
  e.stopPropagation();
  const idx = ctx.activeWordIndex ?? ctx.sel?.focus ?? 0;
  const w = ctx.words[idx];
  if (!w) return;
  ctx.setActiveWordIndex(idx);
  if (e.shiftKey) {
    ctx.setSel((prev) =>
      prev === null ? { anchor: idx, focus: idx } : { anchor: prev.anchor, focus: idx },
    );
    return;
  }
  const toPlayerSec = ctx.toPlayerSec ?? IDENTITY_SEC;
  ctx.playerRef.current?.seekTo(Math.ceil(toPlayerSec(w.start) * ctx.fps));
  ctx.setSel({ anchor: idx, focus: idx });
}

function handleListboxEnter(e: React.KeyboardEvent, ctx: ListboxKeyCtx): void {
  e.preventDefault();
  e.stopPropagation();
  if (ctx.sel !== null && ctx.sel.anchor !== ctx.sel.focus) {
    ctx.openRangeEdit();
    return;
  }
  const idx = ctx.activeWordIndex ?? ctx.sel?.focus;
  if (idx !== null && idx !== undefined && ctx.words[idx]) {
    ctx.openRetype(ctx.words[idx]);
  }
}

function handleTranscriptListboxKeyDown(e: React.KeyboardEvent, ctx: ListboxKeyCtx): void {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    handleListboxArrow(e, ctx);
    return;
  }
  if (e.key === " ") {
    handleListboxSpace(e, ctx);
    return;
  }
  if (e.key === "Enter") {
    handleListboxEnter(e, ctx);
    return;
  }
}

export const TranscriptPanel: React.FC<TranscriptPanelProps> = (props) => {
  const { width } = props;
  const core = useTranscriptCore(props);
  const editActions = createTranscriptEditActions(props, core);
  const timingState = useTranscriptTiming(props, core);
  const {
    rootRef,
    bodyRef,
    panelDir,
    onBodyMouseUp,
    words,
    sel,
    setSel,
    editing,
    rangeEditing,
    setRangeEditing,
    timing,
    closeTiming,
    allSelectedHidden,
  } = core;
  const { requestDelete, restoreSelection } = editActions;

  const [wordMenu, setWordMenu] = useState<{ x: number; y: number; sec: number } | null>(null);
  const [activeWordIndex, setActiveWordIndex] = useState<number | null>(null);
  return (
    <div
      data-testid="transcript-panel"
      className="clipyk-transcript-pane"
      ref={rootRef}
      style={{ ...panel, "--transcript-w": `${width}px` } as React.CSSProperties}
    >
      {wordMenu !== null && props.onAddOverlayAt ? (
        <ContextMenu
          x={wordMenu.x}
          y={wordMenu.y}
          onClose={() => setWordMenu(null)}
          items={[
            { label: "Add logo/image here…", onPick: () => props.onAddOverlayAt?.(wordMenu.sec) },
          ]}
        />
      ) : null}
      <TranscriptHeader props={props} core={core} />
      <div
        style={body}
        role="region"
        aria-label="Transcript"
        data-testid="transcript-body"
        dir={panelDir}
        ref={bodyRef}
        // Drag-select maps to the word range on RELEASE, never per-move: the
        // browser owns the in-flight highlight (that is what makes the drag
        // feel native), and this handler converts its answer once, at the end
        // — see `onBodyMouseUp`. `mouseup`, not `pointerup`: the native
        // selection is only final by the time the mouse event fires.
        onMouseUp={onBodyMouseUp}
        // Panel-scoped keyboard handling, NEVER a window listener — but the
        // scoping alone is NOT what keeps Overlay's global Delete (delete-
        // scene) and Escape (deselect) from double-firing: the keydown still
        // BUBBLES from this div to Overlay's window listener, so one Delete
        // opened the word modal AND the scene modal at once. Every key the
        // handler below actually HANDLES calls stopPropagation — and only
        // those, so an Escape with nothing selected here still reaches
        // Overlay's deselect. `tabIndex` makes the pane focusable so
        // clicking into it scopes the keys here.
        tabIndex={0}
        onKeyDown={(e) =>
          handleTranscriptBodyKeyDown(e, {
            editing,
            rangeEditing,
            timing,
            sel,
            allSelectedHidden,
            closeTiming,
            clearSelection: () => {
              setSel(null);
              setRangeEditing(null);
            },
            restoreSelection,
            requestDelete,
          })
        }
      >
        {words.length === 0 ? (
          // R-27: a blank body read as a broken panel. Name the gap and the
          // action that fills it — not "No data".
          <div
            data-testid="transcript-empty"
            style={{
              padding: "16px 12px",
              fontSize: 12,
              lineHeight: 1.5,
              color: "var(--text-muted)",
            }}
          >
            No captions to edit yet. Run{" "}
            <code style={{ color: "var(--text-secondary)" }}>clipyk produce</code> with captions
            enabled, then reopen this panel.
          </div>
        ) : null}
        <div
          role="listbox"
          aria-label="Transcript words"
          aria-multiselectable="true"
          aria-activedescendant={
            activeWordIndex !== null ? `transcript-word-${activeWordIndex}` : undefined
          }
          tabIndex={0}
          onKeyDown={(e) => {
            if (editing !== null || rangeEditing !== null || timing !== null || words.length === 0)
              return;
            handleTranscriptListboxKeyDown(e, {
              words,
              panelDir,
              activeWordIndex,
              sel,
              currentIndex: core.currentIndex,
              bodyRef,
              toPlayerSec: props.toPlayerSec,
              playerRef: props.playerRef,
              fps: props.fps,
              setActiveWordIndex,
              setSel,
              openRangeEdit: editActions.openRangeEdit,
              openRetype: core.openRetype,
            });
          }}
        >
          {words.map((w, i) => (
            <TranscriptWordItem
              key={w.index}
              w={w}
              i={i}
              props={props}
              core={core}
              timingState={timingState}
              onFocusWord={setActiveWordIndex}
              onWordContextMenu={
                props.onAddOverlayAt
                  ? (e, sec) => setWordMenu({ x: e.clientX, y: e.clientY, sec })
                  : undefined
              }
            />
          ))}
        </div>
        <TranscriptSelectionMenu
          props={props}
          core={core}
          editActions={editActions}
          timingState={timingState}
        />
        <TranscriptRangePopover core={core} editActions={editActions} />
        <TranscriptTimingSection core={core} timingState={timingState} />
      </div>
    </div>
  );
};

/** A menu row: full-width ghost button with a hover highlight. Hover via
 * local state rather than a stylesheet class (§138 put the picker rows'
 * states in index.css because inline styles cannot express `:hover`) — these
 * rows are the panel's only hover consumers, and the state keeps the menu
 * self-contained. */
