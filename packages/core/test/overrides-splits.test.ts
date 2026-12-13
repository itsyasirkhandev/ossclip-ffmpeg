import { describe, expect, it } from "vite-plus/test";
import {
  OverrideDocSchema,
  applyCaptionEdits,
  applyOverrides,
  atSplitPoints,
  captionKeyFor,
  legacySplitId,
  migrateCaptionKeys,
  mintSplitId,
  splitCues,
  splitThenDropHidden,
} from "../src/overrides";
import type { CaptionLine } from "../src/captions";
import type { SceneCue } from "../src/scene-schema";

const cue = (id: string): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "CODE CHURN", value: "861%", inverted: false },
  startSec: 0,
  endSec: 5,
});

describe("stable split ids (§137)", () => {
  const cue = (id: string, startSec: number, endSec: number): SceneCue =>
    ({ id, startSec, endSec }) as SceneCue;

  it("a legacy numeric split parses into {at, id} with the id derived from its ORIGINAL ms", () => {
    // Load-bearing: an existing overrides.json has `scene-0@600` hidden, and
    // that key must still match after the upgrade.
    const doc = OverrideDocSchema.parse({ splits: [0.6] });
    expect(doc.splits).toEqual([{ at: 0.6, id: "600" }]);
  });

  it("names the second half from the id, not from the split time", () => {
    const out = splitCues([cue("scene-0", 0, 6)], [{ at: 0.6, id: "600" }]);
    expect(out.map((c) => c.id)).toEqual(["scene-0", "scene-0@600"]);
  });

  it("re-anchoring the split time does NOT rename the half — the field-case fix", () => {
    // Same id, moved earlier by a re-cut. The half keeps its name, so a
    // `hidden` override on it survives.
    const out = splitCues([cue("scene-0", 0, 6)], [{ at: 1.2, id: "600" }]);
    expect(out.map((c) => c.id)).toEqual(["scene-0", "scene-0@600"]);
    expect(out[1]!.startSec).toBeCloseTo(1.2, 3);
  });

  it("derives a half id from the ROOT id, never chaining", () => {
    const out = splitCues(
      [cue("take-0", 0, 10)],
      [
        { at: 3, id: "3000" },
        { at: 6, id: "6000" },
      ],
    );
    expect(out.map((c) => c.id)).toEqual(["take-0", "take-0@3000", "take-0@6000"]);
  });

  it("still hides the half the user deleted, matched by the stable id", () => {
    const doc = OverrideDocSchema.parse({
      splits: [{ at: 1.2, id: "600" }],
      scenes: { "scene-0@600": { hidden: true } },
    });
    const { cues, hidden } = splitThenDropHidden([cue("scene-0", 0, 6)], doc);
    expect(cues.map((c) => c.id)).toEqual(["scene-0"]);
    expect(hidden).toEqual(["scene-0@600"]);
  });
});

describe("minting a split id (§137)", () => {
  it("mints exactly the legacy id when nothing holds it — a first split is unchanged", () => {
    expect(mintSplitId(1.2, [])).toBe("1200");
    expect(mintSplitId(1.2, [{ at: 4, id: "4000" }])).toBe("1200");
    // Same derivation `legacySplitId` guarantees for the migration, so a
    // split made today and one upgraded from disk are named alike.
    expect(mintSplitId(0.6, [])).toBe(legacySplitId(0.6));
  });

  it("disambiguates against a RE-ANCHORED split that still holds that id", () => {
    // The whole point of §137 is that `id` does NOT move with `at`, so the
    // time a split was minted from can come round again.
    expect(mintSplitId(1.2, [{ at: 0.6, id: "1200" }])).toBe("1200-2");
    expect(
      mintSplitId(1.2, [
        { at: 0.6, id: "1200" },
        { at: 0.9, id: "1200-2" },
      ]),
    ).toBe("1200-3");
  });

  it("is deterministic — the same doc mints the same id every time", () => {
    // Persisted data: a random or clock-derived suffix would make a half's
    // name unreproducible, which is the property this whole task restored.
    const existing = [{ at: 0.6, id: "1200" }];
    expect(mintSplitId(1.2, existing)).toBe(mintSplitId(1.2, existing));
  });
});

