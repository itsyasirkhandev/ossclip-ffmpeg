import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

function collectEnvCandidates(cwd: string): string[] {
  const upward: string[] = [];
  for (let dir = resolve(cwd); ;) {
    upward.push(join(dir, ".env"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const candidates: string[] = [];
  if (process.env.CLIPYK_ENV_FILE) candidates.push(resolve(process.env.CLIPYK_ENV_FILE));
  candidates.push(...upward, join(homedir(), ".clipyk", ".env"));
  return candidates;
}

function parseEnvLine(raw: string): [string, string] | null {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return null;
  const eq = line.indexOf("=");
  if (eq === -1) return null;
  const key = line
    .slice(0, eq)
    .replace(/^export\s+/, "")
    .trim();
  if (!key) return null;
  const value = line
    .slice(eq + 1)
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2");
  return [key, value];
}

function applyEnvText(text: string): number {
  let applied = 0;
  for (const raw of text.split(/\r?\n/)) {
    const parsed = parseEnvLine(raw);
    if (!parsed) continue;
    const [key, value] = parsed;
    // The real environment wins: never clobber what the caller set. An
    // empty value is not a choice, though — a shell exporting `KEY=` left
    // the editor "not configured" with the Postiz key in ~/.clipyk/.env
    // (2026-11-22) — so it falls through to the files.
    const current = process.env[key];
    if (current !== undefined && current !== "") continue;
    process.env[key] = value;
    applied++;
  }
  return applied;
}

function tryReadEnvFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null; // absent is the normal case, not an error
  }
}

/**
 * Load `.env` files into `process.env` (R16 §77).
 */
export function loadEnvFiles(cwd: string = process.cwd()): string[] {
  const loaded: string[] = [];
  for (const path of collectEnvCandidates(cwd)) {
    const text = tryReadEnvFile(path);
    if (text !== null && applyEnvText(text) > 0) loaded.push(path);
  }
  return loaded;
}
