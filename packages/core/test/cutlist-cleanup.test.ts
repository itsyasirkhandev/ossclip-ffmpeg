import { describe, expect, it } from "vite-plus/test";
import {
  applyCleanupChoices,
  cleanupVetoable,
  dismissedRemovals,
  vetoedRemovals,
} from "../src/cutlist";
import { subtractRangesFromCutlist } from "../src/recut";
import { TimeMap } from "../src/timemap";
import type { Segment } from "../src/schema";

describe("applyCleanupChoices (the cleanup veto layer, cut review step 3)", () => {
  /** A canonical proposal: keeps and removals of every vetoable reason plus
   * a user cut and a clip bound, hand-built so each srcIn/srcOut is exact. */
  const proposal: Segment[] = [
    { srcIn: 0, srcOut: 2, kind: "remove", reason: "clip", confidence: 1 },
    { srcIn: 2, srcOut: 8, kind: "keep" },
    { srcIn: 8, srcOut: 11, kind: "remove", reason: "pause", confidence: 0.9 },
    { srcIn: 11, srcOut: 14, kind: "keep" },
    { srcIn: 14, srcOut: 14.5, kind: "remove", reason: "filler", confidence: 0.8 },
    { srcIn: 14.5, srcOut: 18, kind: "keep" },
    { srcIn: 18, srcOut: 19, kind: "remove", reason: "user", confidence: 1 },
    { srcIn: 19, srcOut: 22, kind: "keep" },
    { srcIn: 22, srcOut: 23, kind: "remove", reason: "pause", confidence: 0.9 },
    { srcIn: 23, srcOut: 25, kind: "keep" },
  ];

  /** The invariant the task pins explicitly: the result is still a full
   * partition of the input's range — contiguous, monotonic, no overlaps —
   * and TimeMap's own constructor checks accept it. */
  const expectPartition = (segments: Segment[], srcIn: number, srcOut: number): void => {
    expect(segments[0]!.srcIn).toBe(srcIn);
    expect(segments[segments.length - 1]!.srcOut).toBe(srcOut);
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      expect(seg.srcOut).toBeGreaterThanOrEqual(seg.srcIn);
      if (i > 0) expect(seg.srcIn).toBe(segments[i - 1]!.srcOut);
    }
    // The constructor throws on overlap/inversion — building one IS the check.
    expect(() => new TimeMap(segments)).not.toThrow();
  };

  it("undefined and empty choices return the input content unchanged — the regression anchor", () => {
    expect(applyCleanupChoices(proposal, undefined)).toEqual(proposal);
    expect(applyCleanupChoices(proposal, {})).toEqual(proposal);
    expect(applyCleanupChoices(proposal, { reasons: {}, kept: [] })).toEqual(proposal);
    // A tolerated on-disk `true` is the default, not a veto (schema comment).
    expect(applyCleanupChoices(proposal, { reasons: { pause: true } })).toEqual(proposal);
  });

  it("a disabled reason re-keeps exactly its spans, and adjacent keeps merge", () => {
    const out = applyCleanupChoices(proposal, { reasons: { pause: false } });
    // BOTH pause removals gone; their material is back inside merged keeps.
    expect(out.filter((s) => s.kind === "remove" && s.reason === "pause")).toEqual([]);
    expect(out).toContainEqual({ srcIn: 2, srcOut: 14, kind: "keep" });
    expect(out).toContainEqual({ srcIn: 19, srcOut: 25, kind: "keep" });
    // Everything NOT vetoed is untouched — filler, user, clip all still cut.
    expect(out.filter((s) => s.kind === "remove").map((s) => s.reason)).toEqual([
      "clip",
      "filler",
      "user",
    ]);
    expectPartition(out, 0, 25);
    // The restored time shows up in the map: 4s of pauses came back.
    expect(new TimeMap(out).outputDuration).toBeCloseTo(
      new TimeMap(proposal).outputDuration + 4,
      6,
    );
  });

  it("an individual veto matches by OVERLAP, not endpoint equality — a re-produce can shift a boundary", () => {
    // The veto was written against the 8..11 pause; the boundary then drifted
    // a frame (8.033). An exact-match veto would silently stop matching —
    // the failure mode the overlap rule exists to prevent.
    const drifted = proposal.map((s) =>
      s.srcIn === 8 ? { ...s, srcIn: 8.033 } : s.srcIn === 2 ? { ...s, srcOut: 8.033 } : s,
    );
    const out = applyCleanupChoices(drifted, { kept: [{ srcIn: 8, srcOut: 11 }] });
    expect(out).toContainEqual({ srcIn: 2, srcOut: 14, kind: "keep" });
    expectPartition(out, 0, 25);
  });

  it("a PARTIAL overlap re-keeps the WHOLE removal span — a removal is one decision, not divisible", () => {
    const out = applyCleanupChoices(proposal, { kept: [{ srcIn: 10.9, srcOut: 11.05 }] });
    // The whole 8..11 pause is back, not just the 0.1s the veto touched.
    expect(out).toContainEqual({ srcIn: 2, srcOut: 14, kind: "keep" });
    // The 22..23 pause it never touched is untouched.
    expect(out).toContainEqual(proposal[8]);
    expectPartition(out, 0, 25);
  });

  it("never touches user or clip spans — neither the category switch nor a kept range", () => {
    const out = applyCleanupChoices(proposal, {
      // Inert by contract: declining your own cut is Restore on the cut, and
      // "keeping" the --clip window's removal would un-clip the video.
      reasons: { user: false, clip: false },
      kept: [
        { srcIn: 18, srcOut: 19 },
        { srcIn: 0, srcOut: 2 },
      ],
    });
    expect(out).toEqual(proposal);
  });

  it("vetoedRemovals names exactly the spans applyCleanupChoices re-keeps — one predicate, both answers", () => {
    const choices = { reasons: { filler: false as const }, kept: [{ srcIn: 8, srcOut: 11 }] };
    const vetoed = vetoedRemovals(proposal, choices);
    expect(vetoed).toEqual([proposal[2], proposal[4]]);
    const out = applyCleanupChoices(proposal, choices);
    for (const seg of vetoed) {
      // Each vetoed span's midpoint is now inside a keep.
      const mid = (seg.srcIn + seg.srcOut) / 2;
      const holder = out.find((s) => s.srcIn <= mid && mid < s.srcOut);
      expect(holder?.kind).toBe("keep");
    }
  });

  it("user cuts subtract AFTER choices — a user cut over a vetoed pause still cuts (produce's ordering)", () => {
    // The exact sequence produce runs: proposal -> applyCleanupChoices ->
    // subtractRangesFromCutlist(resolved user src ranges). An explicit user
    // action outranks a veto.
    const resolved = applyCleanupChoices(proposal, { reasons: { pause: false } });
    const out = subtractRangesFromCutlist(resolved, [{ start: 9, end: 10 }]);
    // The vetoed pause's material is back EXCEPT where the user cut it.
    expect(out).toContainEqual({ srcIn: 2, srcOut: 9, kind: "keep" });
    expect(out).toContainEqual({
      srcIn: 9,
      srcOut: 10,
      kind: "remove",
      reason: "user",
      confidence: 1,
    });
    expect(out).toContainEqual({ srcIn: 10, srcOut: 14, kind: "keep" });
    expectPartition(out, 0, 25);
  });

  it("cleanupVetoable is the one spelling of what can be declined", () => {
    expect(cleanupVetoable("silence")).toBe(true);
    expect(cleanupVetoable("pause")).toBe(true);
    expect(cleanupVetoable("filler")).toBe(true);
    expect(cleanupVetoable("retake")).toBe(true);
    expect(cleanupVetoable(undefined)).toBe(true);
    expect(cleanupVetoable("user")).toBe(false);
    expect(cleanupVetoable("clip")).toBe(false);
  });
});

