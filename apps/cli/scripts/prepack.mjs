// Copy the built editor page into the package as editor-dist/ before `npm
// pack`. A node script, not `rm -rf && cp -r`, so packing works from a
// Windows shell too.
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "editor", "dist");
const dest = join(here, "..", "editor-dist");

if (!existsSync(src)) {
  console.error("apps/editor/dist is missing — the build step before this script failed?");
  process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
cpSync(src, dest, { recursive: true });
console.log(`prepack: copied ${src} → ${dest}`);

const creatorSkills = [
  "produce-video",
  "custom-video-graphics",
  "developer-video-graphics",
  "isometric-story-diagram",
];
const skillsSrcRoot = join(here, "..", "..", "..", ".agents", "skills");
const skillsDestRoot = join(here, "..", "skills");
rmSync(skillsDestRoot, { recursive: true, force: true });
for (const skill of creatorSkills) {
  const skillSrc = join(skillsSrcRoot, skill);
  if (!existsSync(join(skillSrc, "SKILL.md"))) {
    console.error(`Missing creator skill SKILL.md at ${skillSrc}`);
    process.exit(1);
  }
  cpSync(skillSrc, join(skillsDestRoot, skill), { recursive: true });
}
console.log(`prepack: copied ${creatorSkills.length} creator skills → ${skillsDestRoot}`);
