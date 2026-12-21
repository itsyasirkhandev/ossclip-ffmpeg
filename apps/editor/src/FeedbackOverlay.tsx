import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FeedbackDrawer } from "./FeedbackDrawer";
import {
  FeedbackNotePopover,
  FlagHintBanner,
  type PendingFeedbackDraft,
} from "./FeedbackNotePopover";
import type { OverrideDoc } from "@clipyk/core/browser";
import type { PlayerRef } from "@remotion/player";
import {
  deleteFeedbackCommentApi,
  applyFeedbackWithAiApi,
  fetchFeedbackComments,
  isCommentVisibleAtTime,
  normalizeDragBox,
  updateFeedbackStatusApi,
  type DragPoint,
  type FeedbackBox,
  type FeedbackComment,
} from "./feedbackApi";
import {
  detectStageTargetAtPointOrBox,
  seedFromCurrentSelection,
  selectionSignature,
  type FeedbackDraftSeed,
  type FeedbackTargetSource,
} from "./feedbackTarget";

export interface FeedbackOverlayProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  playerRef: React.RefObject<PlayerRef | null>;
  fps: number;
  active: boolean;
  onExitMode: () => void;
  comments: readonly FeedbackComment[];
  onCommentCreated: (comment: FeedbackComment) => void;
  targetSource?: FeedbackTargetSource;
}

export interface FeedbackControlsProps {
  active: boolean;
  onToggle: () => void;
  comments: readonly FeedbackComment[];
  loading: boolean;
  error: string | null;
  applying?: boolean;
  applySummary?: string | null;
  applyOutcome?: "resolved" | "partial" | "unresolved" | null;
  onApplyWithAi?: () => void;
  onSeek: (timestampSec: number) => void;
  onToggleResolve: (comment: FeedbackComment) => void;
  onDelete: (id: string) => void;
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

function boxPercentStyle(
  box: FeedbackBox,
  borderColor: string,
  dashed: boolean,
): React.CSSProperties {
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

function boxTagStyle(borderColor: string): React.CSSProperties {
  return {
    position: "absolute",
    top: -18,
    left: -2,
    padding: "1px 5px",
    borderRadius: 3,
    background: borderColor,
    color: "#0b0b0e",
    fontSize: 10,
    fontWeight: 700,
    whiteSpace: "nowrap",
    pointerEvents: "none",
  };
}

function buildDraftFromSeed(seed: FeedbackDraftSeed, safeFps: number): PendingFeedbackDraft {
  const span =
    seed.endTimestampSec !== undefined
      ? Math.max(0.5, seed.endTimestampSec - seed.timestampSec)
      : 2;
  return {
    box: seed.box,
    timestampSec: seed.timestampSec,
    frame: Math.max(0, Math.round(seed.timestampSec * safeFps)),
    defaultDurationSec: span.toFixed(1).replace(/\.0$/, ""),
    ...(seed.target ? { target: seed.target } : {}),
  };
}

function usePlayerFrame(playerRef: React.RefObject<PlayerRef | null>, enabled: boolean): number {
  const [frame, setFrame] = useState(() => playerRef.current?.getCurrentFrame() ?? 0);
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !enabled) return undefined;
    const onFrame = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    player.addEventListener("frameupdate", onFrame);
    return () => player.removeEventListener("frameupdate", onFrame);
  }, [playerRef, enabled]);
  return frame;
}

const OpenFeedbackBoxes: React.FC<{
  comments: readonly FeedbackComment[];
  playerRef: React.RefObject<PlayerRef | null>;
  fps: number;
}> = ({ comments, playerRef, fps }) => {
  const open = comments.filter((c) => c.status === "open");
  const frame = usePlayerFrame(playerRef, open.length > 0);
  if (open.length === 0) return null;

  const currentTimeSec = frame / (fps > 0 ? fps : 30);
  const visible = open.filter((c) => isCommentVisibleAtTime(c, currentTimeSec));
  if (visible.length === 0) return null;

  return (
    <div data-testid="open-feedback-boxes" style={passiveLayerStyle} aria-hidden="true">
      {visible.map((c) => (
        <div
          key={c.id}
          data-testid={`feedback-box-${c.id}`}
          style={boxPercentStyle(c.box, "#f43f5e", false)}
        >
          {c.target ? <span style={boxTagStyle("#f43f5e")}>{c.target.label}</span> : null}
        </div>
      ))}
    </div>
  );
};