describe("dismissedRemovals + the applyCleanupChoices union (cut-review rework, 2026-08-26)", () => {
  const proposal: Segment[] = [
    { srcIn: 0, srcOut: 5, kind: "keep" },
    { srcIn: 5, srcOut: 7, kind: "remove", reason: "retake", confidence: 0.9 },
    { srcIn: 7, srcOut: 12, kind: "keep" },
    { srcIn: 12, srcOut: 13, kind: "remove", reason: "pause", confidence: 0.9 },
    { srcIn: 13, srcOut: 20, kind: "keep" },
  ];

  it("matches by overlap, never float equality — a shifted re-proposal stays dismissed", () => {
    const hit = dismissedRemovals(proposal, { dismissed: [{ srcIn: 5.4, srcOut: 5.5 }] });
    expect(hit).toHaveLength(1);
    expect(hit[0]!.reason).toBe("retake");
  });

  it('is NOT part of vetoedRemovals — a dismissal must never read as "kept · retake"', () => {
    const choices = { dismissed: [{ srcIn: 5, srcOut: 7 }] };
    expect(vetoedRemovals(proposal, choices)).toEqual([]);
    expect(dismissedRemovals(proposal, choices)).toHaveLength(1);
  });

  it("applyCleanupChoices re-keeps the union of vetoed and dismissed", () => {
    const out = applyCleanupChoices(proposal, {
      kept: [{ srcIn: 12, srcOut: 13 }],
      dismissed: [{ srcIn: 5, srcOut: 7 }],
    });
    // Both removals became keeps and merged with their neighbours: one span.
    expect(out).toEqual([{ srcIn: 0, srcOut: 20, kind: "keep" }]);
  });

  it("user/clip spans are never dismissible — cleanupVetoable's contract", () => {
    const withUser: Segment[] = [
      { srcIn: 0, srcOut: 5, kind: "keep" },
      { srcIn: 5, srcOut: 6, kind: "remove", reason: "user", confidence: 1 },
      { srcIn: 6, srcOut: 10, kind: "keep" },
    ];
    expect(dismissedRemovals(withUser, { dismissed: [{ srcIn: 5, srcOut: 6 }] })).toEqual([]);
  });
});