describe("split times are parsed, never coerced (§137)", () => {
  it('REFUSES a non-finite split time instead of deriving `id: "Infinity"`', () => {
    // `1e400` is how a non-finite number actually reaches us: JSON has no
    // Infinity literal, but an overflowing one parses to it. `nonnegative()`
    // alone admits it, and the derived id would be the string "Infinity" —
    // one shared name for every such split, the same garbage-key failure
    // `captionKeyFor` refuses for caption words.
    expect(() => OverrideDocSchema.parse(JSON.parse('{"splits":[1e400]}'))).toThrow();
    expect(() =>
      OverrideDocSchema.parse({ splits: [{ at: Number.POSITIVE_INFINITY, id: "1200" }] }),
    ).toThrow();
    expect(() => OverrideDocSchema.parse({ splits: [{ at: Number.NaN, id: "1200" }] })).toThrow();
  });
});

import { backfillSrcStart } from "../src/captions";
import type { KeptSpan } from "../src/timemap";

/**
 * The bug this whole section exists for, replayed on the data it happened to.
 *
 * Everything above tests the machinery a piece at a time; this is the field
 * case itself — the user's own `overrides.json.bak` and the `spans` and word
 * timings from the same workdir's `render-props.json`, so a regression shows
 * up as THIS user's edits vanishing again rather than as an abstract failure.
 */
describe("§137 field case: Starship V2-e89a046b, 2026-08-12", () => {
  /**
   * The caption words as they stood AFTER the user's 0.6s cut, from the
   * workdir's render-props.json — `[text, outputStart]`, in order, starts
   * rounded to 0.1ms (keys are millisecond-quantised, so the rounding cannot
   * reach an assertion). The real file splits these across 28 lines; the
   * migration and the apply both flatten (`lines.flatMap`), so the grouping is
   * not what this test is about and one line keeps the fixture readable.
   *
   * Two facts do the work: the cut removed the word "batch," that used to sit
   * at index 0, so EVERY stored index is one too high, and no word carries a
   * `srcStart` at all — the file predates the field.
   */
  const WORDS: Array<[string, number]> = [
    ["status", 0],
    ["edge,", 1.1225],
    ["power", 2.4725],
    ["shell", 2.5025],
    ["and", 2.6325],
    ["fish.", 3.4025],
    ["This", 3.6325],
    ["Starship", 3.7369],
    ["59,000", 3.8565],
    ["stars", 5.3665],
    ["on", 5.7265],
    ["GitHub.", 6.3265],
    ["And", 6.7265],
    ["this", 6.9765],
    ["is", 7.3065],
    ["what", 7.4665],
    ["it", 7.8565],
    ["looks", 7.9565],
    ["like", 8.3665],
    ["when", 8.7265],
    ["I'm", 8.9665],
    ["running", 9.3665],
    ["it", 9.5865],
    ["on", 9.7265],
    ["my", 10.2265],
    ["terminals.", 10.7265],
    ["So", 10.7765],
    ["whether", 10.8965],
    ["it's", 11.5065],
    ["Windows,", 11.8565],
    ["Mac,", 12.6965],
    ["Linux,", 13.2065],
    ["it", 13.7265],
    ["looks", 13.9565],
    ["the", 14.5365],
    ["same.", 14.9965],
    ["you", 15.6188],
    ["the", 15.6696],
    ["grid", 16.0096],
    ["branch,", 16.2296],
    ["node", 16.8796],
    ["version,", 17.4196],
    ["Python", 17.8796],
    ["version", 18.1496],
    ["at", 18.4596],
    ["a", 18.5496],
    ["glance.", 18.5896],
    ["And", 18.8796],
    ["every", 19.1796],
    ["prompt", 19.6996],
    ["has", 20.3196],
    ["the", 20.7196],
    ["same", 20.9396],
    ["shell.", 21.5196],
    ["Comment", 21.8796],
    ["Starship", 22.2696],
    ["to", 22.7196],
    ["get", 22.8396],
    ["the", 23.0096],
    ["link", 23.1696],
    ["in", 23.3896],
    ["your", 23.4996],
    ["DM.", 23.7196],
  ];

  /** The same file's `spans` — three kept ranges, i.e. two earlier cuts plus this one. */
  const SPANS: KeptSpan[] = [
    { srcIn: 2.3675, srcOut: 6.104438, outIn: 0, outOut: 3.736938 },
    { srcIn: 7.010437, srcOut: 18.89225, outIn: 3.736938, outOut: 15.618751 },
    { srcIn: 19.739188, srcOut: 28.604, outIn: 15.618751, outOut: 24.483563 },
  ];

  /** `overrides.json.bak`'s `captions`, verbatim — the four retypes that vanished. */
  const SAVED = {
    "0": { text: "The same prompt for bash,", was: "batch," },
    "1": { text: "zsh", was: "status" },
    "2": { text: ",", was: "edge," },
    "39": { text: "git", was: "grid" },
  };

  /** As the editor loads them: no `srcStart` on any word, past the cast. */
  const legacyLines = [
    {
      start: WORDS[0]![1],
      end: 24.4836,
      words: WORDS.map(([text, start], i) => ({ text, start, end: WORDS[i + 1]?.[1] ?? 24.4836 })),
    },
  ] as unknown as CaptionLine[];

  it("recovers three of the four retypes a 0.6s cut orphaned, and NAMES the fourth", () => {
    const lines = backfillSrcStart(legacyLines, SPANS);

    const { edits, unresolved } = migrateCaptionKeys(SAVED, lines);

    // Every stored index is one too high, and every one of these was proven
    // wrong at its own position and then found one word earlier.
    expect(edits).toEqual({
      w2368: { text: "zsh", was: "status" },
      w3490: { text: ",", was: "edge," },
      w20130: { text: "git", was: "grid" },
    });
    // "batch," is the word the cut actually removed, so there is nothing to
    // re-anchor it to. Reported by name and reason — silence here is what let
    // the original bug reach a rendered video.
    expect(unresolved).toEqual([{ key: "0", was: "batch,", reason: "not-found" }]);

    const { lines: out, dropped } = applyCaptionEdits(lines, edits);
    const words = out.flatMap((l) => l.words).map((w) => w.text);
    expect(words[0]).toBe("zsh");
    expect(words[1]).toBe(",");
    expect(words[38]).toBe("git");
    // The migration already refused everything it could not place, so nothing
    // may fall out on the apply side too.
    expect(dropped).toEqual([]);
  });

  it("still matches the deleted half the user saved — `scene-0@600` after the upgrade", () => {
    // The other key space. The doc names its hidden half `scene-0@600`, and
    // the split it was named after is a bare `0.6`; the upgrade has to derive
    // exactly "600" or the deletion silently stops applying — this file is why
    // `legacySplitId` reproduces the ORIGINAL output milliseconds. Where the
    // re-anchor then MOVES that split is recut.test.ts's half of the case.
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0@600": { hidden: true } },
      splits: [0.6],
    });

    expect(doc.splits).toEqual([{ at: 0.6, id: "600" }]);
    expect(Object.keys(doc.scenes)).toContain(`scene-0@${doc.splits[0]!.id}`);
  });
});

