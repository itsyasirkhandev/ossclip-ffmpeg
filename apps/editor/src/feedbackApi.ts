import type { OverrideDoc } from "@ossclip/core/browser";

export interface FeedbackBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FeedbackTargetKind =
  | "scene"
  | "element"
  | "sfx"
  | "overlay"
  | "zoom"
  | "redaction"
  | "caption"
  | "frame";

export interface FeedbackTarget {
  kind: FeedbackTargetKind;
  id: string;
  subId?: string;
  label: string;
  startSec?: number;
  endSec?: number;
  details?: Record<string, unknown>;
}

export interface FeedbackComment {
  id: string;
  chunkId: string;
  timestampSec: number;
  endTimestampSec?: number;
  frame: number;
  box: FeedbackBox;
  note: string;
  status: "open" | "resolved";
  aiNote?: string;
  createdAt: string;
  snapshotPath?: string;
  target?: FeedbackTarget;
}

export interface DragPoint {
  x: number;
  y: number;
}

export interface StageRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

const MIN_CLICK_BOX = 0.14;
const DEFAULT_CHUNK_SEC = 20;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function normalizeDragBox(
  start: DragPoint,
  end: DragPoint,
  rect: StageRectLike,
): FeedbackBox {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0.43, y: 0.43, w: MIN_CLICK_BOX, h: MIN_CLICK_BOX };
  }
  const x1 = clamp01((start.x - rect.left) / rect.width);
  const y1 = clamp01((start.y - rect.top) / rect.height);
  const x2 = clamp01((end.x - rect.left) / rect.width);
  const y2 = clamp01((end.y - rect.top) / rect.height);
  const rawW = Math.abs(x2 - x1);
  const rawH = Math.abs(y2 - y1);
  if (rawW < 0.02 && rawH < 0.02) {
    const half = MIN_CLICK_BOX / 2;
    const x = clamp01(x1 - half);
    const y = clamp01(y1 - half);
    return {
      x,
      y,
      w: Math.min(MIN_CLICK_BOX, 1 - x),
      h: Math.min(MIN_CLICK_BOX, 1 - y),
    };
  }
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  return {
    x,
    y,
    w: Math.max(0.02, Math.min(1 - x, rawW)),
    h: Math.max(0.02, Math.min(1 - y, rawH)),
  };
}

export function chunkIdForTimestamp(timestampSec: number): string {
  const index = Math.max(0, Math.floor(Math.max(0, timestampSec) / DEFAULT_CHUNK_SEC));
  return `chunk-${String(index).padStart(4, "0")}`;
}

export function isCommentVisibleAtTime(comment: FeedbackComment, timeSec: number): boolean {
  const start = comment.timestampSec;
  const end =
    comment.endTimestampSec !== undefined && comment.endTimestampSec > start
      ? comment.endTimestampSec
      : start + 2;
  return timeSec >= start - 0.15 && timeSec <= end + 0.15;
}

export function formatFeedbackTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, "0")}`;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchFeedbackComments(): Promise<FeedbackComment[]> {
  const res = await fetch("/api/feedback");
  const data = await parseJsonOrThrow<{ comments: FeedbackComment[] }>(res);
  return Array.isArray(data.comments) ? data.comments : [];
}

export async function createFeedbackCommentApi(input: {
  chunkId: string;
  timestampSec: number;
  endTimestampSec?: number;
  frame: number;
  box: FeedbackBox;
  note: string;
  target?: FeedbackTarget;
}): Promise<FeedbackComment> {
  const res = await fetch("/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ comment: FeedbackComment }>(res);
  return data.comment;
}

export async function updateFeedbackStatusApi(
  id: string,
  status: "open" | "resolved",
): Promise<FeedbackComment> {
  const res = await fetch(`/api/feedback/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status }),
  });
  const data = await parseJsonOrThrow<{ comment: FeedbackComment }>(res);
  return data.comment;
}

export async function deleteFeedbackCommentApi(id: string): Promise<void> {
  const res = await fetch(`/api/feedback/${encodeURIComponent(id)}`, { method: "DELETE" });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export interface ApplyFeedbackResult {
  ok: boolean;
  appliedCount: number;
  resolvedIds: string[];
  unresolvedNotes?: Array<{ id: string; reason: string }>;
  summary: string;
  provider: string;
  updatedDoc?: OverrideDoc;
}

export async function applyFeedbackWithAiApi(): Promise<ApplyFeedbackResult> {
  const res = await fetch("/api/feedback/apply", { method: "POST" });
  return parseJsonOrThrow<ApplyFeedbackResult>(res);
}

export type ChunkStatus = "pending" | "rendering" | "ready" | "stale";

export interface RenderChunkItem {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  hash: string;
  status: ChunkStatus;
  outputPath?: string;
}

export interface ChunkManifestItem {
  version: number;
  updatedAt: string;
  chunks: RenderChunkItem[];
}

export interface ChunkWorkerSnapshot {
  manifest: ChunkManifestItem | null;
  running: boolean;
  playheadSec: number;
  readyCount: number;
  totalCount: number;
  activeChunkId: string | null;
  lastError: string | null;
  stitchedOutPath: string | null;
}

export async function fetchChunkSnapshot(): Promise<ChunkWorkerSnapshot> {
  const res = await fetch("/api/chunks");
  return parseJsonOrThrow<ChunkWorkerSnapshot>(res);
}

export async function startChunkRenderApi(): Promise<ChunkWorkerSnapshot> {
  const res = await fetch("/api/chunks/start", { method: "POST" });
  return parseJsonOrThrow<ChunkWorkerSnapshot>(res);
}

export async function stopChunkRenderApi(): Promise<ChunkWorkerSnapshot> {
  const res = await fetch("/api/chunks/stop", { method: "POST" });
  return parseJsonOrThrow<ChunkWorkerSnapshot>(res);
}

export async function prioritizeChunksApi(playheadSec: number): Promise<ChunkWorkerSnapshot> {
  const res = await fetch("/api/chunks/priority", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ playheadSec }),
  });
  return parseJsonOrThrow<ChunkWorkerSnapshot>(res);
}

export async function stitchChunksApi(): Promise<{
  outPath: string;
  snapshot: ChunkWorkerSnapshot;
}> {
  const res = await fetch("/api/chunks/stitch", { method: "POST" });
  return parseJsonOrThrow<{ outPath: string; snapshot: ChunkWorkerSnapshot }>(res);
}
