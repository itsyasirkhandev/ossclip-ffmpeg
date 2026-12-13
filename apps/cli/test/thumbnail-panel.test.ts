import { describe, expect, it } from "vite-plus/test";
import { thumbnailPanelState, type ThumbnailPanelInputs } from "../src/thumbnail-panel";

// The pure half of the editor thumbnail panel (2026-08-17): the pins × config
// × env matrix, with no server, no filesystem and no real ~/.ossclip.

const exists = (paths: string[]) => (p: string) => paths.includes(p);

/** A "everything configured" baseline the cases below perturb one axis of. */
const ready: ThumbnailPanelInputs = {
  commandArgs: ["produce", "in.mp4", "--youtube", "--portrait", "/p/face.png"],
  cfg: {},
  hasKey: true,
  approvedSkip: false,
  hasConcept: true,
  hasImage: true,
  portraitExists: exists(["/p/face.png"]),
};

describe("thumbnailPanelState — availability", () => {
  it("a pinned --no-youtube is unavailable/no-youtube, whatever the config says", () => {
    const state = thumbnailPanelState({
      ...ready,
      commandArgs: ["produce", "in.mp4", "--no-youtube"],
      cfg: { youtube: true },
    });
    expect(state.status).toBe("unavailable");
    expect(state.reason).toBe("no-youtube");
  });
});

describe("thumbnailPanelState — portrait override (editor face swap, 2026-08-17)", () => {
  const OVERRIDE = "/w/portrait-override.png";

  it("the override beats the pinned flag AND the config — a swapped face survives replays", () => {
    const state = thumbnailPanelState({
      ...ready,
      cfg: { portrait: "/cfg.png" },
      overridePortraitPath: OVERRIDE,
      portraitExists: exists([OVERRIDE, "/p/face.png", "/cfg.png"]),
    });
    expect(state.status).toBe("ready");
    expect(state.portraitPath).toBe(OVERRIDE);
    expect(state.portraitSource).toBe("override");
  });
});

describe("artifacts beat flag archaeology (2026-08-17 crash-before-pins field case)", () => {
  // The first wizard run crashed at the output rename BEFORE command.json was
  // written, leaving an approved concept + generated image but no pins. A
  // panel that answers "no-youtube" about a thumbnail sitting right there is
  // lying — artifacts on disk are direct evidence the pack was on.
  const base = {
    commandArgs: null,
    cfg: { portrait: "/p/face.png" },
    hasKey: true,
    approvedSkip: false,
    portraitExists: () => true,
  };

  it("a concept on disk satisfies the youtube gate with no pins and no config", () => {
    const s = thumbnailPanelState({ ...base, hasConcept: true, hasImage: false });
    expect(s.status).toBe("ready");
  });

  it("an explicit --no-youtube pin still wins over artifacts", () => {
    const s = thumbnailPanelState({
      ...base,
      commandArgs: ["--no-youtube"],
      hasConcept: true,
      hasImage: true,
    });
    expect(s.status).toBe("unavailable");
    expect(s.reason).toBe("no-youtube");
  });
});
