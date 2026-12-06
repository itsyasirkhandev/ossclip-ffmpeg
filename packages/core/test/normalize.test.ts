import { describe, expect, it } from "vitest";
import {
  assessCueFraming,
  HEAD_WINDOW_MARGIN,
  MAX_FACE_FRACTION,
  MAX_MEAN_AREA_DISCARD,
  MAX_NORMALIZE_UPSCALE,
  planNormalization,
} from "../src/normalize";
import { pickTransition, type ContentRectSegment } from "../src/content-rect";
import type { WindowFace } from "../src/face";

const W = 1440;
const H = 2560;
const STRIP = { x: 0, y: 876, w: 1440, h: 808, full: false };
const FULL = { x: 0, y: 0, w: W, h: H, full: true };
const OUT = { width: 1080, height: 1920 };

const seg = (startSec: number, endSec: number, rect: typeof STRIP): ContentRectSegment => ({
  startSec,
  endSec,
  rect,
});

describe("planNormalization (option (a) — one framing for the whole take)", () => {
  const timeline = [seg(0, 10, STRIP), seg(10, 20, FULL), seg(20, 30, STRIP)];

  const sized = (sizeFrac: number): WindowFace => ({
    centerXFrac: 0.5,
    centerYFrac: 0.4,
    sizeFrac,
    sizeFracMax: sizeFrac,
    framesDetected: 3,
    framesSampled: 4,
  });

  const subjectOnCanvas = (plan: ReturnType<typeof planNormalization>, fs: WindowFace[]) =>
    plan.segments.map(
      (s, i) => (fs[i]!.sizeFrac * timeline[i]!.rect.h) / s.window.h,
    );

  it("equalizes SUBJECT size, not canvas size — the defect the render exposed", () => {
    const faces = [sized(0.57), sized(0.34), sized(0.57)];
    const plan = planNormalization(timeline, faces, OUT);
    const subject = subjectOnCanvas(plan, faces);
    expect(Math.max(...subject) / Math.min(...subject)).toBeLessThan(1.1);
  });

  it("never crops tighter than the safety ceiling, however small the faces", () => {
    const faces = [sized(0.25), sized(0.23), sized(0.26)];
    const plan = planNormalization(timeline, faces, OUT);
    for (const s of subjectOnCanvas(plan, faces)) {
      expect(s).toBeLessThanOrEqual(MAX_FACE_FRACTION + 1e-9);
    }
  });

  it("sizes on the segment's LARGEST face, not its median", () => {
    const moving: WindowFace = { ...sized(0.34), sizeFracMax: 0.48 };
    const still = [sized(0.5), moving, sized(0.5)];
    const plan = planNormalization(timeline, still, OUT);
    const w = plan.segments[1]!.window;
    expect((0.48 * 2560) / w.h).toBeLessThanOrEqual(MAX_FACE_FRACTION + 1e-9);
  });

  it("keeps crown and chin inside the window at the segment's largest face", () => {
    const faces = [
      { ...sized(0.3), centerYFrac: 0.2, sizeFracMax: 0.45 },
      { ...sized(0.3), centerYFrac: 0.8, sizeFracMax: 0.4 },
      sized(0.4),
    ];
    const plan = planNormalization(timeline, faces, OUT);
    plan.segments.forEach((s, i) => {
      const r = timeline[i]!.rect;
      const f = faces[i]!;
      const faceY = r.y + f.centerYFrac * r.h;
      const maxFace = f.sizeFracMax * r.h;
      const headTop = faceY - 0.85 * maxFace;
      const headBottom = faceY + 0.7 * maxFace;
      if (headTop >= r.y && headBottom <= r.y + r.h && headBottom - headTop <= s.window.h) {
        expect(s.window.y).toBeLessThanOrEqual(headTop + 2);
        expect(s.window.y + s.window.h).toBeGreaterThanOrEqual(headBottom - 2);
      }
    });
  });

  it("still passes the quality gate on the author's own measurements", () => {
    const faces = [sized(0.57), sized(0.34), sized(0.51)];
    const plan = planNormalization(timeline, faces, OUT);
    expect(plan.ok).toBe(true);
    expect(plan.coverUpscale).toBeLessThanOrEqual(MAX_NORMALIZE_UPSCALE);
  });

  it("keeps offsets and sizes even for yuv420 encoders", () => {
    const odd = { x: 1, y: 877, w: 1437, h: 807, full: false };
    const plan = planNormalization([seg(0, 10, odd), seg(10, 20, FULL)], [null, null], OUT);
    for (const s of plan.segments) {
      expect(s.window.x % 2).toBe(0);
      expect(s.window.y % 2).toBe(0);
      expect(s.window.w % 2).toBe(0);
      expect(s.window.h % 2).toBe(0);
    }
  });

  it("refuses a strip too small to fake a full-frame shot from", () => {
    const sliver = { x: 0, y: 1100, w: 1440, h: 300, full: false };
    const plan = planNormalization([seg(0, 10, sliver), seg(10, 20, FULL)], [null, null], OUT);
    expect(plan.coverUpscale).toBeGreaterThan(MAX_NORMALIZE_UPSCALE);
    expect(plan.ok).toBe(false);
  });
});