function buildPointerDraft(
  box: FeedbackBox,
  frame: number,
  safeFps: number,
  targetSource: FeedbackTargetSource | undefined,
  endPt: DragPoint,
): PendingFeedbackDraft {
  const timeSec = frame / safeFps;
  const target = targetSource
    ? detectStageTargetAtPointOrBox(targetSource, box, timeSec, endPt)
    : undefined;
  const span =
    target?.startSec !== undefined &&
    target?.endSec !== undefined &&
    target.endSec > target.startSec
      ? (target.endSec - target.startSec).toFixed(1).replace(/\.0$/, "")
      : "2";
  return {
    box,
    timestampSec: timeSec,
    frame,
    defaultDurationSec: span,
    ...(target ? { target } : {}),
  };
}

function useStageBoxDrag(args: {
  stageRef: React.RefObject<HTMLDivElement | null>;
  playerRef: React.RefObject<PlayerRef | null>;
  safeFps: number;
  hasDraft: boolean;
  targetSource?: FeedbackTargetSource;
  onDraft: (draft: PendingFeedbackDraft) => void;
}) {
  const { stageRef, playerRef, safeFps, hasDraft, targetSource, onDraft } = args;
  const dragStartRef = useRef<DragPoint | null>(null);
  const [dragBox, setDragBox] = useState<FeedbackBox | null>(null);

  const cancelActiveDrag = useCallback(() => {
    dragStartRef.current = null;
    setDragBox(null);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || hasDraft) return;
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
    const endPt = { x: e.clientX, y: e.clientY };
    const finalBox = rect ? normalizeDragBox(start, endPt, rect) : dragBox;
    cancelActiveDrag();
    if (!finalBox) return;
    const frame = Math.max(0, Math.round(playerRef.current?.getCurrentFrame() ?? 0));
    onDraft(buildPointerDraft(finalBox, frame, safeFps, targetSource, endPt));
  };

  return { dragBox, cancelActiveDrag, handlePointerDown, handlePointerMove, handlePointerUp };
}

function useActiveFeedbackDraft(
  playerRef: React.RefObject<PlayerRef | null>,
  safeFps: number,
  targetSource?: FeedbackTargetSource,
) {
  const initialSigRef = useRef<string>(targetSource ? selectionSignature(targetSource) : "none");
  const [dismissedSig, setDismissedSig] = useState<string | null>(null);
  const [manualDraft, setManualDraft] = useState<PendingFeedbackDraft | null>(null);
  const currentSig = targetSource ? selectionSignature(targetSource) : "none";

  const timelineDraft = useMemo(() => {
    if (!targetSource || currentSig === "none") return null;
    if (currentSig === initialSigRef.current || currentSig === dismissedSig) return null;
    const seed = seedFromCurrentSelection(targetSource, 0);
    return seed ? buildDraftFromSeed(seed, safeFps) : null;
  }, [targetSource, currentSig, dismissedSig, safeFps]);

  const draft = manualDraft ?? timelineDraft;
  const existingSeed =
    !draft && targetSource
      ? seedFromCurrentSelection(
          targetSource,
          Math.max(0, (playerRef.current?.getCurrentFrame() ?? 0) / safeFps),
        )
      : null;

  const flagSelectedElement = () => {
    if (!existingSeed) return;
    playerRef.current?.pause();
    setManualDraft(buildDraftFromSeed(existingSeed, safeFps));
  };

  const flagCurrentFrame = () => {
    playerRef.current?.pause();
    const frame = Math.max(0, Math.round(playerRef.current?.getCurrentFrame() ?? 0));
    setManualDraft({
      box: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
      timestampSec: frame / safeFps,
      frame,
      defaultDurationSec: "2",
      ...(existingSeed?.target ? { target: existingSeed.target } : {}),
    });
  };

  const cancelDraft = () => {
    setManualDraft(null);
    if (timelineDraft) setDismissedSig(currentSig);
  };

  const clearDraftTarget = () => {
    if (draft) setManualDraft({ ...draft, target: undefined });
  };

  return {
    draft,
    existingTargetLabel: existingSeed?.target?.label,
    setManualDraft,
    flagSelectedElement,
    flagCurrentFrame,
    cancelDraft,
    clearDraftTarget,
  };
}

const draftPopoverKey = (draft: { timestampSec: number; target?: { id: string } }): string =>
  `${draft.timestampSec}:${draft.target?.id ?? "frame"}`;

