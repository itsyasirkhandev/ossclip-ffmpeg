import React from "react";
import { formatFeedbackTime, type FeedbackComment } from "./feedbackApi";

const drawerStyle: React.CSSProperties = {
  position: "absolute",
  top: 38,
  left: 0,
  width: 320,
  maxHeight: 280,
  overflowY: "auto",
  background: "var(--bg-modal)",
  border: "1px solid var(--border-strong)",
  borderRadius: "var(--radius-lg)",
  padding: 12,
  zIndex: 35,
  boxShadow: "var(--shadow-modal)",
  color: "var(--text-primary)",
  fontSize: 12,
};

const FeedbackNoteRow: React.FC<{
  comment: FeedbackComment;
  onSeek: (timestampSec: number) => void;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
}> = ({ comment, onSeek, onToggleResolve, onDelete }) => {
  const isResolved = comment.status === "resolved";
  return (
    <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 6, marginTop: 6, opacity: isResolved ? 0.6 : 1 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
        <button
          type="button"
          onClick={() => onSeek(comment.timestampSec)}
          style={{
            background: "none",
            border: "none",
            color: "var(--focus-ring)",
            padding: 0,
            cursor: "pointer",
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          {formatFeedbackTime(comment.timestampSec)} · {comment.chunkId}
        </button>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => onToggleResolve(comment)}
            style={{
              background: "none",
              border: "none",
              color: isResolved ? "var(--text-muted)" : "var(--accent-success)",
              cursor: "pointer",
              fontSize: 11,
            }}
          >
            {isResolved ? "Reopen" : "Resolve"}
          </button>
          <button
            type="button"
            onClick={() => onDelete(comment.id)}
            style={{ background: "none", border: "none", color: "var(--accent-danger)", cursor: "pointer", fontSize: 11 }}
          >
            Delete
          </button>
        </div>
      </div>
      <div style={{ marginTop: 3, color: "var(--text-secondary)" }}>{comment.note}</div>
    </div>
  );
};

const FeedbackDrawerHeader: React.FC<{
  showApply: boolean;
  applying: boolean;
  onApplyWithAi?: () => void;
  onClose: () => void;
}> = ({ showApply, applying, onApplyWithAi, onClose }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
    <strong>Spatial Review Notes</strong>
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      {showApply ? (
        <button
          type="button"
          data-testid="feedback-apply-ai"
          className="ossclip-btn ossclip-btn-sm"
          disabled={applying}
          onClick={onApplyWithAi}
          style={{
            cursor: applying ? "not-allowed" : "pointer",
            width: "auto",
            height: 22,
            padding: "0 8px",
            fontSize: 11,
            borderColor: "#38bdf8",
            color: "var(--focus-ring)",
          }}
        >
          {applying ? "Applying…" : "Apply with AI"}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close notes"
        onClick={onClose}
        style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer" }}
      >
        ×
      </button>
    </div>
  </div>
);

export const FeedbackDrawer: React.FC<{
  comments: readonly FeedbackComment[];
  loading: boolean;
  error: string | null;
  applying?: boolean;
  applySummary?: string | null;
  onApplyWithAi?: () => void;
  onClose: () => void;
  onSeek: (timestampSec: number) => void;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
}> = ({
  comments,
  loading,
  error,
  applying = false,
  applySummary = null,
  onApplyWithAi,
  onClose,
  onSeek,
  onToggleResolve,
  onDelete,
}) => {
  const showApply = Boolean(onApplyWithAi && comments.some((c) => c.status === "open"));
  const showEmpty = !loading && !error && comments.length === 0;
  return (
    <div data-testid="feedback-drawer" className="ossclip-popover ossclip-scroll-list" style={drawerStyle}>
      <FeedbackDrawerHeader showApply={showApply} applying={applying} onApplyWithAi={onApplyWithAi} onClose={onClose} />
      {applySummary && <div style={{ color: "#34d399", marginBottom: 6, fontSize: 11 }}>{applySummary}</div>}
      {loading && <div style={{ color: "var(--text-muted)" }}>Loading notes…</div>}
      {error && <div style={{ color: "var(--accent-danger)" }}>{error}</div>}
      {showEmpty && (
        <div style={{ color: "var(--text-muted)" }}>
          No flagged frames yet. Click &ldquo;Flag frame&rdquo; and drag a box on the video.
        </div>
      )}
      {comments.map((c) => (
        <FeedbackNoteRow
          key={c.id}
          comment={c}
          onSeek={onSeek}
          onToggleResolve={onToggleResolve}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
};
