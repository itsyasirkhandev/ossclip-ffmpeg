import { tmpdir } from "node:os";
import type { z } from "zod/v4";
import { run } from "../exec";
import { runAgyAcpPrompt, type AcpPromptRequest, type AcpPromptResult } from "./antigravity-acp";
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
import { extractJsonObject } from "./claude-cli";
import { agyStoreDir, deleteAgyConversations, keepLlmSessions } from "./llm-sessions";
import { attemptFactsLine } from "./failure";
import type { LlmCompleteRequest, LlmEffort, LlmProvider } from "./provider";
import { estimateTokens, type LlmUsage } from "./usage";

export const AGY_PRINT_TIMEOUT = "90s";

const MAX_AGY_PROMPT_BYTES = 700_000;
const AGY_AUTH_PATTERN = /authentication|not logged in|login/i;
const AGY_MODEL_PATTERN =
  /unknown model|invalid model|not included with your current plan|available on paid/i;

function stripAbsorbableCaps(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(stripAbsorbableCaps);
  if (schema && typeof schema === "object") {
    return Object.fromEntries(
      Object.entries(schema as Record<string, unknown>)
        .filter(([k]) => k !== "maxLength")
        .map(([k, v]) => [k, stripAbsorbableCaps(v)]),
    );
  }
  return schema;
}

export type { LlmEffort } from "./provider";

function buildAgyArgs(
  prompt: string | undefined,
  opts: { model?: string; effort?: LlmEffort; schemaJson: string },
): string[] {
  return [
    ...(prompt !== undefined ? ["-p", prompt] : []),
    "--output-format",
    "json",
    "--dangerously-skip-permissions",
    "--disable-slash-commands",
    "--json-schema",
    opts.schemaJson,
    "--print-timeout",
    AGY_PRINT_TIMEOUT,
    ...(opts.model ? ["--model", opts.model] : []),
    ...(opts.effort ? ["--effort", opts.effort] : []),
  ];
}

interface AgyEnvelope {
  conversationId?: string;
  status?: string;
  response?: string;
  error?: string;
  structuredOutput?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
}

function resolveAgyInputTokens(
  input: number | undefined,
  output: number | undefined,
  thinking: number,
  cacheRead: number,
  total: number | undefined,
): number | undefined {
  if (input === undefined) return undefined;
  const cacheInclusive =
    total !== undefined && input + (output ?? 0) + thinking + cacheRead > total;
  return cacheInclusive ? input : input + cacheRead;
}

function parseAgyUsage(
  usage: Record<string, unknown>,
): Pick<AgyEnvelope, "inputTokens" | "outputTokens" | "cachedInputTokens"> {
  const input = readEnvelopeNumber(usage.input_tokens);
  const output = readEnvelopeNumber(usage.output_tokens);
  const thinking = readEnvelopeNumber(usage.thinking_tokens) ?? 0;
  const cacheRead = readEnvelopeNumber(usage.cache_read_tokens) ?? 0;
  const total = readEnvelopeNumber(usage.total_tokens);
  return {
    inputTokens: resolveAgyInputTokens(input, output, thinking, cacheRead, total),
    outputTokens: output === undefined ? undefined : output + thinking,
    cachedInputTokens: cacheRead || undefined,
  };
}

function parseAgyEnvelope(stdout: string): {
  conversationId?: string;
  status?: string;
  response?: string;
  error?: string;
  structuredOutput?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
} {
  const env = parseJsonEnvelope(stdout);
  if (!env) return {};
  return {
    conversationId: readEnvelopeString(env.conversation_id),
    status: readEnvelopeString(env.status),
    response: readEnvelopeString(env.response),
    error: readEnvelopeString(env.error),
    structuredOutput: env.structured_output,
    ...parseAgyUsage(readEnvelopeRecord(env.usage)),
  };
}

function isNonRetryableAgyFailure(message: string): boolean {
  return AGY_AUTH_PATTERN.test(message) || AGY_MODEL_PATTERN.test(message);
}

function agyErrorText(stdout: string, stderr: string): string {
  const env = parseAgyEnvelope(stdout);
  if (env.error?.trim()) return env.error.trim();
  if (stderr.trim()) return stderr.trim().slice(-2000);
  if (env.status) return `agy reported status ${env.status}`;
  if (stdout.trim()) return `agy replied with no envelope: ${stdout.trim().slice(0, 300)}`;
  return "agy printed nothing";
}

