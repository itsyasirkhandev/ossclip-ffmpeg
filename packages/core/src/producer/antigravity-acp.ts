import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { errorMessage } from "./cli-common";
import type { LlmMediaInput } from "./provider";

const AGY_ACP_TIMEOUT_MS = 120_000;

interface AcpTextBlock {
  type: "text";
  text: string;
}

interface AcpResourceBlock {
  type: "resource";
  resource: {
    uri: string;
    mimeType: string;
    blob: string;
  };
}

type AcpContentBlock = AcpTextBlock | AcpResourceBlock;

export interface AcpPromptRequest {
  bin: string;
  prompt: string;
  media: readonly LlmMediaInput[];
  cwd?: string;
  timeoutMs?: number;
  spawnFn?: AcpSpawnFn;
}

export interface AcpPromptResult {
  text: string;
  sessionId?: string;
  stopReason?: string;
}

export type AcpSpawnFn = (
  bin: string,
  args: readonly string[],
  opts: { cwd: string },
) => ChildProcessWithoutNullStreams;

interface JsonRpcPending {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

interface AcpSessionState {
  pending: Map<number, JsonRpcPending>;
  chunks: string[];
  stderrTail: string;
  writeLine: (payload: Record<string, unknown>) => void;
}

function defaultSpawnAcp(
  bin: string,
  args: readonly string[],
  opts: { cwd: string },
): ChildProcessWithoutNullStreams {
  return spawn(bin, [...args], {
    cwd: opts.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

async function buildMediaResourceBlock(media: LlmMediaInput): Promise<AcpResourceBlock> {
  const bytes = await readFile(media.filePath);
  const uri = pathToFileURL(path.resolve(media.filePath)).href;
  return {
    type: "resource",
    resource: {
      uri,
      mimeType: media.mimeType,
      blob: bytes.toString("base64"),
    },
  };
}

function textFromContent(content: unknown): string {
  if (Array.isArray(content)) {
    return content
      .map((item) =>
        item && typeof item === "object" ? (item as Record<string, unknown>) : undefined,
      )
      .filter(
        (rec): rec is Record<string, unknown> =>
          rec?.type === "text" && typeof rec.text === "string",
      )
      .map((rec) => rec.text as string)
      .join("");
  }
  if (content && typeof content === "object") {
    const text = (content as Record<string, unknown>).text;
    return typeof text === "string" ? text : "";
  }
  return "";
}

function extractAcpChunkText(params: unknown): string {
  const update =
    params && typeof params === "object" ? (params as Record<string, unknown>).update : undefined;
  if (!update || typeof update !== "object") return "";
  const rec = update as Record<string, unknown>;
  return rec.sessionUpdate === "agent_message_chunk" ? textFromContent(rec.content) : "";
}

function handleServerRequest(state: AcpSessionState, id: number | string, method: string): void {
  if (method === "session/request_permission") {
    state.writeLine({
      jsonrpc: "2.0",
      id,
      result: { outcome: { outcome: "cancelled" } },
    });
    return;
  }
  state.writeLine({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Unsupported ACP client method: ${method}` },
  });
}

function settlePendingResponse(state: AcpSessionState, msg: Record<string, unknown>): void {
  const entry = state.pending.get(msg.id as number);
  if (!entry) return;
  state.pending.delete(msg.id as number);
  if (msg.error && typeof msg.error === "object") {
    const errRec = msg.error as Record<string, unknown>;
    const message = typeof errRec.message === "string" ? errRec.message : JSON.stringify(msg.error);
    entry.reject(new Error(`agy acp error: ${message}`));
    return;
  }
  const result =
    msg.result && typeof msg.result === "object" ? (msg.result as Record<string, unknown>) : {};
  entry.resolve(result);
}

function parseJsonRecord(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function handleAcpLine(state: AcpSessionState, line: string): void {
  const msg = parseJsonRecord(line);
  if (!msg) return;
  if (typeof msg.method === "string" && msg.id !== undefined) {
    handleServerRequest(state, msg.id as number | string, msg.method);
    return;
  }
  if (msg.method === "session/update") {
    const chunk = extractAcpChunkText(msg.params);
    if (chunk) state.chunks.push(chunk);
    return;
  }
  if (typeof msg.id === "number") settlePendingResponse(state, msg);
}

function rejectAllPending(state: AcpSessionState, err: Error): void {
  for (const [, entry] of state.pending) {
    entry.reject(err);
  }
  state.pending.clear();
}

function attachProcessListeners(
  child: ChildProcessWithoutNullStreams,
  state: AcpSessionState,
): void {
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      handleAcpLine(state, line);
      nl = buffer.indexOf("\n");
    }
  });
  child.stderr.on("data", (chunk: Buffer | string) => {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    state.stderrTail = (state.stderrTail + text).slice(-2000);
  });
  child.on("error", (err) => {
    rejectAllPending(state, new Error(`agy acp spawn failed: ${errorMessage(err)}`));
  });
  child.on("close", (code, signal) => {
    if (buffer.trim()) handleAcpLine(state, buffer);
    if (state.pending.size === 0) return;
    const detail = state.stderrTail.trim() || `exit code ${code ?? "null"} (${signal ?? "none"})`;
    rejectAllPending(state, new Error(`agy acp exited unexpectedly: ${detail}`));
  });
}

function createRequester(state: AcpSessionState) {
  let nextId = 1;
  return (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      state.pending.set(id, { resolve, reject });
      state.writeLine({ jsonrpc: "2.0", id, method, params });
    });
  };
}

export async function runAgyAcpPrompt(req: AcpPromptRequest): Promise<AcpPromptResult> {
  const cwd = req.cwd ?? tmpdir();
  const timeoutMs = req.timeoutMs ?? AGY_ACP_TIMEOUT_MS;
  const spawnFn = req.spawnFn ?? defaultSpawnAcp;
  const mediaBlocks = await Promise.all(req.media.map(buildMediaResourceBlock));
  const child = spawnFn(req.bin, ["acp"], { cwd });

  const state: AcpSessionState = {
    pending: new Map(),
    chunks: [],
    stderrTail: "",
    writeLine: (payload) => {
      if (!child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    },
  };
  attachProcessListeners(child, state);
  const request = createRequester(state);

  const timer = setTimeout(() => {
    rejectAllPending(state, new Error(`agy acp timed out after ${timeoutMs}ms`));
    child.kill("SIGKILL");
  }, timeoutMs);

  try {
    await request("initialize", {
      protocolVersion: 1,
      clientInfo: { name: "clipyk", version: "1.0.0" },
      clientCapabilities: {},
    });
    const sessionRes = await request("session/new", { cwd, mcpServers: [] });
    const sessionId = typeof sessionRes.sessionId === "string" ? sessionRes.sessionId : undefined;
    if (!sessionId) {
      throw new Error("agy acp session/new did not return a sessionId");
    }
    const promptBlocks: AcpContentBlock[] = [...mediaBlocks, { type: "text", text: req.prompt }];
    const promptRes = await request("session/prompt", { sessionId, prompt: promptBlocks });
    const stopReason = typeof promptRes.stopReason === "string" ? promptRes.stopReason : undefined;
    return { text: state.chunks.join(""), sessionId, stopReason };
  } finally {
    clearTimeout(timer);
    if (!child.stdin.destroyed) child.stdin.end();
    if (!child.killed) child.kill();
  }
}
