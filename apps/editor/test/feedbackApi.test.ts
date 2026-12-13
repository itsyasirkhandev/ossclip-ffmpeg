import { describe, expect, it } from "vite-plus/test";
import {
  chunkIdForTimestamp,
  formatFeedbackTime,
  isCommentVisibleAtTime,
  normalizeDragBox,
  type FeedbackComment,
} from "../src/feedbackApi";

describe("feedbackApi helpers", () => {
  const stage = { left: 100, top: 50, width: 400, height: 200 };

  it("normalizes forward drag coordinates into 0..1 stage space", () => {
    const box = normalizeDragBox({ x: 200, y: 100 }, { x: 400, y: 200 }, stage);
    expect(box.x).toBeCloseTo(0.25, 4);
    expect(box.y).toBeCloseTo(0.25, 4);
    expect(box.w).toBeCloseTo(0.5, 4);
    expect(box.h).toBeCloseTo(0.5, 4);
  });

  it("normalizes reverse drag (bottom-right to top-left) and clamps to bounds", () => {
    const box = normalizeDragBox({ x: 550, y: 300 }, { x: 80, y: 30 }, stage);
    expect(box).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("creates a centered spotlight box on a single click", () => {
    const box = normalizeDragBox({ x: 300, y: 150 }, { x: 301, y: 150 }, stage);
    expect(box.w).toBeCloseTo(0.14, 4);
    expect(box.h).toBeCloseTo(0.14, 4);
    expect(box.x).toBeCloseTo(0.43, 4);
    expect(box.y).toBeCloseTo(0.43, 4);
  });

  it("maps timestamps to zero-padded chunk IDs and readable timecodes", () => {
    expect(chunkIdForTimestamp(0)).toBe("chunk-0000");
    expect(chunkIdForTimestamp(25.4)).toBe("chunk-0001");
    expect(formatFeedbackTime(72.5)).toBe("1:12.50");
  });

  it("shows open feedback boxes only inside their flagged time window", () => {
    const base: FeedbackComment = {
      id: "fb_1",
      chunkId: "chunk-0000",
      timestampSec: 10,
      endTimestampSec: 13,
      frame: 300,
      box: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 },
      note: "fix title",
      status: "open",
      createdAt: "2026-12-11T00:00:00Z",
    };
    expect(isCommentVisibleAtTime(base, 2)).toBe(false);
    expect(isCommentVisibleAtTime(base, 11.5)).toBe(true);
    expect(isCommentVisibleAtTime(base, 18)).toBe(false);

    const noEnd = { ...base, endTimestampSec: undefined };
    expect(isCommentVisibleAtTime(noEnd, 11)).toBe(true);
    expect(isCommentVisibleAtTime(noEnd, 15)).toBe(false);
  });
});
