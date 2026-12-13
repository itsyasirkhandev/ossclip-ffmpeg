import { describe, expect, it } from "vite-plus/test";
import fc from "fast-check";
import { cutOutputRange, freshCutScenario, legacyTiming } from "./recut-test-helpers";
import { TimeMap } from "../src/timemap";
import {
  applyUserCuts,
  pruneHidesInsideCuts,
  remapOverridesThroughRecut,
  resolveCutSourceRanges,
  subtractRangesFromCutlist,
} from "../src/recut";
import { OverrideDocSchema } from "../src/overrides";
import type { Segment } from "../src/schema";

describe("subtractRangesFromCutlist", () => {
  it("matches cutOutputRange's spans for a single fresh cut, given the OUTPUT range pre-converted to source", () => {
    fc.assert(
      fc.property(freshCutScenario, ({ duration, cutStart, cutEnd }) => {
        const map = new TimeMap([{ srcIn: 0, srcOut: duration, kind: "keep" }]);
        const viaFixture = cutOutputRange(map, cutStart, cutEnd);
        // The map here is the identity (single untouched span), so output
        // and source coincide — this is the one case a hand-derived source
        // range needs no separate conversion step to set up.
        const viaImpl = new TimeMap(
          subtractRangesFromCutlist(
            [{ srcIn: 0, srcOut: duration, kind: "keep" }],
            [{ start: cutStart, end: cutEnd }],
          ),
        );
        expect(viaImpl.outputDuration).toBeCloseTo(viaFixture.outputDuration, 6);
        expect(viaImpl.spans).toEqual(viaFixture.spans);
      }),
    );
  });

  it('tags the newly-removed span with reason "user" so formatCutReport lists it', () => {
    const out = subtractRangesFromCutlist(
      [{ srcIn: 0, srcOut: 60, kind: "keep" }],
      [{ start: 20, end: 24 }],
    );
    const removed = out.filter((s) => s.kind === "remove");
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ srcIn: 20, srcOut: 24, reason: "user" });
  });

  it("subtracts two non-overlapping ranges independently", () => {
    const out = subtractRangesFromCutlist(
      [{ srcIn: 0, srcOut: 100, kind: "keep" }],
      [
        { start: 10, end: 15 },
        { start: 50, end: 52 },
      ],
    );
    const newMap = new TimeMap(out);
    expect(newMap.outputDuration).toBeCloseTo(100 - 5 - 2, 6);
    expect(out.filter((s) => s.kind === "remove" && s.reason === "user")).toHaveLength(2);
  });

  it("carves around an existing automatic `remove` segment untouched", () => {
    // An automatic cut already removed [20, 25); a range spanning [15, 30)
    // reaches across that existing gap.
    const cutlist: Segment[] = [
      { srcIn: 0, srcOut: 20, kind: "keep" },
      { srcIn: 20, srcOut: 25, kind: "remove", reason: "silence" },
      { srcIn: 25, srcOut: 60, kind: "keep" },
    ];
    const out = subtractRangesFromCutlist(cutlist, [{ start: 15, end: 30 }]);
    // The automatic removal survives untouched, exactly once.
    expect(out.filter((s) => s.reason === "silence")).toHaveLength(1);
    expect(out.find((s) => s.reason === "silence")).toMatchObject({ srcIn: 20, srcOut: 25 });
    // The user range carved both sides of it: [15,20) and [25,30).
    const userCuts = out.filter((s) => s.reason === "user");
    expect(userCuts).toHaveLength(2);
    expect(userCuts).toContainEqual(expect.objectContaining({ srcIn: 15, srcOut: 20 }));
    expect(userCuts).toContainEqual(expect.objectContaining({ srcIn: 25, srcOut: 30 }));
  });

  it("no-ops on a degenerate range (end <= start)", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const out = subtractRangesFromCutlist(cutlist, [{ start: 30, end: 30 }]);
    expect(out).toEqual(cutlist);
  });

  it("returns segments TimeMap accepts (sorted, non-overlapping) for many ranges", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 20, max: 200, noNaN: true }),
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 0, maxLength: 8 }),
        (duration, fracs) => {
          const ranges = fracs.map((f) => {
            const start = f * duration * 0.9;
            return { start, end: start + duration * 0.05 };
          });
          // Must not throw — TimeMap's constructor is the sortedness/overlap check.
          expect(
            () =>
              new TimeMap(
                subtractRangesFromCutlist([{ srcIn: 0, srcOut: duration, kind: "keep" }], ranges),
              ),
          ).not.toThrow();
        },
      ),
    );
  });
});

