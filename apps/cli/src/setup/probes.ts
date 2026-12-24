import { spawn } from "node:child_process";

/**
 * Existence probe for a CLI binary — only a spawn error (ENOENT) fails;
 * non-zero exit codes (e.g. `whisper-cli --help`) still count as installed.
 */
export function probeBin(bin: string, arg: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(bin, [arg], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("exit", () => resolve(true));
  });
}

/**
 * Detect the active LLM provider in auto-detection order
 * (agy → claude CLI → gemini key → anthropic key).
 */
export async function detectLlmProvider(
  binRuns: (bin: string, arg: string) => Promise<boolean>,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  if (await binRuns(env.CLIPYK_AGY_BIN ?? "agy", "--version")) {
    return "antigravity (agy CLI on PATH)";
  }
  if (await binRuns(env.CLIPYK_CLAUDE_BIN ?? "claude", "--version")) {
    return "claude-cli (logged-in Claude Code)";
  }
  if (await binRuns(env.CLIPYK_CODEX_BIN ?? "codex", "--version")) {
    return "codex-cli (logged-in OpenAI Codex CLI)";
  }
  if (env.GEMINI_API_KEY) return "gemini (GEMINI_API_KEY is set)";
  if (env.ANTHROPIC_API_KEY) return "claude (ANTHROPIC_API_KEY is set)";
  return null;
}
