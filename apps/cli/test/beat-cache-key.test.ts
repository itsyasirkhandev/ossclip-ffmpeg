import { describe, expect, it } from "vite-plus/test";
import { PRODUCER_PROMPT_VERSION } from "@ossclip/core";
import { beatCacheKeyCandidates, beatSheetCacheKey, clipWindowCacheKey } from "../src/produce";

describe("beatSheetCacheKey", () => {
  const base = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    providerName: "gemini" as const,
    llmModel: "gemini-3.7-flash",
    intent: "make it punchy",
    cleanup: "standard" as const,
    words: ["one", "two", "three"],
    aspect: "9:16" as const,
  };

  it("still separates the things it always separated", () => {
    const key = beatSheetCacheKey(base);
    expect(beatSheetCacheKey({ ...base, providerName: "claude" })).not.toBe(key);
    expect(beatSheetCacheKey({ ...base, llmModel: "gemini-3.5-flash-lite" })).not.toBe(key);
    expect(beatSheetCacheKey({ ...base, intent: "make it calm" })).not.toBe(key);
    expect(beatSheetCacheKey({ ...base, cleanup: "aggressive" })).not.toBe(key);
    expect(beatSheetCacheKey({ ...base, forceComponent: "FlowDiagram" })).not.toBe(key);
    // Keyed on the repaired transcript's TEXT, not its word count: a repair
    // that swaps "coach and" for "code churn" leaves the count identical.
    expect(beatSheetCacheKey({ ...base, words: ["one", "two", "четыре"] })).not.toBe(key);
    // §93f: a clip run and a full run of the same source must not collide.
    expect(beatSheetCacheKey({ ...base, clipTargetSec: 60 })).not.toBe(key);
    expect(
      beatSheetCacheKey({
        ...base,
        clipWindow: { startWord: 0, endWord: 2, startSec: 0, endSec: 1, reason: "r" },
      }),
    ).not.toBe(key);
    // A re-measured framing steers layout choice, so it must replan.
    expect(
      beatSheetCacheKey({
        ...base,
        framing: {
          windows: [{ startSec: 0, endSec: 1, faceFracOfCanvas: 0.3 }],
          canvasAspect: 9 / 16,
          layouts: [],
          zoom: 1.2,
        },
      }),
    ).not.toBe(key);
  });

  it("an unset effort keeps the key byte-identical to the pre-knob code", () => {
    // "fc437963" was computed by THIS fixture against the shipped algorithm
    // at HEAD 404a469, BEFORE the effort field existed (a temporary test
    // logged it). If this fails, every user's warm workdir re-runs the LLM —
    // the exact cache invalidation the conditional append exists to prevent.
    expect(beatSheetCacheKey({ ...base, promptVersion: "vX-fixed" })).toBe("fc437963");
  });
});

describe("clipWindowCacheKey", () => {
  const base = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    providerName: "antigravity" as const,
    llmModel: "gemini-3.7-flash",
    intent: "make it punchy",
    clipTargetSec: 60,
    words: ["one", "two", "three"],
    aspect: "9:16" as const,
  };

  it("an unset effort keeps the key byte-identical to the pre-knob code", () => {
    // "fe2ae666": this fixture against the shipped algorithm at HEAD 404a469,
    // captured before the effort field existed — see beatSheetCacheKey's twin
    // test for what breaking it costs.
    expect(clipWindowCacheKey({ ...base, promptVersion: "vX-fixed" })).toBe("fe2ae666");
  });
});

describe("beatCacheKeyCandidates", () => {
  const parts = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    llmModel: undefined,
    cleanup: "standard" as const,
    words: ["one", "two"],
    aspect: "9:16" as const,
  };

  it("then the provider this run would fall back to — the key a timeout actually wrote", () => {
    const keys = beatCacheKeyCandidates(parts, "antigravity", "claude-cli");
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(beatSheetCacheKey({ ...parts, providerName: "claude-cli" }));
  });

  it("no fallback key when the primary has no fallback — gemini never substitutes", () => {
    expect(beatCacheKeyCandidates(parts, "gemini", undefined)).toEqual([
      beatSheetCacheKey({ ...parts, providerName: "gemini" }),
    ]);
  });
});

describe("cut words in the plan keys", () => {
  const beat = {
    promptVersion: PRODUCER_PROMPT_VERSION,
    providerName: "gemini" as const,
    llmModel: null,
    intent: "",
    cleanup: "standard" as const,
    words: ["one", "two", "three"],
    aspect: "9:16" as const,
  };
  const clip = { ...beat, clipTargetSec: 60 };

  it("a different cut set misses", () => {
    expect(beatSheetCacheKey({ ...beat, cutWords: [0, 1] })).not.toBe(
      beatSheetCacheKey({ ...beat, cutWords: [1] }),
    );
    expect(beatSheetCacheKey({ ...beat, cutWords: [0] })).not.toBe(beatSheetCacheKey(beat));
    expect(clipWindowCacheKey({ ...clip, cutWords: [0] })).not.toBe(clipWindowCacheKey(clip));
  });

  it("an empty cut set keeps the old key", () => {
    expect(beatSheetCacheKey({ ...beat, cutWords: [] })).toBe(beatSheetCacheKey(beat));
    expect(clipWindowCacheKey({ ...clip, cutWords: [] })).toBe(clipWindowCacheKey(clip));
  });
});
