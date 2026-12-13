import { describe, expect, it } from "vite-plus/test";
import {
  OverrideDocSchema,
  SCENE_REGISTRY,
  applyOverrides,
  emptyOverrideDoc,
  mapFromKeptSpans,
  splitThenDropHidden,
  type Layout,
  type OverrideDoc,
  type SceneCue,
} from "@ossclip/core/browser";
import {
  ADD_CUT_REFUSAL,
  addBaseIds,
  addGraphicCheck,
  addOverlapRefusal,
  addPreviewCue,
  addSpan,
  addedSkippedHeading,
  addedSkippedRows,
  landscapeLayoutForAdded,
  previewBaseCues,
  previewDropCovered,
  type AddGraphicWord,
} from "../src/addedGraphics";

/** 20 words, 0.5 s apart, 0.4 s long (source-timed). */
const words = Array.from({ length: 20 }, (_, i) => ({
  text: `w${i}`,
  start: i * 0.5,
  end: i * 0.5 + 0.4,
}));
const identity = mapFromKeptSpans([{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }]);

const cue = (
  id: string,
  startSec: number,
  endSec: number,
  extra: Partial<SceneCue> = {},
): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "L", value: "V" },
  startSec,
  endSec,
  ...extra,
});

const baked = cue("added-1", 1, 2.5, { component: "TitleCard", props: { title: "BAKED" } });
const add = { component: "TitleCard", props: { title: "HELLO" }, srcStart: 1, srcEnd: 2.4 };

describe("previewBaseCues", () => {
  it("drops a baked added cue whose entry is no longer in doc.addedScenes", () => {
    const { cues } = previewBaseCues({
      baseCues: [baked, cue("scene-0", 6, 8)],
      added: [],
      issueIds: new Set(),
      words,
      map: identity,
      landscape: false,
    });
    expect(cues.map((c) => c.id)).toEqual(["scene-0"]);
  });

  it("replaces a removed baked add with a new add's fresh cue and props", () => {
    const { cues } = previewBaseCues({
      baseCues: [baked, cue("scene-0", 6, 8)],
      added: [{ id: "added-2", ...add }],
      issueIds: new Set(),
      words,
      map: identity,
      landscape: false,
    });
    expect(cues.map((c) => c.id)).toEqual(["added-2", "scene-0"]);
    expect(cues[0]?.props).toEqual({ title: "HELLO" });
  });

  it("with no clock, drops removed baked adds without adding new ones", () => {
    const { cues, skipped } = previewBaseCues({
      baseCues: [baked, cue("scene-0", 6, 8)],
      added: [{ id: "added-2", ...add }],
      issueIds: new Set(),
      words,
      map: null,
      landscape: false,
    });
    expect(cues.map((c) => c.id)).toEqual(["scene-0"]);
    expect(skipped).toEqual([]);
  });

  it("with no word list, behaves as with no clock", () => {
    const { cues } = previewBaseCues({
      baseCues: [baked],
      added: [
        { id: "added-1", ...add },
        { id: "added-2", ...add, srcStart: 6, srcEnd: 7 },
      ],
      issueIds: new Set(),
      words: null,
      map: identity,
      landscape: false,
    });
    expect(cues.map((c) => c.id)).toEqual(["added-1"]);
  });

  it("remaps fresh adds in 16:9 landscape while leaving base cues untouched", () => {
    const byLayout: [keyof typeof SCENE_REGISTRY, Layout, Layout][] = [
      ["TitleCard", "pip-bubble", "split-left"],
      ["StatCard", "video-top", "split-left"],
      ["FlowDiagram", "graphic-only", "blurred-behind"],
      ["BulletList", "blurred-behind", "blurred-behind"],
    ];
    for (const [component, portraitLayout, expectedWide] of byLayout) {
      const meta = SCENE_REGISTRY[component];
      expect(meta.defaultLayout).toBe(portraitLayout);
      expect(landscapeLayoutForAdded(portraitLayout)).toBe(expectedWide);
      const { cues } = previewBaseCues({
        baseCues: [],
        added: [{ id: "added-1", component, props: meta.defaultProps, srcStart: 1, srcEnd: 2.4 }],
        issueIds: new Set(),
        words,
        map: identity,
        landscape: true,
      });
      expect(cues.map((c) => c.layout)).toEqual([expectedWide]);
    }

    const base = [
      cue("scene-0", 6, 8, { layout: "video-top" }),
      { ...baked, layout: "pip-bubble" as Layout },
    ];
    const added = [
      { id: "added-1", ...add },
      { id: "added-2", ...add, srcStart: 4, srcEnd: 4.4 },
    ];
    const wide = previewBaseCues({
      baseCues: base,
      added,
      issueIds: new Set(),
      words,
      map: identity,
      landscape: true,
    });
    expect(wide.cues.map((c) => [c.id, c.layout])).toEqual([
      ["added-1", "pip-bubble"],
      ["added-2", "split-left"],
      ["scene-0", "video-top"],
    ]);
  });
});

