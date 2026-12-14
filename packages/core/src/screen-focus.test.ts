import { describe, expect, it } from "vite-plus/test";
import {
  excludeScreenFocusFromWindows,
  MIN_FOCUS_FRAGMENT_SEC,
  resolveScreenFocus,
  type ResolvedScreenFocus,
} from "./screen-focus";
import { mapFromKeptSpans } from "./timemap";

describe("screen-focus", () => {
  it("merges adjacent same-id fragments across a removed pause and drops sub-250ms slivers", () => {
    const timeMap = mapFromKeptSpans([
      { srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 },
      { srcIn: 11, srcOut: 16, outIn: 10, outOut: 15 },
    ]);

    const resolved = resolveScreenFocus(
      [
        {
          id: "click-code",
          srcStart: 9.2,
          srcEnd: 11.8,
          rect: { x: 0.1, y: 0.5, w: 0.8, h: 0.1 },
          kind: "zoom+highlight",
          zoomScale: 1.4,
          highlightStyle: "box",
        },
        {
          id: "tiny-sliver",
          srcStart: 9.9,
          srcEnd: 11.05,
          rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.1 },
          kind: "highlight",
          highlightStyle: "box",
        },
      ],
      timeMap,
    );

    expect(resolved).toHaveLength(1);
    expect(resolved[0]!.id).toBe("click-code");
    expect(resolved[0]!.outStart).toBeCloseTo(9.2, 4);
    expect(resolved[0]!.outEnd).toBeCloseTo(10.8, 4);
  });

  it("drops or trims focus cues overlapping blocked full-screen scene windows", () => {
    const cues: ResolvedScreenFocus[] = [
      {
        id: "covered",
        outStart: 65.5,
        outEnd: 68.0,
        rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.1 },
        kind: "zoom+highlight",
        zoomScale: 1.4,
        highlightStyle: "box",
        color: "#FACC15",
        easeSec: 0.3,
      },
      {
        id: "partially-covered",
        outStart: 10.0,
        outEnd: 12.0,
        rect: { x: 0.2, y: 0.3, w: 0.4, h: 0.1 },
        kind: "zoom+highlight",
        zoomScale: 1.5,
        highlightStyle: "box",
        color: "#38BDF8",
        easeSec: 0.3,
      },
    ];

    const out = excludeScreenFocusFromWindows(cues, [
      { start: 65.0, end: 69.0 },
      { start: 10.8, end: 12.5 },
    ]);

    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe("partially-covered");
    expect(out[0]!.outStart).toBeCloseTo(10.0, 4);
    expect(out[0]!.outEnd).toBeCloseTo(10.8, 4);
    expect(out[0]!.outEnd - out[0]!.outStart).toBeGreaterThanOrEqual(MIN_FOCUS_FRAGMENT_SEC);
  });
});
