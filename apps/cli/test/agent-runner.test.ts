import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildAgentLaunchSpec, resolveAgentCli, runCodingAgentWorkflow } from "../src/agent-runner";

describe("coding-CLI agent workflow (--agent)", () => {
  it("resolves auto in preference order: agy -> claude -> codex -> gemini", () => {
    expect(resolveAgentCli("auto", {}, (b) => b === "codex" || b === "gemini").id).toBe("codex");
    expect(resolveAgentCli("auto", {}, (b) => b === "claude" || b === "codex").id).toBe(
      "claude-code",
    );
    expect(resolveAgentCli("auto", {}, (b) => b === "agy" || b === "claude").id).toBe(
      "antigravity",
    );
    expect(() => resolveAgentCli("auto", {}, () => false)).toThrow(/No supported coding CLI/);
  });

  it("omits --model by default so each coding CLI uses the user's active subscription model", () => {
    const agy = resolveAgentCli("antigravity");
    const defaultSpec = buildAgentLaunchSpec({
      cli: agy,
      promptPath: "/tmp/PROMPT.md",
      briefPath: "/tmp/BRIEF.json",
    });
    expect(defaultSpec.args).not.toContain("--model");
    expect(defaultSpec.args).not.toContain("--effort");

    const pinnedSpec = buildAgentLaunchSpec({
      cli: agy,
      promptPath: "/tmp/PROMPT.md",
      briefPath: "/tmp/BRIEF.json",
      model: "gemini-4-neon",
      effort: "xhigh",
    });
    expect(pinnedSpec.args).toContain("--model");
    expect(pinnedSpec.args).toContain("gemini-4-neon");
    expect(pinnedSpec.args).toContain("--effort");
    expect(pinnedSpec.args).toContain("xhigh");
  });

  it("stages BRIEF.json and PROMPT.md with --no-llm template in prompt-only mode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-agent-brief-"));
    const video = join(dir, "demo.mp4");
    writeFileSync(video, "fake-video", "utf8");
    try {
      const result = await runCodingAgentWorkflow(
        video,
        {
          cleanup: "standard",
          render: true,
          mezzanine: false,
          aspect: "16:9",
          resolution: "1080",
          produce: true,
          intent: "Explain our architecture with custom isometric graphics",
          groq: true,
          agent: "codex",
          agentPromptOnly: true,
          workdir: join(dir, "work"),
        },
        { hasBin: () => true },
      );

      expect(result.agent).toBe("codex");
      expect(existsSync(result.briefPath)).toBe(true);
      expect(existsSync(result.promptPath)).toBe(true);
      const brief = JSON.parse(readFileSync(result.briefPath, "utf8")) as {
        agent: string;
        graphics: boolean;
        deterministicProduceCommand: string;
      };
      expect(brief.agent).toBe("codex");
      expect(brief.graphics).toBe(true);
      expect(brief.deterministicProduceCommand).toContain("--no-llm");
      expect(brief.deterministicProduceCommand).toContain("--groq");
      const prompt = readFileSync(result.promptPath, "utf8");
      expect(prompt).toContain("custom-video-graphics");
      expect(prompt).toContain("ve transcribe");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
