import { describe, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { OverrideDocSchema, TimeMap, type CaptionLine, type OverrideDoc } from "@ossclip/core";
import { reconcileCaptionEdits } from "../src/caption-report";

const IDENTITY_MAP = new TimeMap([{ srcIn: 0, srcOut: 3600, kind: "keep" }]);
const reconcile = (d: OverrideDoc, ls: readonly CaptionLine[]) =>
  reconcileCaptionEdits(d, ls, IDENTITY_MAP);

describe("reconcileCaptionEdits — the caption LINE TIMING layer (2026-08-18)", () => {
  // A PACKED pair of lines, the shape a real caption stream has: no gap
  // between them, each line starting on its first word and ending on its last
  // (`applyCaptionLineTiming`'s docstring has the measurements).
  const lines = (): CaptionLine[] => [
    {
      words: [
        { text: "status", start: 0, end: 0.6, srcStart: 5 },
        { text: "edge,", start: 0.6, end: 1, srcStart: 6 },
      ],
      start: 0,
      end: 1,
    },
    {
      words: [{ text: "here", start: 1, end: 2, srcStart: 9 }],
      start: 1,
      end: 2,
    },
  ];

  it("applies a nudge to the returned lines, logs the count, and writes the doc back untouched", () => {
    const before = OverrideDocSchema.parse({
      captionLineTiming: { w9000: { lead: -0.3, tail: 0 } },
    });
    const out = reconcile(before, lines());
    // The seam between the two lines moved, so BOTH windows did.
    expect(out.lines[1]!.start).toBeCloseTo(0.7, 10);
    expect(out.lines[0]!.end).toBeCloseTo(0.7, 10);
    expect(out.log.join("\n")).toContain("1 caption timing nudge(s) applied");
    // The write-back carries the timing layer through as-is — nudges never
    // had a positional-key era, so there is nothing for the migration to
    // touch.
    expect(out.doc.captionLineTiming).toEqual({ w9000: { lead: -0.3, tail: 0 } });
    // A nudge alone earns no write: nothing re-anchored.
    expect(out.reanchored).toBe(false);
  });

  it("applies timing AFTER hides — a nudge on a line the hides emptied reports as dropped", () => {
    // The layering contract (`applyCaptionLayers`): timing moves the seams
    // between SURVIVING lines, so a nudge whose line the hide layer removed
    // has nothing left to move — reported, never guessed at.
    const before = OverrideDocSchema.parse({
      captionWordsHidden: { w9000: { was: "here" } },
      captionLineTiming: { w9000: { lead: -0.3, tail: 0 } },
    });
    const out = reconcile(before, lines());
    expect(out.lines).toHaveLength(1);
    const log = out.log.join("\n");
    expect(log).toContain("caption timing (w9000)");
    expect(log).not.toContain("timing nudge(s) applied");
  });

  it("logs a nudge whose caption the cut removed with the caption-timing prefix, no 'null'", () => {
    const before = OverrideDocSchema.parse({
      captionLineTiming: { w99000: { lead: 0.1, tail: 0.1 } },
    });
    const out = reconcile(before, lines());
    const log = out.log.join("\n");
    expect(log).toContain("caption timing (w99000)");
    expect(log).toContain("no caption starts at that source moment");
    expect(log).not.toContain("null");
    // The failed nudge must not be counted as applied.
    expect(log).not.toContain("timing nudge(s) applied");
    // The doc keeps the entry: a run that cannot place it today is not a
    // licence to delete it (the captionEditsToKeep philosophy).
    expect(out.doc.captionLineTiming).toEqual(before.captionLineTiming);
  });

  /**
   * The count must not be able to erase itself (2026-08-19 review).
   * `applyCaptionLineTiming` pushes one `duplicate-anchor` drop per EXTRA line
   * claiming the anchor, so the old `keys - drops` arithmetic hit 0 with one
   * duplicate and went NEGATIVE with two — and the `> 0` gate then printed
   * NOTHING about a nudge that had applied. Same failure §137 already fixed
   * for retypes, which is why both now go through `appliedCaptionEditCount`.
   */
  const claimants = (n: number): CaptionLine[] => {
    // One opening line on a different anchor, then `n` lines that all start on
    // source second 9 — ms-quantised anchors really do collide
    // (captions.ts:44-50), which is why the layer has a first-claimant rule.
    const out: CaptionLine[] = [
      { words: [{ text: "status", start: 0, end: 1, srcStart: 5 }], start: 0, end: 1 },
    ];
    for (let i = 0; i < n; i++) {
      out.push({
        words: [{ text: "here", start: i + 1, end: i + 2, srcStart: 9 }],
        start: i + 1,
        end: i + 2,
      });
    }
    return out;
  };

  it("still counts a nudge whose anchor a SECOND caption also claims", () => {
    const before = OverrideDocSchema.parse({
      captionLineTiming: { w9000: { lead: -0.3, tail: 0 } },
    });
    const out = reconcile(before, claimants(2));
    // It applied — to the FIRST claimant, whose opening seam moved.
    expect(out.lines[1]!.start).toBeCloseTo(0.7, 10);
    const log = out.log.join("\n");
    expect(log).toContain("1 caption timing nudge(s) applied");
    // And the duplicate is still reported as reach, not as a failure.
    expect(log).toContain("only the first was re-timed");
  });

  it("still counts a nudge two other captions claim — the old subtraction went NEGATIVE", () => {
    const before = OverrideDocSchema.parse({
      captionLineTiming: { w9000: { lead: -0.3, tail: 0 } },
    });
    const out = reconcile(before, claimants(3));
    expect(out.lines[1]!.start).toBeCloseTo(0.7, 10);
    // `1 - 2 = -1` under the old count, which the `> 0` gate swallowed whole.
    expect(out.log.join("\n")).toContain("1 caption timing nudge(s) applied");
  });
});

/**
 * Everything above tests `reconcileCaptionEdits` in isolation. This tests that
 * `produce.ts` still CALLS it — by reading the source, which is normally the
 * wrong tool and is the right one here.
 *
 * Nothing in this repo invokes `produce()`: a behavioural test of it needs
 * ffmpeg on PATH, a real transcript, a work directory and a render, and the
 * editor's `renderflow.spec.ts` "render" is a fake child process. So no test
 * in the suite executes ANY of the three lines below (`produce.ts:1958-1961`
 * plus the gate at `:2207`). That was measured, not assumed — deleting any one
 * of them LEFT THE WHOLE SUITE GREEN, which is one line away from re-creating
 * the Critical §137 just fixed.
 *
 * And what they guard is the failure most deserving of even a crude test:
 * silent, user-visible data loss, in three distinct shapes.
 *  - No `reconcileCaptionEdits` call: a legacy doc is never migrated, so every
 *    retype shows on screen and is absent from the render.
 *  - The call, but no `overrideDoc = captionWork.doc`: WORSE than not calling
 *    it, and it typechecks, because `captionWork` is still read for its lines,
 *    its log and `reanchored`. The migration is computed and thrown away, the
 *    render still ships without the retypes — and `reanchored` is still true,
 *    so the write gate below fires, overwrites the user's `overrides.json.bak`
 *    with the UN-migrated doc and prints "re-anchored to source-time caption
 *    keys". A false success line over destroyed evidence (§137 review,
 *    Important 1).
 *  - No `captionKeysReanchored` in the write gate: the migration happens and is
 *    discarded on exit, and each further run loses a little more of it for good
 *    (a legacy key is found by the word it names, so the next re-plan that
 *    rewrites that word retires it).
 *
 * Precedent: `doctor.test.ts`'s version-literal check (R22 §113) — the same
 * shape, for the same reason. This is a stand-in, not the answer: a real
 * harness (`produce()` over the `pnpm fixture` video with `--no-render`) would
 * subsume it.
 */
describe("produce's §137 caption wiring (source-text guard)", () => {
  const src = readFileSync(new URL("../src/produce.ts", import.meta.url), "utf8");

  it("MIGRATES legacy caption keys — `reconcileCaptionEdits` is called, not just imported", () => {
    // The result must be bound to something (`= reconcileCaptionEdits(`), so
    // the import line alone cannot satisfy this.
    expect(src).toMatch(/=\s*reconcileCaptionEdits\(/);
  });

  it("ADOPTS the migrated doc — a result that is computed and not assigned is the same silence", () => {
    // The assertion above only proves the call happened. Everything downstream
    // — the render, the orphan reports, the write gate — reads `overrideDoc`,
    // so this one line is what makes the migration real. Guarded separately
    // because deleting it passes the call assertion AND typechecks: see the
    // second bullet above for what that ships.
    expect(src).toMatch(/overrideDoc\s*=\s*captionWork\.doc/);
  });

  it("WRITES the migrated doc back — the save gate is not a bare cut check", () => {
    // `cutResult.changed` alone was the gate before §137, and a caption-key
    // migration changes the doc without changing the cut, so the repaired file
    // never reached disk. Either operand order satisfies this: what must not
    // survive is one of them going missing, or the `||` narrowing to `&&`.
    // `hidesPruned` joined the gate with the §59b-revisited word delete — a
    // pruned hide is a doc change with neither a cut change nor a migration
    // behind it, the identical shape. `sceneKeysRemapped` joined with
    // handoff-edit-anchoring — a scene edit re-keyed to its anchor's new id
    // is again a doc change none of the others see — so the regex requires
    // all four.
    // `splitSrcResolved` joined with the cut-review rework — a backfilled
    // source anchor is a doc change none of the others see, same shape again.
    expect(src).toMatch(
      /if\s*\(\s*(cutResult\.changed\s*\|\|\s*captionKeysReanchored|captionKeysReanchored\s*\|\|\s*cutResult\.changed)\s*\|\|\s*hidesPruned\s*\|\|\s*sceneKeysRemapped\s*\|\|\s*splitSrcResolved\s*\|\|\s*splitHalvesChanged\s*\|\|\s*takeLooksMigrated\s*\|\|\s*splitsReconciled\s*\)/,
    );
  });

  it("PRUNES hides the final cutlist removed — `pruneHidesInsideCuts` is called AND adopted", () => {
    // Same two-part shape as the reconcile assertions above, for the same
    // reason: computing the prune and dropping the result typechecks, still
    // reads the pruned list for the log line, and ships a doc that reports
    // "the cut removed it" (`captionHideDropLine`) on every run forever —
    // the exact permanent noise the prune exists to retire.
    expect(src).toMatch(/=\s*pruneHidesInsideCuts\(/);
    expect(src).toMatch(/overrideDoc\s*=\s*hidePrune\.doc/);
  });

  it("spends the `.bak` on the CUT re-anchoring only, never on the caption one", () => {
    // Final review round 2. Gating the WRITE on work done left the marquee
    // case wide open: on the field workdir the caption migration re-anchors
    // three edits, so the gate fires with `cutResult.changed` false — and an
    // unconditional backup then copies the damaged doc over the user's only
    // pre-cut save. `refreshBackup: cutResult.changed` is the whole fix, and
    // it lives on the one line no test executes. `writeOverrideDoc`'s own
    // behaviour is tested for real in `overrides-write.test.ts`; this pins
    // that produce passes it the right flag.
    // Anchored on the closing brace, not just on the prefix: the mutation
    // that actually reintroduces the bug is `cutResult.changed ||
    // captionKeysReanchored` — i.e. the write gate copied into the backup
    // decision — and a prefix match accepts it happily. (It did, on the first
    // cut of this assertion.)
    expect(src).toMatch(/\{\s*refreshBackup:\s*cutResult\.changed\s*\}/);
    expect(src).not.toMatch(/refreshBackup:\s*true/);
  });

  it("gates that write on work DONE, never on `keysChanged`", () => {
    // Final review, Critical 2. The gate that shipped fired whenever anything
    // was unresolved, so the first produce after upgrading the field workdir
    // wrote on a run that repaired nothing — and spent `overrides.json.bak`,
    // the user's only pre-cut save, doing it. The variable is now bound to
    // `captionWork.reanchored`, and this pins that binding: a rename back to
    // the old predicate has to come past here.
    expect(src).toMatch(/captionKeysReanchored\s*=\s*captionWork\.reanchored/);
    expect(src).not.toContain("keysChanged");
  });
});
