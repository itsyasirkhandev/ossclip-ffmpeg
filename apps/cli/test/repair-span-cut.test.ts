import { applyRepairs, type Segment, type Transcript } from "@ossclip/core";
import { describe, expect, it } from "vite-plus/test";
import { isRepairSpanCut } from "../src/produce/stage-analyze";

describe("isRepairSpanCut", () => {
  const cutlist: Segment[] = [
    { kind: "keep", srcIn: 0, srcOut: 20.41 },
    { kind: "remove", srcIn: 20.41, srcOut: 20.97, reason: "pause", confidence: 0.9 },
    { kind: "keep", srcIn: 20.97, srcOut: 41.59 },
  ];

  it("ignores small Whisper boundary bleed into an adjacent pause cut", () => {
    // "parcel" ends at 20.44s, overlapping the 20.41-20.97 pause cut by 30ms.
    expect(isRepairSpanCut(cutlist, 20.05, 20.44)).toBe(false);

    const transcript: Transcript = {
      language: "en",
      words: [{ text: "parcel", start: 20.05, end: 20.44 }],
    };
    const { applied, transcript: repaired } = applyRepairs(
      transcript,
      [{ startWord: 0, endWord: 0, heard: "parcel", correction: "Vercel" }],
      { isCut: (s, e) => isRepairSpanCut(cutlist, s, e) },
    );
    expect(applied[0]?.applied).toBe(true);
    expect(repaired.words[0]?.text).toBe("Vercel");
  });

  it("refuses spans inside a removed segment or straddling an interior cut", () => {
    // Completely inside the removed pause
    expect(isRepairSpanCut(cutlist, 20.45, 20.85)).toBe(true);
    // Multi-word span straddling the removed pause
    expect(isRepairSpanCut(cutlist, 20.05, 21.3)).toBe(true);
  });
});
