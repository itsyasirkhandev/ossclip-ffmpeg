import { describe, expect, it } from "vite-plus/test";
import {
  easeZoomProgress,
  generateAutoZoomRegions,
  OverrideDocSchema,
  ZOOM_REGION_DEFAULTS,
  zoomRegionTransformAt,
  type ZoomRegion,
} from "../src/index";

describe("zoomRegions", () => {
  it("defaults to 1.5x, mellow speed, balanced easing, centered focus", () => {
    expect(ZOOM_REGION_DEFAULTS).toEqual({
      scale: 1.5,
      speed: "mellow",
      easing: "balanced",
      x: 0.5,
      y: 0.5,
    });
  });

  it("smoothly zooms in, holds at target scale, and zooms out to 1", () => {
    const regions: ZoomRegion[] = [
      {
        id: "z-1",
        startSec: 1,
        endSec: 4,
        x: 0.25,
        y: 0.75,
        scale: 2.0,
        speed: "mellow",
        easing: "balanced",
      },
    ];
    expect(zoomRegionTransformAt(regions, 0.5).scale).toBe(1);
    const zoomingIn = zoomRegionTransformAt(regions, 1.2);
    expect(zoomingIn.scale).toBeGreaterThan(1);
    expect(zoomingIn.scale).toBeLessThan(2.0);
    expect(zoomingIn.originX).toBe(0.25);
    expect(zoomingIn.originY).toBe(0.75);

    const holding = zoomRegionTransformAt(regions, 2.5);
    expect(holding.scale).toBe(2.0);
    expect(holding.activeId).toBe("z-1");

    const zoomingOut = zoomRegionTransformAt(regions, 3.8);
    expect(zoomingOut.scale).toBeGreaterThan(1);
    expect(zoomingOut.scale).toBeLessThan(2.0);

    expect(zoomRegionTransformAt(regions, 4.5).scale).toBe(1);
  });

  it("supports all 5 easing options cleanly", () => {
    for (const easing of [
      "smooth",
      "balanced",
      "dynamic",
      "gentle-spring",
      "bouncy-spring",
    ] as const) {
      expect(easeZoomProgress(0, easing)).toBe(0);
      expect(easeZoomProgress(1, easing)).toBeCloseTo(1, 2);
      expect(easeZoomProgress(0.5, easing)).toBeGreaterThan(0);
    }
  });

  it("generates auto-zoom regions for code/screen cues and persists in OverrideDocSchema", () => {
    const regions = generateAutoZoomRegions(
      [
        { id: "s1", startSec: 1, endSec: 4, component: "CodeCard" },
        { id: "s2", startSec: 6, endSec: 9, component: "AnnotationSpotlight" },
      ],
      12,
    );
    expect(regions.length).toBe(2);
    expect(regions[0]!.auto).toBe(true);
    const parsed = OverrideDocSchema.parse({ zoomRegions: regions });
    expect(parsed.zoomRegions).toHaveLength(2);
  });
});
