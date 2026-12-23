import { existsSync, lstatSync, mkdtempSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  CREATOR_SKILLS,
  checkSkillsUpdate,
  installSkills,
  resolveBundledSkillsDir,
} from "./skills";

const tempDirs: string[] = [];

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "clipyk-skills-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("skills installer", () => {
  it("resolves all 4 creator skills without maintainer-only skills", () => {
    const dir = resolveBundledSkillsDir();
    expect(dir).not.toBeNull();
    for (const skill of CREATOR_SKILLS) {
      expect(existsSync(join(dir!, skill, "SKILL.md"))).toBe(true);
    }
    expect(CREATOR_SKILLS).not.toContain("verify-clipyk");
  });

  it("installs canonically to ~/.agents/skills and symlinks to ~/.claude/skills", () => {
    const home = makeTempHome();
    const result = installSkills({
      homeDir: home,
      agents: ["agents", "claude-code"],
      version: "0.1.37",
    });

    expect(result.entries).toHaveLength(CREATOR_SKILLS.length * 2);
    for (const skill of CREATOR_SKILLS) {
      const hubPath = join(home, ".agents/skills", skill);
      const claudePath = join(home, ".claude/skills", skill);
      expect(existsSync(join(hubPath, "SKILL.md"))).toBe(true);
      expect(lstatSync(claudePath).isSymbolicLink()).toBe(true);
      expect(resolve(readlinkSync(claudePath))).toBe(resolve(hubPath));
    }

    // Bundled reference file moves with produce-video so global installs stay self-contained.
    expect(
      existsSync(join(home, ".agents/skills/produce-video/references/agent-workflow.md")),
    ).toBe(true);
  });

  it("tracks installed version and detects updates cleanly", () => {
    const home = makeTempHome();
    expect(checkSkillsUpdate(home, "0.1.37").installedVersion).toBeNull();

    installSkills({
      homeDir: home,
      agents: ["claude-code"],
      skills: ["produce-video"],
      version: "0.1.37",
    });

    const upToDate = checkSkillsUpdate(home, "0.1.37");
    expect(upToDate.outdated).toBe(false);
    expect(upToDate.agents).toEqual(["claude-code"]);

    const outdated = checkSkillsUpdate(home, "0.1.38");
    expect(outdated.outdated).toBe(true);
    expect(outdated.installedVersion).toBe("0.1.37");
    expect(outdated.currentVersion).toBe("0.1.38");
  });

  it("supports --copy mode with independent directories", () => {
    const home = makeTempHome();
    installSkills({
      homeDir: home,
      agents: ["claude-code"],
      skills: ["produce-video"],
      copy: true,
    });

    const claudePath = join(home, ".claude/skills/produce-video");
    expect(lstatSync(claudePath).isSymbolicLink()).toBe(false);
    expect(existsSync(join(claudePath, "SKILL.md"))).toBe(true);
  });

  it("rejects unknown agent IDs", () => {
    const home = makeTempHome();
    expect(() => installSkills({ homeDir: home, agents: ["nonexistent-agent"] })).toThrow(
      /Unknown agent/,
    );
  });
});
