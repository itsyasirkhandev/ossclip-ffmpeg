import { describe, expect, it } from "vitest";
import {
  OverrideDocSchema,
  applyCaptionEdits,
  applyOverrides,
  atSplitPoints,
  captionEditWas,
  clearGraphicRect,
  dropHiddenCues,
  reclampPinnedTiming,
  splitCues,
  splitThenDropHidden,
  type OverrideDoc,
} from "../src/overrides";
import { fillPlainCues } from "../src/fill";
import type { SceneCue } from "../src/scene-schema";

const cue = (id: string): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "CODE CHURN", value: "861%", inverted: false },
  startSec: 0,
  endSec: 5,
});

describe("reclampPinnedTiming (produce-side re-clamp after a re-plan)", () => {
  it("leaves a pinned cue alone when it still fits between its neighbours", () => {
    const cues: SceneCue[] = [
      { ...cue("scene-0"), startSec: 0, endSec: 4 },
      { ...cue("scene-1"), startSec: 5, endSec: 9, pinned: true },
      { ...cue("scene-2"), startSec: 10, endSec: 14 },
    ];
    const { cues: out, adjusted } = reclampPinnedTiming(cues);
    expect(adjusted).toEqual([]);
    expect(out[1]).toEqual(cues[1]);
  });

  it("clamps a pinned cue that now overlaps a re-planned neighbour", () => {
    // scene-1 was pinned to 5–9s against neighbours that have since moved:
    // the previous scene now runs until 7s, so 5–9 overlaps it.
    const cues: SceneCue[] = [
      { ...cue("scene-0"), startSec: 0, endSec: 7 },
      { ...cue("scene-1"), startSec: 5, endSec: 9, pinned: true },
      { ...cue("scene-2"), startSec: 9.2, endSec: 13 },
    ];
    const { cues: out, adjusted } = reclampPinnedTiming(cues);
    expect(adjusted).toEqual(["scene-1"]);
    expect(out[1]!.startSec).toBeGreaterThanOrEqual(7.05);
    expect(out[1]!.endSec).toBeLessThanOrEqual(9.2 - 0.05);
    expect(out[1]!.endSec).toBeGreaterThan(out[1]!.startSec);
    // Neighbours themselves are untouched.
    expect(out[0]).toEqual(cues[0]);
    expect(out[2]).toEqual(cues[2]);
  });

  it("does not carve a PINNED_GAP_SEC gap between two split halves of the same pinned scene (PLAN 2026-08-04 Task 1 follow-up)", () => {
    // What `splitCues` actually produces for a pinned [30,40] scene split at
    // 36.4: both halves keep `pinned: true` and share an EXACT boundary.
    const cues: SceneCue[] = [
      { ...cue("scene-5"), startSec: 0, endSec: 30 },
      { ...cue("scene-6"), startSec: 30, endSec: 36.4, pinned: true },
      { ...cue("scene-6@36400"), startSec: 36.4, endSec: 40, pinned: true },
    ];
    const { cues: out, adjusted } = reclampPinnedTiming(cues);
    // The left half still gets its buffer against the REAL (non-sibling)
    // neighbour before it…
    expect(out[1]!.startSec).toBe(30.05);
    // …but the seam between the two halves stays exactly on the split
    // point — no PINNED_GAP_SEC sliver, and so nothing for `fillPlainCues`
    // to later fill with a spurious plain take between them.
    expect(out[1]!.endSec).toBe(36.4);
    expect(out[2]!.startSec).toBe(36.4);
    expect(out[2]!.endSec).toBe(40);
    expect(adjusted).toEqual(["scene-6"]);
  });
});

