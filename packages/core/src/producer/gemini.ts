import { readFile, stat } from "node:fs/promises";
import { z } from "zod/v4";
import type { LlmCompleteRequest, LlmMediaInput, LlmProvider } from "./provider";
import { estimateTokens, type LlmUsage } from "./usage";

export const DEFAULT_GEMINI_MODEL = "gemini-3.7-flash";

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
  return typeof variant === "object" && variant !== null && (variant as { type?: string }).type === "null";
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
    return { type: "string", enum: enums.flatMap((e) => e!), ...nullable };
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
      Object.entries(s.properties as Record<string, unknown>).map(([k, v]) => [k, toGeminiSchema(v)]),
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
    return { type: typeof s.const === "number" ? "number" : "string", enum: [String(s.const)] };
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
    );
  }
}

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  readonly usage: LlmUsage[] = [];

  constructor(
    private model: string = DEFAULT_GEMINI_MODEL,
    private apiKey: string | undefined = process.env.GEMINI_API_KEY,
    private baseUrl = "https://generativelanguage.googleapis.com/v1beta",
  ) {}

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    if (!this.apiKey) throw new Error("GEMINI_API_KEY is not set");
    const jsonSchema = z.toJSONSchema(req.schema);
    const maxOutputTokens = req.maxTokens ?? 16000;
    const mediaParts = await loadGeminiMediaParts(req.media);
    const body = buildGeminiRequestBody(
      req,
      JSON.stringify(jsonSchema),
      tryToGeminiSchema(jsonSchema),
      maxOutputTokens,
      mediaParts,
    );
    const started = Date.now();
    const res = await fetch(
      `${this.baseUrl}/models/${this.model}:generateContent?key=${this.apiKey}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    if (!res.ok) {
      throw new Error(`gemini request failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as GeminiApiResponse;
    const candidate = data.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("");
    this.usage.push(
      buildGeminiUsageRecord({
        provider: this.name,
        model: this.model,
        schemaName: req.schemaName,
        promptFallback: `${req.system}${req.user}`,
        text,
        meta: data.usageMetadata,
        ms: Date.now() - started,
      }),
    );
    const parsed = parseGeminiCandidateJson(
      text,
      candidate?.finishReason,
      maxOutputTokens,
      data.usageMetadata?.thoughtsTokenCount,
    );
    return req.schema.parse(parsed);
  }
}
