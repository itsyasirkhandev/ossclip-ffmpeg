import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LlmEffort, ProviderName } from "./provider";

/** Sentinel value meaning "omit --model and inherit the CLI's active subscription default". */
export const CLI_DEFAULT_MODEL = "__cli_default__";

export interface DiscoveredModel {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly effortLevels?: readonly LlmEffort[];
}

export interface ProviderModelCatalog {
  readonly provider: ProviderName;
  readonly source: "live-cli" | "aliases" | "catalog";
  readonly detectedPlan?: string;
  readonly defaultOption: DiscoveredModel;
  readonly models: readonly DiscoveredModel[];
}

export type ProbeCommandFn = (
  bin: string,
  args: readonly string[],
) => Promise<{ stdout: string; stderr: string } | null>;

const PROBE_TIMEOUT_MS = 4000;
const ALL_EFFORTS: readonly LlmEffort[] = ["low", "medium", "high", "xhigh"];
const STANDARD_EFFORTS: readonly LlmEffort[] = ["low", "medium", "high"];

function defaultProbeCommand(
  bin: string,
  args: readonly string[],
): Promise<{ stdout: string; stderr: string } | null> {
  return new Promise((resolve) => {
    execFile(
      bin,
      [...args],
      { timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err && !stdout) {
          resolve(null);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readStr(rec: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
  }
  return undefined;
}

function isModelAvailable(rec: Record<string, unknown>): boolean {
  return rec.available !== false && rec.enabled !== false && rec.locked !== true;
}

function parseJsonModelEntry(entry: unknown): DiscoveredModel | null {
  if (typeof entry === "string" && entry.trim()) {
    const id = entry.trim();
    return { id, label: id, hint: "available on your Antigravity account" };
  }
  const rec = asRecord(entry);
  if (!rec || !isModelAvailable(rec)) return null;
  const id = readStr(rec, ["id", "slug", "model", "name"]);
  if (!id) return null;
  const label = readStr(rec, ["displayName", "display_name", "label", "title"]) ?? id;
  const hint =
    readStr(rec, ["description", "tier", "plan", "status"]) ??
    "available on your Antigravity account";
  return { id, label, hint, effortLevels: ALL_EFFORTS };
}

function extractJsonArray(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  const rec = asRecord(parsed);
  if (Array.isArray(rec?.models)) return rec.models;
  if (Array.isArray(rec?.items)) return rec.items;
  return [];
}

function dedupeModels(entries: readonly (DiscoveredModel | null)[]): DiscoveredModel[] {
  const seen = new Set<string>();
  const out: DiscoveredModel[] = [];
  for (const model of entries) {
    if (!model || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

function parseAgyModelsJson(trimmed: string): DiscoveredModel[] {
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return dedupeModels(extractJsonArray(parsed).map(parseJsonModelEntry));
  } catch {
    return [];
  }
}

function parseAgyTextLine(rawLine: string): DiscoveredModel | null {
  const line = rawLine.trim();
  if (/^(?:$|#)|locked|unavailable/i.test(line)) return null;
  const match = /^([a-z0-9][a-z0-9._-]+)(?:\s+(?:[-–—:]\s*|\s+)(.+))?$/i.exec(line);
  if (!match || /^(?:model|id)$/i.test(match[1]!)) return null;
  const id = match[1]!;
  const hint = (match[2] ?? "available on your Antigravity account").trim();
  return { id, label: id, hint, effortLevels: ALL_EFFORTS };
}

function parseAgyModelsText(trimmed: string): DiscoveredModel[] {
  return dedupeModels(trimmed.split(/\r?\n/).map(parseAgyTextLine));
}

/**
 * Parse `agy models --json` (or plain-text fallback) into available models.
 * Filters out entries explicitly marked unavailable/locked for the active plan.
 */
export function parseAgyModelsOutput(stdout: string): DiscoveredModel[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const fromJson = parseAgyModelsJson(trimmed);
  return fromJson.length > 0 ? fromJson : parseAgyModelsText(trimmed);
}

/** Parse `agy usage --json` to extract the active Antigravity subscription plan label. */
export function parseAgyPlanOutput(stdout: string): string | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  try {
    const rec = asRecord(JSON.parse(trimmed));
    if (!rec) return undefined;
    const direct = readStr(rec, ["plan", "planName", "plan_name", "tier", "subscription"]);
    if (direct) return direct;
    const nested = asRecord(rec.plan) ?? asRecord(rec.account) ?? asRecord(rec.subscription);
    return nested ? readStr(nested, ["name", "label", "tier", "plan"]) : undefined;
  } catch {
    return undefined;
  }
}

/** Read the user's default model from `~/.codex/config.toml` if configured. */
export function readCodexConfigDefaultModel(homeDir = homedir()): string | undefined {
  const configPath = join(homeDir, ".codex", "config.toml");
  if (!existsSync(configPath)) return undefined;
  try {
    const raw = readFileSync(configPath, "utf8");
    const match = /^\s*model\s*=\s*["']([^"']+)["']/m.exec(raw);
    return match?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

const ANTIGRAVITY_FALLBACK_MODELS: readonly DiscoveredModel[] = [
  {
    id: "gemini-helium",
    label: "Gemini Helium",
    hint: "All plans (Free, Plus, Pro Trial default, Pro Paid, Ultra)",
    effortLevels: ALL_EFFORTS,
  },
  {
    id: "gemini-4-hydrogen",
    label: "Gemini Hydrogen",
    hint: "All plans (Free, Plus, Pro Trial, Pro Paid, Ultra)",
    effortLevels: ALL_EFFORTS,
  },
  {
    id: "gemini-4-neon",
    label: "Gemini Neon",
    hint: "Paid Google AI Pro, Ultra, Enterprise (default on Paid Pro/Ultra)",
    effortLevels: ALL_EFFORTS,
  },
  {
    id: "gemini-4-carbon",
    label: "Gemini Carbon",
    hint: "Paid Google AI Pro, Ultra, Enterprise",
    effortLevels: ALL_EFFORTS,
  },
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5 (Thinking)",
    hint: "Paid Google AI Pro (non-trial), Ultra, Enterprise",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5 (Thinking)",
    hint: "Paid Google AI Pro (non-trial), Ultra, Enterprise",
    effortLevels: STANDARD_EFFORTS,
  },
];

const CLAUDE_CLI_ALIAS_MODELS: readonly DiscoveredModel[] = [
  {
    id: "sonnet",
    label: "sonnet (latest alias)",
    hint: "Claude Sonnet 5.5 · included in Pro, Max, Ultra",
  },
  {
    id: "opus",
    label: "opus (latest alias)",
    hint: "Claude Opus 5.5 · included in Pro, Max, Ultra",
  },
  {
    id: "haiku",
    label: "haiku (latest alias)",
    hint: "Claude Haiku 5.5 · fast & lightweight · Pro, Max, Ultra",
  },
  {
    id: "fable",
    label: "fable (latest alias)",
    hint: "Claude Fable 5.2 · Max & Ultra (or Pro with Usage Credits)",
  },
];

const CODEX_CLI_MODELS: readonly DiscoveredModel[] = [
  {
    id: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    hint: "Default everyday coding model · Plus, Pro, Business",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gpt-6.2-astra",
    label: "GPT-6.2 Astra",
    hint: "Most capable reasoning model · Plus, Pro, Business",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    hint: "Fast visual & writing model · Plus, Pro, Business",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    hint: "Most efficient high-volume model · Free, Go, Plus, Pro",
    effortLevels: STANDARD_EFFORTS,
  },
];

const GEMINI_API_MODELS: readonly DiscoveredModel[] = [
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    hint: "default · Free & paid · fallback to 3.5 Flash Lite",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gemini-helium",
    label: "Gemini Helium",
    hint: "fast high-efficiency model · all plans",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gemini-4-neon",
    label: "Gemini 4 Neon",
    hint: "frontier reasoning · Paid Google AI Pro / Ultra / API",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gemini-4-carbon",
    label: "Gemini 4 Carbon",
    hint: "deep reasoning · Paid Google AI Pro / Ultra / API",
    effortLevels: STANDARD_EFFORTS,
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    hint: "high-throughput lightweight model (15 RPM / 500 RPD)",
  },
];

const CLAUDE_API_MODELS: readonly DiscoveredModel[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", hint: "flagship Anthropic API model" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", hint: "fast & balanced API model" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", hint: "fast low-cost API model" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", hint: "frontier long-horizon API model" },
];

export interface DiscoverModelsOptions {
  probe?: ProbeCommandFn;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

async function discoverAntigravityModels(
  probe: ProbeCommandFn,
  env: NodeJS.ProcessEnv,
): Promise<ProviderModelCatalog> {
  const bin = env.CLIPYK_AGY_BIN ?? "agy";
  const [modelsRes, usageRes] = await Promise.all([
    probe(bin, ["models", "--json"]),
    probe(bin, ["usage", "--json"]),
  ]);
  const detectedPlan = usageRes ? parseAgyPlanOutput(usageRes.stdout) : undefined;
  const liveModels = modelsRes ? parseAgyModelsOutput(modelsRes.stdout) : [];
  const planSuffix = detectedPlan ? ` · detected plan: ${detectedPlan}` : "";
  return {
    provider: "antigravity",
    source: liveModels.length > 0 ? "live-cli" : "catalog",
    detectedPlan,
    defaultOption: {
      id: CLI_DEFAULT_MODEL,
      label: "Active Antigravity default (recommended)",
      hint: `uses your subscription's latest default model${planSuffix}`,
      effortLevels: ALL_EFFORTS,
    },
    models: liveModels.length > 0 ? liveModels : ANTIGRAVITY_FALLBACK_MODELS,
  };
}

function discoverCodexModels(homeDir?: string): ProviderModelCatalog {
  const configured = readCodexConfigDefaultModel(homeDir);
  return {
    provider: "codex-cli",
    source: configured ? "live-cli" : "catalog",
    defaultOption: {
      id: CLI_DEFAULT_MODEL,
      label: configured
        ? `Active Codex default (${configured})`
        : "Active Codex CLI default (recommended)",
      hint: "uses your ChatGPT / Codex subscription's latest default model",
      effortLevels: STANDARD_EFFORTS,
    },
    models: CODEX_CLI_MODELS,
  };
}

const STATIC_CATALOGS: Record<"claude-cli" | "gemini" | "claude" | "mock", ProviderModelCatalog> = {
  "claude-cli": {
    provider: "claude-cli",
    source: "aliases",
    defaultOption: {
      id: CLI_DEFAULT_MODEL,
      label: "Active Claude Code default (recommended)",
      hint: "uses your Pro / Max / Ultra subscription's latest default model",
    },
    models: CLAUDE_CLI_ALIAS_MODELS,
  },
  gemini: {
    provider: "gemini",
    source: "catalog",
    defaultOption: GEMINI_API_MODELS[0]!,
    models: GEMINI_API_MODELS,
  },
  claude: {
    provider: "claude",
    source: "catalog",
    defaultOption: CLAUDE_API_MODELS[0]!,
    models: CLAUDE_API_MODELS,
  },
  mock: {
    provider: "mock",
    source: "catalog",
    defaultOption: { id: CLI_DEFAULT_MODEL, label: "mock (deterministic)", hint: "no LLM calls" },
    models: [],
  },
};

/**
 * Discover models for a provider without relying on stale hardcoded defaults.
 * Subscription CLIs always put "CLI default (active subscription)" first so
 * omitting `--llm-model` automatically tracks the user's current plan.
 */
export async function discoverProviderModels(
  provider: ProviderName,
  opts: DiscoverModelsOptions = {},
): Promise<ProviderModelCatalog> {
  if (provider === "antigravity") {
    return discoverAntigravityModels(opts.probe ?? defaultProbeCommand, opts.env ?? process.env);
  }
  if (provider === "codex-cli") {
    return discoverCodexModels(opts.homeDir);
  }
  return STATIC_CATALOGS[provider];
}