describe("per-scene video framing override", () => {
  const cue = {
    id: "s1",
    layout: "pip-bubble" as const,
    component: "TitleCard" as const,
    props: { title: "X" },
    startSec: 0,
    endSec: 5,
  };

  it("reaches the cue so the stage can zoom the bubble out", () => {
    // The pip case: head at ~120% of a round mask, unfixable by any constant.
    const doc = OverrideDocSchema.parse({ scenes: { s1: { video: { scale: 0.62, dy: -18 } } } });
    const { cues } = applyOverrides([cue], doc);
    expect(cues[0]!.video).toEqual({ scale: 0.62, dy: -18 });
  });

  it("is absent when untouched, so an unedited scene carries no transform", () => {
    const { cues } = applyOverrides([cue], OverrideDocSchema.parse({}));
    expect(cues[0]!.video).toBeUndefined();
  });

  it("refuses a non-positive or absurd scale rather than rendering a blank frame", () => {
    expect(() => OverrideDocSchema.parse({ scenes: { s1: { video: { scale: 0 } } } })).toThrow();
    expect(() => OverrideDocSchema.parse({ scenes: { s1: { video: { scale: 99 } } } })).toThrow();
  });
});


describe("applyCaptionEdits (caption retype, scope (a))", () => {
  // This fixture has no cutlist and no `TimeMap`, so nothing here relates
  // source time to output time at all. `srcStart` is set equal to `start` as
  // an inert stand-in — NOT because the two coincide (§137). Anything that
  // needs a source time that genuinely differs must build a map.
  const lines = [
    { start: 0, end: 1, words: [
      { text: "double", start: 0, end: 0.5, srcStart: 0 },
      { text: "scape", start: 0.5, end: 1, srcStart: 0.5 },
    ]},
    { start: 1, end: 2, words: [{ text: "quits", start: 1, end: 2, srcStart: 1 }] },
  ];

  it("replaces the word's TEXT and nothing else — timing is the contract", () => {
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w500: { text: "escape", was: "scape" },
    });
    expect(out[0]!.words[1]).toEqual({ text: "escape", start: 0.5, end: 1, srcStart: 0.5 });
    expect(out[0]!.words[0]).toEqual(lines[0]!.words[0]);
    expect(dropped).toEqual([]);
  });

  it("addresses across LINES — the stream, not the line, is the id space", () => {
    const { lines: out } = applyCaptionEdits(lines, { w1000: { text: "exits", was: "quits" } });
    expect(out[1]!.words[0]!.text).toBe("exits");
  });

  it("drops a stale edit with a report instead of hitting the wrong word", () => {
    // The §17 heard-guard pattern: a cleanup/repair change re-derived the
    // stream, so the word carrying that source anchor is no longer the one
    // this edit knew.
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w500: { text: "escape", was: "something-else" },
    });
    expect(out[0]!.words[1]!.text).toBe("scape");
    expect(dropped).toEqual([{ key: "w500", expected: "something-else", found: "scape" }]);
  });

  it("no edits is the identity", () => {
    expect(applyCaptionEdits(lines, {}).lines).toEqual(lines);
  });
});

describe("dropHiddenCues (PLAN 2026-07-30 Task C)", () => {
  it("drops exactly the hidden cue and reports it — applyOverrides stays 1:1", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-1": { hidden: true } } });
    const input = [cue("scene-0"), { ...cue("scene-1"), startSec: 6, endSec: 10 }];
    // The 1:1 contract this function exists to protect:
    expect(applyOverrides(input, doc).cues).toHaveLength(2);
    const { cues, hidden } = dropHiddenCues(input, doc);
    expect(cues.map((c) => c.id)).toEqual(["scene-0"]);
    expect(hidden).toEqual(["scene-1"]);
  });

  it("is a no-op without hidden overrides, and ignores hidden on unknown ids", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-9": { hidden: true } } });
    const input = [cue("scene-0")];
    const { cues, hidden } = dropHiddenCues(input, doc);
    expect(cues).toEqual(input);
    expect(hidden).toEqual([]);
  });

  it("hidden round-trips through the override schema", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-3": { hidden: true } } });
    expect(doc.scenes["scene-3"]!.hidden).toBe(true);
    // An orphaned edit on a hidden id still reports as an orphan elsewhere —
    // hiding never silently eats the entry.
    const { orphans } = applyOverrides([], doc);
    expect(orphans).toEqual(["scene-3"]);
  });
});

