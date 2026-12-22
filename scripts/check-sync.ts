/**
 * Cross-codebase sync checker (`bun run check:sync`).
 *
 * Verifies that tightly coupled surfaces in the monorepo stay in sync:
 *  1. Every CLI command in `apps/cli/src/program*.ts` is documented in `docs/cli-commands.md`.
 *  2. Every scene component in `SceneComponentIdSchema` exists in SceneLayer, schema-cmd, and yoga-canvas-scenes.
 *  3. Every `/api/*` route in `apps/cli/src/edit-routes-*.ts` is handled in `scripts/standalone-shim-routes.ts`
 *     or explicitly listed as a CLI-only route below.
 *  4. Optional `--base <ref>` PR diff checks ensure changed CLI surfaces also touch their docs/wizard,
 *     and warn locally if `apps/editor/dist` is stale relative to `apps/editor/src`.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

const CLI_PROGRAM_FILES = [
  "apps/cli/src/program.ts",
  "apps/cli/src/program-commands.ts",
  "apps/cli/src/program-ve-commands.ts",
] as const;

const CLI_SURFACE_FILES = [
  "apps/cli/src/program-ve-commands.ts",
  "apps/cli/src/program-commands.ts",
  "apps/cli/src/program-produce-options.ts",
] as const;

const WIZARD_SYNC_FILES = [
  "apps/cli/src/interactive/produce-wizard.ts",
  "apps/cli/src/interactive/produce-wizard-options.ts",
  ".agents/skills/produce-video/SKILL.md",
] as const;

/**
 * Routes served by the local CLI edit server that are intentionally not shimmed
 * in `scripts/standalone-shim-routes.ts` (binary file streaming endpoints and
 * CLI-only process/filesystem actions).
 */
const CLI_ONLY_EDIT_ROUTES = new Set<string>([
  "/api/chunks/invalidate",
  "/api/cover/image",
  "/api/cover/preview-image",
  "/api/iconify/svg",
  "/api/library/file",
  "/api/logo-candidates/file",
  "/api/render/cancel",
  "/api/reveal-output",
  "/api/sfx/audio",
  "/api/thumbnail/image",
  "/api/thumbnail/portrait-image",
]);

interface SyncIssue {
  readonly kind: "error" | "warn";
  readonly area: string;
  readonly message: string;
}

interface CliArgs {
  readonly baseRef: string | null;
  readonly bypassDiff: boolean;
}

interface ParityTarget {
  readonly relPath: string;
  readonly matchQuoted: boolean;
}

function readRepoFile(relPath: string): string {
  return readFileSync(join(ROOT, relPath), "utf8");
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  const baseIdx = argv.indexOf("--base");
  const baseRef = baseIdx >= 0 ? (argv[baseIdx + 1] ?? null) : null;
  return { baseRef, bypassDiff: argv.includes("--bypass-diff") };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractCommandNames(source: string): string[] {
  return [...source.matchAll(/\.command\("([^"]+)"\)/g)]
    .map((m) => (m[1] ?? "").trim().split(/\s+/)[0] ?? "")
    .filter(Boolean);
}

function checkProgramFileDocs(relPath: string, docs: string): SyncIssue[] {
  return extractCommandNames(readRepoFile(relPath))
    .filter(
      (name) => !new RegExp(`(?:ve|clipyk)\\s+(?:[a-z-]+\\s+)?${escapeRegExp(name)}\\b`).test(docs),
    )
    .map((name) => ({
      kind: "error" as const,
      area: "cli-docs",
      message: `Command "${name}" (${relPath}) is missing from docs/cli-commands.md.`,
    }));
}

function checkCliDocsSync(): SyncIssue[] {
  const docs = readRepoFile("docs/cli-commands.md");
  return CLI_PROGRAM_FILES.flatMap((relPath) => checkProgramFileDocs(relPath, docs));
}

function extractSceneComponentIds(): string[] {
  const schemaSrc = readRepoFile("packages/core/src/scene-schema.ts");
  const body = /SceneComponentIdSchema\s*=\s*z\.enum\(\[([\s\S]*?)\]\);/.exec(schemaSrc)?.[1] ?? "";
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "").filter(Boolean);
}

function checkTargetSceneParity(target: ParityTarget, ids: readonly string[]): SyncIssue[] {
  const content = readRepoFile(target.relPath);
  return ids
    .filter((id) => !content.includes(target.matchQuoted ? `"${id}"` : id))
    .map((id) => ({
      kind: "error" as const,
      area: "scene-parity",
      message: `Scene component "${id}" is missing from ${target.relPath}.`,
    }));
}

function checkSceneParity(): SyncIssue[] {
  const ids = extractSceneComponentIds();
  if (ids.length === 0) {
    return [
      {
        kind: "error",
        area: "scene-parity",
        message: "Could not parse SceneComponentIdSchema from packages/core/src/scene-schema.ts.",
      },
    ];
  }
  const targets: readonly ParityTarget[] = [
    { relPath: "packages/scenes/src/SceneLayer.tsx", matchQuoted: false },
    { relPath: "packages/renderer/src/yoga-canvas-scenes.ts", matchQuoted: false },
    { relPath: "apps/cli/src/schema-cmd.ts", matchQuoted: true },
  ];
  return targets.flatMap((target) => checkTargetSceneParity(target, ids));
}

function extractRoutesFromFile(relPath: string): string[] {
  const routeRegex = /["'](?:GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[^"']+)["']/g;
  return [...readRepoFile(relPath).matchAll(routeRegex)].map((m) => m[1] ?? "").filter(Boolean);
}

function collectEditServerApiRoutes(): string[] {
  const files = readdirSync(join(ROOT, "apps/cli/src"))
    .filter((f) => f.startsWith("edit-routes-") && f.endsWith(".ts"))
    .toSorted((a, b) => a.localeCompare(b));
  return [...new Set(files.flatMap((f) => extractRoutesFromFile(`apps/cli/src/${f}`)))].toSorted(
    (a, b) => a.localeCompare(b),
  );
}

function isRouteHandledInShim(route: string, shimSrc: string): boolean {
  if (CLI_ONLY_EDIT_ROUTES.has(route) || shimSrc.includes(`"${route}"`)) return true;
  return route.startsWith("/api/feedback/") && shimSrc.includes('"/api/feedback/"');
}

function checkStandaloneRoutesParity(): SyncIssue[] {
  const shimSrc = readRepoFile("scripts/standalone-shim-routes.ts");
  return collectEditServerApiRoutes()
    .filter((route) => !isRouteHandledInShim(route, shimSrc))
    .map((route) => ({
      kind: "error" as const,
      area: "editor-api-sync",
      message:
        `Route "${route}" in apps/cli/src/edit-routes-*.ts is missing from ` +
        `scripts/standalone-shim-routes.ts (add a shim handler or classify it in CLI_ONLY_EDIT_ROUTES).`,
    }));
}

function newestMtimeMs(dirPath: string): number {
  let newest = 0;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    const mtime = entry.isDirectory() ? newestMtimeMs(full) : statSync(full).mtimeMs;
    newest = Math.max(newest, mtime);
  }
  return newest;
}

