import { describe, expect, it } from "vite-plus/test";
import { findBloopSpans, formatBloopSpan, isBloopMarker } from "../src/blooper";
import { buildCutlist } from "../src/cutlist";
import { TimeMap } from "../src/timemap";
import type { Analysis, Span, Transcript, Word } from "../src/schema";

const speak = (text: string): Transcript => ({
  language: "en",
  words: text.split(/\s+/).map((t, i) => ({ text: t, start: i * 0.5, end: i * 0.5 + 0.4 })),
});

const NO_ANALYSIS: Analysis = {
  cuttable: [],
  fillers: [],
  silences: [],
  gaps: [],
  breaths: [],
};

const REAL =
  "Fix at most three issues. " +
  "That could be one of the cases where you can say blooper. " +
  "That could be one of blooper. " +
  "That could be the exit condition.";

describe("findBloopSpans", () => {
  it("cuts back to the start of the sentence the marker spoiled", () => {
    const t = speak("This is fine. I meant to say something else blooper. This is the good take.");
    const [span, ...rest] = findBloopSpans(t, "blooper");
    expect(rest).toEqual([]);
    expect(formatBloopSpan(t, span!)).toBe('"I meant to say something else blooper."');
  });

  it("collapses consecutive marked attempts into one cut", () => {
    const t = speak(REAL);
    const spans = findBloopSpans(t, "blooper");
    expect(spans).toHaveLength(1);
    expect(spans[0]!.markers).toBe(2);
    expect(formatBloopSpan(t, spans[0]!)).toBe(
      '"That could be one of the cases where you can say blooper. That could be one of blooper." (2 attempts)',
    );
  });

  it("is case- and punctuation-insensitive, like the filler detector", () => {
    const t = speak("Say it again. Wrong words Blooper! The right words.");
    expect(findBloopSpans(t, "blooper")).toHaveLength(1);
    expect(findBloopSpans(t, "Blooper.")).toHaveLength(1);
  });

  it("fuzzy-matches an ASR mishearing of a marker at least 6 characters long", () => {
    const t = speak("This is fine. I meant to say something else looker. This is the good take.");
    const spans = findBloopSpans(t, "blooper");
    expect(spans).toHaveLength(1);
    expect(spans[0]!.matched).toEqual(["looker"]);
  });

  it("does not fuzzy-match an unrelated same-onset word ('builds' for 'blooper')", () => {
    const t = speak("This is fine. Look at how the app builds. This is the good take.");
    expect(findBloopSpans(t, "blooper")).toEqual([]);
  });

  it("does not fuzzy-match a plural of the marker spoken as content", () => {
    const t = speak(
      "Use your terminal and it automatically removes the bloopers. This is the good take.",
    );
    expect(findBloopSpans(t, "blooper")).toEqual([]);
  });

  it("still cuts an exact marker even when its plural also appears as content", () => {
    const t = speak(
      "It removes the bloopers automatically. I flubbed this sentence blooper. This is the good take.",
    );
    const spans = findBloopSpans(t, "blooper");
    expect(spans).toHaveLength(1);
    expect(formatBloopSpan(t, spans[0]!)).toBe('"I flubbed this sentence blooper."');
  });

  it("keeps a short marker exact-only — no fuzzy match for 'cut'", () => {
    const t = speak("Say the word but. Then say cat too. Nobody said the marker.");
    expect(findBloopSpans(t, "cut")).toEqual([]);
  });
});