describe("graphicRect override (PLAN 2026-07-31 Task 2)", () => {
  it("round-trips through the schema and lands on the cue", () => {
    const rect = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { graphicRect: rect } } });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.graphicRect).toEqual(rect);
  });

  it("WINS over a rect routing baked into the base cue", () => {
    const routed = { ...cue("scene-0"), graphicRect: { x: 0.05, y: 0.6, w: 0.7, h: 0.2 } };
    const hand = { x: 0.1, y: 0.15, w: 0.6, h: 0.4 };
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { graphicRect: hand } } });
    const { cues } = applyOverrides([routed], doc);
    expect(cues[0]!.graphicRect).toEqual(hand);
  });

  it("rejects an off-frame or sub-minimum rect — hand-editable data is validated", () => {
    expect(
      OverrideDocSchema.safeParse({ scenes: { s: { graphicRect: { x: -0.1, y: 0, w: 0.5, h: 0.3 } } } })
        .success,
    ).toBe(false);
    expect(
      OverrideDocSchema.safeParse({ scenes: { s: { graphicRect: { x: 0, y: 0, w: 0.01, h: 0.3 } } } })
        .success,
    ).toBe(false);
  });

  it("clearGraphicRect DELETES the key", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { graphicRect: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 } } },
    });
    const cleared = clearGraphicRect(doc, "scene-0");
    expect("graphicRect" in cleared.scenes["scene-0"]!).toBe(false);
    // Idempotent on a scene without one.
    expect(clearGraphicRect(cleared, "scene-0")).toBe(cleared);
  });

  it("a LAYOUT override drops a baked routed rect — it was computed for the old layout (R13)", () => {
    const routed = { ...cue("scene-0"), graphicRect: { x: 0.05, y: 0.6, w: 0.7, h: 0.2 } };
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { layout: "blurred-behind" } } });
    const { cues } = applyOverrides([routed], doc);
    expect(cues[0]!.layout).toBe("blurred-behind");
    expect(cues[0]!.graphicRect).toBeUndefined();
    // Idempotent under the editor's second pass: the cue now carries the new
    // layout, so re-applying the same doc changes nothing further.
    expect(applyOverrides(cues, doc).cues[0]).toEqual(cues[0]);
  });

  it("a hand-set rect still wins even when the layout swaps in the same override", () => {
    const routed = { ...cue("scene-0"), graphicRect: { x: 0.05, y: 0.6, w: 0.7, h: 0.2 } };
    const hand = { x: 0.1, y: 0.15, w: 0.6, h: 0.4 };
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { layout: "blurred-behind", graphicRect: hand } },
    });
    const { cues } = applyOverrides([routed], doc);
    expect(cues[0]!.graphicRect).toEqual(hand);
  });

  it("an override restating the cue's OWN layout keeps the routed rect", () => {
    // The rect was computed for exactly this layout — nothing invalidated it.
    const routed = { ...cue("scene-0"), graphicRect: { x: 0.05, y: 0.6, w: 0.7, h: 0.2 } };
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { layout: "video-top" } } });
    const { cues } = applyOverrides([routed], doc);
    expect(cues[0]!.graphicRect).toEqual(routed.graphicRect);
  });
});

describe("caption position override (R15 §56)", () => {
  it("captionY lands on the cue, like every other scene override", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { captionY: 0.3 } } });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.captionY).toBe(0.3);
  });

  it("rejects an off-frame anchor — hand-editable data is validated", () => {
    expect(OverrideDocSchema.safeParse({ scenes: { s: { captionY: 1.5 } } }).success).toBe(false);
    expect(OverrideDocSchema.safeParse({ scenes: { s: { captionY: -0.1 } } }).success).toBe(false);
  });
});

describe("caption scale override (R16 §64)", () => {
  it("captionScale lands on the cue and is bounds-validated", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { captionScale: 1.5 } } });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.captionScale).toBe(1.5);
    expect(OverrideDocSchema.safeParse({ scenes: { s: { captionScale: 5 } } }).success).toBe(false);
    expect(OverrideDocSchema.safeParse({ scenes: { s: { captionScale: 0.05 } } }).success).toBe(
      false,
    );
  });
});

