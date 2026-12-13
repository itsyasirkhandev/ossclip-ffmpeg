import { describe, expect, it, vi } from "vite-plus/test";
import { OverrideDocSchema, atSplitPoints, splitCues, type SceneCue } from "@ossclip/core/browser";
import {
  COALESCE_MS,
  editReducer,
  initialEditState,
  REFUSED_LEGACY_LOOK,
  REFUSED_LOOK_WRITE,
  unseenRefusal,
} from "../src/useEdits";

describe("edit state", () => {
  it("starts clean", () => {
    const s = initialEditState();
    expect(s.dirty).toBe(false);
    expect(s.past).toHaveLength(0);
  });

  it("marks dirty and pushes history on a prop patch", () => {
    const s = editReducer(initialEditState(), {
      type: "patchProps",
      sceneId: "scene-0",
      patch: { value: "999%" },
    });
    expect(s.doc.scenes["scene-0"]!.props.value).toBe("999%");
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(1);
  });

  it("undoes to the previous document", () => {
    let s = editReducer(initialEditState(), {
      type: "patchProps",
      sceneId: "scene-0",
      patch: { value: "999%" },
    });
    s = editReducer(s, { type: "undo" });
    expect(s.doc.scenes["scene-0"]?.props.value).toBeUndefined();
  });

  it("clears dirty on save, and undoing past the save marks it dirty again", () => {
    let s = editReducer(initialEditState(), {
      type: "patchProps",
      sceneId: "scene-0",
      patch: { value: "9%" },
    });
    s = editReducer(s, { type: "saved" });
    expect(s.dirty).toBe(false);
    s = editReducer(s, { type: "undo" });
    expect(s.dirty).toBe(true);
  });

  it("records a timing patch as a pin", () => {
    const s = editReducer(initialEditState(), {
      type: "patchTiming",
      sceneId: "scene-0",
      timing: { startSec: 2, endSec: 6 },
    });
    expect(s.doc.scenes["scene-0"]!.timing).toEqual({ startSec: 2, endSec: 6 });
  });

  it("stores a SRC-anchored timing patch verbatim — the reducer converts no clocks", () => {
    const s = editReducer(initialEditState(), {
      type: "patchTiming",
      sceneId: "scene-0",
      timing: { srcStart: 21, srcEnd: 25 },
    });
    expect(s.doc.scenes["scene-0"]!.timing).toEqual({ srcStart: 21, srcEnd: 25 });
    // Still one undo step, still the shape the schema accepts.
    expect(editReducer(s, { type: "undo" }).doc.scenes["scene-0"]?.timing).toBeUndefined();
  });
});

describe("redo (R17 §80)", () => {
  const patch = (value: string) =>
    ({ type: "patchProps", sceneId: "scene-0", patch: { value } }) as const;

  it("redo restores what undo took back, step by step", () => {
    let s = editReducer(initialEditState(), patch("1%"));
    s = editReducer(s, patch("2%"));
    s = editReducer(s, { type: "undo" });
    s = editReducer(s, { type: "undo" });
    expect(s.doc.scenes["scene-0"]?.props.value).toBeUndefined();
    s = editReducer(s, { type: "redo" });
    expect(s.doc.scenes["scene-0"]!.props.value).toBe("1%");
    s = editReducer(s, { type: "redo" });
    expect(s.doc.scenes["scene-0"]!.props.value).toBe("2%");
    // The branch is spent — a further redo is a no-op, same object.
    expect(editReducer(s, { type: "redo" })).toBe(s);
  });

  it("a NEW edit after undo abandons the redo branch — the universal contract", () => {
    let s = editReducer(initialEditState(), patch("1%"));
    s = editReducer(s, { type: "undo" });
    s = editReducer(s, patch("9%"));
    expect(editReducer(s, { type: "redo" })).toBe(s);
    expect(s.doc.scenes["scene-0"]!.props.value).toBe("9%");
  });

  it("redo across a save boundary tracks dirty honestly", () => {
    let s = editReducer(initialEditState(), patch("1%"));
    s = editReducer(s, { type: "saved" });
    s = editReducer(s, { type: "undo" });
    expect(s.dirty).toBe(true);
    // Redo returns to exactly the saved document — clean again.
    s = editReducer(s, { type: "redo" });
    expect(s.dirty).toBe(false);
    expect(s.doc.scenes["scene-0"]!.props.value).toBe("1%");
  });

  it("redo on a fresh state is a no-op", () => {
    const s = initialEditState();
    expect(editReducer(s, { type: "redo" })).toBe(s);
  });
});

