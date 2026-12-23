import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cancel, intro, isCancel, multiselect, outro } from "@clack/prompts";

/** Creator-facing skills bundled in npm releases (excludes maintainer-only skills like verify-clipyk). */
export const CREATOR_SKILLS = [
  "produce-video",
  "custom-video-graphics",
  "developer-video-graphics",
  "isometric-story-diagram",
] as const;

interface AgentTarget {
  id: string;
  label: string;
  hint: string;
  /** Path relative to the user's home directory. */
  relDir: string;
}

const SKILLS_HUB_REL_DIR = ".agents/skills";
const MANIFEST_FILENAME = ".clipyk-skills.json";

const AGENT_TARGETS: readonly AgentTarget[] = [
  {
    id: "agents",
    label: "Shared hub (Codex, Gemini CLI, OpenCode, Antigravity)",
    hint: "~/.agents/skills",
    relDir: SKILLS_HUB_REL_DIR,
  },
  {
    id: "claude-code",
    label: "Claude Code",
    hint: "~/.claude/skills",
    relDir: ".claude/skills",
  },
  {
    id: "cursor",
    label: "Cursor",
    hint: "~/.cursor/skills",
    relDir: ".cursor/skills",
  },
  {
    id: "windsurf",
    label: "Windsurf",
    hint: "~/.codeium/windsurf/skills",
    relDir: ".codeium/windsurf/skills",
  },
];

export interface SkillsManifest {
  version: string;
  skills: string[];
  agents: string[];
  copy: boolean;
  updatedAt: string;
}

export interface InstallSkillsOptions {
  homeDir?: string;
  sourceDir?: string;
  agents?: string[];
  skills?: string[];
  copy?: boolean;
  version?: string;
}

export interface InstallSkillEntry {
  skill: string;
  agent: string;
  dest: string;
  mode: "hub" | "symlink" | "copy";
}

export interface InstallSkillsResult {
  sourceDir: string;
  hubDir: string;
  version: string;
  entries: InstallSkillEntry[];
}

export interface SkillsUpdateStatus {
  installedVersion: string | null;
  currentVersion: string;
  outdated: boolean;
  agents: string[];
  skills: string[];
}

function getPkgRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

function getCurrentPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(getPkgRoot(), "package.json"), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function resolveBundledSkillsDir(): string | null {
  const pkgRoot = getPkgRoot();
  const candidates = [join(pkgRoot, "skills"), join(pkgRoot, "../../.agents/skills")];
  return candidates.find((dir) => existsSync(join(dir, CREATOR_SKILLS[0], "SKILL.md"))) ?? null;
}

function replacePath(dest: string): void {
  try {
    lstatSync(dest);
    rmSync(dest, { recursive: true, force: true });
  } catch {
    // Destination does not exist yet.
  }
}

function readManifest(homeDir: string): SkillsManifest | null {
  const manifestPath = join(homeDir, SKILLS_HUB_REL_DIR, MANIFEST_FILENAME);
  if (!existsSync(manifestPath)) return null;
  try {
    return JSON.parse(readFileSync(manifestPath, "utf8")) as SkillsManifest;
  } catch {
    return null;
  }
}

