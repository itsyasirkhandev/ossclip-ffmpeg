import { describe, expect, it } from "vite-plus/test";
import {
  OverrideDocSchema,
  applyOverrides,
  remapSceneOverrides,
  restoreElement,
  setElementTransform,
  splitCues,
  stampSceneAnchors,
  type OverrideDoc,
} from "../src/overrides";
import type { SceneCue } from "../src/scene-schema";

const cue = (id: string): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "CODE CHURN", value: "861%", inverted: false },
  startSec: 0,
  endSec: 5,
});

describe("override document", () => {
  it("applies prop overrides over the producer's props", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { props: { value: "999%" } } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.props!.value).toBe("999%");
    expect(cues[0]!.props!.label).toBe("CODE CHURN");
  });

  it("reports overrides whose scene no longer exists instead of dropping them silently", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-7": { props: { value: "1%" } } },
    });
    const { cues, orphans } = applyOverrides([cue("scene-0")], doc);
    expect(orphans).toEqual(["scene-7"]);
    expect(cues[0]!.props!.value).toBe("861%");
  });

  it("applies scene timing overrides, which is what pinning means", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { timing: { startSec: 2, endSec: 6 } } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.startSec).toBe(2);
    expect(cues[0]!.endSec).toBe(6);
    expect(cues[0]!.pinned).toBe(true);
  });

  it("hides an element via setElementTransform, and restoreElement deletes ONLY the hidden key — nudges survive", () => {
    let doc = OverrideDocSchema.parse({});
    doc = setElementTransform(doc, "scene-0", "value", { dx: 5, scale: 1.2 });
    doc = setElementTransform(doc, "scene-0", "value", { hidden: true });
    expect(doc.scenes["scene-0"]!.elements!.value).toEqual({ dx: 5, scale: 1.2, hidden: true });
    doc = restoreElement(doc, "scene-0", "value");
    expect(doc.scenes["scene-0"]!.elements!.value).toEqual({ dx: 5, scale: 1.2 });
  });

  it("hiding an element on the ROOT (review fix wave, Important 1) suppresses it on EVERY resulting half, and restoring the root un-suppresses all of them", () => {
    const take = (): SceneCue => ({
      id: "take-0",
      kind: "plain",
      layout: "full-bleed",
      startSec: 0,
      endSec: 10,
    });
    let doc = OverrideDocSchema.parse({
      scenes: { "take-0": { elements: { title: { hidden: true } } } },
    });
    let { cues } = applyOverrides(splitCues([take()], [{ at: 4, id: "4000" }]), doc);
    for (const half of cues) {
      expect(half.elements, half.id).toEqual({ title: { hidden: true } });
    }
    doc = restoreElement(doc, "take-0", "title");
    expect("title" in doc.scenes["take-0"]!.elements).toBe(false);
    ({ cues } = applyOverrides(splitCues([take()], [{ at: 4, id: "4000" }]), doc));
    for (const half of cues) {
      expect(half.elements, half.id).toBeUndefined();
    }
  });

  it("a split half's own hide-only entry, once restored, stops shadowing the root's nudge (review fix wave)", () => {
    let doc = OverrideDocSchema.parse({
      scenes: { "take-0": { elements: { title: { dx: 12 } } } },
    });
    doc = setElementTransform(doc, "take-0@4000", "title", { hidden: true });
    expect(doc.scenes["take-0@4000"]!.elements.title).toEqual({ hidden: true });
    doc = restoreElement(doc, "take-0@4000", "title");
    expect("title" in doc.scenes["take-0@4000"]!.elements).toBe(false);
    const halves = splitCues(
      [{ id: "take-0", kind: "plain", layout: "full-bleed", startSec: 0, endSec: 10 } as SceneCue],
      [{ at: 4, id: "4000" }],
    );
    const { cues } = applyOverrides(halves, doc);
    for (const half of cues) {
      expect(half.elements, half.id).toEqual({ title: { dx: 12 } });
    }
  });

  it("swaps a scene's component and yields valid props for the NEW component", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { component: "FlowDiagram" } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.component).toBe("FlowDiagram");
    expect(cues[0]!.props).toEqual({ nodes: ["A", "B"], emphasizeLast: true });
  });

  it("never drops a scene on a component swap, even with garbage prop overrides", () => {
    const doc = OverrideDocSchema.parse({
      scenes: {
        "scene-0": { component: "FlowDiagram", props: { nodes: "not-an-array" } },
      },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues).toHaveLength(1);
    expect(cues[0]!.component).toBe("FlowDiagram");
    expect(cues[0]!.props).toEqual({ nodes: ["A", "B"], emphasizeLast: true });
  });
});

const docWith = (scenes: Record<string, unknown>): OverrideDoc =>
  OverrideDocSchema.parse({ scenes });
const cueFixture = (patch: Partial<SceneCue> & { id: string }): SceneCue => ({
  ...cue(patch.id),
  ...patch,
});

describe("stampSceneAnchors", () => {
  it("re-stamps an entry whose cue anchor changed, and leaves anchor-less cues (takes) unstamped", () => {
    const doc = docWith({
      "scene-3": { props: {}, elements: {}, anchor: { startWord: 0, endWord: 1 } },
      "take-clip0": { props: {}, elements: {} },
    });
    const cues = [
      cueFixture({ id: "scene-3", anchor: { startWord: 4, endWord: 9 } }),
      cueFixture({ id: "take-clip0", kind: "plain" }),
    ];
    const out = stampSceneAnchors(doc, cues);
    expect(out.scenes["scene-3"]!.anchor).toEqual({ startWord: 4, endWord: 9 });
    expect(out.scenes["take-clip0"]!.anchor).toBeUndefined();
  });
});

