import { describe, expect, it } from "vitest";
import { OverrideDocSchema, applyCaptionEdits, applyOverrides } from "../src/overrides";
import type { SceneCue } from "../src/scene-schema";

const cue = (id: string): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "CODE CHURN", value: "861%", inverted: false },
  startSec: 0,
  endSec: 5,
});

describe("pip override (R14 §52)", () => {
  it("lands on the cue like the video override does", () => {
    const doc = OverrideDocSchema.parse({
      scenes: { "scene-0": { layout: "pip-bubble", pip: { cornerRadius: 0.4, x: 0.1, y: 0.6 } } },
    });
    const { cues } = applyOverrides([cue("scene-0")], doc);
    expect(cues[0]!.pip).toEqual({ cornerRadius: 0.4, x: 0.1, y: 0.6 });
  });

  it("rejects out-of-range values — hand-editable data is validated", () => {
    expect(
      OverrideDocSchema.safeParse({ scenes: { s: { pip: { cornerRadius: 1.5 } } } }).success,
    ).toBe(false);
    expect(OverrideDocSchema.safeParse({ scenes: { s: { pip: { x: -0.2 } } } }).success).toBe(
      false,
    );
  });
});

describe("colorGrade (doc-global grade, or false to disable the config's)", () => {
  it("an old overrides.json parses unchanged, with no colorGrade defaulted in", () => {
    // captionsHidden's back-compat contract, one key later: optional with NO
    // default, so a round-trip through the schema can't grow the user's file.
    const doc = OverrideDocSchema.parse({ theme: { accent: "#FFE14D" } });
    expect(doc.colorGrade).toBeUndefined();
    expect("colorGrade" in doc).toBe(false);
  });

  it("accepts the ColorGrade shape and the explicit false", () => {
    expect(
      OverrideDocSchema.parse({ colorGrade: { preset: "punchy", intensity: 0.5 } }).colorGrade,
    ).toEqual({ preset: "punchy", intensity: 0.5 });
    // Unlike captionsHidden, an explicit false is MEANINGFUL and kept: it
    // disables a config-level default grade, which deleting the key cannot.
    expect(OverrideDocSchema.parse({ colorGrade: false }).colorGrade).toBe(false);
  });

  it("rejects a malformed grade — hand-editable data is validated", () => {
    // ColorGradeSchema's own rules apply through the union: exactly one of
    // preset/lut, and no invented switch values.
    expect(OverrideDocSchema.safeParse({ colorGrade: {} }).success).toBe(false);
    expect(
      OverrideDocSchema.safeParse({ colorGrade: { preset: "mono", lut: "a.cube" } }).success,
    ).toBe(false);
    expect(OverrideDocSchema.safeParse({ colorGrade: true }).success).toBe(false);
  });

  it("an unknown preset id passes the SCHEMA — the consumer's fall-through catches it", () => {
    // Deliberate: the schema can't list what exists without going stale, and
    // failing the whole doc over one stale grade would cost the user their
    // entire edit layer. resolveColorGrade warns and the next layer applies.
    expect(OverrideDocSchema.safeParse({ colorGrade: { preset: "nope" } }).success).toBe(true);
  });
});