describe("findBloopSpans: end bleed through trailing silence (2026-08-16 incident)", () => {
  const incidentWords: Word[] = [
    { text: "Keep", start: 665.0, end: 665.4 },
    { text: "this.", start: 665.4, end: 666.0 },
    { text: "That", start: 666.0, end: 666.5 },
    { text: "was", start: 666.5, end: 667.0 },
    { text: "wrong", start: 667.0, end: 668.09 },
    { text: "blooper.", start: 669.3, end: 670.0 },
    { text: "And", start: 670.0, end: 670.4 },
    { text: "the", start: 671.68, end: 672.0 },
    { text: "good", start: 672.0, end: 672.4 },
    { text: "take.", start: 672.4, end: 673.0 },
  ];
  const incident: Transcript = { language: "en", words: incidentWords };
  const incidentSilences: Span[] = [
    { start: 668.09, end: 669.3 },
    { start: 670.4, end: 671.68 },
  ];

  it("incident numbers, exact: stamped end 670.0 extends through the 670.4–671.68 silence to 671.68", () => {
    const spans = findBloopSpans(incident, "blooper", incidentSilences);
    expect(spans).toHaveLength(1);
    const s = spans[0]!;
    expect(s.startSec).toBe(666.0);
    expect(s.endSec).toBe(671.68);
    expect(s.endWord).toBe(5);
  });

  it("does not absorb a silence past the bleed window", () => {
    const far: Span[] = [{ start: 670.76, end: 671.68 }];
    const [s] = findBloopSpans(incident, "blooper", far);
    expect(s!.endSec).toBe(670.0);
  });

  it("chains through consecutive silences when each lands inside the extended window", () => {
    const chained: Span[] = [
      { start: 670.4, end: 671.0 },
      { start: 671.5, end: 672.3 },
    ];
    const [s] = findBloopSpans(incident, "blooper", chained);
    expect(s!.endSec).toBe(672.3);
  });

  it("merges a following attempt whose sentence start sits at or before the EXTENDED end (seconds, not word indices)", () => {
    const words: Word[] = [
      { text: "Wrong", start: 9.0, end: 9.5 },
      { text: "blooper.", start: 9.5, end: 10.0 },
      { text: "And.", start: 10.0, end: 10.4 },
      { text: "Also", start: 11.0, end: 11.4 },
      { text: "bad", start: 11.4, end: 11.8 },
      { text: "blooper.", start: 11.8, end: 12.3 },
      { text: "Good.", start: 13.5, end: 14.0 },
    ];
    const t: Transcript = { language: "en", words };
    const silences: Span[] = [{ start: 10.4, end: 11.0 }];
    const spans = findBloopSpans(t, "blooper", silences);
    expect(spans).toHaveLength(1);
    expect(spans[0]!.markers).toBe(2);
    expect(spans[0]!.startWord).toBe(0);
    expect(spans[0]!.endWord).toBe(5);
    expect(findBloopSpans(t, "blooper")).toHaveLength(2);
  });
});

describe("findBloopSpans: walk-back cap (MAX_WALKBACK_SEC)", () => {
  it("caps an unpunctuated backscan at 30s, flags the span, and the report line shouts", () => {
    const t = speak("la ".repeat(70).trim() + " blooper.");
    const [span, ...rest] = findBloopSpans(t, "blooper");
    expect(rest).toEqual([]);
    expect(span!.truncated).toBe(true);
    expect(span!.startWord).toBeGreaterThan(0);
    expect(span!.endSec - span!.startSec).toBeLessThanOrEqual(30);
    expect(formatBloopSpan(t, span!)).toContain(
      "(walk-back capped at 30s — unpunctuated stretch; check this cut)",
    );
  });
});

