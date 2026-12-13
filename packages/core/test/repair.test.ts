import { describe, expect, it } from "vite-plus/test";
import type { LlmProvider } from "../src/producer/provider";
import {
  applyRepairs,
  captionWordsDiffer,
  reconcileCopy,
  repairTranscript,
  replayStoredRepairs,
} from "../src/producer/repair";
import { buildCaptionLines } from "../src/captions";
import { TimeMap } from "../src/timemap";
import type { Scene } from "../src/scene-schema";
import type { Transcript } from "../src/schema";

function mk(words: string[], per = 0.5): Transcript {
  return {
    language: "en",
    words: words.map((text, i) => ({ text, start: i * per, end: (i + 1) * per })),
  };
}

const heardTake = mk(["our", "coach", "and", "went", "up", "861%"]);

describe("applyRepairs — accepts genuine mishearings", () => {
  it("splits one word into two inside its own span when the count changes", () => {
    const t = mk(["our", "CodeChun", "doubled"]);
    const { transcript, applied } = applyRepairs(t, [
      { startWord: 1, endWord: 1, heard: "CodeChun", correction: "code churn" },
    ]);
    expect(applied[0]!.applied).toBe(true);
    expect(transcript.words.map((w) => w.text)).toEqual(["our", "code", "churn", "doubled"]);
    expect(transcript.words[1]!.start).toBe(0.5);
    expect(transcript.words[2]!.end).toBe(1);
    expect(transcript.words[1]!.end).toBeGreaterThan(transcript.words[1]!.start);
    expect(transcript.words[2]!.start).toBe(transcript.words[1]!.end);
  });

  it("applies multiple repairs without index drift", () => {
    const t = mk(["the", "coach", "and", "rose", "and", "the", "text", "fell"]);
    const { transcript, applied } = applyRepairs(t, [
      { startWord: 1, endWord: 2, heard: "coach and", correction: "code churn" },
      { startWord: 6, endWord: 6, heard: "text", correction: "tax" },
    ]);
    expect(applied.every((a) => a.applied)).toBe(true);
    expect(transcript.words.map((w) => w.text)).toEqual([
      "the",
      "code",
      "churn",
      "rose",
      "and",
      "the",
      "tax",
      "fell",
    ]);
  });

  it("re-derives a slightly wrong index from the quoted text", () => {
    const { transcript, applied } = applyRepairs(heardTake, [
      { startWord: 3, endWord: 4, heard: "coach and", correction: "code churn" },
    ]);
    expect(applied[0]).toMatchObject({ applied: true, startWord: 1, endWord: 2 });
    expect(transcript.words[1]!.text).toBe("code");
    expect(transcript.words[3]!.text).toBe("went");
  });
});

describe("applyRepairs — refuses everything that is not a mishearing", () => {
  const reject = (repair: Parameters<typeof applyRepairs>[1][number], t = heardTake) => {
    const { transcript, applied } = applyRepairs(t, [repair]);
    expect(applied[0]!.applied).toBe(false);
    expect(applied[0]!.rejected).toBeTruthy();
    expect(transcript.words.map((w) => w.text)).toEqual(t.words.map((w) => w.text));
    return applied[0]!.rejected!;
  };

  it("refuses a paraphrase that sounds nothing like the span", () => {
    expect(reject({ startWord: 1, endWord: 2, heard: "coach and", correction: "revenue" })).toMatch(
      /sound|length/,
    );
  });

  it("refuses the second of two overlapping repairs", () => {
    const { applied } = applyRepairs(heardTake, [
      { startWord: 1, endWord: 2, heard: "coach and", correction: "code churn" },
      { startWord: 2, endWord: 2, heard: "and", correction: "end" },
    ]);
    expect(applied[0]!.applied).toBe(true);
    expect(applied[1]!.rejected).toMatch(/overlaps/);
  });

  it("refuses a repair straddling a cut", () => {
    const { applied } = applyRepairs(
      heardTake,
      [{ startWord: 1, endWord: 2, heard: "coach and", correction: "code churn" }],
      { isCut: () => true },
    );
    expect(applied[0]!.rejected).toMatch(/cut/);
  });

  it("refuses a split that would make sub-frame words", () => {
    const t: Transcript = {
      language: "en",
      words: [{ text: "CodeChun", start: 0, end: 0.05 }],
    };
    const { applied } = applyRepairs(t, [
      { startWord: 0, endWord: 0, heard: "CodeChun", correction: "code churn" },
    ]);
    expect(applied[0]!.rejected).toMatch(/too short/);
  });
});

