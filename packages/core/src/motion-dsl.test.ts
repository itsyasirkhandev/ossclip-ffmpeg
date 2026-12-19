import { describe, expect, it } from "vite-plus/test";
import { applyMotionEase, createSeededRandom, evaluateTrack, parseMotionDsl } from "./motion-dsl";

describe("motion-dsl", () => {
  it("parses header, sfx, elements, repeat, and indented tracks", () => {
    const src = `
# Hook overlay
canvas 1080x1920 fps=30 duration=3.5 bg=transparent
sfx whoosh at=0.1 gain=0.7
sfx boom at=0.5 len=1.2

rect x=540 y=720 w=820 h=240 radius=24 fill=surface stroke=accent
  scale 0:0.8 0.4:1 outback
  opacity 0:0 0.2:1 snap

text "{}x faster" value=1 size=96 x=540 y=720 fill=accent
  value 0.3:1 1.5:4.8 outcubic

repeat n=4 cols=2 dx=80 dy=80 dt=0.05
  circle x=100 y=100 r=20 fill=accent
`;
    const res = parseMotionDsl(src);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.scene.header).toEqual({
      width: 1080,
      height: 1920,
      fps: 30,
      duration: 3.5,
      bg: "transparent",
    });
    expect(res.scene.sfx).toHaveLength(2);
    expect(res.scene.elements).toHaveLength(3);
    expect(res.scene.elements[0]?.tracks).toHaveLength(2);
    expect(res.scene.elements[2]?.children).toHaveLength(1);
  });

  it("reports line-numbered validation errors for bad syntax", () => {
    const src = [
      "canvas 1080x1920 fps=30 duration=3",
      "text unquoted x=100 y=100",
      "  opacity 0:0 1:1 bad_ease",
      "unknown_el x=0 y=0",
    ].join("\n");

    const res = parseMotionDsl(src);
    expect(res.ok).toBe(false);
    if (res.ok) return;

    expect(res.errors.some((e) => e.line === 2)).toBe(true);
    expect(res.errors.some((e) => e.line === 3)).toBe(true);
    expect(res.errors.some((e) => e.line === 4)).toBe(true);
  });

  it("evaluates keyframes, holds endpoints, and applies delay offsets", () => {
    const track = {
      prop: "x" as const,
      keys: [
        { time: 1, value: 100 },
        { time: 2, value: 200 },
      ],
      ease: "linear" as const,
      dt: 0,
    };

    expect(evaluateTrack(track, 0.5)).toBe(100);
    expect(evaluateTrack(track, 1.5)).toBe(150);
    expect(evaluateTrack(track, 3.0)).toBe(200);
    expect(evaluateTrack(track, 1.7, 0.2)).toBe(150);
  });

  it("produces deterministic easing endpoints and seeded random sequences", () => {
    expect(applyMotionEase("snap", 0)).toBe(0);
    expect(applyMotionEase("snap", 1)).toBe(1);
    expect(applyMotionEase("outback", 1)).toBeCloseTo(1, 5);
    expect(applyMotionEase("elastic", 0)).toBe(0);
    expect(applyMotionEase("elastic", 1)).toBe(1);

    const a = createSeededRandom(42);
    const b = createSeededRandom(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
