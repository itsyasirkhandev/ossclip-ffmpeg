import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod/v4";
import {
  buildClaudeArgs,
  ClaudeCliProvider,
  isUnsupportedNoPersistFlag,
} from "../src/producer/claude-cli";

const schema = z.object({ title: z.string().min(1) });
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeStubDir(prefix: string): string {
  const dir = mkdtempSync(join(process.cwd(), prefix));
  tempDirs.push(dir);
  return dir;
}

function envelope(result: string): string {
  return JSON.stringify({ type: "result", result, is_error: false });
}

describe("claude-cli session persistence (§157)", () => {
  it("buildClaudeArgs asks for no saved session unless persist is set", () => {
    expect(buildClaudeArgs({ persist: false })).toContain("--no-session-persistence");
    expect(buildClaudeArgs({ persist: true })).not.toContain("--no-session-persistence");
    expect(buildClaudeArgs({ persist: false, model: "opus" }).slice(-2)).toEqual([
      "--model",
      "opus",
    ]);
  });

  it("isUnsupportedNoPersistFlag matches the CLI's own error, not our echoed argv", () => {
    expect(
      isUnsupportedNoPersistFlag(
        "claude -p --output-format json --max-turns 1 --no-session-persistence failed (exit 1):\n" +
          "error: unknown option '--no-session-persistence'",
      ),
    ).toBe(true);
    expect(
      isUnsupportedNoPersistFlag(
        "claude -p --output-format json --max-turns 1 --no-session-persistence failed (exit 1):\nboom",
      ),
    ).toBe(false);
  });

  it("passes the flag to the CLI", async () => {
    const dir = makeStubDir(".ossclip-claude-argv-");
    const argvFile = join(dir, "argv");
    const bin = join(dir, "claude");
    writeFileSync(
      bin,
      [
        "#!/bin/sh",
        "cat > /dev/null",
        `printf '%s\n' "$@" > "${argvFile}"`,
        `echo '${envelope('{"title": "OK"}')}'`,
      ].join("\n") + "\n",
    );
    chmodSync(bin, 0o755);
    await new ClaudeCliProvider(undefined, bin).complete({
      system: "s",
      user: "u",
      schema,
      schemaName: "t",
    });
    expect(readFileSync(argvFile, "utf8").split("\n")).toContain("--no-session-persistence");
  });

  it("an old CLI that rejects the flag runs once more without it, and is remembered", async () => {
    const dir = makeStubDir(".ossclip-claude-old-");
    const calls = join(dir, "calls");
    const bin = join(dir, "claude");
    writeFileSync(
      bin,
      [
        "#!/bin/sh",
        "cat > /dev/null",
        `echo "$*" >> "${calls}"`,
        'for a in "$@"; do if [ "$a" = "--no-session-persistence" ]; then',
        "  echo \"error: unknown option '--no-session-persistence'\" >&2; exit 1; fi; done",
        `echo '${envelope('{"title": "OLD"}')}'`,
      ].join("\n") + "\n",
    );
    chmodSync(bin, 0o755);
    const provider = new ClaudeCliProvider(undefined, bin);
    const req = { system: "s", user: "u", schema, schemaName: "t" };
    expect(await provider.complete(req)).toEqual({ title: "OLD" });
    expect(await provider.complete(req)).toEqual({ title: "OLD" });
    const lines = readFileSync(calls, "utf8").trim().split("\n");
    expect(lines.filter((l) => l.includes("--no-session-persistence"))).toHaveLength(1);
    expect(lines).toHaveLength(3);
  });
});
