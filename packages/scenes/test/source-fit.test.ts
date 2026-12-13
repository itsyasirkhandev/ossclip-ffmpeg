import { describe, expect, it } from "vite-plus/test";
import type { SceneCue } from "@ossclip/core";
import {
  captionAnchorAvoiding,
  overlapFraction,
  placeInFreeBand,
  routeAroundSourceText,
  videoObstacleFor,
} from "../src/source-fit";
import { CAPTION_HALF_BAND, layoutSlots } from "../src/stage";

const cue = (
  id: string,
  layout: SceneCue["layout"],
  component: SceneCue["component"],
): SceneCue => ({ id, layout, component, props: {}, startSec: 0, endSec: 4 });

/** The observed §26 case: a burned-in title across the source's top band. */
const TITLE_BAND = [{ y: 0.1, h: 0.3 }];

describe("routing around burned-in source text (FINDINGS §26)", () => {
  it("never places a graphic on top of the source's text", () => {
    for (const component of ["StatCard", "RuleCard", "ChatMock", "TitleCard"] as const) {
      const plan = routeAroundSourceText([cue("a", "video-top", component)], TITLE_BAND);
      for (const c of plan.cues) {
        const slot = layoutSlots(c.layout).graphic!;
        expect(overlapFraction(slot, TITLE_BAND), `${component} overlaps`).toBeLessThanOrEqual(
          0.12,
        );
      }
    }
  });
});

describe("captions around burned-in source text (FINDINGS §26)", () => {
  it("moves the caption off the source's text rather than hiding it", () => {
    const layout = "full-bleed";
    const base = layoutSlots(layout).captionAnchor;
    const onTopOfCaptions = [{ y: base - 0.06, h: 0.12 }];
    const moved = captionAnchorAvoiding(layout, onTopOfCaptions);
    expect(moved).not.toBe(base);
    expect(
      overlapFraction({ y: moved - CAPTION_HALF_BAND, h: CAPTION_HALF_BAND * 2 }, onTopOfCaptions),
    ).toBe(0);
  });
});

describe("routing reserves room for captions (FINDINGS §26)", () => {
  const EDITED = [
    { y: 0.12, h: 0.2 },
    { y: 0.66, h: 0.12 },
  ];

  it("leaves a caption-sized gap when the band can hold both", () => {
    const moved = placeInFreeBand({ x: 0.04, y: 0.14, w: 0.8, h: 0.54 }, EDITED)!;
    expect(moved).not.toBeNull();
    const anchor = captionAnchorAvoiding("graphic-only", EDITED, moved);
    const band = { y: anchor - CAPTION_HALF_BAND, h: CAPTION_HALF_BAND * 2 };
    expect(overlapFraction(band, EDITED), "caption sits on source text").toBe(0);
    const clash = Math.min(band.y + band.h, moved.y + moved.h) - Math.max(band.y, moved.y);
    expect(clash, "caption collides with the routed graphic").toBeLessThanOrEqual(0);
  });
});

describe("a routed graphic and the video it was authored clear of", () => {
  const SEPARATED = ["video-top", "split-left", "split-right", "pip-bubble"] as const;

  const overlap = (layout: (typeof SEPARATED)[number], rect: { y: number; h: number }): number => {
    const v = layoutSlots(layout).video.rect;
    return Math.min(rect.y + rect.h, v.y + v.h) - Math.max(rect.y, v.y);
  };

  it.each(SEPARATED)("%s: routing keeps it clear", (layout) => {
    const moved = placeInFreeBand(
      layoutSlots(layout).graphic!,
      TITLE_BAND,
      videoObstacleFor(layout),
    );
    expect(moved).not.toBeNull();
    expect(overlap(layout, moved!)).toBeLessThanOrEqual(0);
  });
});

describe("falling back to a layout that intends the overlap (R27 §120)", () => {
  const BLOCKING = [
    { y: 0.06, h: 0.16 },
    { y: 0.46, h: 0.34 },
  ];

  it("emits the cue in the new layout, with the rect that was placed there", () => {
    const plan = routeAroundSourceText([cue("a", "video-top", "StatCard")], BLOCKING);
    const to = plan.overlaid[0]!.to;
    const emitted = plan.cues[0]!;
    expect(emitted.layout).toBe(to);
    expect(emitted.graphicRect, "cue kept the authored slot").toBeTruthy();
    expect(overlapFraction(emitted.graphicRect!, BLOCKING)).toBe(0);
    expect(emitted.graphicRect).not.toEqual(layoutSlots("video-top").graphic);
  });
});