describe("splitCues (R16 §61 — cut a scene at the playhead)", () => {
  const take = (id: string, startSec: number, endSec: number): SceneCue => ({
    id,
    kind: "plain",
    layout: "full-bleed",
    startSec,
    endSec,
  });

  it("cuts a cue into two halves; the second is named by the split's id", () => {
    const out = splitCues([cue("scene-0")], [{ at: 2, id: "2000" }]);
    expect(out.map((c) => [c.id, c.startSec, c.endSec])).toEqual([
      ["scene-0", 0, 2],
      ["scene-0@2000", 2, 5],
    ]);
    // Everything but the window carries over — the halves stay the scene.
    expect(out[1]!.component).toBe("StatCard");
  });

  it("splits takes exactly like scenes — the feature's real use", () => {
    const out = splitCues([take("take-0", 0, 10)], [{ at: 4, id: "4000" }]);
    expect(out.map((c) => c.id)).toEqual(["take-0", "take-0@4000"]);
    expect(out.every((c) => c.kind === "plain")).toBe(true);
  });

  it("a second split of the same cue keeps the first half's ids stable", () => {
    const twice = splitCues(
      [take("take-0", 0, 10)],
      [{ at: 6, id: "6000" }, { at: 3, id: "3000" }],
    );
    expect(twice.map((c) => [c.id, c.startSec, c.endSec])).toEqual([
      ["take-0", 0, 3],
      ["take-0@3000", 3, 6],
      ["take-0@6000", 6, 10],
    ]);
  });

  it("both halves of a split graphic cue carry the root's anchor", () => {
    // remapSceneOverrides matches split-half entries by their ROOT id against
    // the pre-split cue list, and stampSceneAnchors stamps halves through the
    // cue's own anchor — both rely on `splitCues` spreading the root cue, so
    // the anchor must ride along verbatim (handoff-edit-anchoring).
    const anchor = { startWord: 4, endWord: 9 };
    const out = splitCues([{ ...cue("scene-0"), anchor }], [{ at: 2, id: "2000" }]);
    expect(out.map((c) => c.anchor)).toEqual([anchor, anchor]);
  });

  it("refuses a cut that would mint an unusably thin half", () => {
    expect(splitCues([cue("scene-0")], [{ at: 0.1, id: "100" }])).toHaveLength(1);
    expect(splitCues([cue("scene-0")], [{ at: 5 - 0.1, id: "4900" }])).toHaveLength(1);
    // …and one that lands on no cue at all (a re-plan moved the material).
    expect(splitCues([cue("scene-0")], [{ at: 99, id: "99000" }])).toHaveLength(1);
  });

  it("overrides land on the half ids through the normal pass", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0@2000": { video: { scale: 0.8 } } },
      splits: [2],
    });
    const halves = splitCues([cue("scene-0")], atSplitPoints(doc.splits));
    const { cues } = applyOverrides(halves, doc);
    expect(cues[1]!.video?.scale).toBe(0.8);
    // The first half is untouched — the halves are independent scenes now.
    expect(cues[0]!.video).toBeUndefined();
  });
});