describe("undo coalescing (PLAN 2026-07-30 Task B5)", () => {
  const patch = (scale: number, coalesce?: string) =>
    ({ type: "patchVideo", sceneId: "scene-0", patch: { scale }, coalesce }) as const;

  it("collapses a same-key burst into ONE undo step", () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    let s = editReducer(initialEditState(), patch(0.6, "video:scene-0:scale"));
    s = editReducer(s, patch(0.62, "video:scene-0:scale"));
    s = editReducer(s, patch(0.625, "video:scene-0:scale"));
    expect(s.doc.scenes["scene-0"]!.video!.scale).toBe(0.625);
    expect(s.past).toHaveLength(1);
    // One undo lands BEFORE the burst, not mid-keystroke.
    s = editReducer(s, { type: "undo" });
    expect(s.doc.scenes["scene-0"]?.video).toBeUndefined();
    vi.restoreAllMocks();
  });

  it("never merges two gestures separated by more than the window", () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1000);
    let s = editReducer(initialEditState(), patch(0.6, "video:scene-0:scale"));
    now.mockReturnValue(1000 + COALESCE_MS + 1);
    s = editReducer(s, patch(0.7, "video:scene-0:scale"));
    expect(s.past).toHaveLength(2);
    vi.restoreAllMocks();
  });

  it("never merges different keys, or keyless commits (drags)", () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    let s = editReducer(initialEditState(), patch(0.6, "video:scene-0:scale"));
    s = editReducer(s, {
      type: "patchVideo",
      sceneId: "scene-0",
      patch: { dx: 5 },
      coalesce: "video:scene-0:dx",
    });
    expect(s.past).toHaveLength(2);
    s = editReducer(s, patch(1.1));
    s = editReducer(s, patch(1.2));
    expect(s.past).toHaveLength(4);
    vi.restoreAllMocks();
  });

  it("a commit after an undo starts fresh instead of merging into the undone burst", () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    let s = editReducer(initialEditState(), patch(0.6, "video:scene-0:scale"));
    s = editReducer(s, { type: "undo" });
    s = editReducer(s, patch(0.9, "video:scene-0:scale"));
    expect(s.past).toHaveLength(1);
    expect(s.doc.scenes["scene-0"]!.video!.scale).toBe(0.9);
    vi.restoreAllMocks();
  });
});

