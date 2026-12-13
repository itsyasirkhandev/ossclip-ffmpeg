import { describe, expect, it } from "vite-plus/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { defaultProviderName } from "@ossclip/core";
import { binOnPath } from "../src/llm-detect";

describe("defaultProviderName (§132 order)", () => {
  const hasOnly =
    (...bins: string[]) =>
    (bin: string) =>
      bins.includes(bin);

  it("resolver ground truth: agy beats claude beats gemini key beats anthropic key", () => {
    expect(defaultProviderName({}, hasOnly("agy", "claude"))).toBe("antigravity");
    expect(defaultProviderName({}, hasOnly("claude"))).toBe("claude-cli");
    expect(defaultProviderName({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" }, hasOnly())).toBe(
      "gemini",
    );
    expect(defaultProviderName({ ANTHROPIC_API_KEY: "a" }, hasOnly())).toBe("claude");
    expect(defaultProviderName({}, hasOnly())).toBe("claude-cli");
  });

  // The load-bearing half of the §132 change, pinned on its own: a machine
  // with an installed CLI AND a key must pick the CLI — the whole point of
  // the reorder is that the subscription pays instead of the key.
  it("bins beat keys: agy bin + GEMINI_API_KEY resolves to antigravity", () => {
    expect(defaultProviderName({ GEMINI_API_KEY: "g" }, hasOnly("agy"))).toBe("antigravity");
  });

  // The pure default (`() => false`) keeps every pre-§132 result: callers
  // with no filesystem in sight still get the key-order behavior.
  it("without an injected bin checker the key order is unchanged", () => {
    expect(defaultProviderName({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" })).toBe("gemini");
    expect(defaultProviderName({ ANTHROPIC_API_KEY: "a" })).toBe("claude");
    expect(defaultProviderName({})).toBe("claude-cli");
  });

  it("OSSCLIP_AGY_BIN / OSSCLIP_CLAUDE_BIN overrides are what reaches the checker", () => {
    const asked: string[] = [];
    const spy = (bin: string) => {
      asked.push(bin);
      return false;
    };
    defaultProviderName(
      { OSSCLIP_AGY_BIN: "/custom/agy", OSSCLIP_CLAUDE_BIN: "/custom/claude" },
      spy,
    );
    expect(asked).toEqual(["/custom/agy", "/custom/claude"]);
  });
});

/**
 * binOnPath is the `hasBin` produce injects — an existsSync PATH scan, not a
 * spawn, because it runs on every startup (llm-detect.ts). Exercised against
 * a real temp dir: the file system IS the contract here.
 */
describe("binOnPath", () => {
  const withDir = (fn: (dir: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-bin-"));
    try {
      fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("finds a bare name in a PATH entry and misses an absent one", () => {
    withDir((dir) => {
      writeFileSync(join(dir, "agy"), "#!/bin/sh\n");
      const env = { PATH: ["/nowhere", dir].join(delimiter) };
      expect(binOnPath("agy", env, "linux")).toBe(true);
      expect(binOnPath("claude", env, "linux")).toBe(false);
    });
  });

  it("a path-ish value is checked verbatim, never resolved through PATH", () => {
    withDir((dir) => {
      writeFileSync(join(dir, "agy"), "");
      const slash = (p: string) => p.replaceAll("\\", "/");
      // The override names a file — PATH must not be consulted at all.
      expect(binOnPath(slash(join(dir, "agy")), { PATH: "/nowhere" }, "linux")).toBe(true);
      expect(binOnPath(slash(join(dir, "missing")), { PATH: dir }, "linux")).toBe(false);
    });
  });

  it("win32 resolves a bare name through PATHEXT", () => {
    withDir((dir) => {
      writeFileSync(join(dir, "agy.CMD"), "");
      const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
      expect(binOnPath("agy", env, "win32")).toBe(true);
      // Same file, posix rules: no PATHEXT, so the bare name misses.
      expect(binOnPath("agy", env, "linux")).toBe(false);
    });
  });

  it("an empty PATH finds nothing rather than throwing", () => {
    expect(binOnPath("agy", {}, "linux")).toBe(false);
  });
});
