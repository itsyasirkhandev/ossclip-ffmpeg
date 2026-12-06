import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod/v4";

/**
 * A phrase every ossclip planner prompt carries and a person's own chat
 * almost never does. Both CLI providers build their prompt from this constant,
 * so the Claude backlog detector cannot drift from what they send.
 */
export const OSSCLIP_PROMPT_MARKER = "No markdown fences, no commentary, no tool use";

/**
 * `OSSCLIP_KEEP_LLM_SESSIONS=1` keeps CLI sessions for debugging. Parsed
 * strictly so a typo never silently re-enables session clutter.
 */
export function keepLlmSessions(env: NodeJS.ProcessEnv): boolean {
  return z.enum(["1", "true"]).safeParse(env.OSSCLIP_KEEP_LLM_SESSIONS?.trim().toLowerCase())
    .success;
}

/** agy's per-user store. Measured on agy 1.1.x (§157). */
export function agyStoreDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.HOME || homedir(), ".gemini", "antigravity-cli");
}

const AGY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isAgyConversationId(id: string): boolean {
  return AGY_ID.test(id);
}

/** Every file and directory agy keeps for one conversation; empty for non-UUIDs. */
export function agyConversationPaths(storeDir: string, id: string): string[] {
  if (!isAgyConversationId(id)) return [];
  return [
    join(storeDir, "conversations", `${id}.db`),
    join(storeDir, "brain", id),
    join(storeDir, "annotations", `${id}.pbtxt`),
    join(storeDir, "presence", `${id}.lock`),
    join(storeDir, "implicit", `${id}.pb`),
  ];
}

const AGY_INDEX_TABLES = ["conversation_summaries", "conversations_fts", "conversation_parents"];

function shouldKeepHistoryLine(line: string, ids: ReadonlySet<string>): boolean {
  if (!line.trim()) return true;
  try {
    const row = JSON.parse(line) as { conversationId?: unknown };
    return !(typeof row.conversationId === "string" && ids.has(row.conversationId));
  } catch {
    return true;
  }
}

/** `history.jsonl` without lines belonging to `ids`. Non-JSON lines are kept. */
export function dropAgyHistoryLines(text: string, ids: ReadonlySet<string>): string {
  return text
    .split("\n")
    .filter((line) => shouldKeepHistoryLine(line, ids))
    .join("\n");
}

function readVarint(buf: Uint8Array, at: number): [value: number, next: number] | null {
  let value = 0;
  let shift = 0;
  for (let i = at; i < buf.length && shift < 35; i++) {
    const byte = buf[i]!;
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [value, i + 1];
    shift += 7;
  }
  return null;
}

const FIELD1_LEN_TAG = (1 << 3) | 2;

function readField1Bytes(buf: Uint8Array, at: number): { slice: Uint8Array; end: number } | null {
  const tag = readVarint(buf, at);
  if (!tag || tag[0] !== FIELD1_LEN_TAG) return null;
  const len = readVarint(buf, tag[1]);
  if (!len) return null;
  const end = len[1] + len[0];
  if (end > buf.length) return null;
  return { slice: buf.subarray(len[1], end), end };
}

/**
 * `jetbox_summaries_proto.pb` without the entries for `ids`, or null when the
 * bytes do not match agy's `map<string, Summary>` wire shape (§157).
 */
export function dropAgySummaryEntries(
  buf: Uint8Array,
  ids: ReadonlySet<string>,
): Uint8Array | null {
  const keep: Uint8Array[] = [];
  let at = 0;
  while (at < buf.length) {
    const outer = readField1Bytes(buf, at);
    if (!outer) return null;
    const keyField = readField1Bytes(outer.slice, 0);
    if (!keyField) return null;
    const key = Buffer.from(keyField.slice).toString("utf8");
    if (!isAgyConversationId(key)) return null;
    if (!ids.has(key)) keep.push(buf.subarray(at, outer.end));
    at = outer.end;
  }
  return Buffer.concat(keep);
}

export type AgyDeleteResult = { deleted: string[] } | { skipped: string };

function loadNodeSqlite(): typeof import("node:sqlite") | undefined {
  try {
    return process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined;
  } catch {
    return undefined;
  }
}