describe("user cuts — Delete this chunk / Restore (PLAN 2026-08-04 Task 4c)", () => {
  it("a src-LESS cutChunk writes ONLY {startSec, endSec} — the legacy marked-only shape, byte-identical", () => {
    const s = editReducer(initialEditState(), { type: "cutChunk", startSec: 10, endSec: 14 });
    expect(s.doc.cuts).toEqual([{ startSec: 10, endSec: 14 }]);
    expect("src" in s.doc.cuts[0]!).toBe(false);
    expect(s.past).toHaveLength(1);
  });

  it("restoreChunk removes the entry at the given INDEX", () => {
    let s = editReducer(initialEditState(), { type: "cutChunk", startSec: 10, endSec: 14 });
    s = editReducer(s, { type: "restoreChunk", index: 0 });
    expect(s.doc.cuts).toEqual([]);
  });

  it("restoreChunk on an out-of-bounds index is a no-op (same state, not a new commit)", () => {
    const s = initialEditState();
    expect(editReducer(s, { type: "restoreChunk", index: 0 })).toBe(s);
    expect(editReducer(s, { type: "restoreChunk", index: -1 })).toBe(s);
  });

  it("cutting undoes like any other edit", () => {
    let s = editReducer(initialEditState(), { type: "cutChunk", startSec: 10, endSec: 14 });
    s = editReducer(s, { type: "undo" });
    expect(s.doc.cuts).toEqual([]);
  });

  it("cutting a DIFFERENT window keeps both entries", () => {
    let s = editReducer(initialEditState(), { type: "cutChunk", startSec: 10, endSec: 14 });
    s = editReducer(s, { type: "cutChunk", startSec: 20, endSec: 22 });
    expect(s.doc.cuts).toEqual([
      { startSec: 10, endSec: 14 },
      { startSec: 20, endSec: 22 },
    ]);
  });

  // Fix round 2 (re-review, PLAN 2026-08-04 Task 4c): the SEAM-COINCIDENCE
  // scenario the reviewer pinned down. Cut [10, 15] → Render resolves it to
  // `{10, 15, src}` and shifts everything after 15 back by 5 — the block
  // that used to sit at [15, 20] now legitimately occupies [10, 15] in the
  // CURRENT render-props' frame, and the Inspector (correctly, per round 1)
  // offers "Delete this chunk" on it. The ORIGINAL implementation filtered
  // by window alone and would have silently deleted the APPLIED cut's own
  // entry here — src and all — the moment this fires.
  it("cutChunk NEVER touches a src-anchored entry at the same window — adds a second, independent entry instead", () => {
    const withAppliedCut = editReducer(initialEditState(), {
      type: "load",
      doc: {
        theme: {},
        scenes: {},
        captions: {},
        splits: [],
        cuts: [{ startSec: 10, endSec: 15, src: { startSec: 43.4, endSec: 48.4 } }],
      },
    });

    const s = editReducer(withAppliedCut, { type: "cutChunk", startSec: 10, endSec: 15 });

    expect(s.doc.cuts).toHaveLength(2);
    // The applied entry survives, byte-for-byte, same src.
    expect(s.doc.cuts).toContainEqual({
      startSec: 10,
      endSec: 15,
      src: { startSec: 43.4, endSec: 48.4 },
    });
    // ...plus a FRESH, independent, src-less entry for the new decision.
    expect(s.doc.cuts).toContainEqual({ startSec: 10, endSec: 15 });
  });

  // A src-LESS dispatch dedupes on the WINDOW alone, exactly as it always
  // has: it replaces an EXISTING SRC-LESS entry at that window (a genuine
  // re-cut of a window nobody has produced yet) and never invents a `src` of
  // its own — a writer with no source mapper is the only thing that dispatches
  // this shape since the cut-review rework.
  it("cutChunk on a window whose EXISTING SRC-LESS entry is stale still writes a fresh, src-less replacement", () => {
    const withStaleCut = editReducer(initialEditState(), {
      type: "cutChunk",
      startSec: 10,
      endSec: 14,
    });

    const s = editReducer(withStaleCut, { type: "cutChunk", startSec: 10, endSec: 14 });

    expect(s.doc.cuts).toEqual([{ startSec: 10, endSec: 14 }]); // still exactly one
    expect("src" in s.doc.cuts[0]!).toBe(false);
  });

  // Cut-review rework (2026-08-26): the editor MAY write `src` now (the
  // schema comment on `OverrideDocSchema.cuts`), resolved by the WRITE SITE
  // off the preview clock and rounded there to 1ms. The reducer stores it
  // verbatim — it does no arithmetic on these numbers, which is what lets the
  // dedupe below compare them exactly.
  it("cutChunk stores a src the writer resolved, alongside the historical record", () => {
    const s = editReducer(initialEditState(), {
      type: "cutChunk",
      startSec: 5,
      endSec: 5,
      src: { startSec: 5.5, endSec: 6.5 },
    });
    expect(s.doc.cuts).toEqual([{ startSec: 5, endSec: 5, src: { startSec: 5.5, endSec: 6.5 } }]);
  });

  it("a REPEATED src cut at the same source range replaces its predecessor rather than stacking", () => {
    let s = editReducer(initialEditState(), {
      type: "cutChunk",
      startSec: 6,
      endSec: 7,
      src: { startSec: 8, endSec: 9 },
    });
    // The same gesture twice (a double-click) — the record may even differ,
    // the SOURCE range is the identity.
    s = editReducer(s, {
      type: "cutChunk",
      startSec: 6.001,
      endSec: 7,
      src: { startSec: 8, endSec: 9 },
    });
    expect(s.doc.cuts).toEqual([{ startSec: 6.001, endSec: 7, src: { startSec: 8, endSec: 9 } }]);
  });

  it("a src cut at a DIFFERENT source range keeps both — overlap is deliberately not merged", () => {
    // `subtractRangesFromCutlist` is set-like, so two overlapping removals
    // remove exactly what their union would; merging them would silently
    // rewrite entries the user can otherwise Restore one at a time.
    let s = editReducer(initialEditState(), {
      type: "cutChunk",
      startSec: 0,
      endSec: 1,
      src: { startSec: 8, endSec: 9 },
    });
    s = editReducer(s, {
      type: "cutChunk",
      startSec: 0,
      endSec: 1,
      src: { startSec: 8.5, endSec: 9.5 },
    });
    expect(s.doc.cuts).toHaveLength(2);
  });

  it("the src-LESS window filter is unchanged by the new arm: a src write still replaces a src-less entry at the SAME window, and the src-less arm still ignores src-carrying ones", () => {
    // Same window, same last-render frame ⇒ the same decision, re-made with
    // an anchor: one entry, not two. (The seam-coincidence rule guards the
    // other direction — a src-ANCHORED entry is never touched by a src-less
    // write, which the second half here pins.)
    const legacy = editReducer(initialEditState(), { type: "cutChunk", startSec: 10, endSec: 14 });
    const s = editReducer(legacy, {
      type: "cutChunk",
      startSec: 10,
      endSec: 14,
      src: { startSec: 20, endSec: 24 },
    });
    expect(s.doc.cuts).toEqual([{ startSec: 10, endSec: 14, src: { startSec: 20, endSec: 24 } }]);
    const back = editReducer(s, { type: "cutChunk", startSec: 10, endSec: 14 });
    expect(back.doc.cuts).toEqual([
      { startSec: 10, endSec: 14, src: { startSec: 20, endSec: 24 } },
      { startSec: 10, endSec: 14 },
    ]);
  });

  it("restoreChunk removes an entry even when it carries a resolved src", () => {
    const withSrcOnDisk = editReducer(initialEditState(), {
      type: "load",
      doc: {
        theme: {},
        scenes: {},
        captions: {},
        splits: [],
        cuts: [{ startSec: 10, endSec: 14, src: { startSec: 43.4, endSec: 47.9 } }],
      },
    });
    const s = editReducer(withSrcOnDisk, { type: "restoreChunk", index: 0 });
    expect(s.doc.cuts).toEqual([]);
  });

  // The other half of the seam-coincidence fix: with BOTH a src-anchored
  // and a src-less entry sharing one window, restoreChunk must remove
  // EXACTLY the one its caller means — Timeline's seam passes the applied
  // entry's own index, Inspector's band Restore passes the src-less one's.
  // The ORIGINAL window-filter implementation would have deleted BOTH from
  // either click.
  it("restoreChunk by index removes exactly ONE of two entries sharing a window, never its sibling", () => {
    const doc = {
      theme: {},
      scenes: {},
      captions: {},
      splits: [],
      cuts: [
        { startSec: 10, endSec: 15, src: { startSec: 43.4, endSec: 48.4 } }, // index 0: the seam
        { startSec: 10, endSec: 15 }, // index 1: the band
      ],
    };
    const loaded = editReducer(initialEditState(), { type: "load", doc });

    // The seam's Restore (index 0) removes only the applied entry.
    const seamRestored = editReducer(loaded, { type: "restoreChunk", index: 0 });
    expect(seamRestored.doc.cuts).toEqual([{ startSec: 10, endSec: 15 }]);

    // The band's Restore (index 1) removes only the fresh entry.
    const bandRestored = editReducer(loaded, { type: "restoreChunk", index: 1 });
    expect(bandRestored.doc.cuts).toEqual([
      { startSec: 10, endSec: 15, src: { startSec: 43.4, endSec: 48.4 } },
    ]);
  });
});

