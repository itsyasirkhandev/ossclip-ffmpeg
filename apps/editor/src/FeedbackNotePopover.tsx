import React, { useRef, useState } from "react";
import {
  computePopoverPosition,
  MANUAL_POPOVER_ATTR,
  topLayerPopoverStyle,
  usePopoverMeasure,
} from "./popoverPosition";
import {
  chunkIdForTimestamp,
  createFeedbackCommentApi,
  formatFeedbackTime,
  type FeedbackBox,
  type FeedbackComment,
  type FeedbackTarget,
} from "./feedbackApi";

export interface PendingFeedbackDraft {
  box: FeedbackBox;
  timestampSec: number;
  frame: number;
  defaultDurationSec?: string;
  target?: FeedbackTarget;
}

const popoverStyle: React.CSSProperties = {
  zIndex: 30,
  width: 292,
  background: "var(--bg-modal)",
  border: "1px solid var(--accent-brand)",
  borderRadius: "var(--radius-lg)",
  padding: 12,
  boxShadow: "var(--shadow-modal)",
  color: "var(--text-primary)",
  fontSize: 12,
  cursor: "default",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: "var(--bg-input)",
  border: "1px solid var(--border-input)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-primary)",
  padding: "6px 8px",
  fontSize: 12,
  fontFamily: "inherit",
  resize: "vertical",
};

const badgeRowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  marginBottom: 6,
  color: "var(--accent-brand)",
  fontWeight: 600,
  fontSize: 11,
  fontVariantNumeric: "tabular-nums",
};

const targetPillStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "2px 7px",
  marginBottom: 6,
  borderRadius: "var(--radius-sm)",
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  color: "var(--focus-ring)",
  fontSize: 11,
  fontWeight: 600,
};

const hintBannerStyle: React.CSSProperties = {
  position: "absolute",
  top: 10,
  left: "50%",
  transform: "translateX(-50%)",
  zIndex: 28,
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  padding: "5px 10px",
  borderRadius: "var(--radius-md)",
  background: "var(--bg-modal)",
  border: "1px solid var(--accent-brand)",
  boxShadow: "var(--shadow-menu)",
  color: "var(--text-primary)",
  fontSize: 11,
  flexWrap: "wrap",
  justifyContent: "center",
  maxWidth: "92%",
};

const srOnlyAlertStyle: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  pointerEvents: "none",
};

function resolveEndTimestamp(timestampSec: number, durationText: string): number | undefined {
  const parsed = Number.parseFloat(durationText);
  return Number.isFinite(parsed) && parsed > 0 ? timestampSec + parsed : undefined;
}

async function saveFeedbackDraft(
  draft: PendingFeedbackDraft,
  note: string,
  durationSec: string,
): Promise<FeedbackComment> {
  const endTimestampSec = resolveEndTimestamp(draft.timestampSec, durationSec);
  return createFeedbackCommentApi({
    chunkId: chunkIdForTimestamp(draft.timestampSec),
    timestampSec: draft.timestampSec,
    ...(endTimestampSec !== undefined ? { endTimestampSec } : {}),
    frame: draft.frame,
    box: draft.box,
    note,
    ...(draft.target ? { target: draft.target } : {}),
  });
}

export const FlagHintBanner: React.FC<{
  targetLabel?: string;
  onFlagSelected: () => void;
  onFlagCurrentFrame: () => void;
  onExitMode: () => void;
}> = ({ targetLabel, onFlagSelected, onFlagCurrentFrame, onExitMode }) => (
  <div style={hintBannerStyle} onPointerDown={(e) => e.stopPropagation()}>
    <span>Drag a box or click an element on the stage / timeline</span>
    {targetLabel ? (
      <button
        type="button"
        data-testid="feedback-flag-selected-btn"
        className="clipyk-btn clipyk-btn-sm"
        onClick={onFlagSelected}
        style={{
          width: "auto",
          minHeight: 24,
          padding: "0 8px",
          whiteSpace: "nowrap",
          flexShrink: 0,
          cursor: "pointer",
          borderColor: "var(--accent-brand)",
          color: "var(--accent-brand)",
        }}
      >
        Flag {targetLabel}
      </button>
    ) : (
      <button
        type="button"
        data-testid="feedback-flag-frame-btn"
        className="clipyk-btn"
        onClick={onFlagCurrentFrame}
        style={{
          width: "auto",
          minHeight: 24,
          padding: "0 8px",
          whiteSpace: "nowrap",
          flexShrink: 0,
          cursor: "pointer",
          borderColor: "var(--accent-brand)",
          color: "var(--accent-brand)",
        }}
      >
        Flag current frame
      </button>
    )}
    <button
      type="button"
      className="clipyk-btn clipyk-btn-sm"
      onClick={onExitMode}
      style={{
        width: "auto",
        minHeight: 24,
        padding: "0 8px",
        whiteSpace: "nowrap",
        flexShrink: 0,
        cursor: "pointer",
      }}
    >
      Cancel
    </button>
  </div>
);

