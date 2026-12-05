import { describe, expect, it } from "vitest";
import type { SceneCue } from "@ossclip/core";
import {
  CAPTION_HALF_BAND,
  COVER_GRID_RECT,
  COVER_GRID_SAFE,
  COVER_TEXT_RECT,
  DEFAULT_FACE,
  LANDSCAPE_FRAME,
  LANDSCAPE_SAFE_AREA,
  PORTRAIT_FRAME,
  SAFE_AREA,
  SAFE_RECT,
  avoidSlicingText,
  backdropOpacityAt,
  clampGraphicRect,
  contentTransformFor,
  coverTextRect,
  freeBands,
  graphicSlotFor,
  headBand,
  layoutSlots,
  objectPosXFor,
  objectPosYFor,
  safeAreaFor,
  safeRectFor,
  videoSlotAt,
} from "../src/stage";
import { captionAnchorAvoiding } from "../src/source-fit";
import { LANDSCAPE_LAYOUTS, LayoutSchema } from "@ossclip/core";

const cue = (layout: SceneCue["layout"], startSec: number, endSec: number): SceneCue => ({
  id: `${layout}-${startSec}`,
  layout,
  component: "TitleCard",
  props: { title: "X" },
  startSec,
  endSec,
});

describe("cover geometry (FINDINGS §31)", () => {
  it("the grid-safe band is inside the centre square the profile grid keeps", () => {
    // A 1080×1920 cover cropped to a centre square keeps the middle 56.25%;
    // text outside that is simply gone from the profile grid.
    const squareTop = (1 - 1080 / 1920) / 2;
    expect(COVER_GRID_SAFE.top).toBeGreaterThanOrEqual(squareTop);
    expect(1 - COVER_GRID_SAFE.bottom).toBeLessThanOrEqual(1 - squareTop);
  });

  it("is a DIFFERENT constraint from the player safe area — neither contains the other", () => {
    // The grid crop is tighter top and bottom; the player's action rail eats a
    // right edge the grid tile does not have. That is why cover text uses the
    // INTERSECTION rather than either one.
    expect(COVER_GRID_RECT.y).toBeGreaterThan(SAFE_RECT.y);
    expect(COVER_GRID_RECT.x + COVER_GRID_RECT.w).toBeGreaterThan(SAFE_RECT.x + SAFE_RECT.w);
  });

  it("cover text sits inside BOTH constraints", () => {
    for (const r of [COVER_GRID_RECT, SAFE_RECT]) {
      expect(COVER_TEXT_RECT.x).toBeGreaterThanOrEqual(r.x - 1e-9);
      expect(COVER_TEXT_RECT.y).toBeGreaterThanOrEqual(r.y - 1e-9);
      expect(COVER_TEXT_RECT.x + COVER_TEXT_RECT.w).toBeLessThanOrEqual(r.x + r.w + 1e-9);
      expect(COVER_TEXT_RECT.y + COVER_TEXT_RECT.h).toBeLessThanOrEqual(r.y + r.h + 1e-9);
    }
  });

  it("leaves a usable band for a banner", () => {
    expect(COVER_TEXT_RECT.h).toBeGreaterThan(0.4);
    expect(COVER_TEXT_RECT.w).toBeGreaterThan(0.7);
  });
});