describe("scene splits (R16 §61)", () => {
  /** One take long enough to survive two splits and `SPLIT_MIN_PIECE_SEC`. */
  const splitTarget = (): SceneCue =>
    ({ id: "scene-0", kind: "plain", layout: "full-bleed", startSec: 0, endSec: 10 }) as SceneCue;

  it("addSplit stores sorted, dedupes within a millisecond", () => {
    let s = editReducer(initialEditState(), { type: "addSplit", at: 7.5 });
    s = editReducer(s, { type: "addSplit", at: 2.25 });
    expect(s.doc.splits.map((x) => x.at)).toEqual([2.25, 7.5]);
    // Every split leaves here NAMEABLE. The exact value is §137's business
    // (`legacySplitId`), but an empty id would name the half `scene-0@` and
    // is only caught by the server's `safeParse` on Save, as a 400.
    expect(s.doc.splits.every((x) => x.id.length > 0)).toBe(true);
    // A repeated ⌘B on the same paused frame is one decision.
    expect(editReducer(s, { type: "addSplit", at: 7.5004 })).toBe(s);
  });

  it("a re-anchored split's old time coming round again gets its OWN id (§137)", () => {
    // The four-step field sequence: ⌘B at 1.2s mints `{at: 1.2, id: "1200"}`;
    // a 0.6s cut re-anchors it to `{at: 0.6, id: "1200"}` (the id is data now
    // and deliberately does NOT move); the user then presses ⌘B at 1.2s
    // again. The `.at` dedupe cannot see the collision — 0.6 is nowhere near
    // 1.2 — so a time-derived id would mint a SECOND "1200" and `splitCues`
    // would emit two cues both named `scene-0@1200`. `dropHiddenCues` filters
    // by exact id, so deleting one of those halves deletes both.
    let s = editReducer(initialEditState(), {
      type: "load",
      doc: OverrideDocSchema.parse({ splits: [{ at: 0.6, id: "1200" }] }),
    });
    s = editReducer(s, { type: "addSplit", at: 1.2 });

    expect(s.doc.splits).toHaveLength(2);
    expect(new Set(s.doc.splits.map((x) => x.id)).size).toBe(2);

    const halves = splitCues([splitTarget()], atSplitPoints(s.doc.splits));
    expect(halves).toHaveLength(3);
    expect(new Set(halves.map((c) => c.id)).size).toBe(3);
  });

  it("splits undo like any other edit", () => {
    let s = editReducer(initialEditState(), { type: "addSplit", at: 7.5 });
    s = editReducer(s, { type: "undo" });
    expect(s.doc.splits).toEqual([]);
  });
});