describe("resolveCutSourceRanges", () => {
  // The review's core drift scenario, verified on the real dogfood workdir:
  // an UNRELATED change (there, fuzzier blooper matching) grew the automatic
  // cutlist between when render-props.json was last written and this run.
  // `priorMap` (the identity here — nothing had drifted YET when the user
  // drew the cut) is what the cut's `startSec`/`endSec` are actually
  // expressed against; `map` (drifted: a 5.8s retake removal at the very
  // start) is NOT. Using `map` to interpret the cut would land it 5.8s away
  // from where the user pointed — exactly the bug finding 1 reported.
  it("converts a fresh cut through priorMap, not this run's drifted map", () => {
    const priorMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const driftedCutlist: Segment[] = [
      { srcIn: 0, srcOut: 5.8, kind: "remove", reason: "retake" },
      { srcIn: 5.8, srcOut: 60, kind: "keep" },
    ];
    const map = new TimeMap(driftedCutlist);
    const cut = { startSec: 31, endSec: 33.5 };

    const { ranges, cuts, reports } = resolveCutSourceRanges([cut], priorMap, map);

    // Via priorMap (correct): output 31/33.5 map straight through, the
    // identity. Via map (the bug): output 31 -> source 5.8+31=36.8.
    expect(ranges).toEqual([{ start: 31, end: 33.5 }]);
    expect(cuts[0]!.src).toEqual({ startSec: 31, endSec: 33.5 });
    // startSec/endSec — the historical record of what the user drew — are
    // untouched.
    expect(cuts[0]!.startSec).toBe(31);
    expect(cuts[0]!.endSec).toBe(33.5);
    expect(reports).toEqual([]);
  });

  it("uses `src` directly when present, ignoring startSec/endSec and priorMap entirely", () => {
    const priorMap = new TimeMap([{ srcIn: 0, srcOut: 200, kind: "keep" }]);
    const map = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    // startSec/endSec are deliberately nonsense — proving they're unused
    // once `src` is present (they're display/history only, per the schema).
    const cut = { startSec: 999, endSec: 999.1, src: { startSec: 10, endSec: 14 } };

    const { ranges, cuts, reports } = resolveCutSourceRanges([cut], priorMap, map);

    expect(ranges).toEqual([{ start: 10, end: 14 }]);
    expect(cuts[0]).toBe(cut); // untouched — no new object, nothing to write back
    expect(reports).toEqual([]);
  });

  it("falls back to `map` WITH a report when priorMap is unavailable and the cut has no src", () => {
    // A non-identity map so the fallback is provably `map`, not some
    // coincidental match.
    const map = new TimeMap([{ srcIn: 10, srcOut: 70, kind: "keep" }]);
    const cut = { startSec: 20, endSec: 24 };

    const { ranges, cuts, reports } = resolveCutSourceRanges([cut], null, map);

    expect(ranges).toEqual([{ start: 30, end: 34 }]); // map.toSource(20/24) = 10+20 / 10+24
    expect(cuts[0]!.src).toEqual({ startSec: 30, endSec: 34 });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain("no render-props");
  });

  it("resolves multiple cuts independently and excludes only the degenerate one from ranges", () => {
    const priorMap = new TimeMap([{ srcIn: 0, srcOut: 100, kind: "keep" }]);
    const map = priorMap;
    const cuts = [
      { startSec: 10, endSec: 12 },
      { startSec: 50, endSec: 50 }, // degenerate — nothing to remove
      { startSec: 70, endSec: 75 },
    ];

    const { ranges, cuts: resolved } = resolveCutSourceRanges(cuts, priorMap, map);

    expect(ranges).toEqual([
      { start: 10, end: 12 },
      { start: 70, end: 75 },
    ]);
    // All three still come back with a resolved `src`, degenerate included —
    // nothing about resolution itself is lossy, only the subtraction step.
    expect(resolved).toHaveLength(3);
    expect(resolved[1]!.src).toEqual({ startSec: 50, endSec: 50 });
  });
});

