import React, { useState } from "react";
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
  position: "absolute",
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

function popoverPositionFor(box: FeedbackBox): React.CSSProperties {
  const leftPct = Math.min(Math.max(box.x * 100, 2), 46);
  const belowPct = (box.y + box.h) * 100 + 2;
  const topPct = belowPct < 68 ? belowPct : Math.max(2, box.y * 100 - 30);
  return { left: `${leftPct}%`, top: `${topPct}%` };
}

function resolveEndTimestamp(timestampSec: number, durationText: string): number | undefined {
  const parsed = Number.parseFloat(durationText);
  return Number.isFinite(parsed) && parsed > 0 ? timestampSec + parsed : undefined;
}

const FeedbackTargetChip: React.FC<{ target?: FeedbackTarget; onClear: () => void }> = ({ target, onClear }) => {
  if (!target) return null;
  return (
    <div data-testid="feedback-target-pill" style={targetPillStyle}>
      <span>Target: {target.label}</span>
      <button
        type="button"
        aria-label="Clear selected target"
        onClick={onClear}
        style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 0, fontSize: 11 }}
      >
        ×
      </button>
    </div>
  );
};

export const FeedbackNotePopover: React.FC<{
  draft: PendingFeedbackDraft;
  onCancel: () => void;
  onExitMode: () => void;
  onClearTarget: () => void;
  onCreated: (comment: FeedbackComment) => void;
}> = ({ draft, onCancel, onExitMode, onClearTarget, onCreated }) => {
  const [note, setNote] = useState("");
  const [durationSec, setDurationSec] = useState(draft.defaultDurationSec ?? "2");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSubmit = !saving && note.trim().length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const endTimestampSec = resolveEndTimestamp(draft.timestampSec, durationSec);
      const created = await createFeedbackCommentApi({
        chunkId: chunkIdForTimestamp(draft.timestampSec),
        timestampSec: draft.timestampSec,
        ...(endTimestampSec !== undefined ? { endTimestampSec } : {}),
        frame: draft.frame,
        box: draft.box,
        note: note.trim(),
        ...(draft.target ? { target: draft.target } : {}),
      });
      onCreated(created);
      onCancel();
      onExitMode();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      data-testid="feedback-note-form"
      style={{ ...popoverStyle, ...popoverPositionFor(draft.box) }}
      onPointerDown={(e) => e.stopPropagation()}
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <div style={badgeRowStyle}>
        <span>
          {formatFeedbackTime(draft.timestampSec)} · f{draft.frame}
        </span>
        <button
          type="button"
          aria-label="Cancel flag"
          onClick={onCancel}
          style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}
        >
          ×
        </button>
      </div>
      <FeedbackTargetChip target={draft.target} onClear={onClearTarget} />
      <label style={{ display: "block", marginBottom: 6 }}>
        <span style={{ display: "block", marginBottom: 3, color: "var(--text-muted)" }}>Fix note for AI agent</span>
        <textarea
          data-testid="feedback-note-input"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={draft.target ? `e.g. update ${draft.target.label}` : "e.g. zoom closer on this diagram"}
          style={inputStyle}
        />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
        <span style={{ color: "var(--text-muted)" }}>Span (s):</span>
        <input
          type="number"
          min={0}
          step={0.5}
          value={durationSec}
          onChange={(e) => setDurationSec(e.target.value)}
          style={{ ...inputStyle, width: 70 }}
        />
      </label>
      {error ? (
        <div role="alert" style={{ color: "var(--accent-danger)", marginBottom: 6, fontSize: 11 }}>
          {error}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button type="button" className="ossclip-btn ossclip-btn-sm" onClick={onExitMode} style={{ cursor: "pointer", width: "auto", height: 26, padding: "0 10px", whiteSpace: "nowrap" }}>
          Cancel
        </button>
        <button
          type="submit"
          data-testid="feedback-note-submit"
          className="ossclip-btn ossclip-btn-sm"
          disabled={!canSubmit}
          style={{
            cursor: canSubmit ? "pointer" : "not-allowed",
            width: "auto",
            height: 26,
            padding: "0 10px",
            whiteSpace: "nowrap",
            borderColor: "var(--accent-brand)",
            color: "var(--accent-brand)",
          }}
        >
          {saving ? "Saving…" : "Save Note"}
        </button>
      </div>
    </form>
  );
};
