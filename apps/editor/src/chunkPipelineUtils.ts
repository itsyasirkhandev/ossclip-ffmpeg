import type { ChunkStatus, ChunkWorkerSnapshot } from "./feedbackApi";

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