const FeedbackTargetChip: React.FC<{ target?: FeedbackTarget; onClear: () => void }> = ({
  target,
  onClear,
}) => {
  if (!target) return null;
  return (
    <div data-testid="feedback-target-pill" style={targetPillStyle}>
      <span>Target: {target.label}</span>
      <button
        type="button"
        aria-label="Clear selected target"
        onClick={onClear}
        style={{
          background: "none",
          border: "none",
          color: "var(--text-muted)",
          cursor: "pointer",
          padding: 0,
          fontSize: 11,
          minWidth: 24,
          minHeight: 24,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        ×
      </button>
    </div>
  );
};

const FeedbackNoteHeader: React.FC<{
  timestampSec: number;
  frame: number;
  onCancel: () => void;
}> = ({ timestampSec, frame, onCancel }) => (
  <div style={badgeRowStyle}>
    <span>
      {formatFeedbackTime(timestampSec)} · f{frame}
    </span>
    <button
      type="button"
      aria-label="Cancel flag"
      onClick={onCancel}
      style={{
        background: "none",
        border: "none",
        color: "var(--text-muted)",
        cursor: "pointer",
        fontSize: 13,
        minWidth: 24,
        minHeight: 24,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      ×
    </button>
  </div>
);

function useFeedbackNoteForm(
  draft: PendingFeedbackDraft,
  onCancel: () => void,
  onExitMode: () => void,
  onCreated: (comment: FeedbackComment) => void,
) {
  const [note, setNote] = useState("");
  const [noteInvalid, setNoteInvalid] = useState(false);
  const [durationSec, setDurationSec] = useState(draft.defaultDurationSec ?? "2");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);

  const onNoteChange = (value: string) => {
    setNote(value);
    if (noteInvalid && value.trim()) {
      setNoteInvalid(false);
      setError(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!note.trim()) {
      setNoteInvalid(true);
      setError("Enter a fix note for the AI agent.");
      noteRef.current?.focus();
      return;
    }
    setNoteInvalid(false);
    setSaving(true);
    setError(null);
    try {
      const created = await saveFeedbackDraft(draft, note.trim(), durationSec);
      onCreated(created);
      onCancel();
      onExitMode();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSaving(false);
    }
  };

  return {
    note,
    noteInvalid,
    durationSec,
    setDurationSec,
    saving,
    error,
    noteRef,
    onNoteChange,
    submit,
  };
}

export const FeedbackNotePopover: React.FC<{
  draft: PendingFeedbackDraft;
  stageRef: React.RefObject<HTMLDivElement | null>;
  onCancel: () => void;
  onExitMode: () => void;
  onClearTarget: () => void;
  onCreated: (comment: FeedbackComment) => void;
}> = ({ draft, stageRef, onCancel, onExitMode, onClearTarget, onCreated }) => {
  const form = useFeedbackNoteForm(draft, onCancel, onExitMode, onCreated);
  const popoverRef = useRef<HTMLFormElement>(null);
  const notePlaceholder = draft.target
    ? `e.g. update ${draft.target.label}`
    : "e.g. zoom closer on this diagram";
  const pos = usePopoverMeasure(
    popoverRef,
    {
      open: true,
      topLayer: true,
      listenScroll: true,
      measure: (targetEl) => {
        const stageEl = stageRef.current ?? targetEl.parentElement;
        if (!stageEl) return null;
        const stageRect = stageEl.getBoundingClientRect();
        const formRect = targetEl.getBoundingClientRect();
        return computePopoverPosition({
          anchor: {
            left: stageRect.left + draft.box.x * stageRect.width,
            top: stageRect.top + draft.box.y * stageRect.height,
            width: draft.box.w * stageRect.width,
            height: draft.box.h * stageRect.height,
          },
          popover: {
            width: Math.min(292, formRect.width || 292),
            height: targetEl.scrollHeight || formRect.height || 240,
          },
          viewport: { width: window.innerWidth, height: window.innerHeight },
        });
      },
    },
    [stageRef, draft.box.x, draft.box.y, draft.box.w, draft.box.h, draft.target, form.error],
  );

  return (
    <form
      ref={popoverRef}
      {...MANUAL_POPOVER_ATTR}
      data-testid="feedback-note-form"
      className="clipyk-popover clipyk-top-popover"
      style={topLayerPopoverStyle(pos, popoverStyle)}
      onPointerDown={(e) => e.stopPropagation()}
      onSubmit={(e) => void form.submit(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <FeedbackNoteHeader
        timestampSec={draft.timestampSec}
        frame={draft.frame}
        onCancel={onCancel}
      />
      <FeedbackTargetChip target={draft.target} onClear={onClearTarget} />
      <label style={{ display: "block", marginBottom: 6 }}>
        <span style={{ display: "block", marginBottom: 3, color: "var(--text-muted)" }}>
          Fix note for AI agent
        </span>
        <textarea
          ref={form.noteRef}
          data-testid="feedback-note-input"
          aria-invalid={form.noteInvalid ? true : undefined}
          rows={2}
          value={form.note}
          onChange={(e) => form.onNoteChange(e.target.value)}
          placeholder={notePlaceholder}
          style={inputStyle}
        />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
        <span style={{ color: "var(--text-muted)" }}>Span (s):</span>
        <input
          type="number"
          min={0}
          step={0.5}
          value={form.durationSec}
          onChange={(e) => form.setDurationSec(e.target.value)}
          style={{ ...inputStyle, width: 70 }}
        />
      </label>
      <div
        role="alert"
        style={
          form.error
            ? { color: "var(--accent-danger)", marginBottom: 6, fontSize: 11 }
            : srOnlyAlertStyle
        }
      >
        {form.error ?? ""}
      </div>
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button
          type="button"
          className="clipyk-btn clipyk-btn-sm"
          onClick={onExitMode}
          style={{
            cursor: "pointer",
            width: "auto",
            height: 26,
            padding: "0 10px",
            whiteSpace: "nowrap",
          }}
        >
          Cancel
        </button>
        <button
          type="submit"
          data-testid="feedback-note-submit"
          className="clipyk-btn clipyk-btn-sm"
          disabled={form.saving}
          style={{
            cursor: form.saving ? "not-allowed" : "pointer",
            width: "auto",
            height: 26,
            padding: "0 10px",
            whiteSpace: "nowrap",
            borderColor: "var(--accent-brand)",
            color: "var(--accent-brand)",
          }}
        >
          {form.saving ? "Saving…" : "Save Note"}
        </button>
      </div>
    </form>
  );
};