describe("cover banner placement (FINDINGS §33)", () => {
  // The reported measurement from the shipped cover: face 36% down, 38% tall.
  const face = { centerYFrac: 0.36, sizeFrac: 0.38 };

  const clearOfHead = (r: { y: number; h: number }) => {
    const head = headBand(face);
    return Math.min(r.y + r.h, head.end) - Math.max(r.y, head.start) <= 1e-9;
  };

  it("keeps the banner off the face — the §33 defect", () => {
    expect(clearOfHead(COVER_TEXT_RECT)).toBe(false); // the shipped behaviour
    expect(clearOfHead(coverTextRect(face))).toBe(true);
  });

  it("stays inside the grid-safe band it started from", () => {
    const r = coverTextRect(face);
    expect(r.y).toBeGreaterThanOrEqual(COVER_TEXT_RECT.y - 1e-9);
    expect(r.y + r.h).toBeLessThanOrEqual(COVER_TEXT_RECT.y + COVER_TEXT_RECT.h + 1e-9);
    expect(r.x).toBe(COVER_TEXT_RECT.x);
  });

  it("takes the TALLER free band, not simply the one below", () => {
    // Face low in the frame ⇒ the room is above it.
    const low = { centerYFrac: 0.72, sizeFrac: 0.3 };
    const r = coverTextRect(low);
    expect(r.y + r.h).toBeLessThanOrEqual(headBand(low).start + 1e-9);
  });

  it("expands the box to a HEAD — a banner on the hair is still on the subject", () => {
    const head = headBand(face);
    expect(head.start).toBeLessThan(face.centerYFrac - face.sizeFrac / 2);
    expect(head.end).toBeGreaterThan(face.centerYFrac + face.sizeFrac / 2);
  });

  it("falls back to the full rect when a close-up leaves no usable band", () => {
    // A banner over the face beats a cover with no headline at all.
    expect(coverTextRect({ centerYFrac: 0.5, sizeFrac: 0.9 })).toEqual(COVER_TEXT_RECT);
  });

  it("no face measured means no constraint", () => {
    expect(coverTextRect(null)).toEqual(COVER_TEXT_RECT);
    expect(coverTextRect(undefined)).toEqual(COVER_TEXT_RECT);
  });

  it("a landscape cover drops the profile-GRID crop (R16 §76)", () => {
    // The grid square is an Instagram constraint on a 9:16 cover. A 16:9
    // cover is a YouTube thumbnail shown whole — squeezing the banner into
    // the middle 56% of an already short frame would be a portrait rule
    // applied to a landscape image.
    const land = coverTextRect(null, LANDSCAPE_FRAME);
    expect(land).toEqual(safeRectFor(LANDSCAPE_FRAME));
    expect(land.h).toBeGreaterThan(COVER_TEXT_RECT.h);
    // The face rule still holds in landscape: the banner routes off the head.
    const face = { centerYFrac: 0.32, sizeFrac: 0.22 };
    const banded = coverTextRect(face, LANDSCAPE_FRAME);
    const head = headBand(face);
    expect(banded.y >= head.end || banded.y + banded.h <= head.start).toBe(true);
    // …and stays inside the landscape safe area.
    expect(banded.y).toBeGreaterThanOrEqual(land.y - 1e-9);
    expect(banded.y + banded.h).toBeLessThanOrEqual(land.y + land.h + 1e-9);
  });
});

describe("freeBands", () => {
  const range = { start: 0, end: 1 };

  it("returns the whole range when nothing blocks it", () => {
    expect(freeBands(range, [])).toEqual([{ start: 0, end: 1 }]);
  });

  it("orders bands tallest first, which is what every caller wants", () => {
    const bands = freeBands(range, [{ y: 0.2, h: 0.1 }]);
    expect(bands[0]!.start).toBeCloseTo(0.3, 9);
    expect(bands[0]!.end).toBe(1);
    expect(bands[1]).toEqual({ start: 0, end: 0.2 });
  });

  it("merges overlapping blockers instead of emitting a phantom gap", () => {
    const bands = freeBands(range, [{ y: 0.2, h: 0.3 }, { y: 0.3, h: 0.3 }]);
    expect(bands).toHaveLength(2);
    expect(bands[0]!.start).toBeCloseTo(0.6, 9);
    expect(bands[1]!.end).toBeCloseTo(0.2, 9);
  });

  it("clips blockers to the range and drops ones entirely outside it", () => {
    expect(freeBands({ start: 0.4, end: 0.8 }, [{ y: 0, h: 0.1 }])).toEqual([
      { start: 0.4, end: 0.8 },
    ]);
  });

  it("a fully blocked range has no free band at all", () => {
    expect(freeBands(range, [{ y: -0.5, h: 2 }])).toEqual([]);
  });
});

