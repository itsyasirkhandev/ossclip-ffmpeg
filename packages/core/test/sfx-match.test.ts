import { describe, expect, it } from "vite-plus/test";
import { autoMatchSfxForCue, type SceneCue } from "../src";

const baseCue = (
  component: SceneCue["component"],
  props: Record<string, unknown> = {},
): SceneCue => ({
  id: "scene-1",
  kind: "graphic",
  component,
  layout: "blurred-behind",
  props,
  startSec: 1,
  endSec: 4,
});

describe("autoMatchSfxForCue", () => {
  const lib = ["pop", "ding", "click", "error-buzz", "whoosh-soft", "whoosh-fast"];

  it("matches component types to appropriate bundled SFX", () => {
    expect(autoMatchSfxForCue(baseCue("TechBadge"), lib)?.soundId).toBe("pop");
    expect(autoMatchSfxForCue(baseCue("KeyShortcut"), lib)?.soundId).toBe("click");
    expect(autoMatchSfxForCue(baseCue("UploadProgress"), lib)?.soundId).toBe("ding");
    expect(autoMatchSfxForCue(baseCue("SplitCompare"), lib)?.soundId).toBe("whoosh-soft");
  });

  it("uses error-buzz for ValidationChecklist containing a cross item", () => {
    const cue = baseCue("ValidationChecklist", {
      title: "Checks",
      items: [{ text: "Auth", state: "cross" }],
    });
    expect(autoMatchSfxForCue(cue, lib)?.soundId).toBe("error-buzz");
  });

  it("falls back when preferred sound is missing and returns null for plain cues", () => {
    expect(autoMatchSfxForCue(baseCue("TechBadge"), ["ding"])?.soundId).toBe("ding");
    expect(autoMatchSfxForCue({ ...baseCue("TechBadge"), kind: "plain" }, lib)).toBeNull();
  });
});
