import React, { useEffect, useRef } from "react";
import type { Redaction } from "@ossclip/core/browser";
import { handleInlineEditKeyDown } from "./editorApi";
import {
  boxHandleBase,
  elHandleBase,
  HANDLE,
  HANDLE_POS,
  MOVE_EDGES,
  moveEdgeBase,
  type BoxHandle,
  type CaptionEditState,
  type OverlayProps,
  type Selection,
} from "./overlayTypes";

const ElementSelectionChrome: React.FC<{ elementId: string }> = ({ elementId }) => (
  <>
    <div
      style={{
        position: "absolute",
        bottom: "100%",
        left: 0,
        marginBottom: 4,
        fontSize: 10,
        fontFamily: "ui-monospace, 'SF Mono', monospace",
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        color: "#0B0B0E",
        background: "#ffe14d",
        padding: "2px 6px",
        borderRadius: 3,
        whiteSpace: "nowrap",
      }}
    >
      {elementId}
    </div>
    {(["nw", "ne", "se", "sw"] as const).map((h) => (
      <div
        key={h}
        data-el-handle={h}
        data-testid={`el-handle-${h}`}
        style={{ ...elHandleBase, ...HANDLE_POS[h] }}
      />
    ))}
  </>
);

const SceneBoxHandles: React.FC = () => (
  <>
    {(["top", "bottom", "left", "right"] as const).map((side) => (
      <div
        key={side}
        data-box-handle="move"
        data-testid={side === "top" ? "box-handle-move" : `box-handle-move-${side}`}
        style={{ ...moveEdgeBase, ...MOVE_EDGES[side] }}
      />
    ))}
    {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map((h) => (
      <div
        key={h}
        data-box-handle={h}
        data-testid={`box-handle-${h}`}
        style={{ ...boxHandleBase, ...HANDLE_POS[h] }}
      />
    ))}
  </>
);

export const SelectionOverlayBox: React.FC<{
  boxRef: React.RefObject<HTMLDivElement>;
  rect: DOMRect;
  selection: Selection;
  dragOffset: { dx: number; dy: number };
  elResizeFactor: number | null;
  cue: OverlayProps["cue"];
}> = ({ boxRef, rect, selection, dragOffset, elResizeFactor, cue }) => {
  const factor = elResizeFactor ?? 1;
  const isElement = Boolean(selection.elementId);
  const showSceneHandles = !isElement && Boolean(cue && cue.kind !== "plain");
  return (
    <div
      ref={boxRef}
      data-testid="overlay-box"
      style={{
        position: "fixed",
        pointerEvents: "auto",
        left: rect.left + dragOffset.dx - HANDLE / 2 + (rect.width * (1 - factor)) / 2,
        top: rect.top + dragOffset.dy - HANDLE / 2 + (rect.height * (1 - factor)) / 2,
        width: rect.width * factor + HANDLE,
        height: rect.height * factor + HANDLE,
        border: isElement ? "2px dashed #ffe14d" : "2px dashed #5b8cff",
        borderRadius: 4,
        boxShadow: "0 0 0 1px rgba(0,0,0,0.35)",
        cursor: isElement ? "grab" : "default",
      }}
    >
      {selection.elementId ? <ElementSelectionChrome elementId={selection.elementId} /> : null}
      {showSceneHandles ? <SceneBoxHandles /> : null}
    </div>
  );
};

export const RedactionOverlayBox: React.FC<{
  redactionBoxRef: React.RefObject<HTMLDivElement>;
  redactionBoxRect: DOMRect;
  redactionSelection: string;
}> = ({ redactionBoxRef, redactionBoxRect, redactionSelection }) => (
  <div
    ref={redactionBoxRef}
    data-testid="redaction-overlay-box"
    style={{
      position: "fixed",
      pointerEvents: "auto",
      boxSizing: "border-box",
      left: redactionBoxRect.left,
      top: redactionBoxRect.top,
      width: redactionBoxRect.width,
      height: redactionBoxRect.height,
      border: "2px dashed #5b8cff",
      borderRadius: 4,
      boxShadow: "0 0 0 1px rgba(0,0,0,0.45)",
      cursor: "move",
      zIndex: 8,
    }}
  >
    <div
      style={{
        position: "absolute",
        bottom: "100%",
        left: 0,
        marginBottom: 4,
        fontSize: 10,
        fontFamily: "ui-monospace, 'SF Mono', monospace",
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        color: "var(--bg-app)",
        background: "var(--accent-select)",
        padding: "2px 6px",
        borderRadius: 3,
        whiteSpace: "nowrap",
        pointerEvents: "none",
      }}
    >
      {redactionSelection}
    </div>
    {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map((h) => (
      <div
        key={h}
        data-redaction-handle={h}
        data-testid={`redaction-handle-${h}`}
        style={{ ...boxHandleBase, ...HANDLE_POS[h] }}
      />
    ))}
  </div>
);

export const CaptionEditInput: React.FC<{
  captionEdit: CaptionEditState;
  onDraftChange: (draft: string) => void;
  onCommit: (trimmed: string) => void;
  onCancel: () => void;
}> = ({ captionEdit, onDraftChange, onCommit, onCancel }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <input
      ref={inputRef}
      aria-label="Edit caption word"
      data-testid="caption-edit"
      value={captionEdit.draft}
      onChange={(e) => onDraftChange(e.target.value)}
      onBlur={() => {
        const trimmed = captionEdit.draft.trim();
        if (trimmed) onCommit(trimmed);
        onCancel();
      }}
      onKeyDown={(e) => handleInlineEditKeyDown(e, onCancel)}
      style={{
        position: "fixed",
        pointerEvents: "auto",
        left: captionEdit.rect.left - 4,
        top: captionEdit.rect.top - 4,
        width: Math.max(captionEdit.rect.width + 40, 90),
        height: captionEdit.rect.height + 8,
        fontSize: Math.max(13, Math.min(captionEdit.rect.height * 0.7, 28)),
        fontFamily: "var(--font-sans)",
        fontWeight: 800,
        border: "2px solid #FFE14D",
        borderRadius: 4,
        padding: "0 4px",
        background: "#0B0B0E",
        color: "#fff",
        zIndex: 11,
      }}
    />
  );
};


/**
 * A transparent layer above the `<Player>` that turns clicks into a
 * selection, drags into `patchElement` nudges, and a double-click into
 * inline text editing. It never blocks the player's own controls: only the
 * box and its edit input accept pointer events, everything else passes
 * clicks straight through to `elementFromPoint`.
 */