describe("repairTranscript", () => {
  it("is fail-soft: a throwing provider yields the raw transcript, not an error", async () => {
    const boom: LlmProvider = {
      name: "boom",
      usage: [],
      async complete<T>(): Promise<T> {
        throw new Error("provider exploded");
      },
    };
    const out = await repairTranscript(boom, heardTake);
    expect(out.error).toMatch(/exploded/);
    expect(out.applied).toEqual([]);
    expect(out.transcript.words).toEqual(heardTake.words);
  });
});

describe("reconcileCopy — the overlay and the captions must agree (§21)", () => {
  const scene = (props: Record<string, unknown>, endWord: number): Scene => ({
    id: "s0",
    anchor: { startWord: 0, endWord },
    layout: "video-top",
    component: "StatCard",
    props,
    overrides: {},
  });

  it("corrects the caption toward the graphic: 'text' → 'Tax'", () => {
    const t = mk(["the", "orchestration", "text", "is", "real"]);
    const { transcript, applied } = reconcileCopy(t, [
      scene({ label: "ORCHESTRATION TAX", value: "34%" }, 4),
    ]);
    expect(transcript.words.map((w) => w.text)).toEqual([
      "the",
      "orchestration",
      "tax",
      "is",
      "real",
    ]);
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ heard: "text", correction: "tax" });
  });

  it("leaves stylised copy alone — shortening a word for the screen is editing", () => {
    const t = mk(["we", "shipped", "it", "fast"]);
    const { transcript, applied } = reconcileCopy(t, [scene({ label: "SHIP IT", value: "1" }, 3)]);
    expect(applied).toEqual([]);
    expect(transcript.words.map((w) => w.text)).toEqual(["we", "shipped", "it", "fast"]);
  });

  it("end to end: the rendered caption spells the word the graphic spells", () => {
    const raw = mk(["the", "orchestration", "text", "is", "brutal"]);
    const repaired = applyRepairs(raw, [
      { startWord: 2, endWord: 2, heard: "text", correction: "tax" },
    ]).transcript;
    const scenes = [scene({ label: "ORCHESTRATION TAX", value: "34%" }, 4)];
    const final = reconcileCopy(repaired, scenes).transcript;

    const map = new TimeMap([{ srcIn: 0, srcOut: 3, kind: "keep" }]);
    const captionWords = buildCaptionLines(final, map).flatMap((l) =>
      l.words.map((w) => w.text.toLowerCase()),
    );
    const labelTokens = String(scenes[0]!.props.label).toLowerCase().split(/\s+/);
    for (const token of labelTokens) {
      expect(captionWords, `caption must contain "${token}"`).toContain(token);
    }
    expect(captionWords).not.toContain("text");
  });
});

describe("locating a repair by its quoted text (FINDINGS §39)", () => {
  const words = "code with SM which is the channel".split(" ").map((text, i) => ({
    text,
    start: i * 0.4,
    end: i * 0.4 + 0.3,
  }));
  const transcript = { language: "en", words };

  it("uses the quote's own width when the claimed span is too wide", () => {
    const { applied } = applyRepairs(
      transcript,
      [{ startWord: 2, endWord: 3, heard: "SM", correction: "Ahsan" }],
      { speaker: "Ahsan, host of Code with Ahsan" },
    );
    expect(applied[0]!.applied).toBe(true);
    expect(applied[0]!.startWord).toBe(2);
    expect(applied[0]!.endWord).toBe(2);
  });
});

describe("dictionary-vouched corrections (F4, 2026-08-16)", () => {
  const transcript = mk(["the", "boss", "tool", "renders", "reels"]);
  const proposal = [{ startWord: 1, endWord: 1, heard: "boss", correction: "ossclip" }];

  it("allows it when every word of the correction is a dictionary term", () => {
    const { applied, transcript: out } = applyRepairs(transcript, proposal, {
      dictionary: ["ossclip"],
    });
    expect(applied[0]!.applied).toBe(true);
    expect(out.words[1]!.text).toBe("ossclip");
  });
});