describe("captionsHidden (doc-global captions OFF switch)", () => {
  // Back-compat is the schema's contract: every overrides.json written
  // before this key existed must parse EXACTLY as it always did — no new
  // key defaulted in, so a round-trip through the schema can't grow the
  // user's file.
  it("an old overrides.json parses unchanged, with no captionsHidden defaulted in", () => {
    const doc = OverrideDocSchema.parse({
      theme: { accent: "#FFE14D" },
      scenes: { "scene-0": { props: { value: "1%" } } },
    });
    expect(doc.captionsHidden).toBeUndefined();
    expect("captionsHidden" in doc).toBe(false);
  });

  it("an old overrides.json parses unchanged, with no sfx slot defaulted in either", () => {
    // The same contract one key later (Phase 3, 2026-08-29): the `sfx` layer
    // is optional-with-NO-default for `captionsHidden`'s reason, so a doc
    // written before sound effects existed round-trips byte-identically —
    // ⌘S in the editor must not grow the user's file a key they never used.
    const before = {
      theme: { accent: "#FFE14D" },
      scenes: { "scene-0": { props: { value: "1%" } } },
      captions: { w500: { text: "escape", was: "scape" } },
      splits: [{ at: 1.2, id: "1200" }],
      cuts: [{ startSec: 3, endSec: 4 }],
    };
    const doc = OverrideDocSchema.parse(before);
    expect(doc.sfx).toBeUndefined();
    expect("sfx" in doc).toBe(false);
    // Every pre-existing key still reads exactly as it did (the theme's own
    // token defaults are ThemeSchema's, and predate all of this).
    expect(doc.theme.accent).toBe("#FFE14D");
    expect(doc.captions).toEqual(before.captions);
    expect(doc.splits).toEqual([{ at: 1.2, src: undefined, id: "1200" }]);
    expect(doc.cuts).toEqual(before.cuts);
    // And what the editor writes back carries no `sfx` either.
    expect(JSON.parse(JSON.stringify(doc))).not.toHaveProperty("sfx");
  });

  it("accepts a boolean and nothing else — hand-editable data is validated", () => {
    expect(OverrideDocSchema.parse({ captionsHidden: true }).captionsHidden).toBe(true);
    expect(OverrideDocSchema.parse({ captionsHidden: false }).captionsHidden).toBe(false);
    // parse-don't-coerce: a typo'd "yes" must refuse loudly, never coerce.
    expect(OverrideDocSchema.safeParse({ captionsHidden: "yes" }).success).toBe(false);
  });
});

import {
  captionAnchorOf,
  captionEditsToKeep,
  captionKeyFor,
  migrateCaptionKeys,
  MIGRATION_SEARCH_RADIUS,
} from "../src/overrides";
import type { CaptionLine, CaptionWord } from "../src/captions";