function checkEditorDistFreshness(): SyncIssue[] {
  const distIndex = join(ROOT, "apps/editor/dist/index.html");
  if (!existsSync(distIndex)) return [];
  const stale = newestMtimeMs(join(ROOT, "apps/editor/src")) > statSync(distIndex).mtimeMs;
  if (!stale) return [];
  return [
    {
      kind: "warn",
      area: "editor-build",
      message:
        'apps/editor/src is newer than apps/editor/dist — run "bun run build" so "ve edit" serves the latest UI.',
    },
  ];
}

function readChangedFiles(baseRef: string): Set<string> {
  const out = execFileSync("git", ["diff", "--name-only", `${baseRef}...HEAD`], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return new Set(
    out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
}

function hasAny(changed: ReadonlySet<string>, paths: readonly string[]): boolean {
  return paths.some((p) => changed.has(p));
}

function checkCliDiffDocs(changed: ReadonlySet<string>): SyncIssue[] {
  if (!hasAny(changed, CLI_SURFACE_FILES) || changed.has("docs/cli-commands.md")) return [];
  return [
    {
      kind: "error",
      area: "diff-docs-sync",
      message:
        "CLI command/flag surface changed without updating docs/cli-commands.md " +
        "(add Docs: N/A or Sync: N/A in the PR description if no doc update is needed).",
    },
  ];
}

function checkWizardDiffSync(changed: ReadonlySet<string>): SyncIssue[] {
  if (
    !changed.has("apps/cli/src/program-produce-options.ts") ||
    hasAny(changed, WIZARD_SYNC_FILES)
  ) {
    return [];
  }
  return [
    {
      kind: "warn",
      area: "wizard-sync",
      message:
        "apps/cli/src/program-produce-options.ts changed without touching the interactive wizard or .agents/skills/produce-video/SKILL.md — confirm the flag's wizard tier.",
    },
  ];
}

function checkChangedFilesSync(baseRef: string): SyncIssue[] {
  const changed = readChangedFiles(baseRef);
  return [...checkCliDiffDocs(changed), ...checkWizardDiffSync(changed)];
}

function reportIssues(issues: readonly SyncIssue[]): number {
  const warnings = issues.filter((i) => i.kind === "warn");
  const errors = issues.filter((i) => i.kind === "error");
  warnings.forEach((w) => console.warn(`WARN [${w.area}] ${w.message}`));
  errors.forEach((e) => console.error(`ERROR [${e.area}] ${e.message}`));
  return errors.length;
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  const diffIssues = args.baseRef && !args.bypassDiff ? checkChangedFilesSync(args.baseRef) : [];
  const issues: SyncIssue[] = [
    ...checkCliDocsSync(),
    ...checkSceneParity(),
    ...checkStandaloneRoutesParity(),
    ...checkEditorDistFreshness(),
    ...diffIssues,
  ];
  const errorCount = reportIssues(issues);
  if (errorCount > 0) {
    console.error(`\ncheck:sync failed with ${errorCount} error(s).`);
    process.exit(1);
  }
  console.log(`✓ check:sync passed (${issues.length} warning(s))`);
}

main();
