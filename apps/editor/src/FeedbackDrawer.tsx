import React, { useRef } from "react";
import { formatFeedbackTime, type FeedbackComment } from "./feedbackApi";
import {
  computePopoverPosition,
  MANUAL_POPOVER_ATTR,
  topLayerPopoverStyle,
  usePopoverMeasure,
} from "./popoverPosition";

const drawerStyle: React.CSSProperties = {
  width: 340,
  maxHeight: 320,
  boxSizing: "border-box",
  overflowY: "auto",
  overscrollBehavior: "contain",
  background: "var(--bg-modal)",
  border: "1px solid var(--border-strong)",
  borderRadius: "var(--radius-lg)",
  padding: 12,
  zIndex: 35,
  boxShadow: "var(--shadow-modal)",
  color: "var(--text-primary)",
  fontSize: 12,
};

const workingBannerStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  padding: "8px 10px",
  marginBottom: 8,
  borderRadius: "var(--radius-md)",
  background: "rgba(91, 140, 255, 0.14)",
  border: "1px solid var(--accent-select)",
  color: "var(--text-primary)",
  fontSize: 11,
  lineHeight: 1.4,
};

const targetChipStyle: React.CSSProperties = {
  display: "inline-block",
  marginTop: 4,
  padding: "1px 6px",
  borderRadius: "var(--radius-sm)",
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-subtle)",
  color: "var(--accent-brand)",
  fontSize: 10,
  fontWeight: 600,
};

const rowWorkingChipStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "1px 6px",
  borderRadius: "var(--radius-sm)",
  background: "rgba(91, 140, 255, 0.16)",
  border: "1px solid var(--accent-select)",
  color: "var(--focus-ring)",
  fontSize: 10,
  fontWeight: 600,
};

const FeedbackNoteActions: React.FC<{
  comment: FeedbackComment;
  isResolved: boolean;
  isWorking: boolean;
  applying: boolean;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
}> = ({ comment, isResolved, isWorking, applying, onToggleResolve, onDelete }) => {
  if (isWorking) {
    return (
      <span data-testid="feedback-row-working" style={rowWorkingChipStyle}>
        <span className="clipyk-ai-working-dot" aria-hidden="true" />
        AI working…
      </span>
    );
  }
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <button
        type="button"
        disabled={applying}
        onClick={() => onToggleResolve(comment)}
        style={{
          background: "none",
          border: "none",
          color: isResolved ? "var(--text-muted)" : "var(--accent-success)",
          cursor: applying ? "not-allowed" : "pointer",
          fontSize: 11,
        }}
      >
        {isResolved ? "Reopen" : "Resolve"}
      </button>
      <button
        type="button"
        disabled={applying}
        onClick={() => onDelete(comment.id)}
        style={{
          background: "none",
          border: "none",
          color: "var(--accent-danger)",
          cursor: applying ? "not-allowed" : "pointer",
          fontSize: 11,
        }}
      >
        Delete
      </button>
    </div>
  );
};

const FeedbackNoteRow: React.FC<{
  comment: FeedbackComment;
  applying: boolean;
  onSeek: (timestampSec: number) => void;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
}> = ({ comment, applying, onSeek, onToggleResolve, onDelete }) => {
  const isResolved = comment.status === "resolved";
  const isWorking = applying && !isResolved;
  const rowHighlight: React.CSSProperties = isWorking
    ? {
        background: "rgba(91, 140, 255, 0.08)",
        borderRadius: "var(--radius-md)",
        padding: "6px 8px",
        border: "1px solid rgba(91, 140, 255, 0.35)",
      }
    : {};
  return (
    <div
      style={{
        borderTop: "1px solid var(--border-subtle)",
        paddingTop: 7,
        marginTop: 7,
        opacity: isResolved ? 0.6 : 1,
        ...rowHighlight,
      }}
    >
      <div
        style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}
      >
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
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {formatFeedbackTime(comment.timestampSec)} · {comment.chunkId}
        </button>
        <FeedbackNoteActions
          comment={comment}
          isResolved={isResolved}
          isWorking={isWorking}
          applying={applying}
          onToggleResolve={onToggleResolve}
          onDelete={onDelete}
        />
      </div>
      {comment.target ? <span style={targetChipStyle}>{comment.target.label}</span> : null}
      <div style={{ marginTop: 4, color: "var(--text-secondary)" }}>{comment.note}</div>
      {!isResolved && comment.aiNote ? (
        <div
          data-testid="feedback-ai-unresolved"
          style={{
            marginTop: 5,
            padding: "4px 7px",
            borderRadius: "var(--radius-sm)",
            background: "rgba(245, 158, 11, 0.12)",
            border: "1px solid rgba(245, 158, 11, 0.45)",
            color: "#fbbf24",
            fontSize: 11,
            lineHeight: 1.35,
          }}
        >
          <strong>AI could not resolve:</strong> {comment.aiNote}
        </div>
      ) : null}
    </div>
  );
};

