import { cpSync, existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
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

export type CreatorSkillName = (typeof CREATOR_SKILLS)[number];

export interface AgentTarget {
  id: string;
  label: string;
  hint: string;
  /** Path relative to the user's home directory. */
  relDir: string;
}

/**
 * Global skill directories used by popular coding agents.
 * Skills are stored canonically in `~/.agents/skills/<name>` and symlinked
 * (or copied with `--copy`) into agent-specific directories.
 */
export const AGENT_TARGETS: readonly AgentTarget[] = [
  {
    id: "agents",
    label: "Shared hub (Codex, Gemini CLI, OpenCode, Antigravity)",
    hint: "~/.agents/skills",
    relDir: ".agents/skills",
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

export const SKILLS_HUB_REL_DIR = ".agents/skills";

export function resolveBundledSkillsDir(): string | null {
  const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const candidates = [join(pkgRoot, "skills"), join(pkgRoot, "../../.agents/skills")];
  for (const dir of candidates) {
    if (existsSync(join(dir, CREATOR_SKILLS[0], "SKILL.md"))) {
      return dir;
    }
  }
  return null;
}

export interface InstallSkillsOptions {
  /** Override home directory (used in tests). */
  homeDir?: string;
  /** Override bundled skills source directory (used in tests). */
  sourceDir?: string;
  /** Specific agent target IDs to install into (defaults to ["agents", "claude-code"]). */
  agents?: string[];
  /** Specific creator skills to install (defaults to all CREATOR_SKILLS). */
  skills?: string[];
  /** Write independent copies instead of symlinking from ~/.agents/skills. */
  copy?: boolean;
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
  entries: InstallSkillEntry[];
}

function replacePath(dest: string): void {
  try {
    lstatSync(dest);
    rmSync(dest, { recursive: true, force: true });
  } catch {
    // Destination does not exist yet.
  }
}

export function installSkills(options: InstallSkillsOptions = {}): InstallSkillsResult {
  const home = options.homeDir ?? homedir();
  const sourceDir = options.sourceDir ?? resolveBundledSkillsDir();
  if (!sourceDir) {
    throw new Error(
      "Bundled creator skills not found. Install via GitHub instead:\n" +
        `  npx skills add itsyasirkhandev/clipyk -g ${CREATOR_SKILLS.map((s) => `--skill ${s}`).join(" ")}`,
    );
  }

  const selectedSkills = options.skills?.length ? options.skills : [...CREATOR_SKILLS];
  for (const skill of selectedSkills) {
    const src = join(sourceDir, skill);
    if (!existsSync(join(src, "SKILL.md"))) {
      throw new Error(`Skill "${skill}" is missing SKILL.md at ${src}`);
    }
  }

  const selectedAgentIds = options.agents?.length ? options.agents : ["agents", "claude-code"];
  const selectedTargets = selectedAgentIds.map((id) => {
    const match = AGENT_TARGETS.find((t) => t.id === id);
    if (!match) {
      throw new Error(
        `Unknown agent "${id}". Valid agents: ${AGENT_TARGETS.map((t) => t.id).join(", ")}`,
      );
    }
    return match;
  });

  const hubDir = join(home, SKILLS_HUB_REL_DIR);
  const copyMode = Boolean(options.copy);
  const entries: InstallSkillEntry[] = [];

  for (const skill of selectedSkills) {
    const srcSkillDir = join(sourceDir, skill);
    const hubSkillDir = join(hubDir, skill);

    // Always place the canonical copy in the shared hub if needed for hub install or symlinks.
    const needsHub = !copyMode || selectedTargets.some((t) => t.relDir === SKILLS_HUB_REL_DIR);
    if (needsHub) {
      mkdirSync(hubDir, { recursive: true });
      replacePath(hubSkillDir);
      cpSync(srcSkillDir, hubSkillDir, { recursive: true });
    }

    for (const target of selectedTargets) {
      const targetRoot = join(home, target.relDir);
      const destSkillDir = join(targetRoot, skill);

      if (target.relDir === SKILLS_HUB_REL_DIR) {
        entries.push({ skill, agent: target.id, dest: hubSkillDir, mode: "hub" });
        continue;
      }

      mkdirSync(targetRoot, { recursive: true });
      replacePath(destSkillDir);

      if (copyMode) {
        cpSync(srcSkillDir, destSkillDir, { recursive: true });
        entries.push({ skill, agent: target.id, dest: destSkillDir, mode: "copy" });
      } else {
        symlinkSync(resolve(hubSkillDir), destSkillDir, "dir");
        entries.push({ skill, agent: target.id, dest: destSkillDir, mode: "symlink" });
      }
    }
  }

  return { sourceDir, hubDir, entries };
}

export interface SkillsCommandOptions {
  yes?: boolean;
  copy?: boolean;
  list?: boolean;
  json?: boolean;
  agent?: string[];
  skill?: string[];
}

export async function runSkillsCommand(opts: SkillsCommandOptions = {}): Promise<void> {
  if (opts.list) {
    const sourceDir = resolveBundledSkillsDir();
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            sourceDir,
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
    for (const skill of CREATOR_SKILLS) {
      console.log(`  - ${skill}`);
    }
    console.log("\nSupported global agent targets:");
    for (const target of AGENT_TARGETS) {
      console.log(`  - ${target.id} (${target.hint}) — ${target.label}`);
    }
    return;
  }

  let selectedAgents = opts.agent;
  if (!selectedAgents?.length && !opts.yes && process.stdin.isTTY && process.stdout.isTTY) {
    intro("clipyk skills — install global agent skills");
    const picked = await multiselect({
      message: "Which coding agents should receive the clipyk creator skills?",
      options: AGENT_TARGETS.map((t) => ({
        value: t.id,
        label: t.label,
        hint: t.hint,
      })),
      initialValues: ["agents", "claude-code"],
      required: true,
    });
    if (isCancel(picked)) {
      cancel("Cancelled — no skill files were written.");
      return;
    }
    selectedAgents = picked as string[];
  }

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
  console.log(`Installed ${skillsUsed.length} clipyk skill(s): ${skillsUsed.join(", ")}`);
  for (const entry of result.entries) {
    console.log(`  ✓ ${entry.skill} → ${entry.dest} (${entry.mode})`);
  }

  if (!opts.yes && process.stdin.isTTY && process.stdout.isTTY) {
    outro("Restart your coding agent session to load the new skills.");
  }
}
