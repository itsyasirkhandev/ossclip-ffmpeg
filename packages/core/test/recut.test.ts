import { describe, expect, it } from "vite-plus/test";
import fc from "fast-check";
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

import { cutOutputRange, freshCutScenario, legacyTiming } from "./recut-test-helpers";

/** Random full partition of [0, D] into alternating keep/remove segments —
 * same shape as timemap.test.ts's own arbitrary, redefined here so this
 * file's identity property exercises a REALISTIC already-cut map (existing
 * splits from an earlier cleanup), not just a single untouched span. */
const partitionArb = fc
  .tuple(
    fc.double({ min: 5, max: 300, noNaN: true }),
    fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 0, maxLength: 16 }),
    fc.boolean(),
  )
  .map(([duration, fractions, startKeep]) => {
    const points = [...new Set(fractions.map((f) => f * duration))].sort((a, b) => a - b);
    const bounds = [0, ...points.filter((p) => p > 0 && p < duration), duration];
    const segments: Segment[] = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      const kind = (i % 2 === 0) === startKeep ? "keep" : "remove";
      segments.push({
        srcIn: bounds[i]!,
        srcOut: bounds[i + 1]!,
        kind,
        ...(kind === "remove" ? { reason: "pause" as const } : {}),
      });
    }
    return segments;
  });

describe("remapOverridesThroughRecut — identity re-cut", () => {
  it("is the identity on splits and pinned timing, with nothing to report", () => {
    fc.assert(
      fc.property(
        partitionArb,
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 5 }),
        (segments, fracs) => {
          const map = new TimeMap(segments);
          if (map.outputDuration <= 0) return; // degenerate: partition removed everything
          const at = (f: number) => f * map.outputDuration;
          const splits = fracs.map(at);
          const pinStart = at(fracs[0] ?? 0);
          const doc = OverrideDocSchema.parse({
            splits,
            scenes: { s: { timing: { startSec: pinStart, endSec: map.outputDuration } } },
            // Rides along to prove the pass-through below, not to be
            // remapped itself (PLAN 2026-08-04 Task 4c prerequisite
            // cleanup) — see the dedicated describe block further down.
            cuts: [{ startSec: 0, endSec: at(fracs[1] ?? 0.5) }],
          });

          const { doc: out, reports } = remapOverridesThroughRecut(doc, map, map);

          expect(reports).toEqual([]);
          expect(out.splits).toHaveLength(splits.length);
          out.splits.forEach((s, i) => expect(s.at).toBeCloseTo(splits[i]!, 6));
          expect(legacyTiming(out.scenes.s!.timing).startSec).toBeCloseTo(pinStart, 6);
          expect(legacyTiming(out.scenes.s!.timing).endSec).toBeCloseTo(map.outputDuration, 6);
          // Same reference, not just an equal value — proof nothing here
          // recomputed it.
          expect(out.cuts).toBe(doc.cuts);
        },
      ),
    );
  });
});

/** A fresh cut carved out of an untouched single span [0, duration] — the
 * simplest possible "old map → new map" pair, chosen so the expected
 * before/after/inside values below can be derived by hand (see the task
 * report) rather than re-deriving the implementation under test. */

