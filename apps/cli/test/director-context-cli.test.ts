import { describe, expect, it } from "vite-plus/test";
import {
  beatSheetCacheKey,
  captionChoreographyCacheKey,
  hashInstructionsText,
  sfxCacheKey,
} from "../src/produce/cache-keys";

describe("CLI cache keys respect director context & locks", () => {
  it("beatSheetCacheKey invalidates on instructionsHash and redactionsEnabled", () => {
    const base = {
      promptVersion: "v2",
      providerName: "gemini",
      llmModel: null,
      intent: "Launch demo",
      cleanup: "standard" as const,
      words: ["hello", "world"],
      aspect: "9:16" as const,
    };
    const kBase = beatSheetCacheKey(base);
    const kInstr = beatSheetCacheKey({
      ...base,
      instructionsHash: hashInstructionsText("Prefer short 2-word punchy titles."),
    });
    const kRedact = beatSheetCacheKey({
      ...base,
      redactionsEnabled: true,
    });
    expect(kInstr).not.toBe(kBase);
    expect(kRedact).not.toBe(kBase);
    expect(kInstr).not.toBe(kRedact);
  });

  it("sfxCacheKey and captionChoreographyCacheKey invalidate on intent and instructionsHash", () => {
    const instrHash = hashInstructionsText("Minimal subtle cues only");
    const sfxBase = sfxCacheKey({
      promptVersion: 1,
      beatKey: "abc12345",
      level: "normal",
      libraryHash: "lib1",
      words: ["hello", "world"],
    });
    const sfxIntent = sfxCacheKey({
      promptVersion: 1,
      beatKey: "abc12345",
      level: "normal",
      libraryHash: "lib1",
      words: ["hello", "world"],
      intent: "Calm walkthrough",
    });
    const sfxInstr = sfxCacheKey({
      promptVersion: 1,
      beatKey: "abc12345",
      level: "normal",
      libraryHash: "lib1",
      words: ["hello", "world"],
      instructionsHash: instrHash,
    });
    expect(sfxIntent).not.toBe(sfxBase);
    expect(sfxInstr).not.toBe(sfxBase);

    const words = [{ text: "hello", srcStartMs: 0 }];
    const choreoBase = captionChoreographyCacheKey({
      version: 1,
      aspect: "9:16",
      providerName: "gemini",
      words,
    });
    const choreoIntent = captionChoreographyCacheKey({
      version: 1,
      aspect: "9:16",
      providerName: "gemini",
      words,
      intent: "Fast product launch",
    });
    const choreoInstr = captionChoreographyCacheKey({
      version: 1,
      aspect: "9:16",
      providerName: "gemini",
      words,
      instructionsHash: instrHash,
    });
    expect(choreoIntent).not.toBe(choreoBase);
    expect(choreoInstr).not.toBe(choreoBase);
  });
});