export type AgyFailureClass = CliFailureClass;

function classifyAgyFailure(message: string): AgyFailureClass {
  return classifyCliFailure(message, { auth: AGY_AUTH_PATTERN, model: AGY_MODEL_PATTERN });
}

function agyFailureMessage(parts: {
  bin: string;
  schemaName: string;
  lastError: string;
  attemptMs: readonly number[];
  printTimeout: string;
}): string {
  const cls = classifyAgyFailure(parts.lastError);
  const headline = cliFailureHeadline(cls);
  const detail = parts.lastError.trim().slice(0, 400) || "agy printed nothing";
  const lines = [
    `agy CLI ('${parts.bin}') did not produce valid ${parts.schemaName} JSON${headline}: ${detail}`,
    attemptFactsLine(parts.attemptMs, `--print-timeout ${parts.printTimeout}`),
  ];
  if (cls === "auth") {
    lines.push(
      `Is Antigravity installed and logged in? (https://antigravity.google — run 'agy' once interactively to sign in)`,
    );
  }
  if (cls === "timeout") {
    lines.push(
      `A long take can outrun agy's ${parts.printTimeout} print timeout. ` +
        `Use --llm claude-cli (a logged-in Claude Code subscription) or --llm gemini (needs GEMINI_API_KEY), ` +
        `or drop --produce to cut and caption without a planner.`,
    );
  }
  return lines.join("\n");
}

export class AgyError extends Error {
  constructor(
    message: string,
    readonly failureClass: AgyFailureClass,
  ) {
    super(message);
    this.name = "AgyError";
  }
}

function assertPromptSize(promptBytes: number): void {
  if (promptBytes <= MAX_AGY_PROMPT_BYTES) return;
  throw new Error(
    `prompt is ${promptBytes.toLocaleString("en-US")} bytes, over the ${MAX_AGY_PROMPT_BYTES.toLocaleString("en-US")}-byte limit for agy — ` +
      `it accepts the prompt only as a command-line argument. ` +
      `Use --llm claude-cli or --llm gemini for a take this long.`,
  );
}

function shouldStopRetryingAgy(message: string): boolean {
  return isNonRetryableAgyFailure(message) || classifyAgyFailure(message) === "timeout";
}

function parseAgyOutput<T>(envelope: AgyEnvelope, stdout: string, schema: z.ZodType<T>): T {
  if (envelope.structuredOutput !== undefined) {
    return schema.parse(envelope.structuredOutput);
  }
  return schema.parse(JSON.parse(extractJsonObject(envelope.response ?? stdout)));
}

function retryFromError<T>(err: unknown, started: number): AttemptOutcome<T> {
  const error = errorMessage(err);
  return {
    kind: "retry",
    error,
    elapsed: Date.now() - started,
    stop: shouldStopRetryingAgy(error),
  };
}

type AttemptOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "retry"; error: string; elapsed: number; stop: boolean };

export class AntigravityProvider implements LlmProvider {
  readonly name = "antigravity";
  readonly usage: LlmUsage[] = [];

  constructor(
    private model?: string,
    private bin: string = process.env.CLIPYK_AGY_BIN ?? "agy",
    private opts: {
      effort?: LlmEffort;
      /** Removes the conversation agy saved for one call (seam for tests). */
      forgetConversation?: (id: string) => Promise<unknown>;
      /** Overrides ACP media prompt transport (seam for tests). */
      runAcp?: (req: AcpPromptRequest) => Promise<AcpPromptResult>;
    } = {},
  ) {}

  private async forget(id: string | undefined): Promise<void> {
    if (!id || keepLlmSessions(process.env)) return;
    const forget =
      this.opts.forgetConversation ??
      ((cid: string) => deleteAgyConversations(agyStoreDir(), [cid]));
    try {
      await forget(id);
    } catch {
      // Best effort by contract.
    }
  }

  private invokeAgy(prompt: string, promptBytes: number, schemaText: string) {
    const useStdin = promptBytes > 8_000 || (process.platform === "win32" && promptBytes > 4_000);
    return run(
      this.bin,
      buildAgyArgs(useStdin ? undefined : prompt, {
        model: this.model,
        effort: this.opts.effort,
        schemaJson: schemaText,
      }),
      { allowNonZero: true, ...(useStdin ? { stdin: prompt } : {}), cwd: tmpdir() },
    );
  }

