import { describe, expect, it } from "vite-plus/test";
import {
  OverrideDocSchema,
  applyCaptionEdits,
  applyOverrides,
  atSplitPoints,
  captionEditWas,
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
  it("clamps a pinned cue that now overlaps a re-planned neighbour", () => {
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
    expect(out[0]).toEqual(cues[0]);
    expect(out[2]).toEqual(cues[2]);
  });

  it("does not carve a PINNED_GAP_SEC gap between two split halves of the same pinned scene (PLAN 2026-08-04 Task 1 follow-up)", () => {
    const cues: SceneCue[] = [
      { ...cue("scene-5"), startSec: 0, endSec: 30 },
      { ...cue("scene-6"), startSec: 30, endSec: 36.4, pinned: true },
      { ...cue("scene-6@36400"), startSec: 36.4, endSec: 40, pinned: true },
    ];
    const { cues: out, adjusted } = reclampPinnedTiming(cues);
    expect(out[1]!.startSec).toBe(30.05);
    expect(out[1]!.endSec).toBe(36.4);
    expect(out[2]!.startSec).toBe(36.4);
    expect(out[2]!.endSec).toBe(40);
    expect(adjusted).toEqual(["scene-6"]);
  });
});

describe("applyCaptionEdits (caption retype, scope (a))", () => {
  const lines = [
    {
      start: 0,
      end: 1,
      words: [
        { text: "double", start: 0, end: 0.5, srcStart: 0 },
        { text: "scape", start: 0.5, end: 1, srcStart: 0.5 },
      ],
    },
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

  it("drops a stale edit with a report instead of hitting the wrong word", () => {
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w500: { text: "escape", was: "something-else" },
    });
    expect(out[0]!.words[1]!.text).toBe("scape");
    expect(dropped).toEqual([{ key: "w500", expected: "something-else", found: "scape" }]);
  });
});

describe("dropHiddenCues (PLAN 2026-07-30 Task C)", () => {
  it("drops exactly the hidden cue and reports it — applyOverrides stays 1:1", () => {
    const doc = OverrideDocSchema.parse({ scenes: { "scene-1": { hidden: true } } });
    const input = [cue("scene-0"), { ...cue("scene-1"), startSec: 6, endSec: 10 }];
    expect(applyOverrides(input, doc).cues).toHaveLength(2);
    const { cues, hidden } = dropHiddenCues(input, doc);
    expect(cues.map((c) => c.id)).toEqual(["scene-0"]);
    expect(hidden).toEqual(["scene-1"]);
  });
});

