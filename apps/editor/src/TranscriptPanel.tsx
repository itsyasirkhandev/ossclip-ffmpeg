import React, { useState } from "react";
import { ContextMenu } from "./ContextMenu";
import { createTranscriptEditActions, handleTranscriptBodyKeyDown } from "./transcriptPanelActions";
import { useTranscriptCore } from "./transcriptPanelCore";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import { body, panel } from "./transcriptPanelStyles";
import { useTranscriptTiming } from "./transcriptPanelTiming";
import { TranscriptHeader, TranscriptWordItem } from "./TranscriptPanelHeader";
import { TranscriptRangePopover, TranscriptSelectionMenu } from "./TranscriptPanelMenus";
import { TranscriptTimingSection } from "./TranscriptPanelTimingSection";

export type { TranscriptPanelProps };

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
    setEditing,
    rangeEditing,
    setRangeEditing,
    timing,
    closeTiming,
    allSelectedHidden,
    anySelectedAnchorless,
  } = core;
  const { requestDelete, restoreSelection } = editActions;

  const [wordMenu, setWordMenu] = useState<{ x: number; y: number; sec: number } | null>(null);
  return (
    <div data-testid="transcript-panel" ref={rootRef} style={{ ...panel, width }}>
      {wordMenu !== null && props.onAddOverlayAt ? (
        <ContextMenu
          x={wordMenu.x}
          y={wordMenu.y}
          onClose={() => setWordMenu(null)}
          items={[{ label: "Add logo/image here…", onPick: () => props.onAddOverlayAt?.(wordMenu.sec) }]}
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
            No captions to edit yet. Run <code style={{ color: "var(--text-secondary)" }}>ossclip produce</code>{" "}
            with captions enabled, then reopen this panel.
          </div>
        ) : null}
        {words.map((w, i) => (
          <TranscriptWordItem
            key={w.index}
            w={w}
            i={i}
            props={props}
            core={core}
            timingState={timingState}
            onWordContextMenu={
              props.onAddOverlayAt
                ? (e, sec) => setWordMenu({ x: e.clientX, y: e.clientY, sec })
                : undefined
            }
          />
        ))}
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
