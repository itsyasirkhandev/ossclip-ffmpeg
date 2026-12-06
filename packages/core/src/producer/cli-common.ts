import { z } from "zod/v4";
import { OSSCLIP_PROMPT_MARKER } from "./llm-sessions";

export type CliFailureClass = "auth" | "model" | "timeout" | "schema" | "unknown";

const TIMEOUT_PATTERN = /timed? ?out|ETIMEDOUT|SIGTERM|SIGKILL/i;
const SCHEMA_PATTERN = /no JSON object in reply|is not valid JSON|Unexpected (token|end of)|"code":\s*"/i;

export function parseJsonEnvelope(stdout: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(stdout.trim());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON stdout is a valid fallback case for CLI providers.
  }
  return undefined;
}

export function readEnvelopeNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

export function readEnvelopeString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function readEnvelopeRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function buildJsonSchemaBasePrompt(
  req: { system: string; user: string; schemaName: string },
  schemaText: string,
): string {
  return (
    `${req.system}\n\n${req.user}\n\n` +
    `Respond with ONLY a JSON object valid against this JSON Schema ("${req.schemaName}"). ` +
    `${OSSCLIP_PROMPT_MARKER} — just the JSON:\n${schemaText}`
  );
}

export function buildAttemptPrompt(base: string, attempt: number, lastError: string): string {
  if (attempt === 0) return base;
  return `${base}\n\nYour previous reply failed validation:\n${lastError}\nReturn ONLY the corrected JSON.`;
}

export function classifyCliFailure(
  message: string,
  patterns: { auth: RegExp; model: RegExp },
): CliFailureClass {
  if (patterns.auth.test(message)) return "auth";
  if (patterns.model.test(message)) return "model";
  if (TIMEOUT_PATTERN.test(message)) return "timeout";
  if (SCHEMA_PATTERN.test(message)) return "schema";
  return "unknown";
}

export function cliFailureHeadline(cls: CliFailureClass): string {
  if (cls === "timeout") return " — the call timed out";
  if (cls === "schema") return " — the reply never matched the schema";
  return "";
}

export function schemaToJsonText(schema: z.ZodType, transform?: (raw: unknown) => unknown): string {
  const raw = z.toJSONSchema(schema);
  return JSON.stringify(transform ? transform(raw) : raw);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