describe("graphicRect override (PLAN 2026-07-31 Task 2)", () => {
  it("WINS over a rect routing baked into the base cue", () => {
    const routed = { ...cue("scene-0"), graphicRect: { x: 0.05, y: 0.6, w: 0.7, h: 0.2 } };
    const hand = { x: 0.1, y: 0.15, w: 0.6, h: 0.4 };
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { graphicRect: hand } } });
    const { cues } = applyOverrides([routed], doc);
    expect(cues[0]!.graphicRect).toEqual(hand);
  });

  it("a LAYOUT override drops a baked routed rect — it was computed for the old layout (R13)", () => {
    const routed = { ...cue("scene-0"), graphicRect: { x: 0.05, y: 0.6, w: 0.7, h: 0.2 } };
    const doc = OverrideDocSchema.parse({ scenes: { "scene-0": { layout: "blurred-behind" } } });
    const { cues } = applyOverrides([routed], doc);
    expect(cues[0]!.layout).toBe("blurred-behind");
    expect(cues[0]!.graphicRect).toBeUndefined();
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
    expect(out[1]!.component).toBe("StatCard");
  });

  it("a second split of the same cue keeps the first half's ids stable", () => {
    const twice = splitCues(
      [take("take-0", 0, 10)],
      [
        { at: 6, id: "6000" },
        { at: 3, id: "3000" },
      ],
    );
    expect(twice.map((c) => [c.id, c.startSec, c.endSec])).toEqual([
      ["take-0", 0, 3],
      ["take-0@3000", 3, 6],
      ["take-0@6000", 6, 10],
    ]);
  });

  it("refuses a cut that would mint an unusably thin half", () => {
    expect(splitCues([cue("scene-0")], [{ at: 0.1, id: "100" }])).toHaveLength(1);
    expect(splitCues([cue("scene-0")], [{ at: 5 - 0.1, id: "4900" }])).toHaveLength(1);
    expect(splitCues([cue("scene-0")], [{ at: 99, id: "99000" }])).toHaveLength(1);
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
    const { cues } = applyOverrides(
      splitCues([take("take-0", 0, 10)], atSplitPoints(doc.splits)),
      doc,
    );
    const right = cues[1]!;
    expect(right.captionY).toBe(0.85);
    expect(right.captionScale).toBe(0.5);
    expect(right.video).toEqual({ scale: 0.8, dy: 12 });
  });

  it("timing and hidden are NOT inherited — they describe the whole scene", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "take-0": { timing: { startSec: 0, endSec: 10 }, hidden: true } },
      splits: [4],
    });
    const { cues } = applyOverrides(
      splitCues([take("take-0", 0, 10)], atSplitPoints(doc.splits)),
      doc,
    );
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
    const { cues: pinned } = applyOverrides([cue("scene-0")], doc);
    const halves = splitCues(pinned, atSplitPoints(doc.splits));
    const { cues } = applyOverrides(halves, doc);
    expect(cues[0]!.endSec).toBe(2);
    expect(cues[1]!.startSec).toBe(2);
    expect(cues[0]!.pinned).toBe(true);
  });
});

describe("the produce.ts / editor pipeline order (PLAN 2026-08-04 Task 1, bug 3)", () => {
  function pipeline(routedCues: SceneCue[], doc: OverrideDoc): SceneCue[] {
    const { cues: editedCues } = applyOverrides(routedCues, doc);
    const { cues: visibleCues } = splitThenDropHidden(editedCues, doc);
    const { cues: reclamped } = reclampPinnedTiming(visibleCues);
    const filled = fillPlainCues(reclamped, { outputDurationSec: 40 });
    const split = splitCues(filled, atSplitPoints(doc.splits));
    const { cues: mergedCues } = applyOverrides(split, doc);
    return dropHiddenCues(mergedCues, doc).cues;
  }

  const before = (): SceneCue => ({ ...cue("scene-5"), startSec: 0, endSec: 30 });
  const splitScene = (): SceneCue => ({ ...cue("scene-6"), startSec: 30, endSec: 40 });

  it("deleting the split ROOT (the field case: scene-6 + scene-6@36400) leaves the split-off half's graphic intact", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-6": { hidden: true } },
      splits: [36.4],
    });
    const cues = pipeline([before(), splitScene()], doc);
    expect(cues.find((c) => c.id === "scene-6")).toBeUndefined();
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

  it("a PINNED scene that is also split leaves no gap between the halves (review finding: splitThenDropHidden's split used to run before reclampPinnedTiming saw the whole cue)", () => {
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
    expect(left!.endSec).toBe(right!.startSec);
    expect(cues.some((c) => c.kind === "plain" && c.startSec >= 30 && c.endSec <= 40)).toBe(false);
  });
});

describe("captionEditWas (R15 §59 — re-edit keeps the base guard)", () => {
  it("a re-edit round-trips through applyCaptionEdits instead of being dropped", () => {
    const base = [{ start: 0, end: 1, words: [{ text: "helo", start: 0, end: 1, srcStart: 0 }] }];
    const first = { w0: { text: "hello", was: captionEditWas({}, "w0", "helo") } };
    const second = {
      w0: { text: "hullo", was: captionEditWas(first, "w0", "hello") },
    };
    const { lines, dropped } = applyCaptionEdits(base, second);
    expect(dropped).toEqual([]);
    expect(lines[0]!.words[0]!.text).toBe("hullo");
  });
});
