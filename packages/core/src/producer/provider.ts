import { z } from "zod/v4";
import type { LlmUsage } from "./usage";

/**
 * The one seam between clipyk and any LLM. Implementations must return a
 * value that already validates against `schema` (they may use native
 * structured output or parse-and-validate); on failure they throw.
 * No provider types leak past this interface (PHASE1 §4).
 */
/**
 * Which kind of thinking a call needs.
 *
 * `editorial` is the beat sheet — picking the hook, segmenting the take,
 * writing the copy. That is the judgement the whole product rests on.
 * `mechanical` is everything else: repairing a mishearing, filling props
 * against a schema. Both are cheap to check and expensive to over-buy — on the
 * CLI path a call costs ~$0.26 on the top model and ~$0.04 on the small one,
 * and the harness prefix dominates either way (FINDINGS §37).
 */
export type CallTier = "editorial" | "mechanical";

export interface LlmMediaInput {
  /** Local file path to a video, audio, or image asset. */
  filePath: string;
  mimeType: string;
}

export interface LlmCompleteRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  schemaName: string;
  maxTokens?: number;
  /** Defaults to `editorial` — a caller that says nothing gets the good model. */
  tier?: CallTier;
  /** Optional multimodal media attachments (e.g. proxy video) for video-aware planning. */
  media?: LlmMediaInput[];
}

export interface LlmProvider {
  readonly name: string;
  /**
   * One record per completed call, in call order — tokens and timing, never
   * money (pricing lives in `usage.ts`). Producing a video is a repair pass, a
   * beat sheet and one call per scene, so this is how a run answers "what did
   * that cost". Providers append; nobody else writes to it.
   */
  readonly usage: readonly LlmUsage[];
  complete<T>(req: LlmCompleteRequest<T>): Promise<T>;
}

/** Shared base for composite providers that merge sub-provider usage records. */
export abstract class DelegatingLlmProvider implements LlmProvider {
  abstract readonly name: string;
  protected readonly records: LlmUsage[] = [];

  /** Merged in call order — the sub-providers each keep their own log. */
  get usage(): readonly LlmUsage[] {
    return this.records;
  }

  protected drainUsageFrom(provider: LlmProvider, fromIndex: number): void {
    this.records.push(...provider.usage.slice(fromIndex));
  }

  abstract complete<T>(req: LlmCompleteRequest<T>): Promise<T>;
}

export const PROVIDER_NAMES = [
  "antigravity",
  "claude",
  "claude-cli",
  "codex-cli",
  "gemini",
  "mock",
] as const;

export const ProviderNameSchema = z.enum(PROVIDER_NAMES);
export type ProviderName = z.infer<typeof ProviderNameSchema>;

export const LLM_EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const;
export const LlmEffortSchema = z.enum(LLM_EFFORT_LEVELS);
export type LlmEffort = z.infer<typeof LlmEffortSchema>;

export const AGENT_CLI_NAMES = [
  "auto",
  "antigravity",
  "claude-code",
  "codex",
  "gemini-cli",
] as const;

export const AgentCliNameSchema = z.enum(AGENT_CLI_NAMES);
export type AgentCliName = z.infer<typeof AgentCliNameSchema>;
