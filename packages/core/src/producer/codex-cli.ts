import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../exec";
import {
  buildAttemptPrompt,
  buildJsonSchemaBasePrompt,
  classifyCliFailure,
  cliFailureHeadline,
  errorMessage,
  schemaToJsonText,
  type CliFailureClass,
} from "./cli-common";
import { extractJsonObject } from "./claude-cli";
import { attemptFactsLine } from "./failure";
import type { LlmCompleteRequest, LlmEffort, LlmProvider } from "./provider";
import { estimateTokens, type LlmUsage } from "./usage";

const CODEX_AUTH_PATTERN =
  /not logged in|authentication|unauthorized|sign in|login required|api key/i;
const CODEX_MODEL_PATTERN =
  /unknown model|invalid model|model .* not (found|supported|available)|not included/i;

/** Pure argv builder for one `codex exec` structured JSON call. */
export function buildCodexExecArgs(opts: {
  schemaPath: string;
  outputPath: string;
  model?: string;
  effort?: LlmEffort;
}): string[] {
  const mappedEffort = opts.effort === "xhigh" ? "high" : opts.effort;
  return [
    "exec",
    "--output-schema",
    opts.schemaPath,
    "--output-last-message",
    opts.outputPath,
    "--skip-git-repo-check",
    ...(opts.model ? ["--model", opts.model] : []),
    ...(mappedEffort ? ["-c", `model_reasoning_effort="${mappedEffort}"`] : []),
    "-",
  ];
}

function classifyCodexFailure(message: string): CliFailureClass {
  return classifyCliFailure(message, { auth: CODEX_AUTH_PATTERN, model: CODEX_MODEL_PATTERN });
}

function codexFailureMessage(parts: {
  bin: string;
  schemaName: string;
  lastError: string;
  attemptMs: readonly number[];
}): string {
  const cls = classifyCodexFailure(parts.lastError);
  const headline = cliFailureHeadline(cls);
  const lines = [
    `codex CLI ('${parts.bin}') did not produce valid ${parts.schemaName} JSON${headline}: ` +
      (parts.lastError.trim().slice(0, 400) || "codex printed nothing"),
    attemptFactsLine(parts.attemptMs),
  ];
  if (cls === "auth") {
    lines.push(
      "Is OpenAI Codex CLI installed and signed in? (npm i -g @openai/codex; run 'codex' once to sign in with ChatGPT)",
    );
  }
  if (cls === "model") {
    lines.push(
      "Check the --llm-model slug, or omit it to use your Codex subscription's default model.",
    );
  }
  if (cls === "timeout") {
    lines.push(
      "Use --llm antigravity, --llm claude-cli, or --agent codex for the full coding-CLI workflow.",
    );
  }
  return lines.join("\n");
}

type CodexAttemptOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "retry"; error: string; elapsed: number };

export class CodexCliProvider implements LlmProvider {
  readonly name = "codex-cli";
  readonly usage: LlmUsage[] = [];

  constructor(
    private readonly model?: string,
    private readonly bin: string = process.env.CLIPYK_CODEX_BIN ?? "codex",
    private readonly opts: { effort?: LlmEffort } = {},
  ) {}

  private async runAttempt<T>(
    prompt: string,
    schemaJson: string,
    req: LlmCompleteRequest<T>,
  ): Promise<CodexAttemptOutcome<T>> {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-codex-"));
    const schemaPath = join(dir, "schema.json");
    const outputPath = join(dir, "last-message.txt");
    writeFileSync(schemaPath, schemaJson, "utf8");
    const started = Date.now();
    let stdout = "";
    try {
      ({ stdout } = await run(
        this.bin,
        buildCodexExecArgs({
          schemaPath,
          outputPath,
          model: this.model,
          effort: this.opts.effort,
        }),
        { stdin: prompt },
      ));
      let rawText = stdout;
      try {
        const fileText = readFileSync(outputPath, "utf8").trim();
        if (fileText) rawText = fileText;
      } catch {
        // Fall back to stdout if --output-last-message was not written.
      }
      const elapsed = Date.now() - started;
      this.usage.push({
        provider: this.name,
        model: this.model ?? "codex-default",
        schemaName: req.schemaName,
        inputTokens: estimateTokens(prompt),
        outputTokens: estimateTokens(rawText),
        exact: false,
        billed: false,
        ms: elapsed,
      });
      return {
        kind: "ok",
        value: req.schema.parse(JSON.parse(extractJsonObject(rawText))),
      };
    } catch (err) {
      return { kind: "retry", error: errorMessage(err), elapsed: Date.now() - started };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const schemaJson = schemaToJsonText(req.schema);
    const basePrompt = buildJsonSchemaBasePrompt(req, schemaJson);
    const attemptMs: number[] = [];
    let lastError = "";
    const first = await this.runAttempt(basePrompt, schemaJson, req);
    if (first.kind === "ok") return first.value;
    attemptMs.push(first.elapsed);
    lastError = first.error;
    const cls = classifyCodexFailure(lastError);
    if (cls !== "auth" && cls !== "model") {
      const retryPrompt = buildAttemptPrompt(basePrompt, 1, lastError);
      const second = await this.runAttempt(retryPrompt, schemaJson, req);
      if (second.kind === "ok") return second.value;
      attemptMs.push(second.elapsed);
      lastError = second.error;
    }
    throw new Error(
      codexFailureMessage({ bin: this.bin, schemaName: req.schemaName, lastError, attemptMs }),
    );
  }
}