const FeedbackDrawerHeader: React.FC<{
  showApply: boolean;
  applying: boolean;
  onApplyWithAi?: () => void;
  onClose: () => void;
}> = ({ showApply, applying, onApplyWithAi, onClose }) => (
  <div
    style={{
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 6,
      marginBottom: 8,
    }}
  >
    <strong>Spatial Review Notes</strong>
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      {showApply ? (
        <button
          type="button"
          data-testid="feedback-apply-ai"
          className="clipyk-btn clipyk-btn-sm"
          disabled={applying}
          onClick={onApplyWithAi}
          style={{
            cursor: applying ? "not-allowed" : "pointer",
            width: "auto",
            height: 22,
            padding: "0 8px",
            fontSize: 11,
            borderColor: "var(--accent-select)",
            color: "var(--focus-ring)",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          {applying ? <span className="clipyk-ai-working-dot" aria-hidden="true" /> : null}
          {applying ? "AI working…" : "Apply with AI"}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close notes"
        onClick={onClose}
        style={{
          background: "none",
          border: "none",
          color: "var(--text-muted)",
          cursor: "pointer",
        }}
      >
        ×
      </button>
    </div>
  </div>
);

const AiWorkingBanner: React.FC<{ openCount: number }> = ({ openCount }) => (
  <div data-testid="feedback-ai-working-banner" role="status" style={workingBannerStyle}>
    <span className="clipyk-ai-working-dot" style={{ marginTop: 4 }} aria-hidden="true" />
    <div>
      <div style={{ fontWeight: 600 }}>
        AI is working on {openCount} open {openCount === 1 ? "fix" : "fixes"}…
      </div>
      <div style={{ color: "var(--text-secondary)", marginTop: 2 }}>
        Inspecting flagged frames, selected timeline elements, and transcript context.
      </div>
    </div>
  </div>
);

const FeedbackDrawerStatus: React.FC<{
  applying: boolean;
  openCount: number;
  applySummary: string | null;
  applyOutcome: "resolved" | "partial" | "unresolved" | null;
  loading: boolean;
  error: string | null;
  isEmpty: boolean;
}> = ({ applying, openCount, applySummary, applyOutcome, loading, error, isEmpty }) => {
  const summaryColor =
    applyOutcome === "unresolved"
      ? "#fbbf24"
      : applyOutcome === "partial"
        ? "#fbbf24"
        : "var(--accent-success)";
  return (
    <>
      {applying ? <AiWorkingBanner openCount={openCount} /> : null}
      {applySummary && !applying ? (
        <div
          data-testid="feedback-apply-summary"
          style={{ color: summaryColor, marginBottom: 6, fontSize: 11 }}
        >
          {applySummary}
        </div>
      ) : null}
      {loading ? <div style={{ color: "var(--text-muted)" }}>Loading notes…</div> : null}
      {error ? <div style={{ color: "var(--accent-danger)" }}>{error}</div> : null}
      {isEmpty ? (
        <div style={{ color: "var(--text-muted)" }}>
          No flagged frames yet. Click &ldquo;Flag frame&rdquo;, then drag a box on the video or
          click any timeline element.
        </div>
      ) : null}
    </>
  );
};

function summarizeFeedbackState(
  comments: readonly FeedbackComment[],
  loading: boolean,
  error: string | null,
  hasApply: boolean,
) {
  let openCount = 0;
  for (const c of comments) {
    if (c.status === "open") openCount++;
  }
  return {
    openCount,
    showApply: hasApply && openCount > 0,
    isEmpty: !loading && !error && comments.length === 0,
  };
}

function measureFeedbackDrawer(
  targetEl: HTMLDivElement,
  anchorRef?: React.RefObject<HTMLButtonElement | null>,
) {
  const anchorEl = anchorRef?.current ?? targetEl.parentElement;
  if (!anchorEl) return null;
  const anchorRect = anchorEl.getBoundingClientRect();
  const drawerRect = targetEl.getBoundingClientRect();
  return computePopoverPosition({
    anchor: anchorRect,
    popover: {
      width: Math.min(340, drawerRect.width || 340),
      height: Math.min(320, targetEl.scrollHeight || drawerRect.height || 180),
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  });
}

export const FeedbackDrawer: React.FC<{
  anchorRef?: React.RefObject<HTMLButtonElement | null>;
  comments: readonly FeedbackComment[];
  loading: boolean;
  error: string | null;
  applying?: boolean;
  applySummary?: string | null;
  applyOutcome?: "resolved" | "partial" | "unresolved" | null;
  onApplyWithAi?: () => void;
  onClose: () => void;
  onSeek: (timestampSec: number) => void;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
}> = ({
  anchorRef,
  comments,
  loading,
  error,
  applying = false,
  applySummary = null,
  applyOutcome = null,
  onApplyWithAi,
  onClose,
  onSeek,
  onToggleResolve,
  onDelete,
}) => {
  const drawerRef = useRef<HTMLDivElement>(null);
  const { openCount, showApply, isEmpty } = summarizeFeedbackState(
    comments,
    loading,
    error,
    Boolean(onApplyWithAi),
  );
  const pos = usePopoverMeasure(
    drawerRef,
    {
      open: true,
      topLayer: true,
      listenScroll: true,
      measure: (targetEl) => measureFeedbackDrawer(targetEl, anchorRef),
    },
    [anchorRef, comments.length, loading, error, applying, applySummary],
  );
  const drawerMaxHeight = Math.min(320, pos?.maxHeight ?? 320);

  return (
    <div
      ref={drawerRef}
      {...MANUAL_POPOVER_ATTR}
      data-testid="feedback-drawer"
      className="clipyk-drawer clipyk-popover clipyk-top-popover clipyk-scroll-list"
      style={topLayerPopoverStyle(pos, drawerStyle, drawerMaxHeight)}
    >
      <FeedbackDrawerHeader
        showApply={showApply}
        applying={applying}
        onApplyWithAi={onApplyWithAi}
        onClose={onClose}
      />
      <FeedbackDrawerStatus
        applying={applying}
        openCount={openCount}
        applySummary={applySummary}
        applyOutcome={applyOutcome}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
      />
      {comments.map((c) => (
        <FeedbackNoteRow
          key={c.id}
          comment={c}
          applying={applying}
          onSeek={onSeek}
          onToggleResolve={onToggleResolve}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
};