describe("non-portrait sources (generalization)", () => {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const LANDSCAPE = 16 / 9;
  const TALL_PHONE = 1080 / 2340; // 19.5:9, what a modern phone actually shoots

  it("a landscape source has no vertical overflow to bias", () => {
    // `cover` scales it to the slot's HEIGHT, so the whole source height shows
    // and there is nothing to slide. The old math assumed 9:16 outright and
    // would have computed a bias against a height the element never has.
    const face = { centerYFrac: 0.3, sizeFrac: 0.3, sourceAspect: LANDSCAPE };
    expect(objectPosYFor(full, face)).toBe(0.5);
  });

  it("…and is biased HORIZONTALLY instead, toward the measured face", () => {
    const left = { centerYFrac: 0.3, centerXFrac: 0.2, sourceAspect: LANDSCAPE };
    const right = { centerYFrac: 0.3, centerXFrac: 0.8, sourceAspect: LANDSCAPE };
    expect(objectPosXFor(full, left)).toBeLessThan(objectPosXFor(full, right));
    // A face against the source's own edge clamps — there is nothing further
    // out to show, and sliding past it would letterbox the slot.
    expect(objectPosXFor(full, { ...left, centerXFrac: 0.02 })).toBe(0);
    expect(objectPosXFor(full, { ...right, centerXFrac: 0.98 })).toBe(1);
  });

  it("a portrait source is never biased horizontally", () => {
    // The 9:16 case must be untouched by any of this.
    expect(objectPosXFor(full, { centerYFrac: 0.38, centerXFrac: 0.2 })).toBe(0.5);
    expect(objectPosXFor(full, DEFAULT_FACE)).toBe(0.5);
  });

  it("an unmeasured horizontal position stays centred rather than guessing", () => {
    expect(objectPosXFor(full, { centerYFrac: 0.3, sourceAspect: LANDSCAPE })).toBe(0.5);
  });

  it("a taller-than-9:16 phone source still keeps the chin in a short band", () => {
    const rect = { x: 0, y: 0, w: 1, h: 0.42 }; // video-top
    const face = { centerYFrac: 0.38, sizeFrac: 0.22, sourceAspect: TALL_PHONE };
    const slotH = 0.42 * 1920;
    const displayedH = 1080 / TALL_PHONE;
    const offset = objectPosYFor(rect, face) * (displayedH - slotH);
    const chin = (face.centerYFrac + face.sizeFrac / 2) * displayedH;
    expect(chin - offset).toBeLessThanOrEqual(slotH);
  });

  it("omitting sourceAspect reproduces the old portrait-only behaviour exactly", () => {
    const rect = { x: 0, y: 0, w: 1, h: 0.42 };
    const face = { centerYFrac: 0.38, sizeFrac: 0.22 };
    expect(objectPosYFor(rect, face)).toBe(objectPosYFor(rect, { ...face, sourceAspect: 1080 / 1920 }));
  });
});

describe("crop avoids slicing burned-in text (FINDINGS §36)", () => {
  const VIDEO_TOP = { x: 0, y: 0, w: 1, h: 0.42 };
  const FACE = { centerYFrac: 0.36, sizeFrac: 0.38, sourceAspect: 720 / 1280 };
  /** The real reel's title: a black box at 13-24% of the source. */
  const TITLE = { y: 0.13, h: 0.11 };

  /** Where the crop window sits in the source, as fractions of source height. */
  function window(posY: number, rect: { h: number }, face: typeof FACE) {
    const slotH = rect.h * 1920;
    const displayedH = Math.max(slotH, (1 * 1080) / face.sourceAspect);
    const winH = slotH / displayedH;
    const top = posY * (1 - winH);
    return { top, bottom: top + winH };
  }

  function slices(posY: number, band: { y: number; h: number }) {
    const { top, bottom } = window(posY, VIDEO_TOP, FACE);
    const cutsTop = band.y < top && top < band.y + band.h;
    const cutsBottom = band.y < bottom && bottom < band.y + band.h;
    return cutsTop || cutsBottom;
  }

  it("the unadjusted crop does slice the real clip's title", () => {
    // Guards the premise: without this the fix would be untestable.
    expect(slices(objectPosYFor(VIDEO_TOP, FACE), TITLE)).toBe(true);
  });

  it("adjusts so the title is either whole or absent, never cut", () => {
    const posY = avoidSlicingText(objectPosYFor(VIDEO_TOP, FACE), VIDEO_TOP, FACE, [TITLE]);
    expect(slices(posY, TITLE)).toBe(false);
  });

  it("moves as little as it can", () => {
    const before = objectPosYFor(VIDEO_TOP, FACE);
    const after = avoidSlicingText(before, VIDEO_TOP, FACE, [TITLE]);
    expect(Math.abs(after - before)).toBeLessThan(0.35);
  });

  it("is a no-op without bands, and when the whole source is visible", () => {
    const before = objectPosYFor(VIDEO_TOP, FACE);
    expect(avoidSlicingText(before, VIDEO_TOP, FACE, [])).toBe(before);
    const full = { x: 0, y: 0, w: 1, h: 1 };
    const posY = objectPosYFor(full, DEFAULT_FACE);
    expect(avoidSlicingText(posY, full, DEFAULT_FACE, [TITLE])).toBe(posY);
  });

  it("keeps the original when no shift can resolve the band", () => {
    // A band taller than the window can neither be excluded nor included.
    const huge = { y: 0.05, h: 0.9 };
    const before = objectPosYFor(VIDEO_TOP, FACE);
    expect(avoidSlicingText(before, VIDEO_TOP, FACE, [huge])).toBe(before);
  });

  it("layoutSlots applies it, and videoSlotAt only while the text is up", () => {
    const plain = layoutSlots("video-top", FACE).video.objectPosY;
    const avoided = layoutSlots("video-top", FACE, [TITLE]).video.objectPosY;
    expect(avoided).not.toBe(plain);

    const cues: SceneCue[] = [
      { id: "a", layout: "video-top", component: "StatCard", props: {}, startSec: 0, endSec: 8 },
    ];
    const regions = [{ ...TITLE, startSec: 0, endSec: 3 }];
    expect(videoSlotAt(cues, 1.5, FACE, regions).objectPosY).toBeCloseTo(avoided, 6);
    expect(videoSlotAt(cues, 5, FACE, regions).objectPosY).toBeCloseTo(plain, 6);
  });
});

