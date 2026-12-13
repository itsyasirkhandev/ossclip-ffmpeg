import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod/v4";
import { AntigravityProvider } from "../src/producer/antigravity";
import { runAgyAcpPrompt, type AcpSpawnFn } from "../src/producer/antigravity-acp";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function createMockAcpProcess(
  onRequest: (
    msg: { id: number; method: string; params: Record<string, unknown> },
    send: (payload: Record<string, unknown>) => void,
  ) => void,
) {
  const proc = new EventEmitter() as EventEmitter & {
    stdin: PassThrough;
    stdout: PassThrough;
    stderr: PassThrough;
    killed: boolean;
    kill: () => boolean;
  };
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  proc.kill = () => {
    proc.killed = true;
    proc.emit("close", 0, null);
    return true;
  };

  const sentToClient: Record<string, unknown>[] = [];
  const send = (payload: Record<string, unknown>) => {
    proc.stdout.write(`${JSON.stringify(payload)}\n`);
  };

  let buf = "";
  proc.stdin.on("data", (chunk: Buffer | string) => {
    buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let nl = buf.indexOf("\n");
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        sentToClient.push(msg);
        if (typeof msg.method === "string" && typeof msg.id === "number") {
          onRequest(
            {
              id: msg.id,
              method: msg.method,
              params: (msg.params ?? {}) as Record<string, unknown>,
            },
            send,
          );
        }
      }
      nl = buf.indexOf("\n");
    }
  });

  return { proc: proc as unknown as ChildProcessWithoutNullStreams, sentToClient };
}

describe("runAgyAcpPrompt", () => {
  it("runs initialize -> session/new -> session/prompt with embedded video/mp4 resource and collects chunks", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ossclip-acp-test-"));
    tempDirs.push(dir);
    const videoPath = path.join(dir, "director-proxy.mp4");
    const videoBytes = Buffer.from("fake-mp4-video-stream");
    await writeFile(videoPath, videoBytes);

    let capturedRequests: Record<string, unknown>[] = [];
    const spawnCalls: Array<{ bin: string; args: readonly string[] }> = [];

    const spawnFn: AcpSpawnFn = (bin, args) => {
      spawnCalls.push({ bin, args });
      const mock = createMockAcpProcess((msg, send) => {
        if (msg.method === "initialize") {
          send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
          return;
        }
        if (msg.method === "session/new") {
          send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-acp-42" } });
          return;
        }
        if (msg.method === "session/prompt") {
          send({
            jsonrpc: "2.0",
            id: 99,
            method: "session/request_permission",
            params: { sessionId: "sess-acp-42" },
          });
          send({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: "sess-acp-42",
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: '{"ok":' },
              },
            },
          });
          send({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: "sess-acp-42",
              update: {
                sessionUpdate: "agent_message_chunk",
                content: [{ type: "text", text: "true}" }],
              },
            },
          });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        }
      });
      capturedRequests = mock.sentToClient;
      return mock.proc;
    };

    const res = await runAgyAcpPrompt({
      bin: "agy",
      prompt: "Analyze this video and return JSON",
      media: [{ filePath: videoPath, mimeType: "video/mp4" }],
      cwd: dir,
      spawnFn,
    });

    expect(spawnCalls).toEqual([{ bin: "agy", args: ["acp"] }]);
    expect(res).toEqual({
      text: '{"ok":true}',
      sessionId: "sess-acp-42",
      stopReason: "end_turn",
    });

    const promptCall = capturedRequests.find((r) => r.method === "session/prompt");
    expect(promptCall).toBeDefined();
    const promptParams = promptCall!.params as {
      sessionId: string;
      prompt: Array<{
        type: string;
        resource?: { uri: string; mimeType: string; blob: string };
        text?: string;
      }>;
    };
    expect(promptParams.sessionId).toBe("sess-acp-42");
    expect(promptParams.prompt).toHaveLength(2);
    expect(promptParams.prompt[0]).toMatchObject({
      type: "resource",
      resource: {
        mimeType: "video/mp4",
        blob: videoBytes.toString("base64"),
      },
    });
    expect(promptParams.prompt[0]!.resource!.uri).toMatch(/^file:\/\//);
    expect(promptParams.prompt[1]).toEqual({
      type: "text",
      text: "Analyze this video and return JSON",
    });

    const permissionReply = capturedRequests.find((r) => r.id === 99);
    expect(permissionReply).toEqual({
      jsonrpc: "2.0",
      id: 99,
      result: { outcome: { outcome: "cancelled" } },
    });
  });

  it("rejects when agy acp returns a JSON-RPC error", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ossclip-acp-err-"));
    tempDirs.push(dir);
    const videoPath = path.join(dir, "director-proxy.mp4");
    await writeFile(videoPath, Buffer.from("mp4"));

    const spawnFn: AcpSpawnFn = () =>
      createMockAcpProcess((msg, send) => {
        if (msg.method === "initialize") {
          send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
        } else if (msg.method === "session/new") {
          send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-err" } });
        } else if (msg.method === "session/prompt") {
          send({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32602, message: "Media attachment exceeds maximum size" },
          });
        }
      }).proc;

    await expect(
      runAgyAcpPrompt({
        bin: "agy",
        prompt: "Analyze",
        media: [{ filePath: videoPath, mimeType: "video/mp4" }],
        spawnFn,
      }),
    ).rejects.toThrow(/Media attachment exceeds maximum size/);
  });
});

describe("AntigravityProvider with media", () => {
  it("routes media requests through ACP, parses schema, records usage, and cleans up session", async () => {
    const forgotten: string[] = [];
    let acpCalls = 0;
    const provider = new AntigravityProvider("gemini-2.5-pro", "agy", {
      forgetConversation: async (id) => {
        forgotten.push(id);
      },
      runAcp: async (req) => {
        acpCalls += 1;
        expect(req.media).toEqual([{ filePath: "/tmp/director-proxy.mp4", mimeType: "video/mp4" }]);
        if (acpCalls === 1) {
          return { text: "not valid json", sessionId: "sess-1", stopReason: "end_turn" };
        }
        return { text: '```json\n{"beats":3}\n```', sessionId: "sess-2", stopReason: "end_turn" };
      },
    });

    const result = await provider.complete({
      system: "You are a video director.",
      user: "Plan overlays.",
      schema: z.object({ beats: z.number() }),
      schemaName: "BeatCount",
      media: [{ filePath: "/tmp/director-proxy.mp4", mimeType: "video/mp4" }],
    });

    expect(result).toEqual({ beats: 3 });
    expect(acpCalls).toBe(2);
    expect(forgotten).toEqual(["sess-1", "sess-2"]);
    expect(provider.usage).toHaveLength(2);
    expect(provider.usage[0]!.failed).toBe(true);
    expect(provider.usage[1]!.failed).toBeUndefined();
    expect(provider.usage[1]!.provider).toBe("antigravity");
  });
});
