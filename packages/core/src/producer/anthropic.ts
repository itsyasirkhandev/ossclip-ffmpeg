import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { LlmCompleteRequest, LlmProvider } from "./provider";
import type { LlmUsage } from "./usage";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

interface AnthropicUsagePayload {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

function buildAnthropicUsageRecord(args: {
  provider: string;
  model: string;
  schemaName: string;
  usage: AnthropicUsagePayload;
  ms: number;
}): LlmUsage {
  const cached =
    (args.usage.cache_read_input_tokens ?? 0) + (args.usage.cache_creation_input_tokens ?? 0);
  return {
    provider: args.provider,
    model: args.model,
    schemaName: args.schemaName,
    inputTokens: args.usage.input_tokens + cached,
    outputTokens: args.usage.output_tokens,
    cachedInputTokens: cached,
    exact: true,
    billed: true,
    ms: args.ms,
  };
}

function unwrapAnthropicOutput<T>(response: {
  stop_reason: string | null;
  stop_details?: { category?: string | null } | null;
  parsed_output: unknown;
}): T {
  if (response.stop_reason === "refusal") {
    throw new Error(
      `claude declined the request (${response.stop_details?.category ?? "unspecified"})`,
    );
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("claude output truncated at max_tokens");
  }
  if (response.parsed_output == null) {
    throw new Error("claude returned no parseable structured output");
  }
  return response.parsed_output as T;
}

export class AnthropicProvider implements LlmProvider {
  readonly name = "claude";
  readonly usage: LlmUsage[] = [];
  private client: Anthropic;

  constructor(
    private model: string = DEFAULT_CLAUDE_MODEL,
    apiKey?: string,
  ) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const started = Date.now();
    const response = await this.client.messages.parse({
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      messages: [{ role: "user", content: req.user }],
      output_config: { format: zodOutputFormat(req.schema) },
    });
    this.usage.push(
      buildAnthropicUsageRecord({
        provider: this.name,
        model: response.model ?? this.model,
        schemaName: req.schemaName,
        usage: response.usage,
        ms: Date.now() - started,
      }),
    );
    return unwrapAnthropicOutput<T>(response);
  }
}