describe("setGraphicsHidden", () => {
  it("hide writes graphicsHidden: true as one undo-able commit", () => {
    const s = editReducer(initialEditState(), { type: "setGraphicsHidden", hidden: true });
    expect(s.doc.graphicsHidden).toBe(true);
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(1);
  });

  it("show deletes the key rather than writing false", () => {
    let s = editReducer(initialEditState(), { type: "setGraphicsHidden", hidden: true });
    s = editReducer(s, { type: "setGraphicsHidden", hidden: false });
    expect("graphicsHidden" in s.doc).toBe(false);
  });

  it("no-op guard both ways and leaves scenes untouched", () => {
    const fresh = initialEditState();
    expect(editReducer(fresh, { type: "setGraphicsHidden", hidden: false })).toBe(fresh);
    const hidden = editReducer(fresh, { type: "setGraphicsHidden", hidden: true });
    expect(editReducer(hidden, { type: "setGraphicsHidden", hidden: true })).toBe(hidden);
    expect(hidden.doc.scenes).toEqual(fresh.doc.scenes);
  });
});

describe("resizeCut", () => {
  const withCut = () =>
    editReducer(initialEditState(), {
      type: "cutChunk",
      startSec: 5,
      endSec: 6,
      src: { startSec: 10, endSec: 12 },
    });

  it("moves a src-anchored cut's source range as one undo-able commit", () => {
    const s0 = withCut();
    const s = editReducer(s0, { type: "resizeCut", index: 0, src: { startSec: 9.5, endSec: 12 } });
    expect(s.doc.cuts[0]!.src).toEqual({ startSec: 9.5, endSec: 12 });
    expect(s.past.length).toBe(s0.past.length + 1);
  });

  it("refuses unknown index, legacy cut, inverted range, and no-op", () => {
    const s0 = withCut();
    expect(editReducer(s0, { type: "resizeCut", index: 3, src: { startSec: 1, endSec: 2 } })).toBe(
      s0,
    );
    expect(
      editReducer(s0, { type: "resizeCut", index: 0, src: { startSec: 12, endSec: 11 } }),
    ).toBe(s0);
    expect(
      editReducer(s0, { type: "resizeCut", index: 0, src: { startSec: 10, endSec: 12 } }),
    ).toBe(s0);
    const legacy = editReducer(initialEditState(), { type: "cutChunk", startSec: 5, endSec: 6 });
    expect(
      editReducer(legacy, { type: "resizeCut", index: 0, src: { startSec: 1, endSec: 2 } }),
    ).toBe(legacy);
  });
});

