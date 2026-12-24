import { readFile, stat } from "node:fs/promises";
import { z } from "zod/v4";
import type { LlmEffort } from "./antigravity";
import type { FallbackInfo } from "./fallback";
import type { LlmCompleteRequest, LlmMediaInput, LlmProvider } from "./provider";
import { estimateTokens, type LlmUsage } from "./usage";

export const GEMINI_HYDROGEN_MODEL = "gemini-4-hydrogen";
export const GEMINI_FLASH_LITE_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_GEMINI_MODEL = GEMINI_HYDROGEN_MODEL;

export interface GeminiRateLimit {
  readonly rpm: number;
  readonly tpm: number;
  readonly rpd: number;
}

export const GEMINI_MODEL_RATE_LIMITS: Readonly<Record<string, GeminiRateLimit>> = {
  [GEMINI_HYDROGEN_MODEL]: { rpm: 5, tpm: 250_000, rpd: 20 },
  [GEMINI_FLASH_LITE_MODEL]: { rpm: 15, tpm: 250_000, rpd: 500 },
};

const ONE_MINUTE_MS = 60_000;
const ONE_DAY_MS = 86_400_000;

export class GeminiRateLimitError extends Error {
  constructor(
    readonly model: string,
    readonly detail: string,
    readonly status?: number,
  ) {
    super(`gemini rate limit reached for ${model}: ${detail}`);
    this.name = "GeminiRateLimitError";
  }
}

interface RateSample {
  at: number;
  tokens: number;
}

export class GeminiRateLimiter {
  private readonly samples = new Map<string, RateSample[]>();
  private readonly cooldownUntil = new Map<string, number>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  private prune(model: string, current: number): RateSample[] {
    const list = this.samples.get(model);
    if (!list) return [];
    const kept = list.filter((s) => current - s.at < ONE_DAY_MS);
    this.samples.set(model, kept);
    return kept;
  }

  checkLimit(model: string, estimatedInputTokens = 0): string | null {
    const limits = GEMINI_MODEL_RATE_LIMITS[model];
    const current = this.now();
    const blockedUntil = this.cooldownUntil.get(model);
    if (blockedUntil !== undefined && current < blockedUntil) {
      return `cooldown active after rate limit`;
    }
    if (!limits) return null;
    const history = this.prune(model, current);
    if (history.length >= limits.rpd) {
      return `RPD limit reached (${history.length}/${limits.rpd})`;
    }
    const recent = history.filter((s) => current - s.at < ONE_MINUTE_MS);
    if (recent.length >= limits.rpm) {
      return `RPM limit reached (${recent.length}/${limits.rpm})`;
    }
    const recentTokens = recent.reduce((sum, s) => sum + s.tokens, 0);
    if (recentTokens + estimatedInputTokens > limits.tpm) {
      return `TPM limit reached (${recentTokens + estimatedInputTokens}/${limits.tpm})`;
    }
    return null;
  }

  recordUsage(model: string, totalTokens: number): void {
    const current = this.now();
    const history = this.prune(model, current);
    history.push({ at: current, tokens: Math.max(0, totalTokens) });
    this.samples.set(model, history);
  }

  markRateLimited(model: string, durationMs = ONE_MINUTE_MS): void {
    this.cooldownUntil.set(model, this.now() + durationMs);
  }
}

export interface GeminiProviderOptions {
  effort?: LlmEffort;
  fallbackModel?: string;
  onFallback?: (info: FallbackInfo) => void;
  rateLimiter?: GeminiRateLimiter;
}

function isHydrogenModel(model: string): boolean {
  return model.toLowerCase().includes("hydrogen");
}

function isRateLimitStatus(status: number, bodyText: string): boolean {
  if (status === 429) return true;
  if (status >= 400 && /resource_exhausted|rate[_\s-]?limit|quota/i.test(bodyText)) {
    return true;
  }
  return false;
}

