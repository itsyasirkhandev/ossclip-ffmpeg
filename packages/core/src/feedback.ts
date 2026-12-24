import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod/v4";
import { run } from "./exec";

const FEEDBACK_FILENAME = "feedback.json";

const UnitCoordSchema = z.number().finite().min(0).max(1);
const PositiveUnitSpanSchema = z.number().finite().gt(0).max(1);

export const FeedbackBoxSchema = z.object({
  x: UnitCoordSchema,
  y: UnitCoordSchema,
  w: PositiveUnitSpanSchema,
  h: PositiveUnitSpanSchema,
});
export type FeedbackBox = z.infer<typeof FeedbackBoxSchema>;

export const FeedbackStatusSchema = z.enum(["open", "resolved"]);
export type FeedbackStatus = z.infer<typeof FeedbackStatusSchema>;

export const FeedbackTargetKindSchema = z.enum([
  "scene",
  "element",
  "sfx",
  "overlay",
  "zoom",
  "redaction",
  "caption",
  "frame",
]);
export type FeedbackTargetKind = z.infer<typeof FeedbackTargetKindSchema>;

export const FeedbackTargetSchema = z.object({
  kind: FeedbackTargetKindSchema,
  id: z.string().min(1),
  subId: z.string().min(1).optional(),
  label: z.string().min(1),
  startSec: z.number().nonnegative().optional(),
  endSec: z.number().nonnegative().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type FeedbackTarget = z.infer<typeof FeedbackTargetSchema>;

export const FeedbackCommentSchema = z.object({
  id: z.string().min(1),
  chunkId: z.string().min(1),
  timestampSec: z.number().nonnegative(),
  endTimestampSec: z.number().nonnegative().optional(),
  frame: z.number().int().nonnegative(),
  box: FeedbackBoxSchema,
  note: z.string().min(1),
  aiNote: z.string().min(1).optional(),
  status: FeedbackStatusSchema,
  createdAt: z.string().min(1),
  snapshotPath: z.string().min(1).optional(),
  target: FeedbackTargetSchema.optional(),
});
export type FeedbackComment = z.infer<typeof FeedbackCommentSchema>;

export const FeedbackFileSchema = z.object({
  version: z.literal(1),
  comments: z.array(FeedbackCommentSchema),
});
export type FeedbackFile = z.infer<typeof FeedbackFileSchema>;

export interface AddFeedbackCommentInput {
  id?: string;
  chunkId: string;
  timestampSec: number;
  endTimestampSec?: number;
  frame: number;
  box: FeedbackBox;
  note: string;
  createdAt?: string;
  snapshotPath?: string;
  target?: FeedbackTarget;
}

export interface UpdateFeedbackCommentPatch {
  status?: FeedbackStatus;
  note?: string;
  snapshotPath?: string;
  aiNote?: string | null;
}

function feedbackFilePath(workDir: string): string {
  return join(workDir, FEEDBACK_FILENAME);
}

export async function loadFeedbackFile(workDir: string): Promise<FeedbackFile> {
  const filePath = feedbackFilePath(workDir);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") {
      return { version: 1, comments: [] };
    }
    throw err;
  }
  const parsed: unknown = JSON.parse(raw);
  return FeedbackFileSchema.parse(parsed);
}

export async function saveFeedbackFile(workDir: string, doc: FeedbackFile): Promise<void> {
  const validated = FeedbackFileSchema.parse(doc);
  await mkdir(workDir, { recursive: true });
  const filePath = feedbackFilePath(workDir);
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  await rename(tmpPath, filePath);
}

export async function addFeedbackComment(
  workDir: string,
  input: AddFeedbackCommentInput,
): Promise<FeedbackComment> {
  const comment = FeedbackCommentSchema.parse({
    id: input.id ?? `fb_${randomUUID().slice(0, 8)}`,
    chunkId: input.chunkId,
    timestampSec: input.timestampSec,
    ...(input.endTimestampSec !== undefined ? { endTimestampSec: input.endTimestampSec } : {}),
    frame: input.frame,
    box: input.box,
    note: input.note,
    status: "open",
    createdAt: input.createdAt ?? new Date().toISOString(),
    ...(input.snapshotPath !== undefined ? { snapshotPath: input.snapshotPath } : {}),
    ...(input.target !== undefined ? { target: input.target } : {}),
  });

  const doc = await loadFeedbackFile(workDir);
  const next: FeedbackFile = {
    version: 1,
    comments: [...doc.comments, comment],
  };
  await saveFeedbackFile(workDir, next);
  return comment;
}

export async function updateFeedbackComment(
  workDir: string,
  id: string,
  patch: UpdateFeedbackCommentPatch,
): Promise<FeedbackComment | null> {
  const doc = await loadFeedbackFile(workDir);
  const idx = doc.comments.findIndex((c) => c.id === id);
  if (idx === -1) return null;

  const existing = doc.comments[idx];
  if (existing === undefined) return null;

  const base = {
    ...existing,
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.snapshotPath !== undefined ? { snapshotPath: patch.snapshotPath } : {}),
  };
  if (patch.aiNote === null) {
    delete base.aiNote;
  } else if (patch.aiNote !== undefined) {
    base.aiNote = patch.aiNote;
  }
  const updated = FeedbackCommentSchema.parse(base);

  const comments = [...doc.comments];
  comments[idx] = updated;
  await saveFeedbackFile(workDir, { version: 1, comments });
  return updated;
}

export async function resolveFeedbackComment(
  workDir: string,
  id: string,
): Promise<FeedbackComment | null> {
  return updateFeedbackComment(workDir, id, { status: "resolved" });
}

export async function deleteFeedbackComment(workDir: string, id: string): Promise<boolean> {
  const doc = await loadFeedbackFile(workDir);
  const filtered = doc.comments.filter((c) => c.id !== id);
  if (filtered.length === doc.comments.length) return false;
  await saveFeedbackFile(workDir, { version: 1, comments: filtered });
  return true;
}

export async function renderAnnotatedFrame(
  ffmpegPath: string,
  videoPath: string,
  timestampSec: number,
  box: FeedbackBox,
  outPngPath: string,
): Promise<string> {
  if (!Number.isFinite(timestampSec) || timestampSec < 0) {
    throw new Error(
      `timestampSec must be a non-negative finite number, got ${String(timestampSec)}`,
    );
  }

  const validBox = FeedbackBoxSchema.parse(box);
  await mkdir(dirname(outPngPath), { recursive: true });

  const xExpr = `iw*${validBox.x.toFixed(6)}`;
  const yExpr = `ih*${validBox.y.toFixed(6)}`;
  const wExpr = `iw*${validBox.w.toFixed(6)}`;
  const hExpr = `ih*${validBox.h.toFixed(6)}`;

  const drawboxFilter = [
    `drawbox=x=${xExpr}:y=${yExpr}:w=${wExpr}:h=${hExpr}:color=0xFF3B30@0.95:t=4`,
    `drawbox=x=${xExpr}:y=${yExpr}:w=${wExpr}:h=${hExpr}:color=0xFF9F0A@0.18:t=fill`,
  ].join(",");

  await run(ffmpegPath, [
    "-y",
    "-ss",
    timestampSec.toFixed(3),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-vf",
    drawboxFilter,
    outPngPath,
  ]);

  return outPngPath;
}