describe("blooper spans through buildCutlist", () => {
  const t = speak(REAL);
  const duration = t.words[t.words.length - 1]!.end + 0.5;

  it("stays a full partition of [0, duration] — the TimeMap invariant", () => {
    const cut = buildCutlist({
      transcript: t,
      analysis: NO_ANALYSIS,
      duration,
      level: "standard",
      bloops: findBloopSpans(t, "blooper"),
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

  it("the flubbed words are gone from output time, the good take survives", () => {
    const bloops = findBloopSpans(t, "blooper");
    const map = new TimeMap(
      buildCutlist({ transcript: t, analysis: NO_ANALYSIS, duration, level: "standard", bloops }),
    );
    const survives = (word: string): boolean => {
      const w = t.words.find((x) => x.text === word)!;
      return map.mapWord(w) !== null;
    };
    expect(survives("issues."), "the sentence before the flub").toBe(true);
    expect(survives("condition."), "the good take after it").toBe(true);
    expect(survives("blooper."), "the marker itself").toBe(false);
  });

  it("--cleanup exact still means exact, even with a marker", () => {
    const cut = buildCutlist({
      transcript: t,
      analysis: NO_ANALYSIS,
      duration,
      level: "exact",
      bloops: findBloopSpans(t, "blooper"),
    });
    expect(cut).toEqual([{ srcIn: 0, srcOut: duration, kind: "keep" }]);
  });
});

describe("findBloopSpans: the restart anchors the cut", () => {
  const cutText = (t: Transcript): string[] =>
    findBloopSpans(t, "blooper").map((sp) =>
      t.words
        .slice(sp.startWord, sp.endWord + 1)
        .map((w) => w.text)
        .join(" "),
    );

  it("reaches back a sentence when the speaker restarts a sentence earlier", () => {
    const t = speak(
      "Fine so far. But the reality is that no ATS actually does that. AI blooper. " +
        "But the reality is that no ATS tool does that. Next point.",
    );
    expect(cutText(t)).toEqual(["But the reality is that no ATS actually does that. AI blooper."]);
  });

  it("cuts only from where the retake picks up inside a long sentence", () => {
    const t = speak(
      "Opening line. And usually rejections come from questions like experience, authorization, location, " +
        "and the tool is usually parsing failures, Not really what you said in the heading, blooper. " +
        "Not really in the beginning of your resume.",
    );
    expect(cutText(t)).toEqual(["Not really what you said in the heading, blooper."]);
  });

  it("finds the restart mid-sentence without a comma when three words agree", () => {
    const t = speak(
      "I compiled a free guide which includes all these myths so you can give your agents to blooper " +
        "so you can give your agents that and get it fixed.",
    );
    expect(cutText(t)).toEqual(["so you can give your agents to blooper"]);
  });

  it("chains restarts that each go back to the same lead-in sentence", () => {
    const t = speak(
      "Robots reject resumes. Well that's not really true. In reality ATS is a tracking tool, blooper. " +
        "Well, that's not true. ATS is essentially a tracking blooper. " +
        "Well, that's not true. And ATS is a tracking database.",
    );
    const spans = findBloopSpans(t, "blooper");
    expect(spans).toHaveLength(1);
    expect(spans[0]!.markers).toBe(2);
    const kept = t.words
      .filter((_, i) => i < spans[0]!.startWord || i > spans[0]!.endWord)
      .map((w) => w.text)
      .join(" ");
    expect(kept).toBe(
      "Robots reject resumes. Well, that's not true. And ATS is a tracking database.",
    );
  });

  it("says in the report line that the restart moved the start", () => {
    const t = speak(
      "Fine so far. But the reality is nobody does that. AI blooper. But the reality is nobody does it.",
    );
    expect(formatBloopSpan(t, findBloopSpans(t, "blooper")[0]!)).toContain(
      "starts where the retake picks up",
    );
  });

  it("keeps the sentence-start rule when the retake shares no opening with what came before", () => {
    const t = speak(
      "This is fine. I meant to say something else blooper. Totally different words follow here.",
    );
    expect(cutText(t)).toEqual(["I meant to say something else blooper."]);
  });

  it("does not take two shared words in the middle of a clause as a restart", () => {
    const t = speak(
      "Start here. The first part of the plan was wrong blooper. Of the plans I like this one.",
    );
    expect(cutText(t)).toEqual(["The first part of the plan was wrong blooper."]);
  });
});

describe("isBloopMarker", () => {
  it("takes what findBloopSpans takes: the word, its punctuation, a mishearing", () => {
    expect(isBloopMarker("blooper", "blooper")).toBe(true);
    expect(isBloopMarker("Blooper.", "blooper")).toBe(true);
    expect(isBloopMarker("looper", "blooper")).toBe(true);
  });

  it("refuses other words, the plural, and a blank marker", () => {
    expect(isBloopMarker("builds", "blooper")).toBe(false);
    expect(isBloopMarker("bloopers", "blooper")).toBe(false);
    expect(isBloopMarker("blooper", "  ")).toBe(false);
  });
});