describe("split halves inherit the original scene's edits (R16 §68)", () => {
  const take = (id: string, startSec: number, endSec: number): SceneCue => ({
    id,
    kind: "plain",
    layout: "full-bleed",
    startSec,
    endSec,
  });

  it("the reported case: a take's caption style reaches the RIGHT half", () => {
    // Caption scale/position on a take only land in the post-split override
    // pass — the right half's `id@<split id>` had no entry there, so it
    // rendered at the defaults while the left half kept the user's style.
    const doc = OverrideDocSchema.parse({
      scenes: { "take-0": { captionScale: 0.5, captionY: 0.2, video: { scale: 0.8 } } },
      splits: [4],
    });
    const halves = splitCues([take("take-0", 0, 10)], atSplitPoints(doc.splits));
    const { cues } = applyOverrides(halves, doc);
    for (const half of cues) {
      expect(half.captionScale, half.id).toBe(0.5);
      expect(half.captionY, half.id).toBe(0.2);
      expect(half.video?.scale, half.id).toBe(0.8);
    }
  });

  it("a half's OWN edits win key by key; the rest keeps inheriting", () => {
    const doc = OverrideDocSchema.parse({
      scenes: {
        "take-0": { captionScale: 0.5, captionY: 0.2, video: { scale: 0.8 } },
        "take-0@4000": { captionY: 0.85, video: { dy: 12 } },
      },
      splits: [4],
    });
    const { cues } = applyOverrides(splitCues([take("take-0", 0, 10)], atSplitPoints(doc.splits)), doc);
    const right = cues[1]!;
    expect(right.captionY).toBe(0.85); // own
    expect(right.captionScale).toBe(0.5); // inherited
    // Record-shaped keys merge FIELD-wise: nudging dy must not drop the
    // inherited zoom.
    expect(right.video).toEqual({ scale: 0.8, dy: 12 });
  });

  it("timing and hidden are NOT inherited — they describe the whole scene", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "take-0": { timing: { startSec: 0, endSec: 10 }, hidden: true } },
      splits: [4],
    });
    const { cues } = applyOverrides(splitCues([take("take-0", 0, 10)], atSplitPoints(doc.splits)), doc);
    const right = cues[1]!;
    expect(right.startSec).toBe(4);
    expect(right.pinned).toBeFalsy();
    expect(dropHiddenCues([right], doc).hidden).toEqual([]);
  });

  it("splitting a PINNED scene: the second pass must not restore the full window", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { timing: { startSec: 0, endSec: 5 } } },
      splits: [2],
    });
    // First pass pins, split cuts, second pass re-applies — and used to put
    // the original endSec back on the first half, overlapping the second.
    const { cues: pinned } = applyOverrides([cue("scene-0")], doc);
    const halves = splitCues(pinned, atSplitPoints(doc.splits));
    const { cues } = applyOverrides(halves, doc);
    expect(cues[0]!.endSec).toBe(2);
    expect(cues[1]!.startSec).toBe(2);
    expect(cues[0]!.pinned).toBe(true);
  });
});