const ActiveLayerContent: React.FC<{
  stageRef: React.RefObject<HTMLDivElement | null>;
  draft: React.ComponentProps<typeof FeedbackNotePopover>["draft"] | null;
  activeBox: { x: number; y: number; w: number; h: number } | null;
  existingTargetLabel?: string;
  onFlagSelected: () => void;
  onFlagCurrentFrame: () => void;
  onExitMode: () => void;
  onCancelDraft: () => void;
  onClearTarget: () => void;
  onCreated: (c: FeedbackComment) => void;
}> = ({
  stageRef,
  draft,
  activeBox,
  existingTargetLabel,
  onFlagSelected,
  onFlagCurrentFrame,
  onExitMode,
  onCancelDraft,
  onClearTarget,
  onCreated,
}) => (
  <>
    {activeBox ? <div style={boxPercentStyle(activeBox, "#f59e0b", true)} /> : null}
    {draft ? (
      <FeedbackNotePopover
        key={draftPopoverKey(draft)}
        draft={draft}
        stageRef={stageRef}
        onCancel={onCancelDraft}
        onExitMode={onExitMode}
        onClearTarget={onClearTarget}
        onCreated={onCreated}
      />
    ) : (
      <FlagHintBanner
        targetLabel={existingTargetLabel}
        onFlagSelected={onFlagSelected}
        onFlagCurrentFrame={onFlagCurrentFrame}
        onExitMode={onExitMode}
      />
    )}
  </>
);

const ActiveFeedbackLayer: React.FC<{
  stageRef: React.RefObject<HTMLDivElement | null>;
  playerRef: React.RefObject<PlayerRef | null>;
  fps: number;
  onExitMode: () => void;
  onCommentCreated: (comment: FeedbackComment) => void;
  targetSource?: FeedbackTargetSource;
}> = ({ stageRef, playerRef, fps, onExitMode, onCommentCreated, targetSource }) => {
  const safeFps = fps > 0 ? fps : 30;
  const {
    draft,
    existingTargetLabel,
    setManualDraft,
    flagSelectedElement,
    flagCurrentFrame,
    cancelDraft,
    clearDraftTarget,
  } = useActiveFeedbackDraft(playerRef, safeFps, targetSource);
  const { dragBox, cancelActiveDrag, handlePointerDown, handlePointerMove, handlePointerUp } =
    useStageBoxDrag({
      stageRef,
      playerRef,
      safeFps,
      hasDraft: draft !== null,
      targetSource,
      onDraft: setManualDraft,
    });

  return (
    <div
      data-testid="feedback-drag-layer"
      style={overlayLayerStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelActiveDrag}
      onLostPointerCapture={cancelActiveDrag}
    >
      <ActiveLayerContent
        stageRef={stageRef}
        draft={draft}
        activeBox={dragBox ?? draft?.box ?? null}
        existingTargetLabel={existingTargetLabel}
        onFlagSelected={flagSelectedElement}
        onFlagCurrentFrame={flagCurrentFrame}
        onExitMode={onExitMode}
        onCancelDraft={cancelDraft}
        onClearTarget={clearDraftTarget}
        onCreated={onCommentCreated}
      />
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
  targetSource,
}) => (
  <>
    <OpenFeedbackBoxes comments={comments} playerRef={playerRef} fps={fps} />
    {active ? (
      <ActiveFeedbackLayer
        stageRef={stageRef}
        playerRef={playerRef}
        fps={fps}
        onExitMode={onExitMode}
        onCommentCreated={onCommentCreated}
        targetSource={targetSource}
      />
    ) : null}
  </>
);

const AiWorkingPill: React.FC<{ openCount: number }> = ({ openCount }) => (
  <span
    data-testid="feedback-ai-working-pill"
    role="status"
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      height: 24,
      padding: "0 9px",
      borderRadius: "var(--radius-md)",
      background: "rgba(91, 140, 255, 0.14)",
      border: "1px solid var(--accent-select)",
      color: "var(--focus-ring)",
      fontSize: 11,
      fontWeight: 600,
      whiteSpace: "nowrap",
      flexShrink: 0,
    }}
  >
    <span className="clipyk-ai-working-dot" aria-hidden="true" />
    AI working on {openCount} {openCount === 1 ? "fix" : "fixes"}…
  </span>
);

