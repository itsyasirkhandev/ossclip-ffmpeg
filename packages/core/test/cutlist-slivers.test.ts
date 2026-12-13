import { describe, expect, it } from "vite-plus/test";
import { analyze } from "../src/analyze";
import { buildCutlist } from "../src/cutlist";
import { TimeMap } from "../src/timemap";
import type { Segment, Span, Transcript, Word } from "../src/schema";
/** Build words back-to-back with given (text, duration, gapAfter) triples. */
function makeWords(triples: Array<[string, number, number]>, leadIn = 0): Word[] {
  const words: Word[] = [];
  let t = leadIn;
  for (const [text, dur, gap] of triples) {
    words.push({ text, start: t, end: t + dur });
    t += dur + gap;
  }
  return words;
}

/** Acoustic silences that mirror the transcript gaps exactly (ideal detector). */
function silencesFromGaps(words: Word[], duration: number, leadIn: number): Span[] {
  const spans: Span[] = [];
  if (leadIn > 0) spans.push({ start: 0, end: words[0]!.start });
  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i]!;
    const b = words[i + 1]!;
    if (b.start - a.end > 0.05) spans.push({ start: a.end, end: b.start });
  }
  const last = words[words.length - 1]!;
  if (duration - last.end > 0.05) spans.push({ start: last.end, end: duration });
  return spans;
}

function setup(
  triples: Array<[string, number, number]>,
  opts: { leadIn?: number; tail?: number } = {},
) {
  const leadIn = opts.leadIn ?? 0;
  const words = makeWords(triples, leadIn);
  const duration = words[words.length - 1]!.end + (opts.tail ?? 0);
  const transcript: Transcript = { language: "en", words };
  const silences = silencesFromGaps(words, duration, leadIn);
  const analysis = analyze(transcript, silences, duration);
  return { transcript, analysis, duration };
}