describe("source-anchored caption keys (§137)", () => {
  const line = (...ws: Array<[string, number]>): CaptionLine => ({
    words: ws.map(([text, srcStart], i) => ({ text, start: i, end: i + 1, srcStart })),
    start: 0,
    end: ws.length,
  });

  it("captionKeyFor is millisecond-quantised source time", () => {
    expect(captionKeyFor(2.5)).toBe("w2500");
    expect(captionKeyFor(1.7675)).toBe("w1768");
    expect(captionKeyFor(0)).toBe("w0");
  });

  it("applies an edit by source key, wherever the word has moved to", () => {
    const lines = [line(["status", 5.0], ["edge,", 6.0])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w6000: { text: "Zsh,", was: "edge," },
    });
    expect(out[0]!.words.map((w) => w.text)).toEqual(["status", "Zsh,"]);
    expect(dropped).toEqual([]);
  });

  it("still guards on `was` — a re-plan that changed the word drops the edit", () => {
    const lines = [line(["something-else", 6.0])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w6000: { text: "Zsh,", was: "edge," },
    });
    expect(out[0]!.words[0]!.text).toBe("something-else");
    expect(dropped).toEqual([{ key: "w6000", expected: "edge,", found: "something-else" }]);
  });

  it("an edit whose word the cut removed is reported, not applied", () => {
    const lines = [line(["status", 5.0])];
    const { dropped } = applyCaptionEdits(lines, { w1768: { text: "Bash,", was: "batch," } });
    expect(dropped).toEqual([{ key: "w1768", expected: "batch,", found: null }]);
  });

  it("migrates legacy positional keys by position when `was` still matches", () => {
    const lines = [line(["batch,", 1.7675], ["status", 5.0], ["edge,", 6.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "Bash,", was: "batch," }, "2": { text: "Zsh,", was: "edge," } },
      lines,
    );
    expect(edits).toEqual({
      w1768: { text: "Bash,", was: "batch," },
      w6000: { text: "Zsh,", was: "edge," },
    });
    expect(unresolved).toEqual([]);
  });

  it("RECOVERS a legacy key whose position drifted, by finding its `was` nearby", () => {
    // The field case: the cut removed "batch,", so every stored index is off
    // by one. Position 1 now holds "edge,", but the edit's `was` is "status".
    const lines = [line(["status", 5.0], ["edge,", 6.0], ["power", 7.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "1": { text: "Zsh", was: "status" } },
      lines,
    );
    expect(edits).toEqual({ w5000: { text: "Zsh", was: "status" } });
    expect(unresolved).toEqual([]);
  });

  it("refuses to guess when `was` is ambiguous nearby", () => {
    // The position must be PROVEN wrong before the search runs: key "3" holds
    // "cat", not the edit's "the", so the outward walk starts — and finds two
    // "the"s it cannot tell apart.
    const lines = [line(["the", 1.0], ["the", 2.0], ["the", 3.0], ["cat", 4.0])];
    const { edits, unresolved } = migrateCaptionKeys({ "3": { text: "a", was: "the" } }, lines);
    expect(edits).toEqual({});
    expect(unresolved).toEqual([{ key: "3", was: "the", reason: "ambiguous" }]);
  });

  it("an exact position hit WINS over an identical word nearby — it is a record, not a guess", () => {
    // Do not "fix" this back into the ambiguity rule (ruling on §137 task 2):
    // the stored index is what the editor recorded when the user made the
    // edit, and the word there BEING `was` is that record confirming itself.
    // Two more "the"s beside it are coincidence and weaken neither fact —
    // gating this on them would stop a never-drifted doc from migrating just
    // because the user edited a common word.
    const lines = [line(["the", 1.0], ["the", 2.0], ["the", 3.0])];
    const { edits, unresolved } = migrateCaptionKeys({ "1": { text: "a", was: "the" } }, lines);
    expect(edits).toEqual({ w2000: { text: "a", was: "the" } });
    expect(unresolved).toEqual([]);
  });

  it("leaves already-migrated source keys alone", () => {
    const lines = [line(["edge,", 6.0])];
    const already = { w6000: { text: "Zsh,", was: "edge," } };
    const { edits, unresolved } = migrateCaptionKeys(already, lines);
    expect(edits).toEqual(already);
    // Asserted too, or a spurious "unresolved" push would pass this test while
    // telling the user their untouched edit could not be migrated.
    expect(unresolved).toEqual([]);
  });

  it("refuses BOTH edits when two of them resolve to the same word", () => {
    // `edits` is a Record, so a migration that wrote as it went would have the
    // second edit silently overwrite the first — one of two retypes gone with
    // an EMPTY report, the exact bug this task exists to fix. "0" exact-hits
    // "the" at index 0; "5" finds "mat" at its own position, searches outward,
    // and lands on that same lone "the".
    const lines = [
      line(["the", 1.0], ["cat", 2.0], ["sat", 3.0], ["on", 4.0], ["a", 5.0], ["mat", 6.0]),
    ];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "THE", was: "the" }, "5": { text: "A-THE", was: "the" } },
      lines,
    );
    expect(edits).toEqual({});
    expect(unresolved).toEqual([
      { key: "0", was: "the", reason: "collision" },
      { key: "5", was: "the", reason: "collision" },
    ]);
  });

  it("the SOURCE-KEYED edit wins a collision with a legacy one — this plan's own halfway state", () => {
    // A doc saved before AND after this change holds both key spaces at once,
    // over the same word. Refusing both (the first cut of this function) threw
    // away the newer, current-format edit whose anchor was never in doubt —
    // §137 Task 6 review, Important 3. The legacy claim is the one retired,
    // and it is reported rather than silently dropped.
    const lines = [line(["edge,", 6.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "Zsh,", was: "edge," }, w6000: { text: "Fish,", was: "edge," } },
      lines,
    );
    expect(edits).toEqual({ w6000: { text: "Fish,", was: "edge," } });
    expect(unresolved).toEqual([{ key: "0", was: "edge,", reason: "superseded" }]);
  });

  it("a source-keyed edit wins even when the legacy claim comes from the SEARCH", () => {
    // Both routes into the same anchor have to lose to the current format, not
    // just the exact-position one: position 3 holds "cat", so "3" searches
    // outward, finds the lone "edge," and lands on w6000 — which w6000 owns.
    const lines = [line(["cat", 1.0], ["dog", 2.0], ["cow", 3.0], ["cat", 4.0], ["edge,", 6.0])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "3": { text: "Zsh,", was: "edge," }, w6000: { text: "Fish,", was: "edge," } },
      lines,
    );
    expect(edits).toEqual({ w6000: { text: "Fish,", was: "edge," } });
    expect(unresolved).toEqual([{ key: "3", was: "edge,", reason: "superseded" }]);
  });

  /**
   * The bound the whole upgrade's yield hangs off (final review, Important 2).
   * Written against the constant rather than against `8`, so changing the
   * value re-runs the same two questions instead of failing an arithmetic
   * assertion — what these pin is that there IS a boundary, that it sits
   * exactly there, and that the far side reports rather than loses.
   *
   * The fixture puts the `was` at index 0 and stores the edit at index
   * `0 + drift`, i.e. a doc whose positions are `drift` words too HIGH —
   * exactly what a cut removing `drift` caption words leaves behind.
   */
  describe(`MIGRATION_SEARCH_RADIUS (${MIGRATION_SEARCH_RADIUS})`, () => {
    /** `was` at 0, then `n` distinct filler words, all anchorable. */
    const driftLines = (n: number): CaptionLine[] => [
      line(["batch,", 1], ...Array.from({ length: n }, (_, i): [string, number] => [`w${i}`, i + 2])),
    ];
    const migrateAtDrift = (drift: number) =>
      migrateCaptionKeys(
        { [String(drift)]: { text: "bash,", was: "batch," } },
        driftLines(drift + 1),
      );

    it("recovers an edit that drifted EXACTLY the radius", () => {
      const { edits, unresolved } = migrateAtDrift(MIGRATION_SEARCH_RADIUS);
      expect(edits).toEqual({ w1000: { text: "bash,", was: "batch," } });
      expect(unresolved).toEqual([]);
    });

    it("REPORTS one word further as out-of-range — it never says the cut removed it", () => {
      // Past the radius the word is sitting on screen untouched, so the
      // `not-found` sentence ("the cut removed it") would send the user to
      // redo visible work. And `captionEditsToKeep` keeps it, so a later run
      // with less drift can still place it.
      const migration = migrateAtDrift(MIGRATION_SEARCH_RADIUS + 1);
      expect(migration.edits).toEqual({});
      expect(migration.unresolved).toEqual([
        { key: String(MIGRATION_SEARCH_RADIUS + 1), was: "batch,", reason: "out-of-range" },
      ]);
      expect(captionEditsToKeep({ [String(MIGRATION_SEARCH_RADIUS + 1)]: { text: "bash,", was: "batch," } }, migration)).toEqual({
        [String(MIGRATION_SEARCH_RADIUS + 1)]: { text: "bash,", was: "batch," },
      });
    });

    it("still says `not-found` when the word really is gone, at any distance", () => {
      // The distinction has to survive the new full scan: `out-of-range` means
      // the word EXISTS somewhere, and the field case's "batch," genuinely
      // does not.
      const { unresolved } = migrateCaptionKeys(
        { "20": { text: "bash,", was: "batch," } },
        [line(["status", 1], ["edge,", 2])],
      );
      expect(unresolved).toEqual([{ key: "20", was: "batch,", reason: "not-found" }]);
    });
  });

  it("names the cause: a word that is simply gone is `not-found`, not a collision", () => {
    // Minor 7 — the four causes need four different things from the user, and
    // one message blaming the cut sends them looking for a word that is still
    // on screen.
    const lines = [line(["status", 5.0])];
    const { edits, unresolved } = migrateCaptionKeys({ "0": { text: "Zsh", was: "gone" } }, lines);
    expect(edits).toEqual({});
    expect(unresolved).toEqual([{ key: "0", was: "gone", reason: "not-found" }]);
  });

  it("refuses two edits on words that SHARE a source instant", () => {
    // Not float trivia: `backfillSrcStart` (captions.ts:44-50) maps a seam
    // preimage and a cut-clamped word onto the same source instant by design,
    // so the recovery path manufactures duplicate keys.
    const lines = [line(["hello", 2.5], ["hello", 2.5])];
    const { edits, unresolved } = migrateCaptionKeys(
      { "0": { text: "HI", was: "hello" }, "1": { text: "YO", was: "hello" } },
      lines,
    );
    expect(edits).toEqual({});
    expect(unresolved).toEqual([
      { key: "0", was: "hello", reason: "collision" },
      { key: "1", was: "hello", reason: "collision" },
    ]);
  });

  it("applies to AT MOST ONE word when two share a key — no fan-out", () => {
    // Both round to w2500. A plain .map() rewrote both, so a word the user
    // never touched changed silently.
    const lines = [line(["hello", 2.4996], ["hello", 2.5004])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w2500: { text: "HI", was: "hello" },
    });
    expect(out[0]!.words.map((w) => w.text)).toEqual(["HI", "hello"]);
    expect(dropped).toEqual([
      { key: "w2500", expected: "hello", found: "hello", reason: "duplicate-anchor" },
    ]);
  });

  it("a shared key whose second word differs is reported, never applied twice", () => {
    // The mixed case: without the seen-check the edit was BOTH applied (to the
    // first word) and reported dropped (against the second) for one key.
    const lines = [line(["hello", 2.4996], ["goodbye", 2.5004])];
    const { lines: out, dropped } = applyCaptionEdits(lines, {
      w2500: { text: "HI", was: "hello" },
    });
    expect(out[0]!.words.map((w) => w.text)).toEqual(["HI", "goodbye"]);
    expect(dropped).toEqual([
      { key: "w2500", expected: "hello", found: "goodbye", reason: "duplicate-anchor" },
    ]);
  });

  /**
   * A pre-§137 line as the editor really loads one: NO `srcStart` at all. The
   * render-props boundary is an unvalidated cast (captions.ts:33-39), so this
   * shape typechecks as a `CaptionLine` in production too — the editor's own
   * e2e fixture (apps/editor/e2e/fixtures/workdir/render-props.json) is
   * exactly this, kept on purpose as the only checked-in legacy artefact.
   */
  const legacyLine = (...ws: Array<[string, number]>): CaptionLine => ({
    words: ws.map(([text, start]) => ({ text, start, end: start + 0.5 }) as CaptionWord),
    start: 0,
    end: ws.length,
  });

  it("a word with NO srcStart carries no edit — reported, never a white screen", () => {
    // The §137 review's field case: `captionKeyFor` throwing is right for a
    // programmer error, but the editor applies edits inside a render-time
    // useMemo with no error boundary, so throwing on a legacy FILE takes the
    // whole editor down over data that merely predates the field.
    const lines = [legacyLine(["hello", 0], ["world", 0.5])];
    const edits = { w0: { text: "HI", was: "hello" }, w500: { text: "YO", was: "world" } };
    expect(() => applyCaptionEdits(lines, edits)).not.toThrow();
    const { lines: out, dropped } = applyCaptionEdits(lines, edits);
    expect(out).toEqual(lines);
    expect(dropped).toEqual([
      { key: "w0", expected: "hello", found: null },
      { key: "w500", expected: "world", found: null },
    ]);
  });

  it("migrates nothing off unanchorable words — every edit comes back unresolved", () => {
    const lines = [legacyLine(["hello", 0], ["world", 0.5])];
    const call = () =>
      migrateCaptionKeys(
        { "0": { text: "HI", was: "hello" }, "1": { text: "YO", was: "world" } },
        lines,
      );
    expect(call).not.toThrow();
    const { edits, unresolved } = call();
    expect(edits).toEqual({});
    expect(unresolved).toEqual([
      { key: "0", was: "hello", reason: "unanchorable" },
      { key: "1", was: "world", reason: "unanchorable" },
    ]);
  });

  it("an unanchorable word found by the SEARCH is unresolved too, not a crash", () => {
    // The other way into `captionAnchorOf`: position 1 holds "cat", so the
    // exact hit misses and the outward walk runs — and the lone "hello" it
    // finds has no srcStart to key on either. Covered separately because the
    // test above only exercises the exact-hit path, which left this one
    // silently unguarded (§137 review mutation N9).
    const lines = [legacyLine(["hello", 0], ["cat", 0.5])];
    const call = () => migrateCaptionKeys({ "1": { text: "HI", was: "hello" } }, lines);
    expect(call).not.toThrow();
    expect(call().edits).toEqual({});
    expect(call().unresolved).toEqual([{ key: "1", was: "hello", reason: "unanchorable" }]);
  });

  it("REFUSES a non-finite srcStart instead of minting one `wNaN` for the whole video", () => {
    // The render-props boundary is an unvalidated cast (captions.ts:33-39), so
    // a pre-§137 file yields words with no srcStart at all. Coerced, every one
    // of them keys to "wNaN" and a single edit rewrites the entire video.
    expect(() => captionKeyFor(Number.NaN)).toThrow(/finite srcStart/);
    expect(() => captionKeyFor(undefined as unknown as number)).toThrow(/finite srcStart/);
    expect(() => captionKeyFor(Number.POSITIVE_INFINITY)).toThrow(/finite srcStart/);
  });
});