describe("remapOverridesThroughRecut — before/after/inside a fresh cut", () => {
  it("a split strictly before the cut range is unchanged", () => {
    fc.assert(
      fc.property(
        freshCutScenario,
        fc.double({ min: 0, max: 1, noNaN: true }),
        ({ duration, cutStart, cutEnd }, frac) => {
          const oldMap = new TimeMap([{ srcIn: 0, srcOut: duration, kind: "keep" }]);
          const newMap = cutOutputRange(oldMap, cutStart, cutEnd);
          const margin = 0.01;
          const t = frac * Math.max(0, cutStart - margin);
          const doc = OverrideDocSchema.parse({ splits: [t] });

          const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

          expect(out.splits[0]!.at).toBeCloseTo(t, 6);
          expect(reports).toEqual([]);
        },
      ),
    );
  });

  it("a split strictly after the cut range shifts by exactly the removed duration", () => {
    fc.assert(
      fc.property(
        freshCutScenario,
        fc.double({ min: 0, max: 1, noNaN: true }),
        ({ duration, cutStart, cutEnd }, frac) => {
          const oldMap = new TimeMap([{ srcIn: 0, srcOut: duration, kind: "keep" }]);
          const newMap = cutOutputRange(oldMap, cutStart, cutEnd);
          const margin = 0.01;
          const lo = cutEnd + margin;
          if (lo >= duration) return; // no room left after the cut for this draw
          const t = lo + frac * (duration - lo);
          const doc = OverrideDocSchema.parse({ splits: [t] });

          const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

          expect(out.splits[0]!.at).toBeCloseTo(t - (cutEnd - cutStart), 6);
          // `at` moved; `id` MUST NOT (§137). Recomputing it from the remapped
          // time is the field bug — it renames `${root}@${id}` and orphans
          // every override on that half.
          expect(out.splits[0]!.id).toBe(doc.splits[0]!.id);
          expect(reports).toEqual([]);
        },
      ),
    );
  });

  it("a split inside the cut range lands on the cut's edge and is reported, never silently dropped", () => {
    fc.assert(
      fc.property(
        freshCutScenario,
        fc.double({ min: 0.05, max: 0.95, noNaN: true }),
        ({ duration, cutStart, cutEnd }, frac) => {
          const oldMap = new TimeMap([{ srcIn: 0, srcOut: duration, kind: "keep" }]);
          const newMap = cutOutputRange(oldMap, cutStart, cutEnd);
          const t = cutStart + frac * (cutEnd - cutStart);
          const doc = OverrideDocSchema.parse({ splits: [t] });

          const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

          // Before and after the cut collapse onto the SAME new-output instant
          // (nothing before the cut moved, and the material right after it now
          // sits flush against that point) — so the edge is exactly cutStart,
          // regardless of which of the two neighbouring kept spans
          // `toOutputClamped` snaps to.
          expect(out.splits[0]!.at).toBeCloseTo(cutStart, 6);
          expect(reports.length).toBe(1);
        },
      ),
    );
  });

  it('the field case, concretely: `at` moves from 1.2 to 0.6 and the id stays "1200" (§137)', () => {
    // The bug this plan exists for, in one assertion. A split minted at
    // 1.2s names its half `scene-0@1200`; a 0.6s cut before it re-anchors
    // the split to 0.6s. Deriving the id from the CURRENT time would rename
    // the half to `scene-0@600`, orphaning the `hidden` override the user
    // saved against it — the deleted scene came back in the render.
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 0, 0.6);
    const doc = OverrideDocSchema.parse({ splits: [1.2] });
    expect(doc.splits[0]!.id).toBe("1200");

    const { doc: out } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(out.splits[0]!.at).toBeCloseTo(0.6, 6);
    expect(out.splits[0]!.id).toBe("1200");
  });
});

describe("remapOverridesThroughRecut — a split the re-cut squeezed below the minimum piece (§137)", () => {
  it("reports the split whose remapped `at` can no longer divide anything", () => {
    // The other half of the field case: a split at 0.6s re-anchors to 0 when
    // 0.6s is cut from the front. `splitCues` then finds no cue satisfying
    // `at >= startSec + SPLIT_MIN_PIECE_SEC` (output starts at 0, so nothing
    // can) and skips it, orphaning every override on the half and
    // resurrecting the scene the user deleted. Before §137 the only trace was
    // produce.ts's generic `edit for scene-0@600 dropped — the plan no longer
    // has that scene`, which blames the plan and never names the split.
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 0, 0.6);
    const doc = OverrideDocSchema.parse({ splits: [0.6] });
    expect(doc.splits[0]!.id).toBe("600");

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    // 0.6s survives the cut (it is the kept edge, not inside it) — so the
    // ONLY thing said about it is that it is now unusable.
    expect(out.splits[0]!.at).toBeCloseTo(0, 6);
    expect(out.splits[0]!.id).toBe("600");
    expect(reports).toHaveLength(1);
    expect(reports.join("\n")).toMatch(/split "600".*too close to the start/i);
  });

  it("says it once, not twice, when the split ALSO landed inside the new cut", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 0.2, 0.8); // 0.5s is inside it
    const doc = OverrideDocSchema.parse({ splits: [0.5] });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(out.splits[0]!.at).toBeCloseTo(0.2, 6);
    // Two DIFFERENT facts — it moved, and where it moved to is unusable —
    // so two reports. But only the first states the new time: repeating
    // "0.200s" in both reads as two separate moves of the same split.
    expect(reports).toHaveLength(2);
    expect(reports[0]).toMatch(
      /split "500" at 0\.500s fell inside the new cut — snapped to 0\.200s/,
    );
    expect(reports[1]).toMatch(/^split "500" is too close to the start/);
    expect(reports[1]).not.toMatch(/0\.200s/);
  });

  it("reports the split the re-cut left too close to the END of the output", () => {
    // The same failure at the other end of the timeline, and just as
    // reachable: nothing before the split moves, so `at` does not change at
    // all — what changes is `outputDuration` underneath it. A split at 9.5s
    // in a 10s output is fine; cut 9.6–10.0 and no cue can satisfy
    // `at <= endSec - SPLIT_MIN_PIECE_SEC` (9.3) any more, so `take-0@9500`
    // is never minted and the `hidden` on it is orphaned.
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 9.6, 10);
    const doc = OverrideDocSchema.parse({ splits: [9.5] });
    expect(doc.splits[0]!.id).toBe("9500");

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(newMap.outputDuration).toBeCloseTo(9.6, 6);
    expect(out.splits[0]!.at).toBeCloseTo(9.5, 6); // unmoved — the END moved
    expect(out.splits[0]!.id).toBe("9500");
    expect(reports).toHaveLength(1);
    expect(reports.join("\n")).toMatch(/split "9500".*too close to the end/i);
  });

  it("stays quiet about a split that was ALREADY past the end bar and did not move", () => {
    // The end-side twin of the pre-existing-condition rule below.
    const map = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const doc = OverrideDocSchema.parse({ splits: [{ at: 9.9, id: "9900" }] });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, map, map);

    expect(out.splits[0]!.at).toBeCloseTo(9.9, 6);
    expect(reports).toEqual([]);
  });

  it("stays quiet about a split that was ALREADY below the minimum and did not move", () => {
    // A pre-existing sub-minimum split is not news about this re-cut, and
    // `reports` is the "a value MOVED" channel (see `RecutRemap`). Saying it
    // anyway would fire on every identity re-cut, for a split the editor's
    // own SPLIT_MIN_PIECE_SEC guard refuses to create in the first place.
    const map = new TimeMap([{ srcIn: 0, srcOut: 10, kind: "keep" }]);
    const doc = OverrideDocSchema.parse({ splits: [{ at: 0.1, id: "100" }] });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, map, map);

    expect(out.splits[0]!.at).toBeCloseTo(0.1, 6);
    expect(reports).toEqual([]);
  });
});

