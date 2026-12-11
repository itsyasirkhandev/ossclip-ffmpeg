import React, { useCallback, useEffect, useRef, useState } from "react";
import { FeedbackDrawer } from "./FeedbackDrawer";
import type { OverrideDoc } from "@ossclip/core/browser";
import type { PlayerRef } from "@remotion/player";
import {
  chunkIdForTimestamp,
  createFeedbackCommentApi,
  deleteFeedbackCommentApi,
  applyFeedbackWithAiApi,
  fetchFeedbackComments,
  formatFeedbackTime,
  normalizeDragBox,
  updateFeedbackStatusApi,
  type DragPoint,
  type FeedbackBox,
  type FeedbackComment,
} from "./feedbackApi";

export interface FeedbackOverlayProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  playerRef: React.RefObject<PlayerRef | null>;
  fps: number;
  active: boolean;
  onExitMode: () => void;
  comments: readonly FeedbackComment[];
  onCommentCreated: (comment: FeedbackComment) => void;
}

export interface FeedbackControlsProps {
  active: boolean;
  onToggle: () => void;
  comments: readonly FeedbackComment[];
  loading: boolean;
  error: string | null;
  applying?: boolean;
  applySummary?: string | null;
  onApplyWithAi?: () => void;
  onSeek: (timestampSec: number) => void;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
}

interface PendingDraft {
  box: FeedbackBox;
  timestampSec: number;
  frame: number;
}

const overlayLayerStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  zIndex: 25,
  cursor: "crosshair",
  userSelect: "none",
};

const passiveLayerStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  zIndex: 24,
  pointerEvents: "none",
};

const popoverStyle: React.CSSProperties = {
  position: "absolute",
  zIndex: 30,
  width: 280,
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
};

function boxPercentStyle(box: FeedbackBox, borderColor: string, dashed: boolean): React.CSSProperties {
  return {
    position: "absolute",
    left: `${box.x * 100}%`,
    top: `${box.y * 100}%`,
    width: `${box.w * 100}%`,
    height: `${box.h * 100}%`,
    border: `2px ${dashed ? "dashed" : "solid"} ${borderColor}`,
    background: "rgba(245, 158, 11, 0.14)",
    boxSizing: "border-box",
    pointerEvents: "none",
  };
}

function popoverPositionFor(box: FeedbackBox): React.CSSProperties {
  const leftPct = Math.min(Math.max(box.x * 100, 2), 48);
  const belowPct = (box.y + box.h) * 100 + 2;
  const topPct = belowPct < 68 ? belowPct : Math.max(2, box.y * 100 - 30);
  return { left: `${leftPct}%`, top: `${topPct}%` };
}

function resolveEndTimestamp(timestampSec: number, durationText: string): number | undefined {
  const parsed = Number.parseFloat(durationText);
  return Number.isFinite(parsed) && parsed > 0 ? timestampSec + parsed : undefined;
}

const FeedbackNotePopover: React.FC<{
  draft: PendingDraft;
  onCancel: () => void;
  onExitMode: () => void;
  onCreated: (comment: FeedbackComment) => void;
}> = ({ draft, onCancel, onExitMode, onCreated }) => {
  const [note, setNote] = useState("");
  const [durationSec, setDurationSec] = useState("2");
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
      });
      onCreated(created);
      onCancel();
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
      onSubmit={(e) => {
        void submit(e);
      }}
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
          style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}
        >
          ×
        </button>
      </div>
      <label style={{ display: "block", marginBottom: 6 }}>
        <span style={{ display: "block", marginBottom: 3, color: "#94a3b8" }}>Fix note for AI agent</span>
        <textarea
          data-testid="feedback-note-input"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. zoom closer on this diagram"
          style={inputStyle}
        />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
        <span style={{ color: "#94a3b8" }}>Span (s):</span>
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
        <div role="alert" style={{ color: "#f87171", marginBottom: 6, fontSize: 11 }}>
          {error}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button type="button" className="ossclip-btn ossclip-btn-sm" onClick={onExitMode} style={{ cursor: "pointer" }}>
          Done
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
            borderColor: "#f59e0b",
            color: "var(--accent-brand)",
          }}
        >
          {saving ? "Saving…" : "Save Note"}
        </button>
      </div>
    </form>
  );
};

const OpenFeedbackBoxes: React.FC<{ comments: readonly FeedbackComment[] }> = ({ comments }) => {
  const open = comments.filter((c) => c.status === "open");
  if (open.length === 0) return null;
  return (
    <div style={passiveLayerStyle} aria-hidden="true">
      {open.map((c) => (
        <div key={c.id} style={boxPercentStyle(c.box, "#f43f5e", false)} />
      ))}
    </div>
  );
};

