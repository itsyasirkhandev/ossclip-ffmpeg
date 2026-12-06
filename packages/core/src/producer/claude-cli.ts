import { run } from "../exec";
import {
  buildAttemptPrompt,
  buildJsonSchemaBasePrompt,
  classifyCliFailure,
  cliFailureHeadline,
  errorMessage,
  parseJsonEnvelope,
  readEnvelopeNumber,
  readEnvelopeRecord,
  readEnvelopeString,
  schemaToJsonText,
  type CliFailureClass,
} from "./cli-common";
import { attemptFactsLine } from "./failure";
import { keepLlmSessions } from "./llm-sessions";
import type { LlmCompleteRequest, LlmProvider } from "./provider";
import { estimateTokens, type LlmUsage } from "./usage";

const CLAUDE_AUTH_PATTERN =
  /invalid api key|authentication|not logged in|\/login|unauthorized|oauth/i;
const CLAUDE_MODEL_PATTERN =
  /unrecognized_model|unknown model|invalid model|model .* not (found|recognized)/i;

const NO_PERSIST_FLAG = "--no-session-persistence";

/** Bins already seen rejecting `--no-session-persistence`, remembered per process. */
const noPersistUnsupported = new Set<string>();

/** Pure argv builder for one `claude -p` call (§157). */
export function buildClaudeArgs(opts: { model?: string; persist: boolean }): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--max-turns",
    "1",
    ...(opts.persist ? [] : [NO_PERSIST_FLAG]),
    ...(opts.model ? ["--model", opts.model] : []),
  ];
}

/** Whether a failure is an older Claude Code rejecting `--no-session-persistence`. */
export function isUnsupportedNoPersistFlag(message: string): boolean {
  return /unknown option '--no-session-persistence'/.test(message);
}

type AttemptOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "unsupported-flag" }
  | { kind: "retry"; error: string; elapsed: number };

export class ClaudeCliProvider implements LlmProvider {
  readonly name = "claude-cli";
  readonly usage: LlmUsage[] = [];

  constructor(
    private model?: string,
    private bin: string = process.env.OSSCLIP_CLAUDE_BIN ?? "claude",
  ) {}



  private recordAttemptUsage(
    prompt: string,
    stdout: string,
    elapsed: number,
    schemaName: string,
  ): void {
    const envelope = parseCliEnvelope(stdout);
    this.usage.push({
      provider: this.name,
      model: envelope.model ?? this.model,
      schemaName,
      inputTokens: envelope.inputTokens ?? estimateTokens(prompt),
      outputTokens: envelope.outputTokens ?? estimateTokens(envelope.result ?? stdout),
      cachedInputTokens: envelope.cachedInputTokens,
      reportedCostUsd: envelope.costUsd,
      exact: envelope.inputTokens !== undefined,
      billed: false,
      ms: elapsed,
    });
  }

  private async runAttempt<T>(
    prompt: string,
    req: LlmCompleteRequest<T>,
    persist: boolean,
  ): Promise<AttemptOutcome<T>> {
    const started = Date.now();
    let stdout = "";
    try {
      ({ stdout } = await run(this.bin, buildClaudeArgs({ model: this.model, persist }), {
        stdin: prompt,
      }));
    } catch (err) {
      const error = errorMessage(err);
      if (!persist && isUnsupportedNoPersistFlag(error)) return { kind: "unsupported-flag" };
      return { kind: "retry", error, elapsed: Date.now() - started };
    }
    this.recordAttemptUsage(prompt, stdout, Date.now() - started, req.schemaName);
    try {
      return {
        kind: "ok",
        value: req.schema.parse(JSON.parse(extractJsonObject(unwrapCliEnvelope(stdout)))),
      };
    } catch (err) {
      return { kind: "retry", error: errorMessage(err), elapsed: Date.now() - started };
    }
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const base = buildJsonSchemaBasePrompt(req, schemaToJsonText(req.schema));
    let persist = keepLlmSessions(process.env) || noPersistUnsupported.has(this.bin);
    let lastError = "";
    const attemptMs: number[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const outcome = await this.runAttempt(
        buildAttemptPrompt(base, attempt, lastError),
        req,
        persist,
      );
      if (outcome.kind === "ok") return outcome.value;
      if (outcome.kind === "unsupported-flag") {
        noPersistUnsupported.add(this.bin);
        persist = true;
        attempt--;
        continue;
      }
      attemptMs.push(outcome.elapsed);
      lastError = outcome.error;
      if (classifyClaudeCliFailure(lastError) === "auth") break;
    }
    throw new Error(
      claudeCliFailureMessage({ bin: this.bin, schemaName: req.schemaName, lastError, attemptMs }),
    );
  }
}