describe("source-anchored take looks reducer actions and refusals", () => {
  const lookState = () =>
    editReducer(initialEditState(), {
      type: "load",
      doc: { ...initialEditState().doc, takeLooks: [] },
    });

  it("patchTakeLook and clearTakeLookFields write, no-op guard, and undo cleanly", () => {
    const s0 = lookState();
    expect(s0.loadCount).toBe(1);
    const s1 = editReducer(s0, {
      type: "patchTakeLook",
      ranges: [{ srcIn: 10, srcOut: 15 }],
      patch: { video: { scale: 1.5 } },
    });
    expect(s1.doc.takeLooks).toHaveLength(1);
    expect(
      editReducer(s1, {
        type: "patchTakeLook",
        ranges: [{ srcIn: 10, srcOut: 15 }],
        patch: { video: { scale: 1.5 } },
      }),
    ).toBe(s1);
    const s2 = editReducer(s1, {
      type: "clearTakeLookFields",
      ranges: [{ srcIn: 10, srcOut: 15 }],
      fields: ["video"],
    });
    expect(s2.doc.takeLooks).toEqual([]);
    expect(
      editReducer(s2, {
        type: "clearTakeLookFields",
        ranges: [{ srcIn: 10, srcOut: 15 }],
        fields: ["video"],
      }),
    ).toBe(s2);
  });

  it("refuses id-keyed look writes on take keys in look mode and range writes in legacy mode", () => {
    const s0 = lookState();
    const r1 = editReducer(s0, { type: "patchVideo", sceneId: "take-1", patch: { scale: 2 } });
    expect(r1.dirty).toBe(false);
    expect(r1.lastRefusal?.message).toBe(REFUSED_LOOK_WRITE);
    expect(unseenRefusal(r1.lastRefusal, 0)).toBe(REFUSED_LOOK_WRITE);
    expect(unseenRefusal(r1.lastRefusal, r1.lastRefusal!.seq)).toBeNull();

    const legacy = initialEditState();
    const r2 = editReducer(legacy, {
      type: "patchTakeLook",
      ranges: [{ srcIn: 0, srcOut: 5 }],
      patch: { video: { scale: 2 } },
    });
    expect(r2.dirty).toBe(false);
    expect(r2.lastRefusal?.message).toBe(REFUSED_LEGACY_LOOK);
  });

  it("patchCaptionStyleAll in look mode filters take ids and updates takeRanges in one commit", () => {
    const s0 = lookState();
    const s1 = editReducer(s0, {
      type: "patchCaptionStyleAll",
      sceneIds: ["scene-1", "take-1"],
      takeRanges: [[{ srcIn: 0, srcOut: 5 }]],
      y: 0.72,
      scale: 1.2,
    });
    expect(s1.doc.scenes["scene-1"]?.captionY).toBe(0.72);
    expect(s1.doc.scenes["take-1"]).toBeUndefined();
    expect(s1.doc.takeLooks).toHaveLength(1);
    expect(s1.past).toHaveLength(1);
  });

  it("addSplit flags ownFraming only on legacy docs, never on look-mode docs", () => {
    const legacy = editReducer(initialEditState(), {
      type: "patchVideo",
      sceneId: "take-1",
      patch: { scale: 1.4 },
    });
    const legacySplit = editReducer(legacy, {
      type: "addSplit",
      at: 5,
      src: 5,
      targetId: "take-1",
    });
    expect(legacySplit.doc.splits[0]?.ownFraming).toBe(true);
    const halfKey = `take-1@${legacySplit.doc.splits[0]!.id}`;
    expect(legacySplit.doc.scenes[halfKey]?.video).toEqual({ scale: 1.4 });

    const look = editReducer(lookState(), { type: "addSplit", at: 5, src: 5, targetId: "take-1" });
    expect(look.doc.splits[0]?.ownFraming).toBeUndefined();
  });
});

describe("setCaptionTheme (the global Captions theme select)", () => {
  it("stores a preset id and DELETES the key on undefined", () => {
    let s = editReducer(initialEditState(), { type: "setCaptionTheme", value: "founder" });
    expect(s.doc.captionTheme).toBe("founder");
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "setCaptionTheme", value: undefined });
    expect("captionTheme" in s.doc).toBe(false);
  });

  it("no-op guards: re-committing the current state mints no undo step", () => {
    const fresh = initialEditState();
    expect(editReducer(fresh, { type: "setCaptionTheme", value: undefined })).toBe(fresh);
    const themed = editReducer(fresh, { type: "setCaptionTheme", value: "punch" });
    expect(editReducer(themed, { type: "setCaptionTheme", value: "punch" })).toBe(themed);
  });

  it("undo/redo walk the theme change and schema round-trips cleanly", () => {
    let s = editReducer(initialEditState(), { type: "setCaptionTheme", value: "boxed" });
    expect(OverrideDocSchema.safeParse(s.doc).success).toBe(true);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionTheme).toBeUndefined();
    s = editReducer(s, { type: "redo" });
    expect(s.doc.captionTheme).toBe("boxed");
  });
});