describe("applyUserCuts", () => {
  it("is a true no-op when there are no cuts and priorMap already matches map", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    const doc = OverrideDocSchema.parse({ splits: [10] });

    const result = applyUserCuts(doc, cutlist, map, map);

    expect(result.changed).toBe(false);
    expect(result.reports).toEqual([]);
    expect(result.removedSec).toBe(0);
    expect(result.doc).toEqual(doc);
  });

  it("is also a no-op with priorMap: null and no cuts (first-ever produce)", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    const doc = OverrideDocSchema.parse({ splits: [10] });

    const result = applyUserCuts(doc, cutlist, map, null);

    expect(result.changed).toBe(false);
    expect(result.reports).toEqual([]);
  });

  // A fresh cut resolving its `src` for the first time is itself a real,
  // persistable change — even with nothing else in the doc to re-anchor —
  // because WITHOUT writing `src` back, the next run has no stable way to
  // reinterpret `startSec`/`endSec` (review fix wave finding 1's Bug A,
  // generalized: an output-seconds pair means nothing once its own render-
  // props frame is gone).
  it("marks `changed` on a first-time cut resolution even with nothing else to re-anchor", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    const doc = OverrideDocSchema.parse({ cuts: [{ startSec: 20, endSec: 24 }] });

    // priorMap === map: nothing had drifted before this, the ordinary
    // "user just drew this cut against the current render-props" case.
    const result = applyUserCuts(doc, cutlist, map, map);

    expect(result.removedSec).toBeCloseTo(4, 6);
    expect(result.map.outputDuration).toBeCloseTo(56, 6);
    expect(result.changed).toBe(true);
    expect(result.doc.cuts[0]!.src).toEqual({ startSec: 20, endSec: 24 });
    expect(result.doc.cuts[0]!.startSec).toBe(20); // untouched
    expect(result.reports).toEqual([]);
  });

  it("re-anchors a split after the cut and reports nothing (a clean shift)", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    const doc = OverrideDocSchema.parse({
      cuts: [{ startSec: 20, endSec: 24 }],
      splits: [40],
    });

    const result = applyUserCuts(doc, cutlist, map, map);

    expect(result.changed).toBe(true);
    expect(result.reports).toEqual([]);
    expect(result.doc.splits[0]!.at).toBeCloseTo(36, 6); // 40 - 4
  });

  it("re-anchors a pin the cut swallowed and reports it", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    const doc = OverrideDocSchema.parse({
      cuts: [{ startSec: 20, endSec: 30 }],
      scenes: { "scene-1": { timing: { startSec: 22, endSec: 26 } } },
    });

    const result = applyUserCuts(doc, cutlist, map, map);

    expect(result.changed).toBe(true);
    expect(result.reports).toHaveLength(2);
    expect(legacyTiming(result.doc.scenes["scene-1"]!.timing).startSec).toBeCloseTo(20, 6);
    expect(legacyTiming(result.doc.scenes["scene-1"]!.timing).endSec).toBeCloseTo(20, 6);
  });

  it("is idempotent once `src` is resolved: a stable re-run makes no further changes", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    const doc = OverrideDocSchema.parse({ cuts: [{ startSec: 20, endSec: 24 }], splits: [40] });

    const first = applyUserCuts(doc, cutlist, map, map);
    expect(first.changed).toBe(true); // src resolved + split re-anchored

    // Second run: automatic cutlist unchanged, `priorMap` is `first.map` —
    // exactly what render-props.json now says (the frame `first.doc` is
    // anchored to). `first.doc.cuts[0]` already has `src`, so it's used
    // directly, independent of `priorMap`/`map` this time.
    const second = applyUserCuts(first.doc, cutlist, map, first.map);

    expect(second.changed).toBe(false);
    expect(second.doc).toEqual(first.doc);
    expect(second.map.outputDuration).toBeCloseTo(first.map.outputDuration, 6);
  });

  // Review fix wave finding 3: emptying `cuts` (the editor's Restore
  // gesture) must give the split back exactly what the user originally set,
  // not leave it stranded in the post-cut frame — even though `cuts.length`
  // is back to zero and there is nothing left to drive a subtraction.
  it("restoring a cut (cuts emptied again) re-anchors splits/pins back to their pre-cut values", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist); // stable automatic map across both runs

    const initialDoc = OverrideDocSchema.parse({
      cuts: [{ startSec: 20, endSec: 24 }],
      splits: [40],
    });
    const run1 = applyUserCuts(initialDoc, cutlist, map, map);
    expect(run1.doc.splits[0]!.at).toBeCloseTo(36, 6);

    // Restore: the editor removes the cut, everything else (including the
    // now-re-anchored split) is whatever run1 wrote back.
    const restoredDoc: typeof run1.doc = { ...run1.doc, cuts: [] };
    const run2 = applyUserCuts(restoredDoc, cutlist, map, run1.map);

    expect(run2.changed).toBe(true);
    // Back to 40 — `remapPoint` maps 36 through run1.map (the short, post-
    // cut frame) to source, then through `map` (the full, uncut frame) back
    // to output: source = 24 + (36-20) = 40 (past the old cut in the short
    // frame's second span); `map` is identity, so output = source = 40.
    expect(run2.doc.splits[0]!.at).toBeCloseTo(40, 6);
  });

  // The other half of finding 3's parenthetical: automatic-cutlist drift
  // re-anchors splits/pins even on a workdir that has never had a user cut.
  it("re-anchors a split when the automatic cutlist alone drifts, with cuts always empty", () => {
    const priorMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const doc = OverrideDocSchema.parse({ splits: [40] });

    // Baseline: nothing has drifted yet.
    const stable = applyUserCuts(doc, [{ srcIn: 0, srcOut: 60, kind: "keep" }], priorMap, priorMap);
    expect(stable.changed).toBe(false);

    // Now the automatic cutlist grows a 5s retake removal at the start —
    // nothing the user did; `priorMap` (what render-props.json still says)
    // is unchanged.
    const driftedCutlist: Segment[] = [
      { srcIn: 0, srcOut: 5, kind: "remove", reason: "retake" },
      { srcIn: 5, srcOut: 60, kind: "keep" },
    ];
    const driftedMap = new TimeMap(driftedCutlist);

    const result = applyUserCuts(doc, driftedCutlist, driftedMap, priorMap);

    expect(result.changed).toBe(true);
    expect(result.reports).toEqual([]); // a clean shift, nothing clamped
    expect(result.doc.splits[0]!.at).toBeCloseTo(35, 6); // 40 - 5, the drift
  });

  it("tolerates float noise between priorMap and map without marking `changed`", () => {
    const cutlist: Segment[] = [{ srcIn: 0, srcOut: 60, kind: "keep" }];
    const map = new TimeMap(cutlist);
    // 1e-9s off — far below EPS (1e-6), the kind of noise a JSON round-trip
    // of a TimeMap's spans can introduce (review fix wave, Minor finding).
    const priorMap = new TimeMap([{ srcIn: 0, srcOut: 60 + 1e-9, kind: "keep" }]);
    const doc = OverrideDocSchema.parse({ splits: [30] });

    const result = applyUserCuts(doc, cutlist, map, priorMap);

    expect(result.changed).toBe(false);
  });
});

