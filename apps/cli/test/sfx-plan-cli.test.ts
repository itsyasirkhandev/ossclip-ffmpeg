import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { loadSfxPlanFile } from "../src/produce/stage-producer-sfx";

describe("sfx-plan CLI", () => {
  it("loads deterministic --sfx-plan JSON with bundled SFX library", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-sfx-plan-"));
    try {
      const sfxPlanPath = join(dir, "sfx-plan.json");
      writeFileSync(
        sfxPlanPath,
        JSON.stringify({
          level: "normal",
          placements: [{ soundId: "whoosh", word: 0, gain: 0.9, rationale: "Opening accent" }],
        }),
      );

      const loaded = await loadSfxPlanFile(sfxPlanPath, { includeBundled: true });
      expect(loaded.sfxPlanned).toBe(1);
      expect(loaded.sfxPlan).toEqual({
        level: "normal",
        placements: [{ soundId: "whoosh", word: 0, gain: 0.9, rationale: "Opening accent" }],
      });
      expect(loaded.sfxSounds.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
