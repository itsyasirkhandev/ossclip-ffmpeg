import { describe, expect, it } from "vite-plus/test";
import { analyze } from "../src/analyze";
import { findBloopSpans } from "../src/blooper";
import { buildCutlist } from "../src/cutlist";
import {
  HALLUCINATION_SILENCE_FRAC,
  RETAKE_SIM_THRESHOLD,
  findRetakeGroups,
  formatRetakeGroup,
} from "../src/retake";
import { TimeMap } from "../src/timemap";
import type { Span, Transcript, Word } from "../src/schema";
import { speak, wordsIn } from "./retake-test-helpers";

describe("findRetakeGroups: token matching (fuzz, §125-ghost guard)", () => {
  it("token-fuzz: an ASR mishearing of one long word still matches (Levenshtein <=1, len>=5)", () => {
    // "condition." mis-transcribed as "condiiton." — one transposition, both
    // >=5 chars, so token equality still holds and the sentence still matches.
    const { transcript, analysis } = speak(
      "That is the exit condition. That is the exit condiiton.",
    );
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
  });

  it("§125-ghost guard: no phonetic/onset matching — same-onset unrelated sentences never group", () => {
    // The exact §125 shape, ported to the retake detector: same opening
    // sound, unrelated content. soundsSimilar("builds", "blooper") was the
    // bug; this detector must never reach for it at all.
    const { transcript, analysis } = speak(
      "Blooper stories are always funny to hear. Builders start their day early every morning.",
    );
    expect(findRetakeGroups(transcript, analysis)).toEqual([]);
  });
});

