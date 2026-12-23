// Cross-platform lockstep publisher for clipyk's 4 npm packages.
//
// Workspace packages stay named `@clipyk/*` with `workspace:*` deps, while npm
// publishes them under `@clipyk-cli/*` (and `clipyk` for the CLI). This script
// stages each package into a temp directory, rewrites internal package names
// and specifiers to `@clipyk-cli/*` + the exact lockstep version, verifies
// required bundle files (`editor-dist/`, `skills/`), and either runs
// `npm pack --dry-run` (`--dry-run`) or publishes in dependency order:
//   core -> scenes -> renderer -> clipyk
//
// Usage:
//   node scripts/publish-npm.mjs --dry-run
//   node scripts/publish-npm.mjs --dry-run --skip-build
//   node scripts/publish-npm.mjs --provenance

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const PACKAGES = [
  { dir: "packages/core", workspaceName: "@clipyk/core", npmName: "@clipyk-cli/core" },
  { dir: "packages/scenes", workspaceName: "@clipyk/scenes", npmName: "@clipyk-cli/scenes" },
  {
    dir: "packages/renderer",
    workspaceName: "@clipyk/renderer",
    npmName: "@clipyk-cli/renderer",
  },
  { dir: "apps/cli", workspaceName: "clipyk", npmName: "clipyk" },
];

const SCOPE_REPLACEMENTS = [
  ["@clipyk/core", "@clipyk-cli/core"],
  ["@clipyk/scenes", "@clipyk-cli/scenes"],
  ["@clipyk/renderer", "@clipyk-cli/renderer"],
];

const SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

const REQUIRED_CLI_PATHS = [
  "editor-dist/index.html",
  "skills/produce-video/SKILL.md",
  "skills/produce-video/references/agent-workflow.md",
  "skills/custom-video-graphics/SKILL.md",
  "skills/developer-video-graphics/SKILL.md",
  "skills/isometric-story-diagram/SKILL.md",
];

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const skipBuild = args.has("--skip-build");
const provenance = args.has("--provenance");

function run(cmd, cmdArgs, cwd) {
  const res = spawnSync(cmd, cmdArgs, { cwd, stdio: "inherit" });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function rewriteSourceScopes(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      rewriteSourceScopes(full);
      continue;
    }
    if (!SOURCE_EXTS.has(extname(full))) continue;
    const original = readFileSync(full, "utf8");
    let updated = original;
    for (const [from, to] of SCOPE_REPLACEMENTS) {
      updated = updated.replaceAll(from, to);
    }
    if (updated !== original) {
      writeFileSync(full, updated, "utf8");
    }
  }
}

function rewriteDeps(deps, version) {
  if (!deps) return deps;
  const out = {};
  for (const [name, spec] of Object.entries(deps)) {
    const match = PACKAGES.find((p) => p.workspaceName === name);
    if (match) {
      out[match.npmName] = spec === "workspace:*" ? version : spec;
    } else {
      out[name] = spec;
    }
  }
  return out;
}

function verifyLockstepVersion() {
  const versions = PACKAGES.map((p) => {
    const pkg = readJson(join(REPO_ROOT, p.dir, "package.json"));
    return { ...p, version: pkg.version };
  });
  const expected = versions[0].version;
  for (const v of versions) {
    if (v.version !== expected) {
      console.error(`Version mismatch: ${v.dir} is ${v.version}, expected lockstep ${expected}.`);
      process.exit(1);
    }
  }
  return expected;
}

function stagePackage(pkgInfo, version, stageRoot) {
  const srcRoot = join(REPO_ROOT, pkgInfo.dir);
  const srcPkg = readJson(join(srcRoot, "package.json"));
  const destRoot = join(stageRoot, pkgInfo.npmName.replaceAll("/", "__"));
  cpSync(join(srcRoot, "package.json"), join(destRoot, "package.json"), {
    recursive: true,
    force: true,
  });

  const files = srcPkg.files ?? [];
  for (const entry of files) {
    const entrySrc = join(srcRoot, entry);
    if (!existsSync(entrySrc)) {
      console.error(`Missing declared file "${entry}" in ${pkgInfo.dir}`);
      process.exit(1);
    }
    cpSync(entrySrc, join(destRoot, entry), { recursive: true });
  }

  if (pkgInfo.npmName === "clipyk") {
    for (const rel of REQUIRED_CLI_PATHS) {
      const full = join(destRoot, rel);
      if (!existsSync(full)) {
        console.error(`CLI bundle check failed: missing ${rel} in staged clipyk package.`);
        process.exit(1);
      }
    }
  }

  // Rewrite package.json name, internal dependencies, and drop prepack (already ran).
  const stagedPkg = {
    ...srcPkg,
    name: pkgInfo.npmName,
    version,
    dependencies: rewriteDeps(srcPkg.dependencies, version),
    peerDependencies: rewriteDeps(srcPkg.peerDependencies, version),
    optionalDependencies: rewriteDeps(srcPkg.optionalDependencies, version),
  };
  delete stagedPkg.devDependencies;
  if (stagedPkg.scripts) {
    const { prepack: _prepack, ...restScripts } = stagedPkg.scripts;
    stagedPkg.scripts = restScripts;
  }
  writeFileSync(join(destRoot, "package.json"), JSON.stringify(stagedPkg, null, 2) + "\n", "utf8");

  // Rewrite `@clipyk/*` import specifiers inside staged source files only.
  const srcSubdir = join(destRoot, "src");
  if (existsSync(srcSubdir)) {
    rewriteSourceScopes(srcSubdir);
  }
  return destRoot;
}

function main() {
  const version = verifyLockstepVersion();
  console.log(`clipyk release ${dryRun ? "(dry-run)" : "(publish)"} — lockstep v${version}`);

  if (!skipBuild) {
    console.log("▸ building editor and running CLI prepack…");
    run("bun", ["--filter", "@clipyk/editor", "build"], REPO_ROOT);
    run("bun", ["scripts/prepack.mjs"], join(REPO_ROOT, "apps/cli"));
  }

  const stageRoot = mkdtempSync(join(tmpdir(), "clipyk-publish-"));
  try {
    for (const pkgInfo of PACKAGES) {
      console.log(`\n▸ staging ${pkgInfo.workspaceName} → ${pkgInfo.npmName}@${version}`);
      const stagedDir = stagePackage(pkgInfo, version, stageRoot);
      if (dryRun) {
        run("npm", ["pack", "--dry-run"], stagedDir);
      } else {
        const pubArgs = ["publish", "--access", "public"];
        if (provenance) pubArgs.push("--provenance");
        run("npm", pubArgs, stagedDir);
      }
    }
    console.log(
      `\n✓ ${dryRun ? "Dry-run pack verification" : "Publish"} complete for all 4 packages (v${version}).`,
    );
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

main();
