import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod/v4";
import { AntigravityProvider, parseAgyEnvelope } from "../src/producer/antigravity";

const schema = z.object({ title: z.string().min(1) });
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function envelope(fields: Record<string, unknown>): string {
  return JSON.stringify({
    conversation_id: "c1",
    status: "SUCCESS",
    ...fields,
  });
}

function stubAgy(...replies: string[]): { bin: string } {
  const dir = mkdtempSync(join(process.cwd(), ".ossclip-agy-stub-"));
  tempDirs.push(dir);
  const counter = join(dir, "n");
  replies.forEach((reply, i) => writeFileSync(join(dir, `reply-${i}.json`), reply));
  const bin = join(dir, "agy");
  writeFileSync(
    bin,
    [
      "#!/bin/sh",
      `n=$(cat "${counter}" 2>/dev/null || echo 0)`,
      `echo $((n + 1)) > "${counter}"`,
      `cat "${dir}/reply-$n.json"`,
    ].join("\n") + "\n",
  );
  chmodSync(bin, 0o755);
  return { bin };
}

describe("AntigravityProvider deletes the conversations it creates (§157)", () => {
  it("forgets every attempt's conversation, failed ones included", async () => {
    const stub = stubAgy(
      envelope({ conversation_id: "first", structured_output: { title: "" } }),
      envelope({ conversation_id: "second", structured_output: { title: "OK" } }),
    );
    const forgotten: string[] = [];
    const provider = new AntigravityProvider(undefined, stub.bin, {
      forgetConversation: async (id) => void forgotten.push(id),
    });
    const out = await provider.complete({ system: "s", user: "u", schema, schemaName: "t" });
    expect(out).toEqual({ title: "OK" });
    expect(forgotten).toEqual(["first", "second"]);
  });

  it("keeps them when OSSCLIP_KEEP_LLM_SESSIONS=1", async () => {
    const stub = stubAgy(envelope({ structured_output: { title: "OK" } }));
    const forgotten: string[] = [];
    const provider = new AntigravityProvider(undefined, stub.bin, {
      forgetConversation: async (id) => void forgotten.push(id),
    });
    const before = process.env.OSSCLIP_KEEP_LLM_SESSIONS;
    process.env.OSSCLIP_KEEP_LLM_SESSIONS = "1";
    try {
      await provider.complete({ system: "s", user: "u", schema, schemaName: "t" });
    } finally {
      if (before === undefined) delete process.env.OSSCLIP_KEEP_LLM_SESSIONS;
      else process.env.OSSCLIP_KEEP_LLM_SESSIONS = before;
    }
    expect(forgotten).toEqual([]);
  });

  it("a failing delete never fails the call", async () => {
    const stub = stubAgy(envelope({ structured_output: { title: "OK" } }));
    const provider = new AntigravityProvider(undefined, stub.bin, {
      forgetConversation: async () => {
        throw new Error("disk on fire");
      },
    });
    const out = await provider.complete({ system: "s", user: "u", schema, schemaName: "t" });
    expect(out).toEqual({ title: "OK" });
  });

  it("parseAgyEnvelope reads conversation_id", () => {
    expect(parseAgyEnvelope(envelope({})).conversationId).toBe("c1");
  });
});
