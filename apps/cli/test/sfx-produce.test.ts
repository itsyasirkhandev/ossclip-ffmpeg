import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { priorSfxPlan } from "../src/produce";

/**
 * The carried-forward read on its own — NOT behind the ffmpeg gate, because
 * the rule it pins (parse, never trust; a bad record means "no prior sound
 * design", never a crash) is the one thing about this path that must hold on
 * every runner.
 */
describe("priorSfxPlan (the reviewed plan a --scenes replay carries)", () => {
  const workdirWith = (production: unknown): string => {
    const work = mkdtempSync(join(tmpdir(), "ossclip-prior-sfx-"));
    if (production !== undefined) {
      writeFileSync(join(work, "production.json"), JSON.stringify(production));
    }
    return work;
  };

  it("reads the plan the last run wrote", () => {
    const work = workdirWith({
      sfx: { level: "meme", placements: [{ soundId: "ding", word: 4, gain: 0.5 }] },
    });
    expect(priorSfxPlan(work)).toEqual({
      level: "meme",
      placements: [{ soundId: "ding", word: 4, gain: 0.5 }],
    });
    rmSync(work, { recursive: true, force: true });
  });

  it("a missing, unreadable or sfx-less file all mean no prior sound design", () => {
    const empty = mkdtempSync(join(tmpdir(), "ossclip-prior-sfx-"));
    expect(priorSfxPlan(empty)).toBeUndefined();
    const corrupt = workdirWith(undefined);
    writeFileSync(join(corrupt, "production.json"), "{not json");
    expect(priorSfxPlan(corrupt)).toBeUndefined();
    expect(priorSfxPlan(workdirWith({ version: 1 }))).toBeUndefined();
  });

  it("parses, never coerces — a hand-edited level is no level at all", () => {
    // production.json is as hand-editable as anything else in the workdir,
    // and a "MEME" reaching the report as a level is the coercion CLAUDE.md
    // refuses. A refused record degrades to "no prior plan", which prints the
    // actionable notice rather than rendering something nobody planned.
    expect(priorSfxPlan(workdirWith({ sfx: { level: "MEME", placements: [] } }))).toBeUndefined();
    expect(
      priorSfxPlan(
        workdirWith({ sfx: { level: "normal", placements: [{ soundId: "x", word: 1.5 }] } }),
      ),
    ).toBeUndefined();
  });
});
