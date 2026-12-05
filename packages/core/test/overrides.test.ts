import { describe, expect, it } from "vitest";
import {
  OverrideDocSchema,
  applyOverrides,
  captionEditWas,
  clearGraphicRect,
  legacySplitId,
  mintSplitId,
  isParkedOverrideKey,
  parkedOverrideBaseKey,
  remapSceneOverrides,
  splitCues,
  atSplitPoints,
  splitThenDropHidden,
  stampSceneAnchors,
  dropHiddenCues,
  clearElementTransform,
  clearTiming,
  reclampPinnedTiming,
  resolveTheme,
  restoreElement,
  setElementTransform,
  type OverrideDoc,
} from "../src/overrides";
import { fillPlainCues } from "../src/fill";
import { defaultTheme, type SceneCue } from "../src/scene-schema";

const cue = (id: string): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "CODE CHURN", value: "861%", inverted: false },
  startSec: 0,
  endSec: 5,
});


describe("override document", () => {
  it("defaults to an empty doc", () => {
    const doc = OverrideDocSchema.parse({});
    expect(doc.scenes).toEqual({});
    expect(doc.theme).toEqual({});
  });

  it("applies prop overrides over the producer's props", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { props: { value: "999%" } } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.props!.value).toBe("999%");
    // Untouched props survive — this is a merge, not a replacement.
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

  it("carries element transforms onto the cue", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { elements: { value: { dx: 12, dy: -4, scale: 1.08 } } } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.elements).toEqual({ value: { dx: 12, dy: -4, scale: 1.08 } });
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

  it("leaves an unpinned cue's derived timing alone", () => {
    const { cues } = applyOverrides([cue("scene-0")], OverrideDocSchema.parse({}));
    expect(cues[0]!.startSec).toBe(0);
    expect(cues[0]!.pinned).toBeFalsy();
  });

  it("merges theme tokens over the defaults", () => {
    const doc = OverrideDocSchema.parse({ theme: { accent: "#FF0000" } });
    const theme = resolveTheme(defaultTheme, doc);
    expect(theme.accent).toBe("#FF0000");
    expect(theme.bg).toBe(defaultTheme.bg);
  });

  it("sets and clears an element transform, and clearing REMOVES the entry", () => {
    // "reset" and "nudged to exactly 0,0" must stay distinguishable, so a
    // reset deletes rather than writing zeros.
    let doc = OverrideDocSchema.parse({});
    doc = setElementTransform(doc, "scene-0", "value", { dx: 5 });
    expect(doc.scenes["scene-0"]!.elements!.value).toEqual({ dx: 5 });
    doc = clearElementTransform(doc, "scene-0", "value");
    expect(doc.scenes["scene-0"]?.elements?.value).toBeUndefined();
  });

  it("merges successive transform patches instead of replacing them", () => {
    let doc = OverrideDocSchema.parse({});
    doc = setElementTransform(doc, "scene-0", "value", { dx: 5 });
    doc = setElementTransform(doc, "scene-0", "value", { dy: -3 });
    expect(doc.scenes["scene-0"]!.elements!.value).toEqual({ dx: 5, dy: -3 });
  });

  it("carries a hidden element flag onto the cue (PLAN Task 2)", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { elements: { value: { hidden: true } } } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.elements).toEqual({ value: { hidden: true } });
  });

  it("hides an element via setElementTransform, and restoreElement deletes ONLY the hidden key — nudges survive", () => {
    let doc = OverrideDocSchema.parse({});
    doc = setElementTransform(doc, "scene-0", "value", { dx: 5, scale: 1.2 });
    doc = setElementTransform(doc, "scene-0", "value", { hidden: true });
    expect(doc.scenes["scene-0"]!.elements!.value).toEqual({ dx: 5, scale: 1.2, hidden: true });
    doc = restoreElement(doc, "scene-0", "value");
    // The hidden key is gone; the nudge/scale made before the delete is not.
    expect(doc.scenes["scene-0"]!.elements!.value).toEqual({ dx: 5, scale: 1.2 });
  });

  it("restoreElement on an element that isn't hidden is a no-op", () => {
    let doc = OverrideDocSchema.parse({});
    doc = setElementTransform(doc, "scene-0", "value", { dx: 5 });
    expect(restoreElement(doc, "scene-0", "value")).toBe(doc);
    // Also a no-op on a scene/element that doesn't exist at all.
    expect(restoreElement(OverrideDocSchema.parse({}), "scene-9", "value")).toEqual(
      OverrideDocSchema.parse({}),
    );
  });

  it("restoring an entry that was ONLY hidden deletes the key entirely, not just the hidden field (review fix wave)", () => {
    // `elements` merges per ID, not per FIELD (see effectiveOverride) — an
    // empty `{}` leftover would still win that whole-entry merge and
    // permanently shadow an inherited nudge, so the key itself must go.
    let doc = OverrideDocSchema.parse({});
    doc = setElementTransform(doc, "scene-0", "value", { hidden: true });
    doc = restoreElement(doc, "scene-0", "value");
    expect("value" in doc.scenes["scene-0"]!.elements).toBe(false);
  });

  it("hiding an element on the ROOT (review fix wave, Important 1) suppresses it on EVERY resulting half, and restoring the root un-suppresses all of them", () => {
    // The literal review scenario: hide lands on the root BEFORE any split
    // exists, so `elements` (unlike `timing`/`hidden`, which
    // `effectiveOverride` explicitly excludes from inheritance) reaches
    // both halves through the per-id merge. Restore has to target the
    // ROOT's own doc entry — this proves the mechanism that Inspector.tsx's
    // per-row owning-id resolution now dispatches against.
    const take = (): SceneCue => ({
      id: "take-0", kind: "plain", layout: "full-bleed", startSec: 0, endSec: 10,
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
    // The scenario the review named for bundled minor (a): the ROOT carries
    // a nudge, a SPLIT HALF hides the same element (its own entry is only
    // `{hidden:true}`), and restoring that half must let the root's nudge
    // show through again rather than leaving an empty `{}` in its way.
    let doc = OverrideDocSchema.parse({
      scenes: { "take-0": { elements: { title: { dx: 12 } } } },
    });
    doc = setElementTransform(doc, "take-0@4000", "title", { hidden: true });
    expect(doc.scenes["take-0@4000"]!.elements.title).toEqual({ hidden: true });
    doc = restoreElement(doc, "take-0@4000", "title");
    // The half's own entry is gone entirely, not left as `{}`.
    expect("title" in doc.scenes["take-0@4000"]!.elements).toBe(false);
    const halves = splitCues(
      [{ id: "take-0", kind: "plain", layout: "full-bleed", startSec: 0, endSec: 10 } as SceneCue],
      [{ at: 4, id: "4000" }],
    );
    const { cues } = applyOverrides(halves, doc);
    // Both halves now show the ROOT's nudge — nothing left hiding it.
    for (const half of cues) {
      expect(half.elements, half.id).toEqual({ title: { dx: 12 } });
    }
  });

  it("sets and clears a timing override, and clearing REMOVES the entry", () => {
    // Same distinction as `clearElementTransform`: un-pinning must go back to
    // tracking words, not merely happen to land on the same numbers, so the
    // override has to be deleted rather than left in place.
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { timing: { startSec: 2, endSec: 6 } } },
    });
    expect(doc.scenes["scene-0"]!.timing).toEqual({ startSec: 2, endSec: 6 });
    const cleared = clearTiming(doc, "scene-0");
    expect(cleared.scenes["scene-0"]?.timing).toBeUndefined();
    // A scene with no override at all is left alone rather than throwing.
    expect(clearTiming(OverrideDocSchema.parse({}), "scene-9")).toEqual(OverrideDocSchema.parse({}));
  });

  it("swaps a scene's component and yields valid props for the NEW component", () => {
    // The base cue is a StatCard (label/value/inverted) — none of those mean
    // anything to a FlowDiagram, so a swap must not pass them through.
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { component: "FlowDiagram" } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.component).toBe("FlowDiagram");
    // Falls back to the new component's defaults rather than carrying over
    // StatCard's incompatible props.
    expect(cues[0]!.props).toEqual({ nodes: ["A", "B"], emphasizeLast: true });
  });

  it("applies a component swap's own prop overrides on top of the new defaults", () => {
    const doc = OverrideDocSchema.parse({
      scenes: {
        "scene-0": { component: "FlowDiagram", props: { nodes: ["ONE", "TWO", "THREE"] } },
      },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.props!.nodes).toEqual(["ONE", "TWO", "THREE"]);
  });

  it("swaps a scene's layout", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { layout: "full-bleed" } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.layout).toBe("full-bleed");
    // Untouched — a layout swap doesn't imply a component swap.
    expect(cues[0]!.component).toBe("StatCard");
  });

  it("never drops a scene on a component swap, even with garbage prop overrides", () => {
    const doc = OverrideDocSchema.parse({
      scenes: {
        // `nodes` requires 2-5 strings min length 1 — this satisfies neither,
        // so `resolveSceneProps` returns null and the fallback must kick in.
        "scene-0": { component: "FlowDiagram", props: { nodes: "not-an-array" } },
      },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues).toHaveLength(1);
    expect(cues[0]!.component).toBe("FlowDiagram");
    // Guaranteed-valid fallback: the registry's own defaults for the new component.
    expect(cues[0]!.props).toEqual({ nodes: ["A", "B"], emphasizeLast: true });
  });
});