describe("remapSceneOverrides (handoff-edit-anchoring — the produce-side misapplication guard)", () => {
  it("an edit whose id survives but whose anchor moved does NOT stay on the impostor cue", () => {
    const doc = docWith({
      "scene-3": {
        props: { title: "edited" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [
      cueFixture({ id: "scene-1", anchor: { startWord: 41, endWord: 49 } }),
      cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } }),
    ];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3"]).toBeUndefined();
    expect(out.scenes["scene-1"]!.props.title).toBe("edited");
    expect(out.scenes["scene-1"]!.anchor).toEqual({ startWord: 40, endWord: 50 });
    expect(notes.some((n) => n.includes("scene-3") && n.includes("scene-1"))).toBe(true);
  });

  it("words gone but the id now belongs to a DIFFERENT moment: the entry is PARKED, never left to join the impostor", () => {
    const doc = docWith({
      "scene-3": {
        props: { title: "edited" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3"]).toBeUndefined();
    expect(out.scenes["scene-3#orphaned"]!.props.title).toBe("edited");
    expect(out.scenes["scene-3#orphaned"]!.anchor).toEqual({ startWord: 40, endWord: 50 });
    expect(notes.some((n) => n.includes("parked"))).toBe(true);
  });

  it("a parked entry is rescued when a later plan has its words again", () => {
    const doc = docWith({
      "scene-3#orphaned": {
        props: { title: "edited" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 42, endWord: 48 } })];
    const { doc: out } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-1"]!.props.title).toBe("edited");
    expect(out.scenes["scene-3#orphaned"]).toBeUndefined();
  });

  it("a parked entry matches purely by anchor — a cue reusing its historical id does not capture it", () => {
    const doc = docWith({
      "scene-3#orphaned": {
        props: { title: "edited" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3#orphaned"]).toEqual(doc.scenes["scene-3#orphaned"]);
    expect(out.scenes["scene-3"]).toBeUndefined();
    expect(notes).toEqual([]);
  });

  it("split halves re-key with their root", () => {
    const doc = docWith({
      "scene-3@abc": {
        props: { title: "edited" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 40, endWord: 50 } })];
    const { doc: out } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3@abc"]).toBeUndefined();
    expect(out.scenes["scene-1@abc"]!.props.title).toBe("edited");
  });

  it("two cues overlap the stored anchor: the larger overlap wins", () => {
    const doc = docWith({
      "scene-9": {
        props: { title: "edited" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [
      cueFixture({ id: "scene-1", anchor: { startWord: 48, endWord: 60 } }),
      cueFixture({ id: "scene-2", anchor: { startWord: 38, endWord: 46 } }),
    ];
    const { doc: out } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-2"]!.props.title).toBe("edited");
    expect(out.scenes["scene-1"]).toBeUndefined();
    expect(out.scenes["scene-9"]).toBeUndefined();
  });

  it("two entries re-keying onto one cue: the larger overlap keeps the key, the loser is parked, both are noted", () => {
    const doc = docWith({
      "scene-4": {
        props: { title: "winner" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
      "scene-9": {
        props: { title: "loser" },
        elements: {},
        anchor: { startWord: 42, endWord: 46 },
      },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 40, endWord: 50 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-1"]!.props.title).toBe("winner");
    expect(out.scenes["scene-9#orphaned"]!.props.title).toBe("loser");
    expect(notes.some((n) => n.includes("scene-4") && n.includes("scene-1"))).toBe(true);
    expect(notes.some((n) => n.includes("scene-9") && n.includes("parked"))).toBe(true);
  });

  it("a re-keyer never evicts a kept entry — an anchor-less incumbent is immovable", () => {
    const doc = docWith({
      "scene-1": { props: { title: "incumbent" }, elements: {} },
      "scene-9": {
        props: { title: "mover" },
        elements: {},
        anchor: { startWord: 40, endWord: 50 },
      },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 40, endWord: 50 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-1"]).toEqual(doc.scenes["scene-1"]);
    expect(out.scenes["scene-9#orphaned"]!.props.title).toBe("mover");
    expect(notes.some((n) => n.includes("scene-9") && n.includes("parked"))).toBe(true);
  });
});

describe("override layer survives a re-plan (BRAINSTORM §4.6)", () => {
  it("keeps a pinned scene at its absolute time across a --cleanup change, while an unpinned one re-anchors", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { timing: { startSec: 10, endSec: 14 } } },
    });
    const before = [cue("scene-0"), { ...cue("scene-1"), startSec: 5, endSec: 9 }];
    const { cues: beforeCues } = applyOverrides(before, doc);
    expect(beforeCues[0]!.startSec).toBe(10);
    expect(beforeCues[0]!.pinned).toBe(true);

    const after = [cue("scene-0"), { ...cue("scene-1"), startSec: 3, endSec: 6 }];
    const { cues: afterCues } = applyOverrides(after, doc);
    expect(afterCues[0]!.startSec).toBe(10);
    expect(afterCues[0]!.endSec).toBe(14);
    expect(afterCues[0]!.pinned).toBe(true);
    expect(afterCues[1]!.startSec).toBe(3);
    expect(afterCues[1]!.endSec).toBe(6);
    expect(afterCues[1]!.pinned).toBeFalsy();
  });
});