describe("duration weighting + picture-loss gate (2026-08-16 incident)", () => {
  it("a sub-5% framing class cannot set the canvas aspect", () => {
    const wide = { x: 0, y: 0, w: 3384, h: 2234, full: false };
    const dark = { x: 0, y: 0, w: 2848, h: 2234, full: false };
    const pip = (): WindowFace => ({
      centerXFrac: 0.88,
      centerYFrac: 0.76,
      sizeFrac: 0.119,
      sizeFracMax: 0.119,
      framesDetected: 3,
      framesSampled: 4,
    });
    const plan = planNormalization(
      [seg(0, 700, wide), seg(700, 715.4, dark), seg(715.4, 1435, wide)],
      [pip(), pip(), pip()],
      { width: 1920, height: 1080 },
    );
    expect(plan.canvas.width / plan.canvas.height).toBeGreaterThanOrEqual(1.5);
    const outlier = plan.segments[1]!.window;
    expect(outlier.w).toBeLessThanOrEqual(2848);
    expect(outlier.h).toBeLessThanOrEqual(2234);
    expect(plan.areaDiscardWeighted).toBeLessThanOrEqual(MAX_MEAN_AREA_DISCARD);
    expect(plan.ok).toBe(true);
  });

  it("refuses a plan that discards more than half the picture", () => {
    const portrait = { x: 0, y: 0, w: 1000, h: 2000, full: false };
    const wide = { x: 0, y: 0, w: 2000, h: 1000, full: false };
    const plan = planNormalization(
      [seg(0, 80, portrait), seg(80, 100, wide)],
      [null, null],
      { width: 1920, height: 1080 },
    );
    expect(plan.coverUpscale).toBeLessThanOrEqual(MAX_NORMALIZE_UPSCALE);
    expect(plan.areaDiscardWeighted).toBeGreaterThan(MAX_MEAN_AREA_DISCARD);
    expect(plan.ok).toBe(false);
  });
});