describe("addedSkippedRows & addedSkippedHeading", () => {
  const doc = [
    { id: "added-1", ...add },
    { id: "added-2", ...add, component: "OldCard" },
    { id: "added-3", ...add, component: "StatCard" },
  ];

  it("joins produce issues with preview skips, once per id, in doc order (produce wins ties)", () => {
    const rows = addedSkippedRows(
      doc,
      [
        { id: "added-2", reason: "graphic type OldCard no longer exists" },
        { id: "added-3", reason: "all words cut" },
      ],
      [
        { id: "added-3", reason: "a second opinion" },
        { id: "added-1", reason: "its words are no longer in the transcript" },
      ],
    );
    expect(rows).toEqual([
      {
        id: "added-1",
        component: "TitleCard",
        reason: "its words are no longer in the transcript",
      },
      { id: "added-2", component: "OldCard", reason: "graphic type OldCard no longer exists" },
      { id: "added-3", component: "StatCard", reason: "all words cut" },
    ]);
  });

  it("drops a reported row once liveIds includes that graphic (or a split half)", () => {
    const issues = [
      {
        id: "added-1",
        reason: "overlaps the graphic \u2018StatCard\u2019 at 0:01: move or remove it",
      },
      { id: "added-2", reason: "graphic type OldCard no longer exists" },
    ];
    expect(addedSkippedRows(doc, issues, [], ["scene-0", "added-1@s1"]).map((r) => r.id)).toEqual([
      "added-2",
    ]);
    expect(addedSkippedRows(doc, issues, [], ["scene-0"]).map((r) => r.id)).toEqual([
      "added-1",
      "added-2",
    ]);
  });

  it("lists only ids still in the doc", () => {
    expect(addedSkippedRows(doc.slice(0, 1), [{ id: "added-2", reason: "x" }], [])).toEqual([]);
  });

  it("formats singular and plural headings", () => {
    expect(addedSkippedHeading(1)).toBe("1 added graphic is not shown");
    expect(addedSkippedHeading(2)).toBe("2 added graphics are not shown");
  });
});

const sw = (srcStart: number, len = 0.4, text = "w"): AddGraphicWord => ({
  srcStart,
  start: srcStart,
  end: srcStart + len,
  text,
});
const same = (sec: number): number => sec;

describe("addSpan & addGraphicCheck", () => {
  it("computes source span from first word start to last word end", () => {
    const span = addSpan([sw(2), { srcStart: 2.5, start: 7.5, end: 7.9, text: "b" }]);
    expect(span.srcStart).toBe(2);
    expect(span.srcEnd).toBeCloseTo(2.9, 9);
  });

  it("refuses when the floored window overlaps an existing graphic", () => {
    const check = addGraphicCheck({
      words: [sw(2)],
      cues: [cue("scene-1", 3.52, 5)],
      clock: identity,
      toPlayerSec: same,
      deferred: false,
    });
    expect(check.refusal).toBe(
      "These words overlap the graphic \u2018StatCard\u2019 at 0:03. Trim that block or pick other words.",
    );
  });

  it("allows an add one gap past the floored window and ignores plain takes", () => {
    const check = addGraphicCheck({
      words: [sw(2)],
      cues: [cue("scene-1", 3.6, 5), cue("take-1", 0, 10, { kind: "plain" })],
      clock: identity,
      toPlayerSec: same,
      deferred: false,
    });
    expect(check.refusal).toBeNull();
    expect(check.span).toEqual({ srcStart: 2, srcEnd: 2.4 });
    expect(check.notes).toEqual([]);
    expect(check.at).toEqual({ startSec: 2, endSec: 3.5 });
  });

  it("refuses when every selected word is cut, but allows when at least one plays", () => {
    const keptTo3 = mapFromKeptSpans([{ srcIn: 0, srcOut: 3, outIn: 0, outOut: 3 }]);
    const cut = addGraphicCheck({
      words: [sw(4), sw(5)],
      cues: [],
      clock: keptTo3,
      toPlayerSec: same,
      deferred: false,
    });
    expect(cut.refusal).toBe(ADD_CUT_REFUSAL);
    const partly = addGraphicCheck({
      words: [sw(2), sw(5)],
      cues: [],
      clock: keptTo3,
      toPlayerSec: same,
      deferred: false,
    });
    expect(partly.refusal).toBeNull();
  });

  it("checks on-screen times via toPlayerSec when clock is null", () => {
    const shifted = (sec: number): number => sec + 1;
    const hit = addGraphicCheck({
      words: [sw(2)],
      cues: [cue("scene-1", 3.42, 5)],
      clock: null,
      toPlayerSec: shifted,
      deferred: true,
    });
    expect(hit.refusal).toMatch(/^These words overlap the graphic/);
    const clear = addGraphicCheck({
      words: [sw(2)],
      cues: [cue("scene-1", 3.5, 5)],
      clock: null,
      toPlayerSec: shifted,
      deferred: true,
    });
    expect(clear.refusal).toBeNull();
    expect(clear.notes).toEqual(["This graphic will show after the next Render."]);
  });

  it("notes spans exceeding 15 s but not spans at or below 15 s", () => {
    const long = addGraphicCheck({
      words: [sw(0), sw(15.5)],
      cues: [],
      clock: null,
      toPlayerSec: same,
      deferred: false,
    });
    expect(long.notes).toEqual(["Shown for the first 15 s of these words."]);
    const atCap = addGraphicCheck({
      words: [sw(0), sw(14.6)],
      cues: [],
      clock: null,
      toPlayerSec: same,
      deferred: false,
    });
    expect(atCap.notes).toEqual([]);
  });

  it("formats overlap refusal timestamps as m:ss rounded down", () => {
    expect(addOverlapRefusal(cue("scene-9", 72.9, 80, { component: "BulletList" }))).toBe(
      "These words overlap the graphic \u2018BulletList\u2019 at 1:12. Trim that block or pick other words.",
    );
  });
});