function deleteAgyIndexRows(
  dbPath: string,
  valid: readonly string[],
): { ok: true } | { skipped: string } {
  const sqlite = loadNodeSqlite();
  if (!sqlite?.DatabaseSync) {
    return { skipped: "node:sqlite is unavailable (needs Node 22.13+)" };
  }
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    const rows = db.prepare("SELECT name FROM sqlite_master").all() as { name: string }[];
    const tables = new Set(rows.map((r) => r.name));
    if (!tables.has("conversation_summaries")) {
      return { skipped: "unknown agy store layout (no conversation_summaries table)" };
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const table of AGY_INDEX_TABLES) {
        if (!tables.has(table)) continue;
        const del = db.prepare(`DELETE FROM ${table} WHERE conversation_id = ?`);
        for (const id of valid) del.run(id);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { ok: true };
  } finally {
    db.close();
  }
}

async function rewriteFileAtomic(path: string, content: string | Uint8Array): Promise<void> {
  const tmp = `${path}.ossclip-${process.pid}.tmp`;
  await writeFile(tmp, content, { mode: 0o600 });
  await rename(tmp, path);
}

async function prepareSummaryRewrite(
  storeDir: string,
  idSet: ReadonlySet<string>,
): Promise<{ path: string; before: Uint8Array; after: Uint8Array } | null | "invalid"> {
  const summariesPath = join(storeDir, "jetbox_summaries_proto.pb");
  if (!existsSync(summariesPath)) return null;
  const before = await readFile(summariesPath);
  const after = dropAgySummaryEntries(before, idSet);
  return after ? { path: summariesPath, before, after } : "invalid";
}

async function pruneAgyFilesAndHistory(
  storeDir: string,
  valid: readonly string[],
  idSet: ReadonlySet<string>,
): Promise<void> {
  for (const id of valid) {
    for (const p of agyConversationPaths(storeDir, id)) {
      await rm(p, { recursive: true, force: true });
    }
  }
  const historyPath = join(storeDir, "history.jsonl");
  if (!existsSync(historyPath)) return;
  const before = await readFile(historyPath, "utf8");
  const after = dropAgyHistoryLines(before, idSet);
  if (after !== before) await rewriteFileAtomic(historyPath, after);
}

/**
 * Delete conversations agy saved for ossclip's own calls. Best effort: never
 * throws, and all-or-nothing around the index so an unknown layout or locked
 * DB leaves the store untouched.
 */
export async function deleteAgyConversations(
  storeDir: string,
  ids: readonly string[],
): Promise<AgyDeleteResult> {
  try {
    const valid = [...new Set(ids)].filter(isAgyConversationId);
    if (valid.length === 0) return { skipped: "no conversation ids" };
    const dbPath = join(storeDir, "conversation_summaries.db");
    if (!existsSync(dbPath)) return { skipped: "unknown agy store layout (no index DB)" };

    const idSet = new Set(valid);
    const summaries = await prepareSummaryRewrite(storeDir, idSet);
    if (summaries === "invalid") return { skipped: "unknown agy store layout (summary file)" };

    const dbResult = deleteAgyIndexRows(dbPath, valid);
    if ("skipped" in dbResult) return dbResult;

    if (summaries && summaries.after.length !== summaries.before.length) {
      await rewriteFileAtomic(summaries.path, summaries.after);
    }
    await pruneAgyFilesAndHistory(storeDir, valid, idSet);
    return { deleted: valid };
  } catch (err) {
    return { skipped: err instanceof Error ? err.message : String(err) };
  }
}

function extractUserMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c: { text?: unknown }) => (typeof c?.text === "string" ? c.text : ""))
    .join("");
}

function isOssclipClaudeUserLine(line: string): boolean {
  if (!line.includes(OSSCLIP_PROMPT_MARKER)) return false;
  try {
    const row = JSON.parse(line) as {
      type?: unknown;
      entrypoint?: unknown;
      message?: { role?: unknown; content?: unknown };
    };
    if (row.type !== "user" || row.entrypoint !== "sdk-cli") return false;
    return extractUserMessageText(row.message?.content).includes(OSSCLIP_PROMPT_MARKER);
  } catch {
    return false;
  }
}

/**
 * Whether a Claude Code session JSONL is one of ossclip's calls. Requires both
 * `sdk-cli` entrypoint and `OSSCLIP_PROMPT_MARKER` in a user message.
 */
export function isOssclipClaudeSession(jsonl: string): boolean {
  if (!jsonl.includes('"entrypoint":"sdk-cli"')) return false;
  return jsonl.split("\n").some(isOssclipClaudeUserLine);
}