describe("remapOverridesThroughRecut — pinned timing (unit)", () => {
  it("re-anchors a pinned scene's absolute window across a recut earlier in the output", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 5, 8); // 3s removed at 5–8s
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-2": { timing: { startSec: 20, endSec: 24 } } },
    });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(legacyTiming(out.scenes["scene-2"]!.timing).startSec).toBeCloseTo(17, 6); // 20 - 3
    expect(legacyTiming(out.scenes["scene-2"]!.timing).endSec).toBeCloseTo(21, 6); // 24 - 3
    expect(reports).toEqual([]);
  });

  it("leaves a SRC-anchored pin untouched — source seconds are what a recut cannot move", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 5, 8);
    const doc = OverrideDocSchema.parse({
      scenes: {
        "scene-2": { timing: { srcStart: 20, srcEnd: 24 } },
        "scene-3": { timing: { startSec: 20, endSec: 24 } },
      },
    });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(out.scenes["scene-2"]!.timing).toEqual({ srcStart: 20, srcEnd: 24 });
    // Same entry object, not merely an equal value — proof nothing here
    // recomputed it (the `cuts` pass-through assertion's posture).
    expect(out.scenes["scene-2"]).toBe(doc.scenes["scene-2"]);
    // ...and the legacy neighbour in the same doc still gets its remap.
    expect(legacyTiming(out.scenes["scene-3"]!.timing).startSec).toBeCloseTo(17, 6);
    expect(reports).toEqual([]);
  });

  it("reports and clamps a pin whose entire window the new cut removed", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 20, 24);
    // Strictly inside [20, 24] so both edges truly fall in the removed
    // region rather than landing exactly on its (still-kept) boundary.
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-2": { timing: { startSec: 21, endSec: 23 } } },
    });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(legacyTiming(out.scenes["scene-2"]!.timing).startSec).toBeCloseTo(20, 6);
    expect(legacyTiming(out.scenes["scene-2"]!.timing).endSec).toBeCloseTo(20, 6);
    expect(reports).toHaveLength(2);
  });

  it("leaves an unpinned scene (no `timing` override) alone", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 5, 8);
    const doc = OverrideDocSchema.parse({ scenes: { "scene-2": { props: { value: "1%" } } } });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(out.scenes["scene-2"]).toEqual(doc.scenes["scene-2"]);
    expect(reports).toEqual([]);
  });
});

describe("remapOverridesThroughRecut — cuts are never remapped here (PLAN 2026-08-04 Task 4c prerequisite cleanup)", () => {
  it("passes doc.cuts through completely unchanged across a recut that would move a raw point", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 5, 8);
    const doc = OverrideDocSchema.parse({ cuts: [{ startSec: 30, endSec: 34 }] });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    // Same reference: proof this function never touches `cuts` at all —
    // resolving/re-anchoring a cut is `resolveCutSourceRanges`'s job
    // (through `priorMap`, in `applyUserCuts`), not this one's.
    expect(out.cuts).toBe(doc.cuts);
    expect(reports).toEqual([]);
  });

  it("does not report on a cut even when its own range falls entirely inside the new cut", () => {
    const oldMap = new TimeMap([{ srcIn: 0, srcOut: 60, kind: "keep" }]);
    const newMap = cutOutputRange(oldMap, 20, 30);
    const doc = OverrideDocSchema.parse({ cuts: [{ startSec: 22, endSec: 26 }] });

    const { doc: out, reports } = remapOverridesThroughRecut(doc, oldMap, newMap);

    expect(out.cuts).toBe(doc.cuts);
    expect(reports).toEqual([]);
  });
});