  private recordAttemptUsage(
    prompt: string,
    stdout: string,
    envelope: AgyEnvelope,
    elapsed: number,
    schemaName: string,
  ): void {
    if (!stdout.trim()) return;
    this.usage.push({
      provider: this.name,
      model: this.model ?? "antigravity-default",
      schemaName,
      inputTokens: envelope.inputTokens ?? estimateTokens(prompt),
      outputTokens: envelope.outputTokens ?? estimateTokens(envelope.response ?? stdout),
      cachedInputTokens: envelope.cachedInputTokens,
      exact: envelope.inputTokens !== undefined,
      billed: false,
      ms: elapsed,
      failed: envelope.status !== "SUCCESS" || undefined,
    });
  }

  private recordAcpUsage(
    prompt: string,
    responseText: string,
    elapsed: number,
    schemaName: string,
    failed?: boolean,
  ): void {
    this.usage.push({
      provider: this.name,
      model: this.model ?? "antigravity-default",
      schemaName,
      inputTokens: estimateTokens(prompt),
      outputTokens: estimateTokens(responseText),
      exact: false,
      billed: false,
      ms: elapsed,
      failed,
    });
  }

  private async runAcpAttempt<T>(
    prompt: string,
    req: LlmCompleteRequest<T>,
  ): Promise<AttemptOutcome<T>> {
    const started = Date.now();
    let result: AcpPromptResult;
    try {
      const runAcp = this.opts.runAcp ?? runAgyAcpPrompt;
      result = await runAcp({ bin: this.bin, prompt, media: req.media ?? [] });
    } catch (err) {
      return retryFromError(err, started);
    }
    const elapsed = Date.now() - started;
    await this.forget(result.sessionId);
    try {
      const value = req.schema.parse(JSON.parse(extractJsonObject(result.text)));
      this.recordAcpUsage(prompt, result.text, elapsed, req.schemaName);
      return { kind: "ok", value };
    } catch (err) {
      this.recordAcpUsage(prompt, result.text, elapsed, req.schemaName, true);
      return { kind: "retry", error: errorMessage(err), elapsed, stop: false };
    }
  }

  private async runAttempt<T>(
    prompt: string,
    schemaText: string,
    req: LlmCompleteRequest<T>,
  ): Promise<AttemptOutcome<T>> {
    const promptBytes = Buffer.byteLength(prompt, "utf8");
    assertPromptSize(promptBytes);
    const started = Date.now();
    let stdout = "";
    let stderr = "";
    try {
      ({ stdout, stderr } = await this.invokeAgy(prompt, promptBytes, schemaText));
    } catch (err) {
      return retryFromError(err, started);
    }
    const elapsed = Date.now() - started;
    const envelope = parseAgyEnvelope(stdout);
    await this.forget(envelope.conversationId);
    this.recordAttemptUsage(prompt, stdout, envelope, elapsed, req.schemaName);
    if (envelope.status !== "SUCCESS") {
      const error = agyErrorText(stdout, stderr);
      return { kind: "retry", error, elapsed, stop: shouldStopRetryingAgy(error) };
    }
    try {
      return { kind: "ok", value: parseAgyOutput(envelope, stdout, req.schema) };
    } catch (err) {
      return { kind: "retry", error: errorMessage(err), elapsed, stop: false };
    }
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const schemaText = schemaToJsonText(req.schema, stripAbsorbableCaps);
    const base = buildJsonSchemaBasePrompt(req, schemaText);
    const useAcp = Boolean(req.media && req.media.length > 0);
    let lastError = "";
    const attemptMs: number[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = buildAttemptPrompt(base, attempt, lastError);
      const outcome = useAcp
        ? await this.runAcpAttempt(prompt, req)
        : await this.runAttempt(prompt, schemaText, req);
      if (outcome.kind === "ok") return outcome.value;
      attemptMs.push(outcome.elapsed);
      lastError = outcome.error;
      if (outcome.stop) break;
    }
    throw new AgyError(
      agyFailureMessage({
        bin: this.bin,
        schemaName: req.schemaName,
        lastError,
        attemptMs,
        printTimeout: AGY_PRINT_TIMEOUT,
      }),
      classifyAgyFailure(lastError),
    );
  }
}