describe("§124's fold does not eat a filler light promises to keep (fix wave final review)", () => {
  it("does not fold a lone filler between two silences at light, where removeFillers is false", () => {
    // Two acoustic silences, each independently longer than light's 1.2s
    // pauseMin (so both become their own removal via the interior-pause
    // branch), bracketing a single spoken "um" that neither silence span
    // overlaps — the field shape "…[pause] um [pause]…". At `light`,
    // `removeFillers` is false: the filler is never scheduled for removal at
    // all, so the §124 wordless-gap fold (widened by Task 6 to reach up to
    // `pauseMin`, 1.2s here) must not treat the gap holding it as wordless.
    const words: Word[] = [
      { text: "before", start: 0, end: 0.4 },
      { text: "um", start: 2.0, end: 2.2 },
      { text: "after", start: 4.0, end: 4.3 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 4.3;
    const silences: Span[] = [
      { start: 0.4, end: 1.9 }, // duration 1.5s > light's pauseMin (1.2s)
      { start: 2.3, end: 3.9 }, // duration 1.6s > light's pauseMin (1.2s)
    ];
    const analysis = analyze(transcript, silences, duration);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "light" });
    const removals = cutlist.filter((s) => s.kind === "remove");
    expect(
      removals,
      "the two silences must stay separate removals — folding them merges away the kept 'um'",
    ).toHaveLength(2);
    const survivor = cutlist.find((s) => s.kind === "keep" && s.srcIn <= 2.0 && s.srcOut >= 2.2);
    expect(
      survivor,
      "the kept sliver holding 'um' must survive — light's contract is removeFillers: false",
    ).toBeDefined();
  });

  it("still folds the same wordless-gap shape at standard, where the filler IS removed anyway", () => {
    // Same acoustic geometry, standard level: `removeFillers` is true, so
    // "um" gets its own filler removal and the whole stretch collapses to
    // one continuous cut — regression guard that the light-only carve-out
    // above doesn't change already-correct behavior at other levels.
    const words: Word[] = [
      { text: "before", start: 0, end: 0.4 },
      { text: "um", start: 2.0, end: 2.2 },
      { text: "after", start: 4.0, end: 4.3 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 4.3;
    const silences: Span[] = [
      { start: 0.4, end: 1.9 },
      { start: 2.3, end: 3.9 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "standard" });
    const removals = cutlist.filter((s) => s.kind === "remove");
    expect(removals).toHaveLength(1);
  });
});

/**
 * 2026-08-16 incident, the sliver half: after the marker-terminated blooper
 * cut, whisper's debris "And" (670.0–670.4) survived as a 0.4s worded keep
 * between the retake cut and the silence cut that followed —
 * `hasProtectedWordInside` (correctly) blocks the wordless fold, so the
 * one-word shard of an abandoned sentence shipped as a choppy blip.
 * MIN_KEEP_AFTER_RETAKE (0.35) licenses the fold ONLY when a flanking
 * removal is a `retake` cut; silence/silence worded gaps keep the full §124
 * protection.
 */
describe("worded sliver fold next to a retake cut (MIN_KEEP_AFTER_RETAKE, 2026-08-16)", () => {
  /** Retake cut, debris word, then an acoustic pause — the incident's shape. */
  function retakeThenSilence(debris: Word) {
    const words: Word[] = [
      { text: "keep", start: 0, end: 0.4 },
      { text: "Wrong", start: 1.0, end: 1.4 },
      { text: "take", start: 1.4, end: 1.8 },
      debris,
      { text: "good", start: 5.7, end: 6.1 },
      { text: "after.", start: 6.1, end: 6.5 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 6.5;
    const silences: Span[] = [{ start: debris.end, end: 5.6 }];
    const analysis = analyze(transcript, silences, duration);
    const retakes = [{ startWord: 1, endWord: 2, startSec: 1.0, endSec: 4.0 }];
    return { transcript, analysis, duration, retakes };
  }

  it("folds a worded gap ≤0.35s when the earlier flank is a retake cut — the debris word goes", () => {
    // Debris "And" 4.0–4.25; silence removal starts 4.25+0.088=4.338, so the
    // worded keep-gap after the retake cut's 4.0 end is 0.338s ≤ 0.35.
    const debris: Word = { text: "And", start: 4.0, end: 4.25 };
    const { transcript, analysis, duration, retakes } = retakeThenSilence(debris);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "standard", retakes });
    const removals = cutlist.filter((s) => s.kind === "remove");
    expect(removals, "retake cut and silence cut must fold across the debris word").toHaveLength(1);
    const map = new TimeMap(cutlist);
    expect(map.mapWord(debris), "the debris word is inside the folded cut").toBeNull();
    expect(map.mapWord(transcript.words[4]!), "the good take survives").not.toBeNull();
  });

  it("keeps a worded gap LONGER than 0.35s even next to a retake cut", () => {
    // Same geometry, debris stretched to 4.0–4.5: gap 4.0→4.588 = 0.588s.
    // Past the cap, a worded gap is content again, retake flank or not.
    const debris: Word = { text: "And", start: 4.0, end: 4.5 };
    const { transcript, analysis, duration, retakes } = retakeThenSilence(debris);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "standard", retakes });
    const removals = cutlist.filter((s) => s.kind === "remove");
    expect(removals).toHaveLength(2);
    const map = new TimeMap(cutlist);
    expect(map.mapWord(debris)).not.toBeNull();
  });

  it("folds when the retake cut is the LATER flank too", () => {
    // Mirrored order: silence removal first, then the retake cut, worded
    // 0.28s gap ("So" debris) between them — the `r.reason` arm.
    const words: Word[] = [
      { text: "before", start: 0, end: 0.4 },
      { text: "So", start: 2.0, end: 2.1 },
      { text: "Wrong", start: 2.15, end: 2.6 },
      { text: "take", start: 2.6, end: 3.0 },
      { text: "after.", start: 6.0, end: 6.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 6.4;
    const silences: Span[] = [{ start: 0.4, end: 2.0 }];
    const analysis = analyze(transcript, silences, duration);
    const retakes = [{ startWord: 2, endWord: 3, startSec: 2.15, endSec: 5.0 }];
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "standard", retakes });
    const removals = cutlist.filter((s) => s.kind === "remove");
    expect(removals).toHaveLength(1);
    const map = new TimeMap(cutlist);
    expect(map.mapWord(words[1]!), "the debris 'So' folds into the cut").toBeNull();
  });

  it("PIN: a worded gap between two SILENCE removals never folds, whatever its length", () => {
    // The §124-adjacent protection this fold must not erode: "no" sits in a
    // 0.35s worded gap between two silence cuts — no retake flank, no
    // license, the word survives.
    const words: Word[] = [
      { text: "before", start: 0, end: 0.4 },
      { text: "no", start: 4.02, end: 4.11 },
      { text: "after", start: 8.0, end: 8.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 8.4;
    const silences: Span[] = [
      { start: 0.4, end: 4.0 },
      { start: 4.13, end: 8.0 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "standard" });
    const removals = cutlist.filter((s) => s.kind === "remove");
    expect(removals, "silence/silence worded gaps stay protected").toHaveLength(2);
    const map = new TimeMap(cutlist);
    expect(map.mapWord(words[1]!)).not.toBeNull();
  });
});

describe("retake confidence plumbing (exact-prefix restart, 2026-08-16)", () => {
  const words: Word[] = [
    { text: "keep", start: 0, end: 0.4 },
    { text: "Wrong", start: 1.0, end: 1.4 },
    { text: "take.", start: 1.4, end: 1.8 },
    { text: "after.", start: 4.0, end: 4.4 },
  ];
  const transcript: Transcript = { language: "en", words };
  const duration = 4.4;
  const analysis = analyze(transcript, [], duration);
  const span = { startWord: 1, endWord: 2, startSec: 1.0, endSec: 1.8 };

  it("defaults an entry without confidence to 0.9 — the pre-existing behavior", () => {
    const cutlist = buildCutlist({
      transcript,
      analysis,
      duration,
      level: "standard",
      retakes: [span],
    });
    const retake = cutlist.find((s) => s.kind === "remove" && s.reason === "retake");
    expect(retake?.confidence).toBe(0.9);
  });

  it("honors a supplied confidence — 0.85 for an exact-prefix restart cut", () => {
    const cutlist = buildCutlist({
      transcript,
      analysis,
      duration,
      level: "standard",
      retakes: [{ ...span, confidence: 0.85 }],
    });
    const retake = cutlist.find((s) => s.kind === "remove" && s.reason === "retake");
    expect(retake?.confidence).toBe(0.85);
  });
});

describe("tight cleanup and wordless audio wedged after a take cut (9fcdff9)", () => {
  function unstampedAfterRetake(debrisEnd: number, extra: Word[] = []) {
    const words: Word[] = [
      { text: "keep", start: 0, end: 0.4 },
      { text: "Wrong", start: 1.0, end: 1.4 },
      { text: "take.", start: 1.4, end: 1.8 },
      ...extra,
      { text: "good", start: 7.0, end: 7.4 },
      { text: "after.", start: 7.4, end: 7.8 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 7.8;
    const silences: Span[] = [{ start: debrisEnd, end: 6.9 }];
    const analysis = analyze(transcript, silences, duration);
    const retakes = [{ startWord: 1, endWord: 2, startSec: 1.0, endSec: 4.0 }];
    return { transcript, analysis, duration, retakes };
  }
  const removed = (cutlist: Segment[]) => cutlist.filter((s) => s.kind === "remove");

  it("tight closes the hesitations aggressive leaves in", () => {
    const { transcript, analysis, duration } = setup([
      ["which", 0.3, 0.4],
      ["is", 0.3, 0],
    ]);
    const agg = buildCutlist({ transcript, analysis, duration, level: "aggressive" });
    const tight = buildCutlist({ transcript, analysis, duration, level: "tight" });
    expect(agg.filter((s) => s.kind === "remove")).toHaveLength(0);
    const rem = tight.filter((s) => s.kind === "remove");
    expect(rem).toHaveLength(1);
    expect(rem[0]!.reason).toBe("pause");
    expect(new TimeMap(tight).outputDuration).toBeCloseTo(duration - (0.4 - 0.18), 6);
  });

  it("folds 0.39 s of unstamped audio between a retake cut and a pause cut, at every level that cuts", () => {
    for (const level of ["light", "standard", "aggressive", "tight"] as const) {
      const { transcript, analysis, duration, retakes } = unstampedAfterRetake(4.3);
      const cutlist = buildCutlist({ transcript, analysis, duration, level, retakes });
      expect(removed(cutlist), level).toHaveLength(1);
      expect(removed(cutlist)[0]!.srcIn, level).toBeCloseTo(1.0, 6);
      expect(removed(cutlist)[0]!.srcOut, level).toBeGreaterThan(6);
    }
  });

  it("folds for a spoken-marker cut exactly as for an inferred retake", () => {
    const { transcript, analysis, duration, retakes } = unstampedAfterRetake(4.3);
    const cutlist = buildCutlist({
      transcript,
      analysis,
      duration,
      level: "tight",
      bloops: retakes,
    });
    expect(removed(cutlist)).toHaveLength(1);
  });

  it("still folds after the take cut merged with a LONGER silence and reads `silence`", () => {
    const words: Word[] = [
      { text: "keep", start: 0, end: 0.4 },
      { text: "Wrong", start: 9.0, end: 9.4 },
      { text: "take.", start: 9.4, end: 9.8 },
      { text: "good", start: 13.0, end: 13.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 13.4;
    const silences: Span[] = [
      { start: 0.4, end: 9.0 },
      { start: 10.6, end: 12.9 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const retakes = [{ startWord: 1, endWord: 2, startSec: 9.0, endSec: 10.2 }];
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "tight", retakes });
    expect(removed(cutlist)).toHaveLength(1);
    expect(removed(cutlist)[0]!.reason).toBe("silence");
  });

  it("keeps wordless audio longer than a second: that is not a dropped marker", () => {
    const { transcript, analysis, duration, retakes } = unstampedAfterRetake(5.3);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "tight", retakes });
    expect(removed(cutlist)).toHaveLength(2);
  });

  it("keeps the gap when the transcript has a word in it", () => {
    const said: Word = { text: "Honestly", start: 4.0, end: 4.6 };
    const { transcript, analysis, duration, retakes } = unstampedAfterRetake(4.6, [said]);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "tight", retakes });
    expect(new TimeMap(cutlist).mapWord(said)).not.toBeNull();
  });

  it("PIN: the same wordless gap between two SILENCE cuts is kept — a breath, a laugh", () => {
    const words: Word[] = [
      { text: "keep", start: 0, end: 0.4 },
      { text: "good", start: 7.0, end: 7.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 7.4;
    const silences: Span[] = [
      { start: 0.4, end: 4.0 },
      { start: 4.5, end: 6.9 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const cutlist = buildCutlist({ transcript, analysis, duration, level: "tight" });
    expect(removed(cutlist)).toHaveLength(2);
  });
});
