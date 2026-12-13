import { describe, expect, it } from "vite-plus/test";
import type { SceneCue } from "@ossclip/core";
import {
  COVER_GRID_RECT,
  COVER_TEXT_RECT,
  LANDSCAPE_FRAME,
  PORTRAIT_FRAME,
  SAFE_RECT,
  avoidSlicingText,
  coverTextRect,
  freeBands,
  headBand,
  objectPosXFor,
  objectPosYFor,
  safeRectFor,
  videoSlotAt,
} from "../src/stage";

const cue = (layout: SceneCue["layout"], startSec: number, endSec: number): SceneCue => ({
  id: `${layout}-${startSec}`,
  layout,
  component: "TitleCard",
  props: { title: "X" },
  startSec,
  endSec,
});

describe("cover geometry (FINDINGS §31)", () => {
  it("cover text sits inside BOTH constraints", () => {
    for (const r of [COVER_GRID_RECT, SAFE_RECT]) {
      expect(COVER_TEXT_RECT.x).toBeGreaterThanOrEqual(r.x - 1e-9);
      expect(COVER_TEXT_RECT.y).toBeGreaterThanOrEqual(r.y - 1e-9);
      expect(COVER_TEXT_RECT.x + COVER_TEXT_RECT.w).toBeLessThanOrEqual(r.x + r.w + 1e-9);
      expect(COVER_TEXT_RECT.y + COVER_TEXT_RECT.h).toBeLessThanOrEqual(r.y + r.h + 1e-9);
    }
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

  it("a landscape cover drops the profile-GRID crop (R16 §76)", () => {
    const land = coverTextRect(null, LANDSCAPE_FRAME);
    expect(land).toEqual(safeRectFor(LANDSCAPE_FRAME));
    expect(land.h).toBeGreaterThan(COVER_TEXT_RECT.h);
    const landFace = { centerYFrac: 0.32, sizeFrac: 0.22 };
    const banded = coverTextRect(landFace, LANDSCAPE_FRAME);
    const head = headBand(landFace);
    expect(banded.y >= head.end || banded.y + banded.h <= head.start).toBe(true);
    expect(banded.y).toBeGreaterThanOrEqual(land.y - 1e-9);
    expect(banded.y + banded.h).toBeLessThanOrEqual(land.y + land.h + 1e-9);
  });
});

describe("freeBands", () => {
  const range = { start: 0, end: 1 };

  it("merges overlapping blockers instead of emitting a phantom gap", () => {
    const bands = freeBands(range, [
      { y: 0.2, h: 0.3 },
      { y: 0.3, h: 0.3 },
    ]);
    expect(bands).toHaveLength(2);
    expect(bands[0]!.start).toBeCloseTo(0.6, 9);
    expect(bands[1]!.end).toBeCloseTo(0.2, 9);
  });
});

describe("non-portrait sources (generalization)", () => {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const LANDSCAPE = 16 / 9;

  it("…and is biased HORIZONTALLY instead, toward the measured face", () => {
    const left = { centerYFrac: 0.3, centerXFrac: 0.2, sourceAspect: LANDSCAPE };
    const right = { centerYFrac: 0.3, centerXFrac: 0.8, sourceAspect: LANDSCAPE };
    expect(objectPosXFor(full, left)).toBeLessThan(objectPosXFor(full, right));
    expect(objectPosXFor(full, { ...left, centerXFrac: 0.02 })).toBe(0);
    expect(objectPosXFor(full, { ...right, centerXFrac: 0.98 })).toBe(1);
  });
});

describe("crop avoids slicing burned-in text (FINDINGS §36)", () => {
  const VIDEO_TOP = { x: 0, y: 0, w: 1, h: 0.42 };
  const FACE = { centerYFrac: 0.36, sizeFrac: 0.38, sourceAspect: 720 / 1280 };
  const TITLE = { y: 0.13, h: 0.11 };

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

  it("adjusts so the title is either whole or absent, never cut", () => {
    const posY = avoidSlicingText(objectPosYFor(VIDEO_TOP, FACE), VIDEO_TOP, FACE, [TITLE]);
    expect(slices(posY, TITLE)).toBe(false);
  });
});

describe("plain cues are invisible to the stage morph (PLAN 2026-07-30 Task A)", () => {
  const graphic = cue("video-top", 2, 5);
  const plain: SceneCue = {
    id: "take-0",
    kind: "plain",
    layout: "full-bleed",
    startSec: 5,
    endSec: 12,
  };

  it("videoSlotAt with a flush plain neighbour matches today's cue↔gap everywhere", () => {
    for (let t = 0; t <= 12; t += 0.05) {
      expect(videoSlotAt([graphic, plain], t), `t=${t}`).toEqual(videoSlotAt([graphic], t));
    }
  });
});

describe("objectPos subject guard (2026-08-16 incident)", () => {
  const FULL_RECT = { x: 0, y: 0, w: 1, h: 1 };
  const pipFace = {
    centerYFrac: 0.76,
    sizeFrac: 0.119,
    centerXFrac: 0.88,
    sourceAspect: 3456 / 2234,
  };

  it("subject 'screen' centres both axes — a face that is not the subject must not steer the crop", () => {
    const screenFace = { ...pipFace, subject: "screen" as const };
    expect(objectPosYFor(FULL_RECT, screenFace, LANDSCAPE_FRAME)).toBe(0.5);
    expect(objectPosXFor(FULL_RECT, screenFace, PORTRAIT_FRAME)).toBe(0.5);
    expect(objectPosXFor(FULL_RECT, pipFace, PORTRAIT_FRAME)).not.toBe(0.5);
  });
});