const FeedbackBarButtons: React.FC<{
  active: boolean;
  applying?: boolean;
  openCount: number;
  openList: boolean;
  listButtonRef: React.RefObject<HTMLButtonElement>;
  onToggleFlag: () => void;
  onToggleList: () => void;
}> = ({ active, applying, openCount, openList, listButtonRef, onToggleFlag, onToggleList }) => (
  <>
    <button
      type="button"
      data-testid="feedback-flag-toggle"
      className="clipyk-btn clipyk-btn-sm"
      onClick={onToggleFlag}
      aria-pressed={active}
      title="Draw a box on the video or click a timeline element (graphic, SFX, logo, zoom) to leave a fix note for the AI"
      style={{
        cursor: "pointer",
        width: "auto",
        height: 24,
        padding: "0 10px",
        whiteSpace: "nowrap",
        flexShrink: 0,
        ...(active ? { borderColor: "#f59e0b", color: "#fbbf24" } : {}),
      }}
    >
      {active ? "Flagging…" : "Flag frame"}
    </button>
    <button
      ref={listButtonRef}
      type="button"
      data-testid="feedback-list-toggle"
      className="clipyk-btn clipyk-btn-sm"
      onClick={onToggleList}
      aria-expanded={openList}
      style={{
        cursor: "pointer",
        width: "auto",
        height: 24,
        padding: "0 10px",
        whiteSpace: "nowrap",
        flexShrink: 0,
        ...(applying ? { borderColor: "var(--accent-select)", color: "var(--focus-ring)" } : {}),
      }}
    >
      Notes ({openCount})
    </button>
  </>
);

export const FeedbackBarControls: React.FC<FeedbackControlsProps> = (props) => {
  const [openList, setOpenList] = useState(false);
  const listButtonRef = useRef<HTMLButtonElement>(null);
  const openCount = props.comments.filter((c) => c.status === "open").length;

  return (
    <>
      <FeedbackBarButtons
        active={props.active}
        applying={props.applying}
        openCount={openCount}
        openList={openList}
        listButtonRef={listButtonRef}
        onToggleFlag={props.onToggle}
        onToggleList={() => setOpenList((v) => !v)}
      />
      {props.applying ? <AiWorkingPill openCount={openCount} /> : null}
      {openList ? (
        <FeedbackDrawer
          anchorRef={listButtonRef}
          comments={props.comments}
          loading={props.loading}
          error={props.error}
          applying={props.applying}
          applySummary={props.applySummary}
          applyOutcome={props.applyOutcome}
          onApplyWithAi={props.onApplyWithAi}
          onClose={() => setOpenList(false)}
          onSeek={props.onSeek}
          onToggleResolve={props.onToggleResolve}
          onDelete={props.onDelete}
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
  const [applyOutcome, setApplyOutcome] = useState<"resolved" | "partial" | "unresolved" | null>(
    null,
  );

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
        setError(err instanceof Error ? err.message : "Failed to load feedback");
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

  const toggleResolve = useCallback(async (comment: FeedbackComment) => {
    const nextStatus = comment.status === "open" ? "resolved" : "open";
    const updated = await updateFeedbackStatusApi(comment.id, nextStatus);
    setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  }, []);

  const removeComment = useCallback(async (id: string) => {
    await deleteFeedbackCommentApi(id);
    setComments((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const applyWithAi = useCallback(async () => {
    setApplying(true);
    setError(null);
    setApplySummary(null);
    setApplyOutcome(null);
    try {
      await onBeforeApply?.();
      const res = await applyFeedbackWithAiApi();
      const resolved = new Set(res.resolvedIds);
      const unresolvedMap = new Map((res.unresolvedNotes ?? []).map((u) => [u.id, u.reason]));
      const fallbackNote =
        res.resolvedIds.length === 0 && unresolvedMap.size === 0 && res.summary.trim().length > 0
          ? res.summary.trim()
          : undefined;
      let anyRemainingOpen = false;
      setComments((prev) =>
        prev.map((c) => {
          if (resolved.has(c.id)) return { ...c, status: "resolved", aiNote: undefined };
          if (c.status === "open") {
            anyRemainingOpen = true;
            const reason = unresolvedMap.get(c.id) ?? fallbackNote;
            if (reason !== undefined) return { ...c, status: "open", aiNote: reason };
          }
          return c;
        }),
      );
      const hasUnresolved =
        unresolvedMap.size > 0 || anyRemainingOpen || res.resolvedIds.length === 0;
      setApplyOutcome(
        res.resolvedIds.length > 0 ? (hasUnresolved ? "partial" : "resolved") : "unresolved",
      );
      setApplySummary(res.summary);
      onApplied?.(res.updatedDoc);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply feedback with AI");
    } finally {
      setApplying(false);
    }
  }, [onApplied, onBeforeApply]);

  return {
    comments,
    loading,
    error,
    applying,
    applySummary,
    applyOutcome,
    addComment,
    toggleResolve,
    removeComment,
    applyWithAi,
  };
}