interface GeminiApiResponse {
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

function isNullSchemaVariant(variant: unknown): boolean {
  return (
    typeof variant === "object" &&
    variant !== null &&
    (variant as { type?: string }).type === "null"
  );
}

function extractStringEnum(converted: Record<string, unknown>): string[] | null {
  return converted.type === "string" && Array.isArray(converted.enum)
    ? (converted.enum as string[])
    : null;
}

function convertGeminiUnion(variants: readonly unknown[]): Record<string, unknown> {
  const nonNull = variants.filter((v) => !isNullSchemaVariant(v));
  const nullable = nonNull.length !== variants.length ? { nullable: true } : {};
  if (nonNull.length === 1) {
    return { ...toGeminiSchema(nonNull[0]), ...nullable };
  }
  const converted = nonNull.map(toGeminiSchema);
  const enums = converted.map(extractStringEnum);
  if (enums.every((e) => e !== null)) {
    return { type: "string", enum: enums.flatMap((e) => e), ...nullable };
  }
  return { anyOf: converted, ...nullable };
}

const GEMINI_STRING_FIELDS = ["type", "description"] as const;
const GEMINI_NUMBER_FIELDS = ["minimum", "maximum"] as const;
const GEMINI_FORMATS = new Set(["enum", "date-time"]);

function copyGeminiScalarFields(s: Record<string, unknown>, out: Record<string, unknown>): void {
  for (const k of GEMINI_STRING_FIELDS) if (typeof s[k] === "string") out[k] = s[k];
  for (const k of GEMINI_NUMBER_FIELDS) if (typeof s[k] === "number") out[k] = s[k];
  if (typeof s.format === "string" && GEMINI_FORMATS.has(s.format)) out.format = s.format;
  if (Array.isArray(s.enum)) out.enum = s.enum;
}

function copyGeminiContainerFields(s: Record<string, unknown>, out: Record<string, unknown>): void {
  if (s.items !== undefined) out.items = toGeminiSchema(s.items);
  if (typeof s.properties === "object" && s.properties !== null) {
    out.properties = Object.fromEntries(
      Object.entries(s.properties as Record<string, unknown>).map(([k, v]) => [
        k,
        toGeminiSchema(v),
      ]),
    );
    if (Array.isArray(s.required)) out.required = s.required;
  }
}

function assertGeminiSchemaObject(schema: unknown): Record<string, unknown> {
  if (typeof schema !== "object" || schema === null) {
    throw new Error("not a schema object");
  }
  const s = schema as Record<string, unknown>;
  if (s.$ref !== undefined) throw new Error("$ref unsupported by responseSchema");
  if (s.additionalProperties !== undefined && s.additionalProperties !== false) {
    throw new Error("open records unsupported by responseSchema");
  }
  return s;
}

function toGeminiSchema(schema: unknown): Record<string, unknown> {
  const s = assertGeminiSchemaObject(schema);
  if (s.const !== undefined) {
    return {
      type: typeof s.const === "number" ? "number" : "string",
      enum: [
        typeof s.const === "string" || typeof s.const === "number" || typeof s.const === "boolean"
          ? String(s.const)
          : JSON.stringify(s.const),
      ],
    };
  }
  const variants = (s.anyOf ?? s.oneOf) as unknown[] | undefined;
  if (Array.isArray(variants)) return convertGeminiUnion(variants);

  const out: Record<string, unknown> = {};
  copyGeminiScalarFields(s, out);
  copyGeminiContainerFields(s, out);
  if (out.type === undefined && out.properties === undefined && out.enum === undefined) {
    throw new Error("schema fragment with no representable shape");
  }
  return out;
}

function tryToGeminiSchema(jsonSchema: unknown): Record<string, unknown> | null {
  try {
    return toGeminiSchema(jsonSchema);
  } catch {
    return null;
  }
}

const MAX_GEMINI_INLINE_MEDIA_BYTES = 18 * 1024 * 1024;

async function loadGeminiMediaParts(
  media: readonly LlmMediaInput[] | undefined,
): Promise<Array<Record<string, unknown>>> {
  if (!media || media.length === 0) return [];
  const parts: Array<Record<string, unknown>> = [];
  for (const item of media) {
    const info = await stat(item.filePath).catch(() => null);
    if (!info || info.size <= 0 || info.size > MAX_GEMINI_INLINE_MEDIA_BYTES) continue;
    const data = await readFile(item.filePath).catch(() => null);
    if (!data) continue;
    parts.push({ inline_data: { mime_type: item.mimeType, data: data.toString("base64") } });
  }
  return parts;
}

function buildGeminiRequestBody(
  req: { system: string; user: string; schemaName: string },
  schemaText: string,
  responseSchema: Record<string, unknown> | null,
  maxOutputTokens: number,
  mediaParts: Array<Record<string, unknown>> = [],
  thinkingLevel?: string,
): Record<string, unknown> {
  return {
    system_instruction: { parts: [{ text: req.system }] },
    contents: [
      {
        role: "user",
        parts: [
          ...mediaParts,
          {
            text:
              `${req.user}\n\n` +
              `Respond with ONLY a JSON object valid against this JSON Schema ` +
              `("${req.schemaName}"):\n${schemaText}`,
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      ...(responseSchema ? { responseSchema } : {}),
      ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
      maxOutputTokens,
    },
  };
}

function computeGeminiOutputTokens(
  meta: GeminiApiResponse["usageMetadata"],
  text: string | undefined,
): number {
  if (meta?.candidatesTokenCount === undefined) return estimateTokens(text ?? "");
  return meta.candidatesTokenCount + (meta.thoughtsTokenCount ?? 0);
}

function buildGeminiUsageRecord(args: {
  provider: string;
  model: string;
  schemaName: string;
  promptFallback: string;
  text: string | undefined;
  meta: GeminiApiResponse["usageMetadata"];
  ms: number;
}): LlmUsage {
  const { meta } = args;
  return {
    provider: args.provider,
    model: args.model,
    schemaName: args.schemaName,
    inputTokens: meta?.promptTokenCount ?? estimateTokens(args.promptFallback),
    outputTokens: computeGeminiOutputTokens(meta, args.text),
    cachedInputTokens: meta?.cachedContentTokenCount,
    exact: meta?.promptTokenCount !== undefined,
    billed: true,
    ms: args.ms,
  };
}

function parseGeminiCandidateJson(
  text: string | undefined,
  finish: string | undefined,
  maxOutputTokens: number,
  thoughtsTokenCount: number | undefined,
): unknown {
  if (finish === "MAX_TOKENS") {
    throw new Error(
      `gemini output truncated at maxOutputTokens (${maxOutputTokens}` +
        `${thoughtsTokenCount ? `, ${thoughtsTokenCount} of it thinking` : ""}) — ` +
        "the call needs a bigger budget",
    );
  }
  if (!text) throw new Error(`gemini returned no text candidate (finishReason ${finish ?? "?"})`);
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(
      `gemini returned invalid JSON (finishReason ${finish ?? "?"}): ` +
        `${err instanceof Error ? err.message : String(err)} — head: ${text.slice(0, 120)}`,
      { cause: err },
    );
  }
}

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  readonly usage: LlmUsage[] = [];
  private readonly rateLimiter: GeminiRateLimiter;
  private readonly fallbackModel: string | undefined;

  constructor(
    private model: string = DEFAULT_GEMINI_MODEL,
    private apiKey: string | undefined = process.env.GEMINI_API_KEY,
    private baseUrl = "https://generativelanguage.googleapis.com/v1beta",
    private opts: GeminiProviderOptions = {},
  ) {
    this.rateLimiter = opts.rateLimiter ?? new GeminiRateLimiter();
    if (opts.fallbackModel !== undefined) {
      this.fallbackModel = opts.fallbackModel || undefined;
    } else {
      this.fallbackModel = isHydrogenModel(model) ? GEMINI_FLASH_LITE_MODEL : undefined;
    }
  }

  private thinkingLevelFor(model: string): string | undefined {
    if (!isHydrogenModel(model)) return undefined;
    const level = this.opts.effort === "xhigh" ? "high" : (this.opts.effort ?? "low");
    return level.toUpperCase();
  }

  private async callModel<T>(
    targetModel: string,
    req: LlmCompleteRequest<T>,
    schemaText: string,
    responseSchema: Record<string, unknown> | null,
    maxOutputTokens: number,
    mediaParts: Array<Record<string, unknown>>,
  ): Promise<T> {
    const body = buildGeminiRequestBody(
      req,
      schemaText,
      responseSchema,
      maxOutputTokens,
      mediaParts,
      this.thinkingLevelFor(targetModel),
    );
    const started = Date.now();
    const res = await fetch(
      `${this.baseUrl}/models/${targetModel}:generateContent?key=${this.apiKey}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) {
      const errText = (await res.text()).slice(0, 300);
      if (isRateLimitStatus(res.status, errText)) {
        this.rateLimiter.markRateLimited(targetModel);
        throw new GeminiRateLimitError(targetModel, `${res.status} ${errText}`, res.status);
      }
      throw new Error(`gemini request failed: ${res.status} ${errText}`);
    }
    const data = (await res.json()) as GeminiApiResponse;
    const candidate = data.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("");
    const record = buildGeminiUsageRecord({
      provider: this.name,
      model: targetModel,
      schemaName: req.schemaName,
      promptFallback: `${req.system}${req.user}`,
      text,
      meta: data.usageMetadata,
      ms: Date.now() - started,
    });
    this.usage.push(record);
    this.rateLimiter.recordUsage(targetModel, record.inputTokens + record.outputTokens);
    const parsed = parseGeminiCandidateJson(
      text,
      candidate?.finishReason,
      maxOutputTokens,
      data.usageMetadata?.thoughtsTokenCount,
    );
    return req.schema.parse(parsed);
  }

  private runFallback<T>(
    req: LlmCompleteRequest<T>,
    detail: string,
    schemaText: string,
    responseSchema: Record<string, unknown> | null,
    maxOutputTokens: number,
    mediaParts: Array<Record<string, unknown>>,
  ): Promise<T> {
    const target = this.fallbackModel!;
    this.opts.onFallback?.({
      from: this.model,
      to: target,
      schemaName: req.schemaName,
      detail,
      reason: "rate_limit",
    });
    return this.callModel(target, req, schemaText, responseSchema, maxOutputTokens, mediaParts);
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    if (!this.apiKey) throw new Error("GEMINI_API_KEY is not set");
    const jsonSchema = z.toJSONSchema(req.schema);
    const schemaText = JSON.stringify(jsonSchema);
    const responseSchema = tryToGeminiSchema(jsonSchema);
    const maxOutputTokens = req.maxTokens ?? 16000;
    const mediaParts = await loadGeminiMediaParts(req.media);
    const estimatedInput = estimateTokens(`${req.system}${req.user}${schemaText}`);

    const preflightBlock = this.rateLimiter.checkLimit(this.model, estimatedInput);
    if (preflightBlock && this.fallbackModel) {
      return this.runFallback(
        req,
        preflightBlock,
        schemaText,
        responseSchema,
        maxOutputTokens,
        mediaParts,
      );
    }

    try {
      return await this.callModel(
        this.model,
        req,
        schemaText,
        responseSchema,
        maxOutputTokens,
        mediaParts,
      );
    } catch (err) {
      if (err instanceof GeminiRateLimitError && this.fallbackModel) {
        return this.runFallback(
          req,
          err.detail,
          schemaText,
          responseSchema,
          maxOutputTokens,
          mediaParts,
        );
      }
      throw err;
    }
  }
}