describe("non-Latin transcripts (2026-08-18 Urdu field case)", () => {
  const urdu: Transcript = {
    language: "ur",
    words: ["ہماری", "پرسٹ", "ہیک", "اٹان", "آن", "سائٹ", "ان", "کراچی"].map((text, i) => ({
      text,
      start: i * 0.5,
      end: (i + 1) * 0.5,
    })),
  };

  it("applies the recorded 'ہیک اٹان' → 'ہیکاتھون' (hackathon), merging two words into one", () => {
    const { transcript, applied } = applyRepairs(urdu, [
      { startWord: 2, endWord: 2, heard: "ہیک اٹان", correction: "ہیکاتھون" },
    ]);
    expect(applied[0]).toMatchObject({ applied: true, startWord: 2, endWord: 3 });
    expect(transcript.words.map((w) => w.text)).toEqual([
      "ہماری",
      "پرسٹ",
      "ہیکاتھون",
      "آن",
      "سائٹ",
      "ان",
      "کراچی",
    ]);
    expect(transcript.words[2]).toMatchObject({ start: 1, end: 2 });
  });

  it("refuses an Urdu rewrite that sounds nothing like the span", () => {
    const { applied } = applyRepairs(urdu, [
      { startWord: 7, endWord: 7, heard: "کراچی", correction: "اسٹاک ہوم" },
    ]);
    expect(applied[0]!.applied).toBe(false);
    expect(applied[0]!.rejected).toMatch(/does not sound like/);
  });
});

describe("replayStoredRepairs (the editor's view of what produce rendered)", () => {
  const words = (...t: string[]) => t.map((text, i) => ({ text, start: i, end: i + 0.9 }));
  const tr = (...t: string[]) => ({ language: "en", words: words(...t) });

  it("replays a stored repair the rewrite gates would refuse — produce already applied it", () => {
    const out = replayStoredRepairs(tr("use", "Etan,", "to", "talk", "now"), [
      { startWord: 1, endWord: 1, heard: "Etan,", correction: "n8n,", applied: true },
      { startWord: 3, endWord: 3, heard: "talk", correction: "autoplaced", applied: true },
    ]);
    expect(out.transcript.words.map((w) => w.text)).toEqual([
      "use",
      "n8n,",
      "to",
      "autoplaced",
      "now",
    ]);
    expect(out.applied.every((r) => r.applied)).toBe(true);
  });

  it("skips repairs stored as not applied", () => {
    const out = replayStoredRepairs(tr("use", "Cloud", "now"), [
      { startWord: 1, endWord: 1, heard: "Cloud", correction: "Claude", applied: false },
    ]);
    expect(out.transcript.words.map((w) => w.text)).toEqual(["use", "Cloud", "now"]);
  });

  it("shifts sliced indices back onto the full transcript by `offset`", () => {
    const full = tr(
      ...Array.from({ length: 40 }, (_, i) => `w${i}`),
      "pad",
      "Cloud",
      "code",
      "end",
    );
    const out = replayStoredRepairs(
      full,
      [{ startWord: 1, endWord: 2, heard: "Cloud code", correction: "Claude Code", applied: true }],
      { offset: 40 },
    );
    expect(out.transcript.words.slice(40).map((w) => w.text)).toEqual([
      "pad",
      "Claude",
      "Code",
      "end",
    ]);
  });

  it("still refuses a repair whose heard words are gone (re-transcribed range)", () => {
    const out = replayStoredRepairs(tr("use", "clawed", "now"), [
      { startWord: 1, endWord: 1, heard: "Cloud", correction: "Claude", applied: true },
    ]);
    expect(out.transcript.words.map((w) => w.text)).toEqual(["use", "clawed", "now"]);
    expect(out.applied[0]?.applied).toBe(false);
  });
});

describe("captionWordsDiffer", () => {
  it("is false only for the same texts in the same order", () => {
    const w = (...t: string[]) => t.map((text) => ({ text }));
    expect(captionWordsDiffer(w("a", "b"), w("a", "b"))).toBe(false);
    expect(captionWordsDiffer(w("a", "b"), w("a", "B"))).toBe(true);
    expect(captionWordsDiffer(w("a", "b"), w("a", "b", "c"))).toBe(true);
    expect(captionWordsDiffer(w("a", "b"), w("ab"))).toBe(true);
  });
});

describe("initial-consonant mishearing tolerance", () => {
  it("accepts parcel -> Vercel where only the initial consonant differs and the skeleton tail matches", () => {
    const tr = {
      language: "en",
      words: [
        { text: "deploy", start: 0, end: 0.4 },
        { text: "on", start: 0.4, end: 0.6 },
        { text: "parcel", start: 0.6, end: 1.1 },
      ],
    };
    const { transcript, applied } = applyRepairs(tr, [
      { startWord: 2, endWord: 2, heard: "parcel", correction: "Vercel" },
    ]);
    expect(applied[0]!.applied).toBe(true);
    expect(transcript.words[2]!.text).toBe("Vercel");
  });
});