type ClaudeCliFailureClass = CliFailureClass;

function classifyClaudeCliFailure(message: string): ClaudeCliFailureClass {
  return classifyCliFailure(message, { auth: CLAUDE_AUTH_PATTERN, model: CLAUDE_MODEL_PATTERN });
}

function claudeCliFailureMessage(parts: {
  bin: string;
  schemaName: string;
  lastError: string;
  attemptMs: readonly number[];
}): string {
  const cls = classifyClaudeCliFailure(parts.lastError);
  const headline = cliFailureHeadline(cls);
  const lines = [
    `claude CLI ('${parts.bin}') did not produce valid ${parts.schemaName} JSON${headline}: ` +
      (parts.lastError.trim().slice(0, 400) || "claude printed nothing"),
    attemptFactsLine(parts.attemptMs),
  ];
  if (cls === "auth") {
    lines.push(
      `Is Claude Code installed and logged in? (npm i -g @anthropic-ai/claude-code; run 'claude' once to /login)`,
    );
  }
  if (cls === "model") {
    lines.push(`Check the --llm-model slug, or drop it to use the CLI's own default model.`);
  }
  if (cls === "timeout") {
    lines.push(
      `Use --llm antigravity (a logged-in Antigravity subscription) or --llm gemini (needs GEMINI_API_KEY), ` +
        `or drop --produce to cut and caption without a planner.`,
    );
  }
  return lines.join("\n");
}

function parseCliEnvelope(stdout: string): {
  result?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  costUsd?: number;
} {
  const env = parseJsonEnvelope(stdout);
  if (!env) return {};
  const u = readEnvelopeRecord(env.usage);
  const cacheRead = readEnvelopeNumber(u.cache_read_input_tokens) ?? 0;
  const cacheWrite = readEnvelopeNumber(u.cache_creation_input_tokens) ?? 0;
  const plainInput = readEnvelopeNumber(u.input_tokens);
  const modelUsage = readEnvelopeRecord(env.modelUsage);
  return {
    result: readEnvelopeString(env.result),
    model: Object.keys(modelUsage)[0],
    inputTokens: plainInput === undefined ? undefined : plainInput + cacheRead + cacheWrite,
    outputTokens: readEnvelopeNumber(u.output_tokens),
    cachedInputTokens: cacheRead + cacheWrite || undefined,
    costUsd: readEnvelopeNumber(env.total_cost_usd),
  };
}

function unwrapCliEnvelope(stdout: string): string {
  const trimmed = stdout.trim();
  try {
    const envelope = JSON.parse(trimmed) as { result?: unknown; is_error?: boolean };
    if (envelope && typeof envelope.result === "string") {
      if (envelope.is_error) throw new Error(`claude CLI errored: ${envelope.result.slice(0, 300)}`);
      return envelope.result;
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("claude CLI errored")) throw err;
  }
  return trimmed;
}

export function extractJsonObject(text: string): string {
  const unfenced = text.replace(/```(?:json)?/g, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error(`no JSON object in reply: ${text.slice(0, 200)}`);
  return unfenced.slice(start, end + 1);
}