describe("subtractRangesFromCutlist absorbs sub-frame keep slivers (§ADK crash, 2026-08-31)", () => {
  // The real numbers from the crash: the delete gesture rounds `src` to 3
  // decimals (App.tsx write boundary), the cutlist keeps full float
  // precision, and the honest set difference left keep slivers of 0.000125s.
  // EdlVideo rounds both ends of such a span to the SAME frame and Remotion
  // throws "trimAfter must be greater than trimBefore" — the player blanks.
  const cutlist: Segment[] = [
    { srcIn: 0, srcOut: 3.9701880000000003, kind: "keep" },
    {
      srcIn: 3.9701880000000003,
      srcOut: 4.884438,
      kind: "remove",
      reason: "silence",
      confidence: 0.9,
    },
    { srcIn: 4.884438, srcOut: 6.659125, kind: "keep" },
    { srcIn: 6.659125, srcOut: 7.71825, kind: "remove", reason: "silence", confidence: 0.9 },
    { srcIn: 7.71825, srcOut: 94.58, kind: "keep" },
  ];

  const expectNoKeepSlivers = (segments: Segment[]): void => {
    for (const seg of segments) {
      if (seg.kind === "keep") expect(seg.srcOut - seg.srcIn).toBeGreaterThan(0.002);
    }
  };

  it("a rounded user cut leaves no sub-frame keep sliver (the ADK repro)", () => {
    const out = subtractRangesFromCutlist(cutlist, [{ start: 3.97, end: 6.659 }]);
    expectNoKeepSlivers(out);
    // Still a full partition — TimeMap accepts it, nothing lost.
    expect(out[0]!.srcIn).toBe(0);
    expect(out[out.length - 1]!.srcOut).toBe(94.58);
    for (let i = 1; i < out.length; i++) expect(out[i]!.srcIn).toBe(out[i - 1]!.srcOut);
    expect(() => new TimeMap(out)).not.toThrow();
    // The sliver's material is REMOVED (it joined the user cut), not kept.
    const holder = out.find((s) => s.srcIn <= 6.6591 && 6.6591 < s.srcOut);
    expect(holder?.kind).toBe("remove");
  });

  it("a sliver at the START of a keep segment is absorbed too", () => {
    // Cut begins a hair after a keep boundary: [4.8845..6.659125] leaves
    // a 62µs head sliver at 4.884438.
    const out = subtractRangesFromCutlist(cutlist, [{ start: 4.8845, end: 6.659125 }]);
    expectNoKeepSlivers(out);
    expect(() => new TimeMap(out)).not.toThrow();
  });

  it("a legitimate short keep well above the epsilon survives", () => {
    const out = subtractRangesFromCutlist(cutlist, [{ start: 4.884438, end: 6.5 }]);
    expect(out).toContainEqual({ srcIn: 6.5, srcOut: 6.659125, kind: "keep" });
  });
});