describe("captionAnchorOf — the tolerant form callers outside core must use (§137)", () => {
  const word = (srcStart: unknown): CaptionWord =>
    ({ text: "batch,", start: 1.2, end: 1.5, srcStart }) as CaptionWord;

  it("returns the same key captionKeyFor would, for an anchorable word", () => {
    expect(captionAnchorOf(word(1.7675))).toBe("w1768");
    expect(captionAnchorOf(word(1.7675))).toBe(captionKeyFor(1.7675));
  });

  it("returns null instead of throwing for every shape a pre-§137 file can hold", () => {
    // The whole reason this is exported (§137 Task 5): the editor calls it
    // from a React event handler with no error boundary above it, so the
    // throw `captionKeyFor` owes a programmer error would be a crash on any
    // workdir produced before the field existed.
    expect(captionAnchorOf(undefined)).toBeNull();
    expect(captionAnchorOf(word(undefined))).toBeNull();
    expect(captionAnchorOf(word(Number.NaN))).toBeNull();
    expect(captionAnchorOf(word(Number.POSITIVE_INFINITY))).toBeNull();
  });

  it("treats 0 as a real anchor, not as absent", () => {
    // A word at the very start of the source is anchorable; a falsy-check
    // instead of a finite-check would silently make the first word of every
    // video un-retypable.
    expect(captionAnchorOf(word(0))).toBe("w0");
  });
});

