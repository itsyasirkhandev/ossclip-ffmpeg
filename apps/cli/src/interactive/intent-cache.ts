import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CONFIG_DIR } from "@clipyk/core";
import { z } from "zod";
import { workdirBaseName } from "../stranded-overrides";

const MAX_CACHED_ENTRIES = 50;

const IntentCacheSchema = z.object({
  byInput: z.record(z.string(), z.string()).default({}),
  order: z.array(z.string()).default([]),
});

type IntentCacheData = z.infer<typeof IntentCacheSchema>;

const CommandRecordSchema = z.object({
  args: z.array(z.string()).optional(),
});

function cacheFilePath(baseDir: string): string {
  return join(baseDir, "intent-cache.json");
}

function readCacheFile(baseDir: string): IntentCacheData {
  try {
    const raw = JSON.parse(readFileSync(cacheFilePath(baseDir), "utf8")) as unknown;
    const parsed = IntentCacheSchema.safeParse(raw);
    return parsed.success ? parsed.data : { byInput: {}, order: [] };
  } catch {
    return { byInput: {}, order: [] };
  }
}

function writeCacheFile(baseDir: string, data: IntentCacheData): void {
  mkdirSync(baseDir, { recursive: true });
  writeFileSync(cacheFilePath(baseDir), `${JSON.stringify(data, null, 2)}\n`);
}

function extractIntentFromArgs(args: readonly string[]): string | undefined {
  let found: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--intent" && i + 1 < args.length) {
      found = args[i + 1];
      i++;
    } else if (arg?.startsWith("--intent=")) {
      found = arg.slice("--intent=".length);
    }
  }
  const trimmed = found?.trim();
  return trimmed ? trimmed : undefined;
}

function readIntentFromWorkdirCommands(resolvedInput: string): string | undefined {
  const nest = join(dirname(resolvedInput), ".clipyk");
  if (!existsSync(nest)) return undefined;
  const prefix = `${workdirBaseName(resolvedInput)}-`;
  try {
    const matches = readdirSync(nest, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
      .map((entry) => {
        const cmdPath = join(nest, entry.name, "command.json");
        if (!existsSync(cmdPath)) return null;
        try {
          return { cmdPath, mtimeMs: statSync(cmdPath).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((item): item is { cmdPath: string; mtimeMs: number } => item !== null)
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs);

    for (const match of matches) {
      try {
        const raw = JSON.parse(readFileSync(match.cmdPath, "utf8")) as unknown;
        const parsed = CommandRecordSchema.safeParse(raw);
        if (!parsed.success || !parsed.data.args) continue;
        const intent = extractIntentFromArgs(parsed.data.args);
        if (intent) return intent;
      } catch {
        // Ignore malformed command.json and check older siblings.
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Load cached video-about (`--intent`) text for `inputPath`.
 * Checks the wizard's cache first, then falls back to any recorded `command.json`
 * in the input's `.clipyk` workdir.
 */
export function loadCachedIntent(
  inputPath: string,
  baseDir: string = CONFIG_DIR,
): string | undefined {
  const key = resolve(inputPath);
  const cache = readCacheFile(baseDir);
  const cached = cache.byInput[key];
  if (typeof cached === "string" && cached.trim()) return cached;
  return readIntentFromWorkdirCommands(key);
}

/**
 * Persist or clear cached video-about (`--intent`) text for `inputPath`.
 * When `intent` is empty/whitespace, removes any cached entry for `inputPath`.
 */
export function saveCachedIntent(
  inputPath: string,
  intent: string | undefined,
  baseDir: string = CONFIG_DIR,
): void {
  const key = resolve(inputPath);
  const cache = readCacheFile(baseDir);
  const trimmed = intent?.trim() ?? "";

  if (!trimmed) {
    if (!(key in cache.byInput)) return;
    const nextByInput = { ...cache.byInput };
    delete nextByInput[key];
    const nextOrder = cache.order.filter((k) => k !== key);
    writeCacheFile(baseDir, { byInput: nextByInput, order: nextOrder });
    return;
  }

  const nextOrder = [key, ...cache.order.filter((k) => k !== key)].slice(0, MAX_CACHED_ENTRIES);
  const keep = new Set(nextOrder);
  const nextByInput: Record<string, string> = {};
  for (const k of nextOrder) {
    if (k === key) nextByInput[k] = trimmed;
    else if (cache.byInput[k] !== undefined && keep.has(k)) nextByInput[k] = cache.byInput[k];
  }
  writeCacheFile(baseDir, { byInput: nextByInput, order: nextOrder });
}
