import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  CLI_DEFAULT_MODEL,
  buildCodexExecArgs,
  createTieredProvider,
  defaultProviderName,
  discoverProviderModels,
  fallbackProviderName,
  parseAgyModelsOutput,
  parseAgyPlanOutput,
  readCodexConfigDefaultModel,
} from "../src/producer/index";

describe("subscription-aware model discovery", () => {
  it("parses agy models --json and filters out locked or unavailable entries", () => {
    const stdout = JSON.stringify({
      models: [
        { id: "gemini-helium", displayName: "Gemini Helium", available: true },
        { id: "gemini-4-neon", displayName: "Gemini Neon", available: false },
        { id: "claude-opus-5-5", displayName: "Claude Opus 5.5", locked: true },
        { id: "gemini-4-hydrogen", displayName: "Gemini Hydrogen", enabled: true },
      ],
    });
    const parsed = parseAgyModelsOutput(stdout);
    expect(parsed.map((m) => m.id)).toEqual(["gemini-helium", "gemini-4-hydrogen"]);
  });

  it("parses agy usage --json plan labels", () => {
    expect(parseAgyPlanOutput(JSON.stringify({ plan: "Google AI Pro (Trial)" }))).toBe(
      "Google AI Pro (Trial)",
    );
    expect(parseAgyPlanOutput(JSON.stringify({ account: { tier: "Google AI Ultra" } }))).toBe(
      "Google AI Ultra",
    );
  });

  it("returns live Antigravity models when agy probe succeeds, and falls back to catalog otherwise", async () => {
    const live = await discoverProviderModels("antigravity", {
      probe: async (_bin, args) => {
        if (args[0] === "models") {
          return {
            stdout: JSON.stringify([{ id: "gemini-4-neon", label: "Gemini Neon" }]),
            stderr: "",
          };
        }
        return { stdout: JSON.stringify({ plan: "Google AI Ultra" }), stderr: "" };
      },
    });
    expect(live.source).toBe("live-cli");
    expect(live.detectedPlan).toBe("Google AI Ultra");
    expect(live.defaultOption.id).toBe(CLI_DEFAULT_MODEL);
    expect(live.models.map((m) => m.id)).toEqual(["gemini-4-neon"]);

    const fallback = await discoverProviderModels("antigravity", {
      probe: async () => null,
    });
    expect(fallback.source).toBe("catalog");
    expect(fallback.models.some((m) => m.id === "gemini-helium")).toBe(true);
    expect(fallback.models.some((m) => m.id === "gemini-4-neon")).toBe(true);
  });

  it("exposes floating aliases for claude-cli so defaults never go stale", async () => {
    const catalog = await discoverProviderModels("claude-cli");
    expect(catalog.source).toBe("aliases");
    expect(catalog.defaultOption.id).toBe(CLI_DEFAULT_MODEL);
    expect(catalog.models.map((m) => m.id)).toEqual(["sonnet", "opus", "haiku", "fable"]);
  });

  it("reads default model from ~/.codex/config.toml for codex-cli", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-codex-home-"));
    try {
      mkdirSync(join(dir, ".codex"), { recursive: true });
      writeFileSync(join(dir, ".codex", "config.toml"), 'model = "gpt-6.2-astra"\n', "utf8");
      expect(readCodexConfigDefaultModel(dir)).toBe("gpt-6.2-astra");
      const catalog = await discoverProviderModels("codex-cli", { homeDir: dir });
      expect(catalog.source).toBe("live-cli");
      expect(catalog.defaultOption.label).toContain("gpt-6.2-astra");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("codex-cli provider & subscription detection order", () => {
  it("builds codex exec args with schema, output file, optional model, and clamped effort", () => {
    const args = buildCodexExecArgs({
      schemaPath: "/tmp/schema.json",
      outputPath: "/tmp/out.txt",
      model: "gpt-6.2-sol",
      effort: "xhigh",
    });
    expect(args).toEqual([
      "exec",
      "--output-schema",
      "/tmp/schema.json",
      "--output-last-message",
      "/tmp/out.txt",
      "--skip-git-repo-check",
      "--model",
      "gpt-6.2-sol",
      "-c",
      'model_reasoning_effort="high"',
      "-",
    ]);
  });

  it("detects codex-cli after agy and claude, ahead of API keys", () => {
    const env = { GEMINI_API_KEY: "test-key" } as NodeJS.ProcessEnv;
    expect(defaultProviderName(env, (bin) => bin === "codex")).toBe("codex-cli");
    expect(defaultProviderName(env, (bin) => bin === "claude" || bin === "codex")).toBe(
      "claude-cli",
    );
    expect(fallbackProviderName("antigravity", env, (bin) => bin === "codex")).toBe("codex-cli");
  });

  it("does not wrap antigravity in a stale hardcoded fast-model TieredProvider by default", () => {
    const provider = createTieredProvider("antigravity");
    expect(provider.name).toBe("antigravity");
  });
});