export const FeedbackOverlay: React.FC<FeedbackOverlayProps> = ({
  stageRef,
  playerRef,
  fps,
  active,
  onExitMode,
  comments,
  onCommentCreated,
}) => {
  const dragStartRef = useRef<DragPoint | null>(null);
  const [dragBox, setDragBox] = useState<FeedbackBox | null>(null);
  const [draft, setDraft] = useState<PendingDraft | null>(null);

  const cancelActiveDrag = () => {
    dragStartRef.current = null;
    setDragBox(null);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!active || e.button !== 0 || draft !== null) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.preventDefault();
    e.stopPropagation();
    playerRef.current?.pause();
    const pt = { x: e.clientX, y: e.clientY };
    dragStartRef.current = pt;
    setDragBox(normalizeDragBox(pt, pt, rect));
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (rect) setDragBox(normalizeDragBox(start, { x: e.clientX, y: e.clientY }, rect));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const rect = stageRef.current?.getBoundingClientRect();
    const finalBox = rect ? normalizeDragBox(start, { x: e.clientX, y: e.clientY }, rect) : dragBox;
    cancelActiveDrag();
    if (!finalBox) return;
    const frame = Math.max(0, Math.round(playerRef.current?.getCurrentFrame() ?? 0));
    setDraft({ box: finalBox, timestampSec: frame / (fps > 0 ? fps : 30), frame });
  };

  const activeBox = dragBox ?? draft?.box ?? null;
  return (
    <>
      <OpenFeedbackBoxes comments={comments} />
      {active ? (
        <div
          data-testid="feedback-drag-layer"
          style={overlayLayerStyle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={cancelActiveDrag}
          onLostPointerCapture={cancelActiveDrag}
        >
          {activeBox ? <div style={boxPercentStyle(activeBox, "#f59e0b", true)} /> : null}
          {draft ? (
            <FeedbackNotePopover
              draft={draft}
              onCancel={() => setDraft(null)}
              onExitMode={onExitMode}
              onCreated={onCommentCreated}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
};

export const FeedbackBarControls: React.FC<FeedbackControlsProps> = ({
  active,
  onToggle,
  comments,
  loading,
  error,
  applying,
  applySummary,
  onApplyWithAi,
  onSeek,
  onToggleResolve,
  onDelete,
}) => {
  const [openList, setOpenList] = useState(false);
  const openCount = comments.filter((c) => c.status === "open").length;

  return (
    <>
      <button
        type="button"
        data-testid="feedback-flag-toggle"
        className="ossclip-btn ossclip-btn-sm"
        onClick={onToggle}
        aria-pressed={active}
        title="Draw a box on the video frame to leave a spatial fix note for the AI agent"
        style={{
          cursor: "pointer",
          width: "auto",
          height: 24,
          padding: "0 10px",
          whiteSpace: "nowrap",
          flexShrink: 0,
          borderColor: active ? "#f59e0b" : undefined,
          color: active ? "#fbbf24" : undefined,
        }}
      >
        {active ? "Flagging…" : "Flag frame"}
      </button>
      <button
        type="button"
        data-testid="feedback-list-toggle"
        className="ossclip-btn ossclip-btn-sm"
        onClick={() => setOpenList((v) => !v)}
        aria-expanded={openList}
        style={{ cursor: "pointer", width: "auto", height: 24, padding: "0 10px", whiteSpace: "nowrap", flexShrink: 0 }}
      >
        Notes ({openCount})
      </button>
      {openList ? (
        <FeedbackDrawer
          comments={comments}
          loading={loading}
          error={error}
          applying={applying}
          applySummary={applySummary}
          onApplyWithAi={onApplyWithAi}
          onClose={() => setOpenList(false)}
          onSeek={onSeek}
          onToggleResolve={onToggleResolve}
          onDelete={onDelete}
        />
      ) : null}
    </>
  );
};

export function useFeedbackNotes(
  onApplied?: (updatedDoc?: OverrideDoc) => void,
  onBeforeApply?: () => Promise<void>,
) {
  const [comments, setComments] = useState<FeedbackComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applySummary, setApplySummary] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchFeedbackComments()
      .then((list) => {
        if (!active) return;
        setComments(list);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load notes");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const addComment = useCallback((comment: FeedbackComment) => {
    setComments((prev) => [...prev, comment]);
  }, []);

  const toggleResolve = useCallback((comment: FeedbackComment) => {
    const nextStatus = comment.status === "resolved" ? "open" : "resolved";
    void updateFeedbackStatusApi(comment.id, nextStatus)
      .then((updated) => {
        setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not update note");
      });
  }, []);

  const removeComment = useCallback((id: string) => {
    void deleteFeedbackCommentApi(id)
      .then(() => {
        setComments((prev) => prev.filter((c) => c.id !== id));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not delete note");
      });
  }, []);

  const applyWithAi = useCallback(() => {
    setApplying(true);
    setError(null);
    setApplySummary(null);
    void Promise.resolve(onBeforeApply?.())
      .then(() => applyFeedbackWithAiApi())
      .then((res) => {
        setApplySummary(res.summary);
        return fetchFeedbackComments().then((list) => {
          setComments(list);
          if (res.appliedCount > 0) onApplied?.(res.updatedDoc);
        });
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not apply notes with AI");
      })
      .finally(() => {
        setApplying(false);
      });
  }, [onApplied, onBeforeApply]);

  return { comments, loading, error, applying, applySummary, addComment, toggleResolve, removeComment, applyWithAi };
}
