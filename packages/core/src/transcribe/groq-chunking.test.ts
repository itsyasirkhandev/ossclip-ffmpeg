import { describe, expect, it } from "vitest";
import type { Transcript } from "../schema";
import { mergeChunkTranscripts, planAudioChunks } from "./groq-chunking";

describe("planAudioChunks", () => {
  it("returns a single chunk for short audio", () => {
    expect(planAudioChunks(180)).toEqual([
      { index: 0, startSec: 0, durationSec: 180 },
    ]);
  });

  it("splits 20-minute audio into multiple chunks with exact end coverage", () => {
    const total = 20 * 60; // 1200s
    const chunks = planAudioChunks(total);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks).toEqual([
      { index: 0, startSec: 0, durationSec: 600 },
      { index: 1, startSec: 600, durationSec: 600 },
    ]);
    const last = chunks[chunks.length - 1]!;
    expect(last.startSec + last.durationSec).toBe(total);
  });

  it("covers non-multiple durations exactly without drift or overhang", () => {
    const total = 1234.5;
    const chunks = planAudioChunks(total, 500);
    expect(chunks).toEqual([
      { index: 0, startSec: 0, durationSec: 500 },
      { index: 1, startSec: 500, durationSec: 500 },
      { index: 2, startSec: 1000, durationSec: 234.5 },
    ]);
    for (let i = 1; i < chunks.length; i++) {
      const prev = chunks[i - 1]!;
      const cur = chunks[i]!;
      expect(cur.startSec).toBe(prev.startSec + prev.durationSec);
    }
    const last = chunks[chunks.length - 1]!;
    expect(last.startSec + last.durationSec).toBe(total);
  });

  it("returns an empty plan for zero or negative duration", () => {
    expect(planAudioChunks(0)).toEqual([]);
    expect(planAudioChunks(-10)).toEqual([]);
  });

  it("rejects non-positive chunkDurationSec", () => {
    expect(() => planAudioChunks(100, 0)).toThrow(RangeError);
    expect(() => planAudioChunks(100, -5)).toThrow(RangeError);
  });
});

describe("mergeChunkTranscripts", () => {
  it("shifts word timestamps across 3 chunks, preserving language and monotonic ordering", () => {
    const c0: Transcript = {
      language: "ur",
      words: [
        { text: "hello", start: 0.2, end: 0.6 },
        { text: "world", start: 599.1, end: 599.8 },
      ],
    };
    const c1: Transcript = {
      language: "ur",
      words: [
        { text: "second", start: 0.1, end: 0.5 },
        { text: "chunk", start: 599.5, end: 600.2 },
      ],
    };
    const c2: Transcript = {
      language: "ur",
      words: [
        { text: "third", start: 0.0, end: 0.4 },
        { text: "done", start: 1.0, end: 1.5, conf: 0.95 },
      ],
    };

    const merged = mergeChunkTranscripts([
      { startSec: 0, transcript: c0 },
      { startSec: 600, transcript: c1 },
      { startSec: 1200, transcript: c2 },
    ]);

    expect(merged.language).toBe("ur");
    expect(merged.words).toEqual([
      { text: "hello", start: 0.2, end: 0.6 },
      { text: "world", start: 599.1, end: 599.8 },
      { text: "second", start: 600.1, end: 600.5 },
      { text: "chunk", start: 1199.5, end: 1200.2 },
      // Seam overlap (1200.2 vs 1200.0) is repaired monotonically.
      { text: "third", start: 1200.2, end: 1200.4 },
      { text: "done", start: 1201.0, end: 1201.5, conf: 0.95 },
    ]);

    for (let i = 0; i < merged.words.length - 1; i++) {
      const cur = merged.words[i]!;
      const next = merged.words[i + 1]!;
      expect(cur.end).toBeGreaterThan(cur.start);
      expect(next.start).toBeGreaterThanOrEqual(cur.end);
    }
  });

  it("handles out-of-order chunk inputs by sorting by startSec", () => {
    const merged = mergeChunkTranscripts([
      {
        startSec: 600,
        transcript: { language: "en", words: [{ text: "later", start: 1, end: 2 }] },
      },
      {
        startSec: 0,
        transcript: { language: "en", words: [{ text: "earlier", start: 1, end: 2 }] },
      },
    ]);
    expect(merged.words).toEqual([
      { text: "earlier", start: 1, end: 2 },
      { text: "later", start: 601, end: 602 },
    ]);
  });
});