describe("scene override anchor (handoff-edit-anchoring)", () => {
  it("round-trips a scene entry's anchor through the doc schema", () => {
    const doc = OverrideDocSchema.parse({
      scenes: {
        "scene-3": { props: {}, elements: {}, anchor: { startWord: 4, endWord: 9 } },
      },
    });
    expect(doc.scenes["scene-3"]!.anchor).toEqual({ startWord: 4, endWord: 9 });
  });

  it("a doc written before the field still parses, anchor-less", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-3": { props: {}, elements: {} } },
    });
    expect(doc.scenes["scene-3"]!.anchor).toBeUndefined();
  });
});

const docWith = (scenes: Record<string, unknown>): OverrideDoc =>
  OverrideDocSchema.parse({ scenes });
const cueFixture = (patch: Partial<SceneCue> & { id: string }): SceneCue => ({
  ...cue(patch.id),
  ...patch,
});

describe("stampSceneAnchors", () => {
  it("stamps a scene entry with its cue's anchor", () => {
    const doc = docWith({ "scene-3": { props: { title: "x" }, elements: {} } });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 4, endWord: 9 } })];
    expect(stampSceneAnchors(doc, cues).scenes["scene-3"]!.anchor).toEqual({
      startWord: 4,
      endWord: 9,
    });
  });

  it("stamps a split half through its own cue id — the half cue carries the root's anchor", () => {
    const doc = docWith({ "scene-3@abc": { props: {}, elements: {} } });
    const cues = [cueFixture({ id: "scene-3@abc", anchor: { startWord: 4, endWord: 9 } })];
    expect(stampSceneAnchors(doc, cues).scenes["scene-3@abc"]!.anchor).toEqual({
      startWord: 4,
      endWord: 9,
    });
  });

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
    // Old plan: scene-3 was words 40..50. New plan renumbered: words 40..50
    // are now scene-1, and scene-3 is a different moment (words 80..90) —
    // the field case (scene-4: TerminalMock 85..116 in one plan, FlowDiagram
    // 47..57 in the next) that motivated this whole pass.
    const doc = docWith({
      "scene-3": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [
      cueFixture({ id: "scene-1", anchor: { startWord: 41, endWord: 49 } }),
      cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } }),
    ];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3"]).toBeUndefined(); // never left on the impostor
    expect(out.scenes["scene-1"]!.props.title).toBe("edited");
    // The entry moves verbatim — re-stamping to the new cue's anchor is the
    // editor's job at next save, not produce's.
    expect(out.scenes["scene-1"]!.anchor).toEqual({ startWord: 40, endWord: 50 });
    expect(notes.some((n) => n.includes("scene-3") && n.includes("scene-1"))).toBe(true);
  });

  it("renumbered plan: the edit follows its anchor to the new id", () => {
    // The old id is simply gone — no impostor, just fewer/renumbered scenes.
    const doc = docWith({
      "scene-11": { props: { title: "edited" }, elements: {}, anchor: { startWord: 20, endWord: 30 } },
    });
    const cues = [cueFixture({ id: "scene-7", anchor: { startWord: 21, endWord: 29 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-11"]).toBeUndefined();
    expect(out.scenes["scene-7"]!.props.title).toBe("edited");
    expect(notes.some((n) => n.includes("scene-11") && n.includes("scene-7"))).toBe(true);
  });

  it("shrunk plan, id also gone: entry survives untouched so applyOverrides orphans and warns as today", () => {
    const entry = { props: { title: "edited" }, elements: {}, anchor: { startWord: 60, endWord: 70 } };
    const doc = docWith({ "scene-5": entry });
    // No cue has these words, and no cue is named scene-5: nothing can
    // misapply, so today's orphan reporting is the right (and only) outcome.
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 0, endWord: 10 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-5"]).toEqual(doc.scenes["scene-5"]);
    expect(notes).toEqual([]);
  });

  it("words gone but the id now belongs to a DIFFERENT moment: the entry is PARKED, never left to join the impostor", () => {
    // scene-3's stored anchor (40..50) overlaps nothing in the new plan, but
    // a cue named scene-3 exists with anchor 80..90. Leaving the entry keyed
    // scene-3 would silently misapply — the exact bug. Park it instead.
    const doc = docWith({
      "scene-3": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3"]).toBeUndefined();
    expect(out.scenes["scene-3#orphaned"]!.props.title).toBe("edited"); // data preserved, inert key
    expect(out.scenes["scene-3#orphaned"]!.anchor).toEqual({ startWord: 40, endWord: 50 });
    expect(notes.some((n) => n.includes("parked"))).toBe(true);
  });

  it("a parked entry is rescued when a later plan has its words again", () => {
    // Round-trip of the case above: the anchor is still on the parked entry,
    // so a plan that brings words 40..50 back re-keys it onto that cue.
    const doc = docWith({
      "scene-3#orphaned": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 42, endWord: 48 } })];
    const { doc: out } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-1"]!.props.title).toBe("edited");
    expect(out.scenes["scene-3#orphaned"]).toBeUndefined();
  });

  it("a parked entry matches purely by anchor — a cue reusing its historical id does not capture it", () => {
    // The parked entry's root id (scene-3) is historical, not a claim: a new
    // cue named scene-3 over DIFFERENT words must not shortcut the anchor
    // match and swallow the edit.
    const doc = docWith({
      "scene-3#orphaned": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3#orphaned"]).toEqual(doc.scenes["scene-3#orphaned"]); // still parked
    expect(out.scenes["scene-3"]).toBeUndefined();
    expect(notes).toEqual([]); // parked-and-still-parked is not news on every produce
  });

  it("anchor-less (pre-migration) entries behave exactly as today", () => {
    // Id present but pointing somewhere new — with no anchor there is no
    // identity to check, so: untouched, no note, no new behaviour (§137's
    // no-retroactive-protection posture).
    const doc = docWith({ "scene-3": { props: { title: "edited" }, elements: {} } });
    const cues = [
      cueFixture({ id: "scene-1", anchor: { startWord: 41, endWord: 49 } }),
      cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } }),
    ];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3"]).toEqual(doc.scenes["scene-3"]);
    expect(notes).toEqual([]);
  });

  it("split halves re-key with their root", () => {
    // The cue list is PRE-splitCues, so `scene-1@abc` does not exist yet —
    // the half's entry re-keys by its ROOT id and keeps the split suffix,
    // then matches the half once splitCues runs.
    const doc = docWith({
      "scene-3@abc": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 40, endWord: 50 } })];
    const { doc: out } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3@abc"]).toBeUndefined();
    expect(out.scenes["scene-1@abc"]!.props.title).toBe("edited");
  });

  it("id match with agreeing anchor is a no-op", () => {
    // PARTIAL overlap on purpose: any shared word means the id still names
    // the same moment (measured plans re-anchored at 100% overlap; partial
    // covers a trimmed/extended scene).
    const doc = docWith({
      "scene-3": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 45, endWord: 60 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3"]).toEqual(doc.scenes["scene-3"]);
    expect(notes).toEqual([]);
  });

  it("two cues overlap the stored anchor: the larger overlap wins", () => {
    const doc = docWith({
      "scene-9": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [
      cueFixture({ id: "scene-1", anchor: { startWord: 48, endWord: 60 } }), // 3 shared words
      cueFixture({ id: "scene-2", anchor: { startWord: 38, endWord: 46 } }), // 7 shared words
    ];
    const { doc: out } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-2"]!.props.title).toBe("edited");
    expect(out.scenes["scene-1"]).toBeUndefined();
    expect(out.scenes["scene-9"]).toBeUndefined();
  });

  it("equal overlap: the cue reusing the stored root id wins for a parked entry, else the earlier cue", () => {
    // The id-preference leg is only reachable for parked entries — an
    // unparked entry whose id overlaps was already kept by the shortcut.
    const parked = docWith({
      "scene-3#orphaned": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 49 } },
    });
    const tie = [
      cueFixture({ id: "scene-2", anchor: { startWord: 40, endWord: 44 }, startSec: 0, endSec: 5 }),
      cueFixture({ id: "scene-3", anchor: { startWord: 45, endWord: 49 }, startSec: 10, endSec: 15 }),
    ];
    expect(remapSceneOverrides(parked, tie).doc.scenes["scene-3"]!.props.title).toBe("edited");

    const noIdMatch = docWith({
      "scene-99": { props: { title: "edited" }, elements: {}, anchor: { startWord: 40, endWord: 49 } },
    });
    const byTime = [
      cueFixture({ id: "scene-8", anchor: { startWord: 45, endWord: 49 }, startSec: 20, endSec: 25 }),
      cueFixture({ id: "scene-5", anchor: { startWord: 40, endWord: 44 }, startSec: 10, endSec: 15 }),
    ];
    expect(remapSceneOverrides(noIdMatch, byTime).doc.scenes["scene-5"]!.props.title).toBe("edited");
  });

  it("two entries re-keying onto one cue: the larger overlap keeps the key, the loser is parked, both are noted", () => {
    const doc = docWith({
      "scene-4": { props: { title: "winner" }, elements: {}, anchor: { startWord: 40, endWord: 50 } }, // 11 shared
      "scene-9": { props: { title: "loser" }, elements: {}, anchor: { startWord: 42, endWord: 46 } }, // 5 shared
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 40, endWord: 50 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-1"]!.props.title).toBe("winner");
    expect(out.scenes["scene-9#orphaned"]!.props.title).toBe("loser"); // parked, not dropped
    expect(notes.some((n) => n.includes("scene-4") && n.includes("scene-1"))).toBe(true);
    expect(notes.some((n) => n.includes("scene-9") && n.includes("parked"))).toBe(true);
  });

  it("a re-keyer never evicts a kept entry — an anchor-less incumbent is immovable", () => {
    // scene-1's entry has no anchor, so it must behave EXACTLY as today
    // (stay put, untouched). The re-keyer that wants scene-1 parks instead.
    const doc = docWith({
      "scene-1": { props: { title: "incumbent" }, elements: {} },
      "scene-9": { props: { title: "mover" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-1", anchor: { startWord: 40, endWord: 50 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-1"]).toEqual(doc.scenes["scene-1"]);
    expect(out.scenes["scene-9#orphaned"]!.props.title).toBe("mover");
    expect(notes.some((n) => n.includes("scene-9") && n.includes("parked"))).toBe(true);
  });

  it("a park slot already held by a still-parked edit keeps its incumbent; the newcomer is dropped out loud", () => {
    // edit → re-plan parks it → edit again → re-plan again: one inert slot,
    // two edits. The incumbent stays (holds are immovable) and the loss is a
    // note, never a silent overwrite.
    const doc = docWith({
      "scene-3": { props: { title: "newer" }, elements: {}, anchor: { startWord: 60, endWord: 70 } },
      "scene-3#orphaned": { props: { title: "older" }, elements: {}, anchor: { startWord: 40, endWord: 50 } },
    });
    const cues = [cueFixture({ id: "scene-3", anchor: { startWord: 80, endWord: 90 } })];
    const { doc: out, notes } = remapSceneOverrides(doc, cues);
    expect(out.scenes["scene-3#orphaned"]!.props.title).toBe("older");
    expect(out.scenes["scene-3"]).toBeUndefined(); // still never left on the impostor
    expect(notes.some((n) => n.includes("dropped"))).toBe(true);
  });
});

describe("isParkedOverrideKey / parkedOverrideBaseKey", () => {
  // The suffix convention lives in ONE place: produce's orphan-warning loop
  // asks these instead of re-spelling the literal, so the two sides can
  // never drift apart on what a parked key looks like.
  it("recognises a parked key and recovers its base", () => {
    expect(isParkedOverrideKey("scene-3#orphaned")).toBe(true);
    expect(parkedOverrideBaseKey("scene-3#orphaned")).toBe("scene-3");
  });

  it("leaves ordinary keys — including split halves — alone", () => {
    expect(isParkedOverrideKey("scene-3")).toBe(false);
    expect(isParkedOverrideKey("scene-3@abc")).toBe(false);
    expect(parkedOverrideBaseKey("scene-3")).toBe("scene-3");
  });

  it("a parked split half keeps its split suffix in the base", () => {
    expect(parkedOverrideBaseKey("scene-3@abc#orphaned")).toBe("scene-3@abc");
  });
});

describe("override layer survives a re-plan (BRAINSTORM §4.6)", () => {
  it("keeps hand edits when the producer re-rolls props", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { props: { value: "999%" } } },
    });
    // The producer re-plans and returns entirely new copy for the same scene.
    const replanned: SceneCue = { ...cue("scene-0"), props: { label: "NEW LABEL", value: "12%", inverted: false } };
    const { cues } = applyOverrides([replanned], doc);
    expect(cues[0]!.props!.label).toBe("NEW LABEL"); // producer's new copy lands
    expect(cues[0]!.props!.value).toBe("999%");      // the user's edit wins
  });

  // "the most likely thing to break": a pin freezes ABSOLUTE time precisely
  // so a `--cleanup` level change (which re-derives every unpinned cue's
  // timing from scratch) can't silently drag a pinned scene along with it —
  // that's the entire point of pinning. An unpinned scene has no such
  // promise: it's SUPPOSED to track wherever the new cut places its words.
  it("keeps a pinned scene at its absolute time across a --cleanup change, while an unpinned one re-anchors", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { timing: { startSec: 10, endSec: 14 } } },
    });
    // "Before": a `standard`-cleanup run assembled these two cues.
    const before = [cue("scene-0"), { ...cue("scene-1"), startSec: 5, endSec: 9 }];
    const { cues: beforeCues } = applyOverrides(before, doc);
    expect(beforeCues[0]!.startSec).toBe(10);
    expect(beforeCues[0]!.pinned).toBe(true);

    // "After": re-running with `--cleanup aggressive` cut more silence, so
    // the assembler derives an entirely different (earlier) window for the
    // UNPINNED scene — same scene ids, new timing, exactly what a re-plan
    // produces.
    const after = [cue("scene-0"), { ...cue("scene-1"), startSec: 3, endSec: 6 }];
    const { cues: afterCues } = applyOverrides(after, doc);
    // The pinned scene didn't move a millisecond...
    expect(afterCues[0]!.startSec).toBe(10);
    expect(afterCues[0]!.endSec).toBe(14);
    expect(afterCues[0]!.pinned).toBe(true);
    // ...but the unpinned one tracked the re-plan's new derived timing.
    expect(afterCues[1]!.startSec).toBe(3);
    expect(afterCues[1]!.endSec).toBe(6);
    expect(afterCues[1]!.pinned).toBeFalsy();
  });
});