describe("face-only subjects + non-destructive screen windows (Task 5a)", () => {
  const wide = { x: 0, y: 0, w: 3384, h: 2234, full: false };
  const dark = { x: 0, y: 0, w: 2848, h: 2234, full: false };
  const OUT_169 = { width: 1920, height: 1080 };
  const pip = (): WindowFace => ({
    centerXFrac: 0.88,
    centerYFrac: 0.76,
    sizeFrac: 0.119,
    sizeFracMax: 0.119,
    framesDetected: 3,
    framesSampled: 4,
  });
  const incident = [seg(0, 700, wide), seg(700, 715.4, dark), seg(715.4, 1435, wide)];

  const sized = (sizeFrac: number, centerYFrac = 0.4): WindowFace => ({
    centerXFrac: 0.5,
    centerYFrac,
    sizeFrac,
    sizeFracMax: sizeFrac,
    framesDetected: 3,
    framesSampled: 4,
  });

  it("a PiP face (0.119) never gets a face-anchored window (2026-08-16 incident)", () => {
    const plan = planNormalization(incident, [pip(), pip(), pip()], OUT_169);
    expect(plan.subject).toEqual(["screen", "screen", "screen"]);
    expect(plan.segments[0]!.window).toMatchObject({ x: 0, y: 0, w: 3384, h: 2234 });
    expect(plan.segments[2]!.window).toMatchObject({ x: 0, y: 0, w: 3384, h: 2234 });
    for (const b of plan.bias) expect(b).toEqual({ x: 0.5, y: 0.5 });
  });

  it("a 0.28 talking head gets a face-anchored window", () => {
    const timeline = [seg(0, 10, STRIP), seg(10, 20, FULL), seg(20, 30, STRIP)];
    const faces = [sized(0.5), sized(0.28), sized(0.5)];
    const plan = planNormalization(timeline, faces, OUT);
    expect(plan.subject).toEqual(["face", "face", "face"]);
    expect(plan.segments[1]!.window.h).toBe(2 * Math.floor((0.28 * H) / 0.5 / 2));
  });

  it("the head window keeps the 1% margin above crown and below chin", () => {
    const timeline = [seg(0, 10, STRIP), seg(10, 20, FULL), seg(20, 30, STRIP)];
    const faces = [sized(0.5, 0.9), sized(0.3, 0.5), sized(0.5, 0.9)];
    const plan = planNormalization(timeline, faces, OUT);
    const w = plan.segments[1]!.window;
    const faceY = 0.5 * H;
    const headTop = faceY - 0.85 * (0.3 * H);
    const headBottom = faceY + 0.7 * (0.3 * H);
    const margin = HEAD_WINDOW_MARGIN * w.h;
    expect(w.y).toBeLessThanOrEqual(headTop - margin + 2);
    expect(w.y + w.h).toBeGreaterThanOrEqual(headBottom + margin - 2);
  });

  it("a screen window forced below 90% of its rect area refuses the plan", () => {
    const wideRect = { x: 0, y: 0, w: 2000, h: 1000, full: false };
    const narrow = { x: 0, y: 0, w: 1600, h: 1000, full: false };
    const plan = planNormalization(
      [seg(0, 50, wideRect), seg(50, 100, narrow)],
      [null, null],
      OUT_169,
    );
    expect(plan.coverUpscale).toBeLessThanOrEqual(MAX_NORMALIZE_UPSCALE);
    expect(plan.areaDiscardWeighted).toBeLessThanOrEqual(MAX_MEAN_AREA_DISCARD);
    expect(plan.ok).toBe(false);
  });
});

describe("pickTransition (boundary refinement)", () => {
  const sample = (tSec: number, rect: { x: number; y: number; w: number; h: number }) => ({
    ...rect,
    tSec,
  });
  const stripPx = { x: 0, y: 876, w: 1440, h: 808 };
  const fullPx = { x: 0, y: 0, w: W, h: H };

  it("skips transition-wipe frames that match neither side", () => {
    const smear = { x: 0, y: 400, w: 1440, h: 1600 };
    const t = pickTransition(
      [sample(1.0, stripPx), sample(1.033, smear), sample(1.066, fullPx)],
      STRIP,
      FULL,
      W,
      H,
    );
    expect(t).toBeCloseTo((1.0 + 1.066) / 2, 6);
  });
});

describe("assessCueFraming (plan step D — per-scene framing)", () => {
  const canvas = { width: 450, height: 800 };
  const segs = [{ startSec: 0, endSec: 30 }];
  const cue = (layout: string, w: number, h: number) => ({
    id: `c-${layout}`,
    layout,
    startSec: 5,
    endSec: 10,
    slot: { width: w, height: h },
  });

  it("flags exactly the crown-trimming case the render showed", () => {
    const issues = assessCueFraming(
      [cue("full-bleed", 1080, 1920), cue("video-top", 1080, 806)],
      segs,
      [0.44],
      canvas,
      1.05,
    );
    expect(issues.filter((f) => f.headFracOfSlot > 1).map((f) => f.layout)).toEqual(["video-top"]);
  });
});
