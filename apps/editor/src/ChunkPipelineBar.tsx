import React, { useCallback, useEffect, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import {
  fetchChunkSnapshot,
  formatFeedbackTime,
  prioritizeChunksApi,
  startChunkRenderApi,
  stitchChunksApi,
  stopChunkRenderApi,
  type ChunkStatus,
  type ChunkWorkerSnapshot,
  type RenderChunkItem,
} from "./feedbackApi";

export interface ChunkPipelineBarProps {
  playerRef: React.RefObject<PlayerRef | null>;
  fps: number;
}

const POLL_INTERVAL_MS = 1500;

const barContainerStyle: React.CSSProperties = {
  position: "absolute",
  left: 10,
  right: 10,
  bottom: 10,
  zIndex: 6,
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "5px 10px",
  background: "rgba(17, 17, 22, 0.86)",
  backdropFilter: "blur(8px)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-hud)",
  color: "var(--text-primary)",
  fontSize: 11,
};

const stripStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: 2,
  height: 14,
};

const counterStyle: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  fontSize: 11,
  color: "var(--text-secondary)",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

const statusNoteStyle: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-muted)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const errorTextStyle: React.CSSProperties = {
  fontSize: 11,
  lineHeight: 1.3,
  color: "var(--accent-danger)",
  maxWidth: 260,
  whiteSpace: "normal",
  overflowWrap: "break-word",
  flexShrink: 1,
};

function toErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function chunkStatusColor(status: ChunkStatus): string {
  switch (status) {
    case "ready":
      return "#10b981";
    case "rendering":
      return "#f59e0b";
    case "stale":
      return "#f43f5e";
    case "pending":
      return "#526075";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function chunkProgressSummary(snapshot: ChunkWorkerSnapshot | null): string {
  if (snapshot === null) return "0/0 cached";
  return `${snapshot.readyCount}/${snapshot.totalCount} cached`;
}

function chunkTooltip(chunk: RenderChunkItem): string {
  return `${chunk.id} (${formatFeedbackTime(chunk.startSec)}–${formatFeedbackTime(chunk.endSec)}) · ${chunk.status}`;
}

function chunkSegmentStyle(chunk: RenderChunkItem, isActive: boolean): React.CSSProperties {
  return {
    flex: Math.max(0.1, chunk.endSec - chunk.startSec),
    minWidth: 6,
    height: "100%",
    padding: 0,
    border: isActive ? "1px solid #fef08a" : "none",
    borderRadius: 2,
    background: chunkStatusColor(chunk.status),
    cursor: "pointer",
  };
}

function actionBtnStyle(disabled: boolean, accent?: string): React.CSSProperties {
  return {
    cursor: disabled ? "not-allowed" : "pointer",
    width: "auto",
    height: 24,
    padding: "0 10px",
    whiteSpace: "nowrap",
    flexShrink: 0,
    ...(accent ? { borderColor: accent, color: accent } : {}),
  };
}

interface PipelineView {
  chunks: readonly RenderChunkItem[];
  activeChunkId: string | null;
  canStitch: boolean;
  visibleError: string | null;
}

function derivePipelineView(
  snapshot: ChunkWorkerSnapshot | null,
  error: string | null,
  stitching: boolean,
): PipelineView {
  if (snapshot === null) {
    return { chunks: [], activeChunkId: null, canStitch: false, visibleError: error };
  }
  const chunks = snapshot.manifest ? snapshot.manifest.chunks : [];
  const canStitch =
    !stitching && snapshot.totalCount > 0 && snapshot.readyCount === snapshot.totalCount;
  return {
    chunks,
    activeChunkId: snapshot.activeChunkId,
    canStitch,
    visibleError: error ?? snapshot.lastError,
  };
}

function fetchAndApplySnapshot(
  isActive: () => boolean,
  onSnapshot: (next: ChunkWorkerSnapshot) => void,
  onError: (msg: string) => void,
  fallback: string,
  onDone?: () => void,
): void {
  void fetchChunkSnapshot()
    .then((next) => {
      if (isActive()) onSnapshot(next);
    })
    .catch((err) => {
      if (isActive()) onError(toErrorMessage(err, fallback));
    })
    .finally(() => {
      if (isActive()) onDone?.();
    });
}

const ChunkStrip: React.FC<{
  chunks: readonly RenderChunkItem[];
  activeChunkId: string | null;
  loading: boolean;
  onSelectChunk: (chunk: RenderChunkItem) => void;
}> = ({ chunks, activeChunkId, loading, onSelectChunk }) => (
  <div data-testid="chunk-strip" style={stripStyle}>
    {chunks.length === 0 ? (
      <span style={statusNoteStyle}>{loading ? "Loading chunks…" : "No chunks yet"}</span>
    ) : (
      chunks.map((chunk) => {
        const label = chunkTooltip(chunk);
        return (
          <button
            key={chunk.id}
            type="button"
            title={label}
            aria-label={label}
            onClick={() => onSelectChunk(chunk)}
            style={chunkSegmentStyle(chunk, chunk.id === activeChunkId)}
          />
        );
      })
    )}
  </div>
);

function useChunkPipelineState() {
  const [snapshot, setSnapshot] = useState<ChunkWorkerSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [stitching, setStitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applySnapshot = useCallback((next: ChunkWorkerSnapshot) => {
    setSnapshot(next);
    setError(null);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchAndApplySnapshot(
      () => active,
      applySnapshot,
      setError,
      "Could not load chunks",
      () => setLoading(false),
    );
    return () => {
      active = false;
    };
  }, [applySnapshot]);

  const isRunning = snapshot?.running ?? false;

  useEffect(() => {
    if (!isRunning) return;
    let active = true;
    const timer = window.setInterval(() => {
      fetchAndApplySnapshot(() => active, applySnapshot, setError, "Could not refresh chunks");
    }, POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [applySnapshot, isRunning]);

  const toggleWorker = useCallback(() => {
    setToggling(true);
    const req = isRunning ? stopChunkRenderApi() : startChunkRenderApi();
    void req
      .then(applySnapshot)
      .catch((err) => setError(toErrorMessage(err, "Unable to update background render. Check the server connection and try again.")))
      .finally(() => setToggling(false));
  }, [applySnapshot, isRunning]);

  const prioritizeChunk = useCallback(
    (startSec: number) => {
      void prioritizeChunksApi(startSec)
        .then(applySnapshot)
        .catch((err) => setError(toErrorMessage(err, "Could not prioritize chunk")));
    },
    [applySnapshot],
  );

  const triggerStitch = useCallback(() => {
    setStitching(true);
    void stitchChunksApi()
      .then((res) => applySnapshot(res.snapshot))
      .catch((err) => setError(toErrorMessage(err, "Fast export failed. Check the output path and try again.")))
      .finally(() => setStitching(false));
  }, [applySnapshot]);

  return {
    snapshot,
    loading,
    toggling,
    stitching,
    error,
    isRunning,
    toggleWorker,
    prioritizeChunk,
    triggerStitch,
  };
}

export const ChunkPipelineBar: React.FC<ChunkPipelineBarProps> = ({ playerRef, fps }) => {
  const state = useChunkPipelineState();
  const { snapshot, isRunning, toggling, stitching } = state;
  const view = derivePipelineView(snapshot, state.error, stitching);
  const toggleAccent = isRunning ? "#f59e0b" : undefined;
  const stitchAccent = view.canStitch ? "#10b981" : undefined;

  const handleSelectChunk = useCallback(
    (chunk: RenderChunkItem) => {
      const safeFps = fps > 0 ? fps : 30;
      playerRef.current?.seekTo(Math.round(chunk.startSec * safeFps));
      state.prioritizeChunk(chunk.startSec);
    },
    [fps, playerRef, state.prioritizeChunk],
  );

  return (
    <div style={barContainerStyle}>
      <button
        type="button"
        data-testid="chunk-worker-toggle"
        className="ossclip-btn ossclip-btn-sm"
        disabled={toggling}
        aria-pressed={isRunning}
        onClick={state.toggleWorker}
        style={actionBtnStyle(toggling, toggleAccent)}
      >
        {isRunning ? "Pause Bg" : "Bg Render"}
      </button>
      <ChunkStrip
        chunks={view.chunks}
        activeChunkId={view.activeChunkId}
        loading={state.loading}
        onSelectChunk={handleSelectChunk}
      />
      <span style={counterStyle}>{chunkProgressSummary(snapshot)}</span>
      <span
        role="alert"
        style={
          view.visibleError
            ? errorTextStyle
            : { ...errorTextStyle, position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" }
        }
      >
        {view.visibleError ?? ""}
      </span>
      <button
        type="button"
        data-testid="chunk-stitch-btn"
        className="ossclip-btn ossclip-btn-sm"
        disabled={!view.canStitch}
        onClick={state.triggerStitch}
        style={actionBtnStyle(!view.canStitch, stitchAccent)}
      >
        {stitching ? "Exporting…" : "Fast Export"}
      </button>
    </div>
  );
};