describe("plain cues are invisible to the stage morph (PLAN 2026-07-30 Task A)", () => {
  // A full-bleed plain cue butts FLUSH against its graphic neighbour (the
  // fill leaves no assembler gap), so without the morph filter the ±1e-3
  // neighbour probes would see it where they used to see a gap — and the
  // slot would finish its end-of-scene morph to base, snap back to the
  // graphic layout, and morph a second time. This is the no-regression pin
  // for the whole task: unedited plain must be indistinguishable from a gap.
  const graphic = cue("video-top", 2, 5);
  const plain: SceneCue = { id: "take-0", kind: "plain", layout: "full-bleed", startSec: 5, endSec: 12 };

  it("videoSlotAt with a flush plain neighbour matches today's cue↔gap everywhere", () => {
    for (let t = 0; t <= 12; t += 0.05) {
      expect(videoSlotAt([graphic, plain], t), `t=${t}`).toEqual(videoSlotAt([graphic], t));
    }
  });

  it("backdropOpacityAt likewise", () => {
    for (let t = 0; t <= 12; t += 0.05) {
      expect(backdropOpacityAt([graphic, plain], t), `t=${t}`).toBe(backdropOpacityAt([graphic], t));
    }
  });

  it("a plain cue whose layout was overridden away from full-bleed DOES stage", () => {
    const asPip: SceneCue = { ...plain, layout: "pip-bubble" };
    const graphicPip = cue("pip-bubble", 5, 12);
    expect(videoSlotAt([asPip], 8)).toEqual(videoSlotAt([graphicPip], 8));
    expect(backdropOpacityAt([asPip], 8)).toBe(backdropOpacityAt([graphicPip], 8));
  });
});

describe("clampGraphicRect (PLAN 2026-07-31 Task 2)", () => {
  it("keeps a hand-set rect inside SAFE_RECT with the minimum size enforced", () => {
    const wild = clampGraphicRect({ x: -0.5, y: 1.2, w: 3, h: 0.001 });
    expect(wild.x).toBeGreaterThanOrEqual(SAFE_RECT.x);
    expect(wild.y).toBeGreaterThanOrEqual(SAFE_RECT.y);
    expect(wild.x + wild.w).toBeLessThanOrEqual(SAFE_RECT.x + SAFE_RECT.w + 1e-9);
    expect(wild.y + wild.h).toBeLessThanOrEqual(SAFE_RECT.y + SAFE_RECT.h + 1e-9);
    expect(wild.w).toBeGreaterThanOrEqual(0.08);
    expect(wild.h).toBeGreaterThanOrEqual(0.05);
  });

  it("is the identity on a rect already inside — every layout's own slot", () => {
    for (const layout of ["video-top", "pip-bubble", "graphic-only", "blurred-behind"] as const) {
      const slot = layoutSlots(layout).graphic;
      if (!slot) continue;
      expect(clampGraphicRect(slot)).toEqual(slot);
    }
  });
});