describe("pruneHidesInsideCuts (§59b revisited — the cut supersedes the hide)", () => {
  // A 10–20s source removal between two keeps — the shape a produced
  // "captions + video" delete leaves in the final cutlist.
  const cutlist: Segment[] = [
    { srcIn: 0, srcOut: 10, kind: "keep" },
    { srcIn: 10, srcOut: 20, kind: "remove", reason: "user" },
    { srcIn: 20, srcOut: 60, kind: "keep" },
  ];

  it("retires a hide whose source instant is inside a removed segment", () => {
    const doc = OverrideDocSchema.parse({
      captionWordsHidden: { w15000: { was: "gone" }, w25000: { was: "kept" } },
    });
    const { doc: pruned, pruned: keys } = pruneHidesInsideCuts(doc, cutlist);
    expect(keys).toEqual(["w15000"]);
    expect(pruned.captionWordsHidden).toEqual({ w25000: { was: "kept" } });
  });

  it("retires a hide sitting EXACTLY on srcIn, keeps one on srcOut — the half-open interval", () => {
    // The srcIn edge is where the FIRST word of a captions+video delete lands
    // (its srcStart round-trips through the TimeMap to the resolved cut's own
    // srcIn) and mapWord drops that word — a strictly-inside test left the
    // gesture's own first hide dangling as a permanent found:null report. The
    // srcOut edge belongs to the NEXT kept span: buildCaptionLines can still
    // emit that word, so its hide is still doing work.
    const doc = OverrideDocSchema.parse({
      captionWordsHidden: { w10000: { was: "start-edge" }, w20000: { was: "end-edge" } },
    });
    const { doc: pruned, pruned: keys } = pruneHidesInsideCuts(doc, cutlist);
    expect(keys).toEqual(["w10000"]);
    expect(pruned.captionWordsHidden).toEqual({ w20000: { was: "end-edge" } });
  });

  it("never prunes against a KEEP segment, whatever the numbers say", () => {
    const doc = OverrideDocSchema.parse({ captionWordsHidden: { w5000: { was: "spoken" } } });
    const { pruned: keys } = pruneHidesInsideCuts(doc, cutlist);
    expect(keys).toEqual([]);
  });

  it("leaves the rest of the doc untouched, and returns the SAME doc when nothing pruned", () => {
    const doc = OverrideDocSchema.parse({
      captions: { w1000: { text: "Bash,", was: "batch," } },
      captionWordsHidden: { w15000: { was: "gone" } },
      cuts: [{ startSec: 1, endSec: 2 }],
      splits: [30],
    });
    const result = pruneHidesInsideCuts(doc, cutlist);
    // Everything except the pruned record is carried through verbatim.
    expect(result.doc.captions).toEqual(doc.captions);
    expect(result.doc.cuts).toEqual(doc.cuts);
    expect(result.doc.splits).toEqual(doc.splits);
    // Nothing to prune → the identity doc, so callers gating a file write on
    // `pruned.length` never see a rebuilt-but-equal object either.
    const untouched = OverrideDocSchema.parse({ captionWordsHidden: { w25000: { was: "kept" } } });
    expect(pruneHidesInsideCuts(untouched, cutlist).doc).toBe(untouched);
  });

  it("keeps a LEGACY positional key an early cut would otherwise swallow", () => {
    // `captionWordsHidden` is an unpinned `z.record`, so a hand-edited or
    // pre-§137 doc can carry a positional key. "17" slices to "7" → 7ms →
    // inside the 0–10s cut below, and the entry would be deleted with nothing
    // said, over an instant it never named. The editor guards the identical
    // case (`apps/editor/src/useEdits.ts:587-600`): parse, never coerce.
    const early: Segment[] = [
      { srcIn: 0, srcOut: 10, kind: "remove", reason: "user" },
      { srcIn: 10, srcOut: 60, kind: "keep" },
    ];
    const doc = OverrideDocSchema.parse({
      captionWordsHidden: { "17": { was: "positional" }, w5000: { was: "cut" } },
    });
    const { doc: pruned, pruned: keys } = pruneHidesInsideCuts(doc, early);
    // Only the source-keyed hide is retired; the legacy one survives verbatim.
    expect(keys).toEqual(["w5000"]);
    expect(pruned.captionWordsHidden).toEqual({ "17": { was: "positional" } });
  });

  it("keeps an entry whose key it cannot parse rather than deleting it", () => {
    // Malformed keys should not exist, but a hand-edited overrides.json is
    // user data — never deleted over a key this function cannot read.
    const doc = OverrideDocSchema.parse({ captionWordsHidden: { wat: { was: "??" } } });
    const { doc: pruned, pruned: keys } = pruneHidesInsideCuts(doc, cutlist);
    expect(keys).toEqual([]);
    expect(pruned.captionWordsHidden).toEqual({ wat: { was: "??" } });
  });

  it("keeps a hide whose word straddles the cut edge and still renders", () => {
    const doc = OverrideDocSchema.parse({
      captionWordsHidden: { w19800: { was: "more," } },
    });
    const words = [{ text: "more,", start: 19.8, end: 20.3 }];
    const { pruned: keys, doc: out } = pruneHidesInsideCuts(doc, cutlist, words);
    expect(keys).toEqual([]);
    expect(out.captionWordsHidden).toEqual({ w19800: { was: "more," } });
  });

  it("still retires a hide whose word the cut drops entirely", () => {
    const doc = OverrideDocSchema.parse({ captionWordsHidden: { w15000: { was: "gone" } } });
    const words = [{ text: "gone", start: 15, end: 15.4 }];
    expect(pruneHidesInsideCuts(doc, cutlist, words).pruned).toEqual(["w15000"]);
  });

  it("retires a hide whose word reaches the kept side by less than the clamp keeps", () => {
    const doc = OverrideDocSchema.parse({ captionWordsHidden: { w19500: { was: "edge" } } });
    const words = [{ text: "edge", start: 19.5, end: 20 }];
    expect(pruneHidesInsideCuts(doc, cutlist, words).pruned).toEqual(["w19500"]);
  });
});

describe("src-anchored splits pass through the recut remap untouched (cut-review rework)", () => {
  it("only the src-less legacy shape moves; {src} and {at, src} ride verbatim", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = new TimeMap([
      { srcIn: 0, srcOut: 1, kind: "remove", reason: "user", confidence: 1 },
      { srcIn: 1, srcOut: 10, kind: "keep" },
    ]);
    const doc = OverrideDocSchema.parse({
      splits: [
        { at: 5, id: "legacy" },
        { at: 5, src: 5, id: "dual" },
        { src: 6, id: "srconly" },
      ],
    });
    const { doc: remapped } = remapOverridesThroughRecut(doc, oldMap, newMap);
    const byId = Object.fromEntries(remapped.splits.map((s) => [s.id, s]));
    // Legacy at 5 → the 1s head cut shifts it to 4.
    expect(byId.legacy!.at).toBe(4);
    // Source-anchored entries do not move — resolveSplitPoints re-derives
    // their output instant fresh at each application (the cleanup.kept rule).
    expect(byId.dual).toEqual({ at: 5, src: 5, id: "dual" });
    expect(byId.srconly).toMatchObject({ src: 6, id: "srconly" });
    expect(byId.srconly!.at).toBeUndefined();
  });
});