describe("the produce.ts / editor pipeline order (PLAN 2026-08-04 Task 1, bug 3)", () => {
  // Mirrors `produce.ts`'s exact call sequence (App.tsx's live-preview memo
  // duplicates the same order): applyOverrides → splitThenDropHidden →
  // reclampPinnedTiming → fillPlainCues → splitCues → applyOverrides →
  // dropHiddenCues. A unit test on `splitCues`/`dropHiddenCues` alone can't
  // see this bug — it only shows up in the ORDER two correct-in-isolation
  // passes run in.
  function pipeline(routedCues: SceneCue[], doc: OverrideDoc): SceneCue[] {
    const { cues: editedCues } = applyOverrides(routedCues, doc);
    const { cues: visibleCues } = splitThenDropHidden(editedCues, doc);
    const { cues: reclamped } = reclampPinnedTiming(visibleCues);
    const filled = fillPlainCues(reclamped, { outputDurationSec: 40 });
    const split = splitCues(filled, atSplitPoints(doc.splits));
    const { cues: mergedCues } = applyOverrides(split, doc);
    return dropHiddenCues(mergedCues, doc).cues;
  }

  // Scene before the split scene, so the split scene's window doesn't happen
  // to start the timeline — matching the field case (scene-6 among others).
  const before = (): SceneCue => ({ ...cue("scene-5"), startSec: 0, endSec: 30 });
  const splitScene = (): SceneCue => ({ ...cue("scene-6"), startSec: 30, endSec: 40 });

  it("deleting the split ROOT (the field case: scene-6 + scene-6@36400) leaves the split-off half's graphic intact", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-6": { hidden: true } },
      splits: [36.4],
    });
    const cues = pipeline([before(), splitScene()], doc);
    // The root id is gone — it was deleted.
    expect(cues.find((c) => c.id === "scene-6")).toBeUndefined();
    // The split-off half must SURVIVE as its own graphic cue, not dissolve
    // into the plain fill alongside the root (today: both halves die).
    const right = cues.find((c) => c.id === "scene-6@36400");
    expect(right).toBeDefined();
    expect(right!.kind).not.toBe("plain");
    expect(right!.component).toBe("StatCard");
    expect(right!.startSec).toBe(36.4);
    expect(right!.endSec).toBe(40);
  });

  it("deleting the split-off RIGHT half keeps the left half intact", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-6@36400": { hidden: true } },
      splits: [36.4],
    });
    const cues = pipeline([before(), splitScene()], doc);
    expect(cues.find((c) => c.id === "scene-6@36400")).toBeUndefined();
    const left = cues.find((c) => c.id === "scene-6");
    expect(left).toBeDefined();
    expect(left!.kind).not.toBe("plain");
    expect(left!.component).toBe("StatCard");
    expect(left!.startSec).toBe(30);
    expect(left!.endSec).toBe(36.4);
  });

  it("deleting an UNSPLIT scene still turns its whole window into a plain take, as today", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-6": { hidden: true } } });
    const cues = pipeline([before(), splitScene()], doc);
    expect(cues.find((c) => c.id === "scene-6")).toBeUndefined();
    expect(cues.find((c) => c.id === "scene-6@36400")).toBeUndefined();
    const plain = cues.find((c) => c.startSec === 30 && c.endSec === 40);
    expect(plain).toBeDefined();
    expect(plain!.kind).toBe("plain");
  });

  it("a PINNED scene that is also split leaves no gap between the halves (review finding: splitThenDropHidden's split used to run before reclampPinnedTiming saw the whole cue)", () => {
    // Reviewer's own trace: a scene pinned to [30,40], split at 36.4. Both
    // halves inherit `pinned: true` from `splitCues`, and the ORIGINAL
    // pipeline order (reclamp on the single unsplit cue, split afterward)
    // produced touching halves [30.05, 36.4] / [36.4, 40]. Running
    // `splitCues` before `reclampPinnedTiming` (this task's Step-2 fix)
    // instead saw two separate pinned entries and carved a spurious
    // PINNED_GAP_SEC (0.05s) sliver between them, which `fillPlainCues`
    // would then fill with an unintended plain take — no test in the suite
    // exercised pin+split together, which is how this slipped through.
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-6": { timing: { startSec: 30, endSec: 40 } } },
      splits: [36.4],
    });
    const cues = pipeline([before(), { ...cue("scene-6"), startSec: 30, endSec: 40 }], doc);
    const left = cues.find((c) => c.id === "scene-6");
    const right = cues.find((c) => c.id === "scene-6@36400");
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    expect(left!.pinned).toBe(true);
    expect(right!.pinned).toBe(true);
    // The seam: no gap, and so nothing for fillPlainCues to splice a plain
    // take into between the two halves.
    expect(left!.endSec).toBe(right!.startSec);
    expect(cues.some((c) => c.kind === "plain" && c.startSec >= 30 && c.endSec <= 40)).toBe(
      false,
    );
  });
});

describe("captionEditWas (R15 §59 — re-edit keeps the base guard)", () => {
  it("first edit stores what the caller saw; a re-edit keeps the ORIGINAL was", () => {
    expect(captionEditWas({}, "w4000", "helo")).toBe("helo");
    // The second editor session sees the LIVE (already-edited) text — storing
    // it as `was` would trip applyCaptionEdits' stale-guard against the base.
    expect(captionEditWas({ w4000: { text: "hello", was: "helo" } }, "w4000", "hello")).toBe(
      "helo",
    );
  });

  it("a re-edit round-trips through applyCaptionEdits instead of being dropped", () => {
    const base = [
      // No map in this fixture either: `srcStart` is an inert stand-in, not a
      // claim that source and output time coincide (§137).
      { start: 0, end: 1, words: [{ text: "helo", start: 0, end: 1, srcStart: 0 }] },
    ];
    const first = { w0: { text: "hello", was: captionEditWas({}, "w0", "helo") } };
    const second = {
      w0: { text: "hullo", was: captionEditWas(first, "w0", "hello") },
    };
    const { lines, dropped } = applyCaptionEdits(base, second);
    expect(dropped).toEqual([]);
    expect(lines[0]!.words[0]!.text).toBe("hullo");
  });
});