describe("findRetakeGroups: hallucination guard", () => {
  it("a silence-dominated instance is flagged hallucinated, never kept, never cut", () => {
    const words: Word[] = [
      { text: "That", start: 0, end: 0.3 },
      { text: "is", start: 0.3, end: 0.5 },
      { text: "the", start: 0.5, end: 0.7 },
      { text: "exit", start: 0.7, end: 1.0 },
      { text: "condition.", start: 1.0, end: 1.4 },
      // Stamped across dead air — over 65% of its own span is silence.
      { text: "That", start: 2.0, end: 2.1 },
      { text: "is", start: 5.0, end: 5.1 },
      { text: "the", start: 8.0, end: 8.1 },
      { text: "exit", start: 11.0, end: 11.1 },
      { text: "condition.", start: 14.0, end: 14.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 14.9;
    const silences: Span[] = [{ start: 1.4, end: 14.9 }];
    const analysis = analyze(transcript, silences, duration);
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.cuts).toEqual([]);
    expect(g.hallucinated).toHaveLength(1);
    expect(g.hallucinated[0]!.silenceFrac).toBeGreaterThanOrEqual(HALLUCINATION_SILENCE_FRAC);
    // The real, early take is what survives.
    expect(wordsIn(transcript, g.kept!.startWord, g.kept!.endWord)).toBe(
      "That is the exit condition.",
    );
  });

  it("field case: a real take early, hallucinated repeats later — keep-last must not elect the hallucination", () => {
    // The 2026-08-05 field failure, reproduced directly: without the guard,
    // naive keep-last would pick the LAST matching instance — here, the
    // hallucinated one — and cut the only real take that exists.
    const words: Word[] = [
      { text: "Fix", start: 0, end: 0.3 },
      { text: "at", start: 0.3, end: 0.5 },
      { text: "most", start: 0.5, end: 0.8 },
      { text: "three", start: 0.8, end: 1.1 },
      { text: "issues.", start: 1.1, end: 1.5 },
      { text: "That", start: 1.6, end: 1.9 },
      { text: "is", start: 1.9, end: 2.1 },
      { text: "the", start: 2.1, end: 2.3 },
      { text: "exit", start: 2.3, end: 2.6 },
      { text: "condition.", start: 2.6, end: 3.0 },
      // Long dead air, over which whisper hallucinates two more "attempts".
      { text: "That", start: 5.0, end: 5.1 },
      { text: "is", start: 9.0, end: 9.1 },
      { text: "the", start: 13.0, end: 13.1 },
      { text: "exit", start: 17.0, end: 17.1 },
      { text: "condition.", start: 21.0, end: 21.1 },
      { text: "That", start: 24.0, end: 24.1 },
      { text: "is", start: 27.0, end: 27.1 },
      { text: "the", start: 30.0, end: 30.1 },
      { text: "exit", start: 33.0, end: 33.1 },
      { text: "condition.", start: 36.0, end: 36.1 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 36.6;
    const silences: Span[] = [{ start: 3.0, end: 36.6 }];
    const analysis = analyze(transcript, silences, duration);
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    // Nothing is cut: the sole real take is correctly kept, not treated as an
    // earlier duplicate of the hallucinated "last" instance.
    expect(g.cuts).toEqual([]);
    expect(g.hallucinated).toHaveLength(2);
    expect(wordsIn(transcript, g.kept!.startWord, g.kept!.endWord)).toBe(
      "That is the exit condition.",
    );
    expect(g.kept!.startWord).toBe(5);
  });

  it("boundary pin: silenceFrac just under HALLUCINATION_SILENCE_FRAC is a normal retake, not a hallucination", () => {
    // 0.64 fraction silence — a real (if gappy) attempt, must be cut as an
    // ordinary earlier duplicate, not flagged as hallucinated. The gappy
    // instance is the EARLIER one here (audit fix, §128): a gappy LAST
    // instance now fails the survivor bar and goes report-only instead — the
    // shape the survivor-bar tests below pin — so this test keeps the
    // hallucination boundary itself isolated from that rule.
    const words: Word[] = [
      { text: "That", start: 0, end: 0.3 },
      { text: "is", start: 0.3, end: 0.5 },
      { text: "the", start: 0.5, end: 0.7 },
      { text: "exit", start: 0.7, end: 1.0 },
      { text: "condition.", start: 1.0, end: 1.4 },
      { text: "That", start: 2.0, end: 2.3 },
      { text: "is", start: 2.3, end: 2.5 },
      { text: "the", start: 2.5, end: 2.7 },
      { text: "exit", start: 2.7, end: 3.0 },
      { text: "condition.", start: 3.0, end: 3.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 3.9;
    // First instance spans 0-1.4 (1.4s); pack it with 0.64 * 1.4 = 0.896s of
    // silence via four sub-0.35s spans, so none of them is itself a restart-
    // split candidate — the fraction is the thing under test, not the split.
    const silences: Span[] = [
      { start: 0.05, end: 0.274 },
      { start: 0.35, end: 0.574 },
      { start: 0.65, end: 0.874 },
      { start: 0.95, end: 1.174 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const g = findRetakeGroups(transcript, analysis)[0]!;
    expect(g.hallucinated).toEqual([]);
    expect(g.cuts).toHaveLength(1);
    expect(g.cuts[0]!.similarity).toBeGreaterThanOrEqual(RETAKE_SIM_THRESHOLD);
    expect(wordsIn(transcript, g.kept!.startWord, g.kept!.endWord)).toBe(
      "That is the exit condition.",
    );
    expect(g.kept!.startWord).toBe(5);
  });

  it("boundary pin: silenceFrac just over HALLUCINATION_SILENCE_FRAC is hallucinated, not cut", () => {
    const words: Word[] = [
      { text: "That", start: 0, end: 0.3 },
      { text: "is", start: 0.3, end: 0.5 },
      { text: "the", start: 0.5, end: 0.7 },
      { text: "exit", start: 0.7, end: 1.0 },
      { text: "condition.", start: 1.0, end: 1.4 },
      { text: "That", start: 2.0, end: 2.3 },
      { text: "is", start: 2.3, end: 2.5 },
      { text: "the", start: 2.5, end: 2.7 },
      { text: "exit", start: 2.7, end: 3.0 },
      { text: "condition.", start: 3.0, end: 3.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 3.9;
    // 0.66 * 1.4 = 0.924s of silence inside the second instance's span.
    const silences: Span[] = [{ start: 2.0, end: 2.924 }];
    const analysis = analyze(transcript, silences, duration);
    const g = findRetakeGroups(transcript, analysis)[0]!;
    expect(g.hallucinated).toHaveLength(1);
    expect(g.cuts).toEqual([]);
  });

  /**
   * Review fix (Important 3, decided resolution): when NO complete instance
   * clears RESTART_SPLIT_MIN_SIL (0.35), the group goes report-only — same
   * never-cut-never-keep posture as the hallucination guard, and for the
   * same reason. Both instances here clear 0.35 but neither is hallucinated
   * (both under 0.65): the old "fall back to last complete regardless"
   * behavior would have kept the GAPPIER 0.60-frac instance and cut the
   * cleaner 0.40-frac one — backwards from what the bar exists to prevent.
   */
  it("survivor-bar edge: neither instance clears 0.35 (0.40 vs 0.60) — report-only, nothing cut", () => {
    const words: Word[] = [
      { text: "That", start: 0, end: 0.3 },
      { text: "is", start: 0.3, end: 0.5 },
      { text: "the", start: 0.5, end: 0.7 },
      { text: "exit", start: 0.7, end: 1.0 },
      { text: "condition.", start: 1.0, end: 1.4 },
      { text: "That", start: 2.0, end: 2.3 },
      { text: "is", start: 2.3, end: 2.5 },
      { text: "the", start: 2.5, end: 2.7 },
      { text: "exit", start: 2.7, end: 3.0 },
      { text: "condition.", start: 3.0, end: 3.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 3.9;
    // First instance 0-1.4 (1.4s): 0.40 * 1.4 = 0.56s of silence.
    // Second instance 2.0-3.4 (1.4s): 0.60 * 1.4 = 0.84s of silence.
    const silences: Span[] = [
      { start: 0, end: 0.56 },
      { start: 2.0, end: 2.84 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.kept).toBeNull();
    expect(g.cuts).toEqual([]);
    expect(g.hallucinated).toEqual([]);
    expect(g.undecided).toHaveLength(2);
    const fracs = g.undecided.map((u) => Math.round(u.silenceFrac * 100)).sort((a, b) => a - b);
    expect(fracs).toEqual([40, 60]);
    // The report says why, and quotes both attempts.
    const report = formatRetakeGroup(transcript, g);
    expect(report).toContain("no cut");
    expect(report).toMatch(/attempt.*"That is the exit condition\."/);
  });

  /**
   * Audit fix (Important 3, executed shape): the old survivor scan fell back
   * to an EARLIER complete instance when the last one failed the bar —
   * silently inverting keep-last at a printed 100% match, with no report
   * hint. Decided resolution: when the LAST complete instance fails the bar,
   * the group goes report-only even if an earlier instance passes — zero
   * cuts, every instance listed with its silenceFrac and a line saying why
   * nothing was decided.
   */
  it("survivor-bar inversion: last complete at 0.375 with a clean earlier attempt — report-only, nothing cut", () => {
    const words: Word[] = [
      { text: "That", start: 0, end: 0.3 },
      { text: "is", start: 0.3, end: 0.5 },
      { text: "the", start: 0.5, end: 0.7 },
      { text: "exit", start: 0.7, end: 1.0 },
      { text: "condition.", start: 1.0, end: 1.4 },
      { text: "That", start: 2.0, end: 2.3 },
      { text: "is", start: 2.3, end: 2.5 },
      { text: "the", start: 2.5, end: 2.7 },
      { text: "exit", start: 2.7, end: 3.0 },
      { text: "condition.", start: 3.0, end: 3.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 3.9;
    // Last instance spans 2.0-3.4 (1.4s): 0.375 * 1.4 = 0.525s of silence,
    // split across two sub-0.35s spans so neither is a restart-split
    // candidate — just over the survivor bar. The earlier attempt is clean.
    const silences: Span[] = [
      { start: 2.05, end: 2.3125 },
      { start: 2.6, end: 2.8625 },
    ];
    const analysis = analyze(transcript, silences, duration);
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.kept).toBeNull();
    expect(g.cuts).toEqual([]);
    expect(g.undecided).toHaveLength(2);
    const fracs = g.undecided.map((u) => Math.round(u.silenceFrac * 100)).sort((a, b) => a - b);
    expect(fracs).toEqual([0, 37]); // 0.525/1.4 rounds down a hair in float — still over the 0.35 bar
    const report = formatRetakeGroup(transcript, g);
    expect(report).toContain("no cut");
    expect(report).toMatch(/attempt \(0% silence\): "That is the exit condition\."/);
    expect(report).toMatch(/attempt \(37% silence\): "That is the exit condition\."/);
  });
});

/**
 * Exact-prefix restart pass (2026-08-16 field case, output ~3:18): the
 * speaker flubbed "You can use OpenAI." — ASR punctuated the abandoned
 * attempt as COMPLETE — paused, and restarted with "You can use OpenAI
 * models and whatnot." Complete-vs-complete comparison scores the pair
 * honestly divergent (1 − 3/7 ≈ 0.57) and the §128 protection (module doc)
 * correctly refuses the match, so the flub shipped. The pass cuts only the
 * strictly-shorter EARLIER sentence, only on an exact token prefix, and only
 * with a ≥RESTART_SPLIT_MIN_SIL silence in [A.end, B.start +
 * PREFIX_RESTART_SIL_WINDOW] — the window reaches INTO B's stamped words
 * because the incident's pause (silence 201.52–201.93) sat inside B's
 * stretched opening stamps (201.0–203.08), stamp-stretch physics again.
 */
describe("findRetakeGroups: exact-prefix restart pass (2026-08-16 incident)", () => {
  /** The incident fixture, verbatim geometry. */
  function incident(silences: Span[]) {
    const words: Word[] = [
      // A: "You can use OpenAI." 200.0–200.53, complete per ASR.
      { text: "You", start: 200.0, end: 200.13 },
      { text: "can", start: 200.13, end: 200.27 },
      { text: "use", start: 200.27, end: 200.4 },
      { text: "OpenAI.", start: 200.4, end: 200.53 },
      // B: "You can use OpenAI models and whatnot." 201.0–203.08.
      { text: "You", start: 201.0, end: 201.297 },
      { text: "can", start: 201.297, end: 201.594 },
      { text: "use", start: 201.594, end: 201.891 },
      { text: "OpenAI", start: 201.891, end: 202.188 },
      { text: "models", start: 202.188, end: 202.485 },
      { text: "and", start: 202.485, end: 202.782 },
      { text: "whatnot.", start: 202.782, end: 203.08 },
    ];
    const transcript: Transcript = { language: "en", words };
    const analysis = analyze(transcript, silences, 204);
    return { transcript, analysis };
  }

  it("incident verbatim: cuts the shorter earlier A, keeps B, tagged exact-prefix", () => {
    const { transcript, analysis } = incident([{ start: 201.52, end: 201.93 }]);
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.rule).toBe("exact-prefix");
    expect(wordsIn(transcript, g.kept!.startWord, g.kept!.endWord)).toBe(
      "You can use OpenAI models and whatnot.",
    );
    expect(g.cuts).toHaveLength(1);
    expect(wordsIn(transcript, g.cuts[0]!.startWord, g.cuts[0]!.endWord)).toBe(
      "You can use OpenAI.",
    );
    // The report prints the structural evidence, never a bogus "100% match".
    const report = formatRetakeGroup(transcript, g);
    expect(report).toContain('cut (exact-prefix restart, ≥0.35s pause): "You can use OpenAI."');
    expect(report).toContain('kept: "You can use OpenAI models and whatnot."');
  });

  it("no pause, no cut: the same pair without the silence stays untouched", () => {
    const { transcript, analysis } = incident([]);
    expect(findRetakeGroups(transcript, analysis)).toEqual([]);
  });

  it("a pause OUTSIDE [A.end, B.start + 1.0s] does not license the cut", () => {
    // Silence entirely after B — real dead air, wrong place: the restart
    // evidence has to sit at the A→B boundary, not anywhere nearby.
    const { transcript, analysis } = incident([{ start: 203.3, end: 203.9 }]);
    expect(findRetakeGroups(transcript, analysis)).toEqual([]);
  });

  it("a non-prefix earlier sentence is never cut, pause or not", () => {
    const words: Word[] = [
      { text: "You", start: 200.0, end: 200.13 },
      { text: "can", start: 200.13, end: 200.27 },
      { text: "use", start: 200.27, end: 200.4 },
      { text: "Claude.", start: 200.4, end: 200.53 },
      { text: "You", start: 201.0, end: 201.297 },
      { text: "can", start: 201.297, end: 201.594 },
      { text: "use", start: 201.594, end: 201.891 },
      { text: "OpenAI", start: 201.891, end: 202.188 },
      { text: "models", start: 202.188, end: 202.485 },
      { text: "and", start: 202.485, end: 202.782 },
      { text: "whatnot.", start: 202.782, end: 203.08 },
    ];
    const transcript: Transcript = { language: "en", words };
    const analysis = analyze(transcript, [{ start: 201.52, end: 201.93 }], 204);
    expect(findRetakeGroups(transcript, analysis)).toEqual([]);
  });

  it("equal token counts are never an exact-prefix pair — strictly shorter only", () => {
    // Same length, one differing final token: 0.75 similarity keeps the
    // ordinary passes out, and the equal length keeps the prefix pass out.
    const words: Word[] = [
      { text: "You", start: 200.0, end: 200.13 },
      { text: "can", start: 200.13, end: 200.27 },
      { text: "use", start: 200.27, end: 200.4 },
      { text: "OpenAI.", start: 200.4, end: 200.53 },
      { text: "You", start: 201.0, end: 201.3 },
      { text: "can", start: 201.3, end: 201.94 },
      { text: "use", start: 201.94, end: 202.2 },
      { text: "Claude.", start: 202.2, end: 202.5 },
    ];
    const transcript: Transcript = { language: "en", words };
    const analysis = analyze(transcript, [{ start: 201.52, end: 201.93 }], 203);
    expect(findRetakeGroups(transcript, analysis)).toEqual([]);
  });

  /**
   * The §128 protection this pass NARROWS but must not repeal: the verified
   * repro where the prefix rule's old misuse cut the LONGER continuation.
   * The exact-prefix pass points the other way (it can only cut the shorter
   * EARLIER side), and its pause requirement isn't met by ordinary breath
   * gaps — the reviewer-repro test above ("a longer continuation is not a
   * retake of a shorter line") stays green alongside this pin.
   */
  it("§128 pin: 'Let me show you this.' followed by its longer continuation still cuts NOTHING", () => {
    const { transcript, analysis } = speak(
      "Let me show you this. Let me show you this whole thing in detail",
    );
    expect(findRetakeGroups(transcript, analysis)).toEqual([]);
  });

  it("claimed dedupe: a sentence already decided by the similarity pass is not re-decided", () => {
    // A1 and A2 are verbatim retakes — the ordinary pass cuts A1 and keeps
    // A2, claiming both. A2 is ALSO an exact prefix of B with a pause in the
    // window, but a word an earlier pass decided (even as "kept") is not
    // re-decidable: one group, no exact-prefix rule, B untouched.
    const words: Word[] = [
      { text: "You", start: 100.0, end: 100.13 },
      { text: "can", start: 100.13, end: 100.27 },
      { text: "use", start: 100.27, end: 100.4 },
      { text: "OpenAI.", start: 100.4, end: 100.53 },
      { text: "You", start: 100.8, end: 100.93 },
      { text: "can", start: 100.93, end: 101.07 },
      { text: "use", start: 101.07, end: 101.2 },
      { text: "OpenAI.", start: 101.2, end: 101.33 },
      { text: "You", start: 102.0, end: 102.297 },
      { text: "can", start: 102.297, end: 102.594 },
      { text: "use", start: 102.594, end: 102.891 },
      { text: "OpenAI", start: 102.891, end: 103.188 },
      { text: "models", start: 103.188, end: 103.485 },
      { text: "and", start: 103.485, end: 103.782 },
      { text: "whatnot.", start: 103.782, end: 104.08 },
    ];
    const transcript: Transcript = { language: "en", words };
    const analysis = analyze(transcript, [{ start: 102.52, end: 102.93 }], 105);
    const groups = findRetakeGroups(transcript, analysis);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rule).toBeUndefined();
    expect(wordsIn(transcript, groups[0]!.kept!.startWord, groups[0]!.kept!.endWord)).toBe(
      "You can use OpenAI.",
    );
    // B never enters any group.
    for (const g of groups) {
      const members = [g.kept, ...g.cuts, ...g.hallucinated, ...g.undecided];
      for (const m of members) {
        if (m) expect(m.endWord).toBeLessThan(8);
      }
    }
  });

  it("exact-prefix cuts flow through buildCutlist like any other retake", () => {
    const { transcript, analysis } = incident([{ start: 201.52, end: 201.93 }]);
    const groups = findRetakeGroups(transcript, analysis);
    const cut = buildCutlist({
      transcript,
      analysis,
      duration: 204,
      level: "standard",
      retakes: groups.flatMap((g) => g.cuts),
    });
    const map = new TimeMap(cut);
    // A is gone; B survives whole.
    for (let i = 0; i <= 3; i++) expect(map.mapWord(transcript.words[i]!)).toBeNull();
    for (let i = 4; i <= 10; i++) expect(map.mapWord(transcript.words[i]!)).not.toBeNull();
  });
});

describe("formatRetakeGroup", () => {
  it("quotes kept, cut (with similarity) and hallucinated (with silenceFrac) lines", () => {
    const { transcript, analysis } = speak(
      "That is the exit condition. That is the exit condition.",
    );
    const g = findRetakeGroups(transcript, analysis)[0]!;
    const report = formatRetakeGroup(transcript, g);
    expect(report).toContain('kept: "That is the exit condition."');
    expect(report).toMatch(/cut.*"That is the exit condition\."/);
  });

  it("reports the hallucination line with its silence fraction", () => {
    const words: Word[] = [
      { text: "That", start: 0, end: 0.3 },
      { text: "is", start: 0.3, end: 0.5 },
      { text: "the", start: 0.5, end: 0.7 },
      { text: "exit", start: 0.7, end: 1.0 },
      { text: "condition.", start: 1.0, end: 1.4 },
      { text: "That", start: 2.0, end: 2.1 },
      { text: "is", start: 5.0, end: 5.1 },
      { text: "the", start: 8.0, end: 8.1 },
      { text: "exit", start: 11.0, end: 11.1 },
      { text: "condition.", start: 14.0, end: 14.4 },
    ];
    const transcript: Transcript = { language: "en", words };
    const duration = 14.9;
    const analysis = analyze(transcript, [{ start: 1.4, end: 14.9 }], duration);
    const g = findRetakeGroups(transcript, analysis)[0]!;
    const report = formatRetakeGroup(transcript, g);
    expect(report).toMatch(/hallucination.*"That is the exit condition\."/);
  });
});

describe("retake groups through buildCutlist", () => {
  const { transcript, analysis, duration } = speak(
    "That is the exit condition. That is the exit condition.",
  );

  it("injection: emits the reserved retake reason via the new retakes arg", () => {
    const groups = findRetakeGroups(transcript, analysis);
    const cut = buildCutlist({
      transcript,
      analysis,
      duration,
      level: "standard",
      retakes: groups.flatMap((g) => g.cuts),
    });
    const retakeSegs = cut.filter((s) => s.kind === "remove" && s.reason === "retake");
    expect(retakeSegs).toHaveLength(1);
  });

  it("--cleanup exact still means exact, even with a retake found", () => {
    const groups = findRetakeGroups(transcript, analysis);
    const cut = buildCutlist({
      transcript,
      analysis,
      duration,
      level: "exact",
      retakes: groups.flatMap((g) => g.cuts),
    });
    expect(cut).toEqual([{ srcIn: 0, srcOut: duration, kind: "keep" }]);
  });

  it("stays a full partition of [0, duration] and the TimeMap invariant holds", () => {
    const groups = findRetakeGroups(transcript, analysis);
    const cut = buildCutlist({
      transcript,
      analysis,
      duration,
      level: "standard",
      retakes: groups.flatMap((g) => g.cuts),
    });
    let cursor = 0;
    for (const s of cut) {
      expect(s.srcIn).toBeCloseTo(cursor, 9);
      cursor = s.srcOut;
    }
    expect(cursor).toBeCloseTo(duration, 9);
    const map = new TimeMap(cut);
    const kept = cut.filter((s) => s.kind === "keep").reduce((a, s) => a + (s.srcOut - s.srcIn), 0);
    expect(map.outputDuration).toBeCloseTo(kept, 9);
  });

  /**
   * Review fix (Important 4): the previous version of this test used the
   * describe block's shared fixture, whose default speak() gap (0.1s) is
   * under standard's 0.7s pauseMin — no silence removal was ever produced,
   * so there was nothing to merge with and the assertion could not fail for
   * the reason its own comment claimed. Rebuilt with its own fixture: a real
   * 1.2s pause (standard's `silence`-reason interior branch) sitting directly
   * against the retake cut it follows — §124's exact shape, now actually
   * exercised.
   */
  it("silence-merge shape (§124): a retake cut merges with the acoustic silence bracketing it, no wordless sliver survives", () => {
    const shape = speak("That is the exit condition. That is the exit condition.", {
      4: 1.2, // pause after "condition." (index 4) — well above standard's 0.7s pauseMin
    });
    const groups = findRetakeGroups(shape.transcript, shape.analysis);
    const retakes = groups.flatMap((g) => g.cuts);
    expect(retakes).toHaveLength(1);
    const cut = buildCutlist({
      transcript: shape.transcript,
      analysis: shape.analysis,
      duration: shape.duration,
      level: "standard",
      retakes,
    });
    const removals = cut.filter((s) => s.kind === "remove");
    // The retake cut and the acoustic pause right after it fold into ONE
    // removal — not two removals with a wordless keep-sliver between them.
    expect(removals).toHaveLength(1);
    expect(removals[0]!.srcIn).toBeCloseTo(retakes[0]!.startSec, 5);
    // The merged removal extends past the retake's own end — proof the
    // silence actually folded in rather than surviving as its own removal.
    expect(removals[0]!.srcOut).toBeGreaterThan(retakes[0]!.endSec);
    // The kept take, on the far side of the merged cut, survives intact.
    const map = new TimeMap(cut);
    const kept = groups[0]!.kept!;
    const survives = shape.transcript.words
      .slice(kept.startWord, kept.endWord + 1)
      .every((w) => map.mapWord(w) !== null);
    expect(survives).toBe(true);
  });

  it("sanity valve: an over-broad retake span still falls back to keep-everything", () => {
    // Mirrors cutlist.test.ts's own valve test, but the thing claiming the
    // whole take is a `retakes` entry instead of a giant silence — the valve
    // must not care WHICH reason nearly emptied the timeline.
    const emptyTranscript: Transcript = { language: "en", words: [] };
    const emptyDuration = 10;
    const emptyAnalysis = analyze(emptyTranscript, [], emptyDuration);
    const cut = buildCutlist({
      transcript: emptyTranscript,
      analysis: emptyAnalysis,
      duration: emptyDuration,
      level: "standard",
      retakes: [{ startWord: 0, endWord: 0, startSec: 0, endSec: emptyDuration }],
    });
    expect(cut).toEqual([{ srcIn: 0, srcOut: emptyDuration, kind: "keep" }]);
  });
});