describe("caption anchor honours a hand-moved rect on a CLEAN source (R11 Task 2b)", () => {
  it("returns the layout anchor when the rect is the default and there are no regions", () => {
    expect(captionAnchorAvoiding("video-top", [])).toBe(layoutSlots("video-top").captionAnchor);
    expect(captionAnchorAvoiding("blurred-behind", [], layoutSlots("blurred-behind").graphic)).toBe(
      layoutSlots("blurred-behind").captionAnchor,
    );
  });

  it("moves the anchor off a rect dragged onto it, with zero source-text regions", () => {
    const base = layoutSlots("blurred-behind").captionAnchor;
    // Park the graphic squarely on the default caption anchor.
    const onTop = { x: 0.1, y: base - 0.1, w: 0.7, h: 0.2 };
    const moved = captionAnchorAvoiding("blurred-behind", [], onTop);
    expect(moved).not.toBe(base);
    // The moved anchor's band is clear of the rect.
    expect(moved < onTop.y || moved > onTop.y + onTop.h).toBe(true);
  });
});

describe("landscape frame (R15)", () => {
  const LS = LANDSCAPE_FRAME;

  it("a 16:9 source in a 16:9 full-bleed slot needs no crop bias at all", () => {
    // The whole point of a landscape export: the picture fits exactly, so
    // there is no overflow to bias and nothing of the frame is thrown away.
    const face = { centerYFrac: 0.4, sizeFrac: 0.2, sourceAspect: 16 / 9 };
    const full = { x: 0, y: 0, w: 1, h: 1 };
    expect(objectPosYFor(full, face, LS)).toBe(0.5);
    expect(objectPosXFor(full, face, LS)).toBe(0.5);
  });

  it("the SAME source in the portrait frame is cropped hard — the asymmetry the frame arg exists for", () => {
    const face = { centerYFrac: 0.4, sizeFrac: 0.2, sourceAspect: 16 / 9, centerXFrac: 0.3 };
    const full = { x: 0, y: 0, w: 1, h: 1 };
    // Portrait: a 16:9 source is height-constrained and spills sideways.
    expect(objectPosXFor(full, face, PORTRAIT_FRAME)).not.toBe(0.5);
  });

  it("landscape drops the platform chrome insets", () => {
    expect(safeAreaFor(LS)).toBe(LANDSCAPE_SAFE_AREA);
    expect(safeAreaFor(PORTRAIT_FRAME)).toBe(SAFE_AREA);
    // Landscape has no action rail to dodge, so its usable rect is wider.
    expect(safeRectFor(LS).w).toBeGreaterThan(safeRectFor(PORTRAIT_FRAME).w);
  });

  it("clampGraphicRect respects the frame it is given", () => {
    const wide = { x: 0.03, y: 0.03, w: 0.9, h: 0.5 };
    // Legal in landscape (left inset 0.05)…
    expect(clampGraphicRect(wide, LS).x).toBeCloseTo(0.05, 6);
    // …and pushed further in under portrait's tighter, rail-aware rect.
    expect(clampGraphicRect(wide, PORTRAIT_FRAME).w).toBeLessThan(
      clampGraphicRect(wide, LS).w,
    );
  });

  it("every layout still resolves a graphic slot inside the LANDSCAPE safe rect", () => {
    const safe = safeRectFor(LS);
    for (const layout of LayoutSchema.options) {
      const g = clampGraphicRect(graphicSlotFor({ layout }, LS), LS);
      expect(g.x, layout).toBeGreaterThanOrEqual(safe.x - 1e-9);
      expect(g.y, layout).toBeGreaterThanOrEqual(safe.y - 1e-9);
      expect(g.x + g.w, layout).toBeLessThanOrEqual(safe.x + safe.w + 1e-9);
      expect(g.y + g.h, layout).toBeLessThanOrEqual(safe.y + safe.h + 1e-9);
    }
  });

  it("defaults stay portrait, so no existing caller changes behaviour", () => {
    const face = { centerYFrac: 0.38, sizeFrac: 0.22 };
    const band = { x: 0, y: 0, w: 1, h: 0.42 };
    expect(objectPosYFor(band, face)).toBe(objectPosYFor(band, face, PORTRAIT_FRAME));
    expect(layoutSlots("video-top", face)).toEqual(
      layoutSlots("video-top", face, [], PORTRAIT_FRAME),
    );
  });
});