describe("cleanup (the veto layer over the automatic cutlist, cut review step 3)", () => {
  it("absent defaults to empty choices — the splits/cuts optional-with-default shape", () => {
    const doc = OverrideDocSchema.parse({});
    expect(doc.cleanup).toEqual({ reasons: {}, kept: [], dismissed: [] });
  });

  it("a written veto round-trips: only false is ever written, true is tolerated and means default", () => {
    const doc = OverrideDocSchema.parse({
      cleanup: { reasons: { pause: false, retake: true }, kept: [{ srcIn: 12.4, srcOut: 13.1 }] },
    });
    expect(doc.cleanup.reasons.pause).toBe(false);
    // Tolerated on disk (a hand edit, or an older writer) — parsed, kept,
    // and inert: vetoedRemovals only ever tests `=== false`.
    expect(doc.cleanup.reasons.retake).toBe(true);
    expect(doc.cleanup.kept).toEqual([{ srcIn: 12.4, srcOut: 13.1 }]);
  });

  it("a typo'd reason key refuses loudly — parse, never coerce (the --source-fit containn rule)", () => {
    expect(OverrideDocSchema.safeParse({ cleanup: { reasons: { pauses: false } } }).success).toBe(
      false,
    );
  });

  it("kept ranges are validated numbers — a string srcIn must refuse, not NaN its way into a veto", () => {
    expect(
      OverrideDocSchema.safeParse({ cleanup: { kept: [{ srcIn: "12.4", srcOut: 13.1 }] } }).success,
    ).toBe(false);
    expect(
      OverrideDocSchema.safeParse({ cleanup: { kept: [{ srcIn: -1, srcOut: 2 }] } }).success,
    ).toBe(false);
  });

  it("a partial cleanup object fills the missing half — reasons alone, kept alone", () => {
    expect(
      OverrideDocSchema.parse({ cleanup: { reasons: { filler: false } } }).cleanup.kept,
    ).toEqual([]);
    expect(
      OverrideDocSchema.parse({ cleanup: { kept: [{ srcIn: 1, srcOut: 2 }] } }).cleanup.reasons,
    ).toEqual({});
  });
});
