import { describe, expect, it } from "vitest";
import { chunkIdForTimestamp, formatFeedbackTime, normalizeDragBox } from "../src/feedbackApi";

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
});