describe("objectPos subject guard (2026-08-16 incident)", () => {
  const FULL_RECT = { x: 0, y: 0, w: 1, h: 1 };
  // The incident's measured face: a screen recording's camera PiP — 11.9% of
  // frame height, sitting bottom-right — in a 3456×2234 (1.547:1) source.
  const pipFace = {
    centerYFrac: 0.76,
    sizeFrac: 0.119,
    centerXFrac: 0.88,
    sourceAspect: 3456 / 2234,
  };

  it("without a subject, the PiP face pins the crop to the frame bottom — the incident", () => {
    // 1.547 source cover-cropped into 16:9 overflows vertically; the chin
    // constraint pushes the offset past the overflow and clamps to 1.0,
    // which is exactly what cut the top 28% of every full-frame stretch.
    // Pinned as the OLD behaviour: absent subject must keep it byte-for-byte
    // so every existing render-props renders unchanged.
    expect(objectPosYFor(FULL_RECT, pipFace, LANDSCAPE_FRAME)).toBe(1);
  });

  it("subject 'screen' centres both axes — a face that is not the subject must not steer the crop", () => {
    const screenFace = { ...pipFace, subject: "screen" as const };
    expect(objectPosYFor(FULL_RECT, screenFace, LANDSCAPE_FRAME)).toBe(0.5);
    // Portrait frame makes the source width-overflow, so without the guard X
    // would chase centerXFrac 0.88 into the corner.
    expect(objectPosXFor(FULL_RECT, screenFace, PORTRAIT_FRAME)).toBe(0.5);
    expect(objectPosXFor(FULL_RECT, pipFace, PORTRAIT_FRAME)).not.toBe(0.5);
  });

  it("absent subject keeps the old face-biased values byte-for-byte, and 'face' is its synonym", () => {
    const band = { x: 0, y: 0, w: 1, h: 0.42 }; // the video-top slot
    const face = { centerYFrac: 0.38, sizeFrac: 0.22 };
    // Exact pre-guard numbers, hand-derived from the §13 interval math —
    // pinned as literals so a regression here cannot hide behind "the
    // function agrees with itself".
    expect(objectPosYFor(band, face)).toBeCloseTo(0.2629310344827586, 12);
    const wide = { centerYFrac: 0.38, sizeFrac: 0.22, centerXFrac: 0.7, sourceAspect: 16 / 9 };
    expect(objectPosXFor(FULL_RECT, wide)).toBeCloseTo(0.7925714285714286, 12);
    // An explicit "face" subject is the absent default spelled out.
    expect(objectPosYFor(band, { ...face, subject: "face" as const })).toBe(
      objectPosYFor(band, face),
    );
    expect(objectPosXFor(FULL_RECT, { ...wide, subject: "face" as const })).toBe(
      objectPosXFor(FULL_RECT, wide),
    );
  });
});

describe("contentTransformFor (user override composes ON TOP of the framing crop)", () => {
  // VideoStage applies this transform on the wrapper AROUND ContentCrop, and
  // the seal is structural: this function's inputs are only zoom + the user's
  // scale/dx/dy, and `activeCropBox` (content-crop.ts) takes no override at
  // all — so neither concern can consume the other, and "Reset framing"
  // returns exactly to the automatic framing.
  it("a no-op correction is NO transform — the legacy DOM stays byte-identical", () => {
    expect(contentTransformFor(1, 1, 0, 0)).toBeUndefined();
  });

  it("zoom and user scale compose multiplicatively, translate applied first", () => {
    expect(contentTransformFor(2, 1.5, 12, -8)).toBe("translate(12px, -8px) scale(3)");
  });

  it("the idle zoom alone flows through the same wrapper channel", () => {
    expect(contentTransformFor(1.05, 1, 0, 0)).toBe("scale(1.05)");
  });

  it("a pure translate does not emit a redundant scale(1)", () => {
    expect(contentTransformFor(1, 1, 5, 0)).toBe("translate(5px, 0px)");
  });
});