/**
 * The rule both write-backs share (final review, Critical 1). It used to be
 * `migration.edits` at each call site, which is a DELETE of every edit the
 * migration could not place — on a run the user only asked to render.
 */
describe("captionEditsToKeep — what survives a migration (§137)", () => {
  const edit = (was: string) => ({ text: was.toUpperCase(), was });

  it("keeps everything the migration placed", () => {
    const m = { edits: { w1768: edit("batch,") }, unresolved: [] };
    expect(captionEditsToKeep({ "0": edit("batch,") }, m)).toEqual({ w1768: edit("batch,") });
  });

  it("KEEPS an unresolved edit under its original key — a repair it cannot do is not a delete", () => {
    // The whole finding: next run, against a different cut, this may place.
    // Deleting it forecloses that permanently and nobody asked for a delete.
    for (const reason of ["not-found", "out-of-range", "ambiguous", "unanchorable", "collision"] as const) {
      const before = { "3": edit("batch,") };
      const m = { edits: {}, unresolved: [{ key: "3", was: "batch,", reason }] };
      expect(captionEditsToKeep(before, m)).toEqual(before);
    }
  });

  it("retires ONLY `superseded` — the one case that is not a loss", () => {
    // A newer source-keyed edit already covers that word, so keeping the older
    // legacy duplicate would re-report the same collision forever.
    const before = { "0": edit("edge,"), w6000: { text: "Fish,", was: "edge," } };
    const m = {
      edits: { w6000: { text: "Fish,", was: "edge," } },
      unresolved: [{ key: "0", was: "edge,", reason: "superseded" as const }],
    };
    expect(captionEditsToKeep(before, m)).toEqual({ w6000: { text: "Fish,", was: "edge," } });
  });

  it("never lets a preserved key overwrite a placed one", () => {
    // Structural: a preserved key is legacy (a source key always resolves to
    // itself and wins its anchor), a placed key is always `w<ms>`. Pinned so a
    // future reason that CAN carry a source key does not silently clobber.
    const before = { "0": edit("the"), "5": edit("the") };
    const m = {
      edits: { w1000: edit("the") },
      unresolved: [{ key: "5", was: "the", reason: "collision" as const }],
    };
    expect(captionEditsToKeep(before, m)).toEqual({ w1000: edit("the"), "5": edit("the") });
  });

  it("is a no-op for the ordinary already-source-keyed doc", () => {
    const before = { w6000: edit("edge,") };
    expect(captionEditsToKeep(before, { edits: before, unresolved: [] })).toEqual(before);
  });
});