function writeManifest(homeDir: string, manifest: SkillsManifest): void {
  const hubDir = join(homeDir, SKILLS_HUB_REL_DIR);
  mkdirSync(hubDir, { recursive: true });
  writeFileSync(join(hubDir, MANIFEST_FILENAME), JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

export function checkSkillsUpdate(
  homeDir = homedir(),
  currentVersion = getCurrentPackageVersion(),
): SkillsUpdateStatus {
  const manifest = readManifest(homeDir);
  if (!manifest) {
    return {
      installedVersion: null,
      currentVersion,
      outdated: false,
      agents: [],
      skills: [],
    };
  }
  return {
    installedVersion: manifest.version,
    currentVersion,
    outdated: manifest.version !== currentVersion,
    agents: manifest.agents,
    skills: manifest.skills,
  };
}

function resolveSelectedSkills(sourceDir: string, requested?: string[]): string[] {
  const skills = requested?.length ? requested : [...CREATOR_SKILLS];
  for (const skill of skills) {
    const src = join(sourceDir, skill);
    if (!existsSync(join(src, "SKILL.md"))) {
      throw new Error(`Skill "${skill}" is missing SKILL.md at ${src}`);
    }
  }
  return skills;
}

function resolveSelectedTargets(
  agentIds?: string[],
  manifest?: SkillsManifest | null,
): AgentTarget[] {
  const fallback = manifest?.agents.length ? manifest.agents : ["agents", "claude-code"];
  const ids = agentIds?.length ? agentIds : fallback;
  return ids.map((id) => {
    const target = AGENT_TARGETS.find((t) => t.id === id);
    if (!target) {
      throw new Error(
        `Unknown agent "${id}". Valid agents: ${AGENT_TARGETS.map((t) => t.id).join(", ")}`,
      );
    }
    return target;
  });
}

function linkOrCopySkill(
  skill: string,
  srcSkillDir: string,
  hubSkillDir: string,
  target: AgentTarget,
  home: string,
  copyMode: boolean,
): InstallSkillEntry {
  if (target.relDir === SKILLS_HUB_REL_DIR) {
    return { skill, agent: target.id, dest: hubSkillDir, mode: "hub" };
  }

  const targetRoot = join(home, target.relDir);
  const destSkillDir = join(targetRoot, skill);
  mkdirSync(targetRoot, { recursive: true });
  replacePath(destSkillDir);

  if (copyMode) {
    cpSync(srcSkillDir, destSkillDir, { recursive: true });
    return { skill, agent: target.id, dest: destSkillDir, mode: "copy" };
  }

  symlinkSync(resolve(hubSkillDir), destSkillDir, "dir");
  return { skill, agent: target.id, dest: destSkillDir, mode: "symlink" };
}

export function installSkills(options: InstallSkillsOptions = {}): InstallSkillsResult {
  const home = options.homeDir ?? homedir();
  const sourceDir = options.sourceDir ?? resolveBundledSkillsDir();
  if (!sourceDir) {
    const flags = CREATOR_SKILLS.map((s) => `--skill ${s}`).join(" ");
    throw new Error(
      `Bundled creator skills not found. Install via GitHub instead:\n  npx skills add itsyasirkhandev/clipyk -g ${flags}`,
    );
  }

  const existing = readManifest(home);
  const selectedSkills = resolveSelectedSkills(sourceDir, options.skills);
  const selectedTargets = resolveSelectedTargets(options.agents, existing);
  const copyMode = options.copy ?? existing?.copy ?? false;
  const version = options.version ?? getCurrentPackageVersion();

  const hubDir = join(home, SKILLS_HUB_REL_DIR);
  const needsHub = !copyMode || selectedTargets.some((t) => t.relDir === SKILLS_HUB_REL_DIR);
  const entries: InstallSkillEntry[] = [];

  for (const skill of selectedSkills) {
    const srcSkillDir = join(sourceDir, skill);
    const hubSkillDir = join(hubDir, skill);
    if (needsHub) {
      mkdirSync(hubDir, { recursive: true });
      replacePath(hubSkillDir);
      cpSync(srcSkillDir, hubSkillDir, { recursive: true });
    }
    for (const target of selectedTargets) {
      entries.push(linkOrCopySkill(skill, srcSkillDir, hubSkillDir, target, home, copyMode));
    }
  }

  writeManifest(home, {
    version,
    skills: selectedSkills,
    agents: selectedTargets.map((t) => t.id),
    copy: copyMode,
    updatedAt: new Date().toISOString(),
  });

  return { sourceDir, hubDir, version, entries };
}

export interface SkillsCommandOptions {
  yes?: boolean;
  copy?: boolean;
  list?: boolean;
  check?: boolean;
  json?: boolean;
  agent?: string[];
  skill?: string[];
}

function printSkillsList(asJson: boolean): void {
  const sourceDir = resolveBundledSkillsDir();
  if (asJson) {
    console.log(
      JSON.stringify(
        {
          sourceDir,
          version: getCurrentPackageVersion(),
          skills: [...CREATOR_SKILLS],
          agents: AGENT_TARGETS.map(({ id, label, hint }) => ({ id, label, path: hint })),
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log("Bundled clipyk creator skills:");
  for (const skill of CREATOR_SKILLS) console.log(`  - ${skill}`);
  console.log("\nSupported global agent targets:");
  for (const target of AGENT_TARGETS) {
    console.log(`  - ${target.id} (${target.hint}) — ${target.label}`);
  }
}

function printSkillsCheck(asJson: boolean): void {
  const status = checkSkillsUpdate();
  if (asJson) {
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  if (!status.installedVersion) {
    console.log("No clipyk skills manifest found. Run `clipyk skills` to install.");
    return;
  }
  if (status.outdated) {
    console.log(
      `Skills update available: ${status.installedVersion} → ${status.currentVersion}. Run \`clipyk skills -y\` to update.`,
    );
    return;
  }
  console.log(`Skills are up to date (${status.installedVersion}).`);
}

async function pickAgentsInteractive(): Promise<string[] | null> {
  intro("clipyk skills — install global agent skills");
  const picked = await multiselect({
    message: "Which coding agents should receive the clipyk creator skills?",
    options: AGENT_TARGETS.map((t) => ({ value: t.id, label: t.label, hint: t.hint })),
    initialValues: ["agents", "claude-code"],
    required: true,
  });
  if (isCancel(picked)) {
    cancel("Cancelled — no skill files were written.");
    return null;
  }
  return picked as string[];
}

export async function runSkillsCommand(opts: SkillsCommandOptions = {}): Promise<void> {
  if (opts.list) {
    printSkillsList(Boolean(opts.json));
    return;
  }
  if (opts.check) {
    printSkillsCheck(Boolean(opts.json));
    return;
  }

  const interactive = !opts.yes && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const selectedAgents = opts.agent?.length
    ? opts.agent
    : interactive
      ? await pickAgentsInteractive()
      : undefined;

  if (selectedAgents === null) return;

  const result = installSkills({
    agents: selectedAgents,
    skills: opts.skill,
    copy: opts.copy,
  });

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const skillsUsed = [...new Set(result.entries.map((e) => e.skill))];
  console.log(
    `Installed ${skillsUsed.length} clipyk skill(s) (v${result.version}): ${skillsUsed.join(", ")}`,
  );
  for (const entry of result.entries) {
    console.log(`  ✓ ${entry.skill} → ${entry.dest} (${entry.mode})`);
  }
  if (interactive) outro("Restart your coding agent session to load the new skills.");
}
