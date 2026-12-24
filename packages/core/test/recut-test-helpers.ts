import fc from "fast-check";
import { TimeMap } from "../src/timemap";
import { isSrcTiming, type SceneTiming } from "../src/overrides";
import type { Segment } from "../src/schema";

export function legacyTiming(timing: SceneTiming | undefined): {
  startSec: number;
  endSec: number;
} {
  if (!timing || isSrcTiming(timing)) {
    throw new Error(`expected a legacy timing, got ${JSON.stringify(timing)}`);
  }
  return timing;
}

export function cutOutputRange(map: TimeMap, cutStart: number, cutEnd: number): TimeMap {
  const segments: Segment[] = [];
  for (const sp of map.spans) {
    const overlapStart = Math.max(sp.outIn, cutStart);
    const overlapEnd = Math.min(sp.outOut, cutEnd);
    if (overlapStart >= overlapEnd) {
      segments.push({ srcIn: sp.srcIn, srcOut: sp.srcOut, kind: "keep" });
      continue;
    }
    if (overlapStart > sp.outIn) {
      segments.push({
        srcIn: sp.srcIn,
        srcOut: sp.srcIn + (overlapStart - sp.outIn),
        kind: "keep",
      });
    }
    if (overlapEnd < sp.outOut) {
      segments.push({ srcIn: sp.srcIn + (overlapEnd - sp.outIn), srcOut: sp.srcOut, kind: "keep" });
    }
  }
  return new TimeMap(segments);
}

export const freshCutScenario = fc
  .record({
    duration: fc.double({ min: 30, max: 300, noNaN: true }),
    cutStartFrac: fc.double({ min: 0.2, max: 0.4, noNaN: true }),
    cutLenFrac: fc.double({ min: 0.05, max: 0.2, noNaN: true }),
  })
  .map(({ duration, cutStartFrac, cutLenFrac }) => {
    const cutStart = duration * cutStartFrac;
    const cutEnd = cutStart + duration * cutLenFrac;
    return { duration, cutStart, cutEnd };
  });