describe("previewDropCovered & addBaseIds & addPreviewCue", () => {
  const visible = (baseCues: SceneCue[], doc: OverrideDoc) => {
    const preview = previewBaseCues({
      baseCues,
      added: doc.addedScenes ?? [],
      issueIds: new Set(),
      words,
      map: identity,
      landscape: false,
    });
    const { cues } = splitThenDropHidden(applyOverrides(preview.cues, doc).cues, doc);
    return { preview, cues };
  };

  it("drops an added graphic covered by a visible plan graphic and keeps it when hidden", () => {
    const plan = cue("scene-2", 1, 3);
    const doc: OverrideDoc = { ...emptyOverrideDoc(), addedScenes: [{ id: "added-1", ...add }] };
    const { preview, cues } = visible([plan], doc);
    const covered = previewDropCovered(cues);
    expect(covered.cues.map((c) => c.id)).toEqual(["scene-2"]);
    expect(
      addedSkippedRows(doc.addedScenes!, [], [...preview.skipped, ...covered.skipped]),
    ).toEqual([
      {
        id: "added-1",
        component: "TitleCard",
        reason: "overlaps the graphic \u2018StatCard\u2019 at 0:01: move or remove it",
      },
    ]);

    const hidden = OverrideDocSchema.parse({ ...doc, scenes: { "scene-2": { hidden: true } } });
    const afterHide = previewDropCovered(visible([plan], hidden).cues);
    expect(afterHide.cues.map((c) => c.id)).toEqual(["added-1"]);
    expect(afterHide.skipped).toEqual([]);
  });

  it("deduplicates covered split halves under their entry root id", () => {
    const halves = [
      cue("added-1@s1", 1, 2, { component: "TitleCard" }),
      cue("added-1@s2", 2, 3, { component: "TitleCard" }),
      cue("scene-2", 1.5, 2.5),
    ];
    const covered = previewDropCovered(halves);
    expect(covered.cues.map((c) => c.id)).toEqual(["scene-2"]);
    expect(covered.skipped.map((r) => r.id)).toEqual(["added-1"]);
  });

  it("collects base cue ids and reported issue ids in addBaseIds", () => {
    expect(
      addBaseIds({
        baseSceneCues: [cue("scene-0", 6, 8), baked],
        addedSceneIssues: [{ id: "added-2", reason: "missing" }],
      }),
    ).toEqual(["scene-0", "added-1", "added-2"]);
    expect(addBaseIds({ sceneCues: [cue("scene-0", 0, 1)] })).toEqual(["scene-0"]);
    expect(addBaseIds(null)).toEqual([]);
  });

  it("builds addPreviewCue matching previewBaseCues and returns null on invalid/missing inputs", () => {
    const sampleWords = [
      { text: "agents", start: 2, end: 2.4 },
      { text: "in", start: 2.5, end: 2.7 },
      { text: "loops", start: 2.8, end: 3.2 },
    ];
    const args = {
      component: "TitleCard",
      props: { title: "Agents" },
      span: { srcStart: 2, srcEnd: 3.2 },
      words: sampleWords,
      map: identity,
      landscape: false,
    };
    const preview = addPreviewCue(args);
    expect(preview).not.toBeNull();
    expect(preview?.startSec).toBe(2);
    expect(addPreviewCue({ ...args, landscape: true })?.layout).toBe("split-left");
    expect(addPreviewCue({ ...args, props: { title: "" } })).toBeNull();
    expect(addPreviewCue({ ...args, map: null })).toBeNull();
    expect(addPreviewCue({ ...args, words: null })).toBeNull();
  });
});
