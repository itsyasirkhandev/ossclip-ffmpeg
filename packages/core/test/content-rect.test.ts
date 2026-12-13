import { describe, expect, it } from "vite-plus/test";
import {
  contentRectTimeline,
  materializeTimeline,
  parseCropdetect,
  stableContentRect,
} from "../src/content-rect";

const CROPDETECT_LINE =
  "[Parsed_cropdetect_1 @ 0x55e] x1:0 x2:1439 y1:874 y2:1683 w:1440 h:810 x:0 y:874 " +
  "pts:2 t:1.000000 limit:24.000000 crop=1440:810:0:874";

describe("parseCropdetect", () => {
  it("reads crop=W:H:X:Y lines out of ffmpeg stderr, with their timestamps", () => {
    expect(parseCropdetect(`noise\n${CROPDETECT_LINE}\nframe= 12 fps=…`)).toEqual([
      { w: 1440, h: 810, x: 0, y: 874, tSec: 1 },
    ]);
  });
});

describe("stableContentRect — a measurement in another orientation is refused (R27 §119)", () => {
  it("refuses a rect that does not fit the frame rather than clamping it", () => {
    expect(stableContentRect([{ x: 0, y: 0, w: 2160, h: 3840 }], 3840, 2160)).toEqual({
      x: 0,
      y: 0,
      w: 3840,
      h: 2160,
      full: true,
    });
  });

  it("refuses a rect that overhangs on only one side", () => {
    expect(stableContentRect([{ x: 100, y: 0, w: 1400, h: 800 }], 1440, 810).full).toBe(true);
  });
});

describe("stableContentRect (PLAN Task 7)", () => {
  const W = 1440;
  const H = 2560;

  it("finds the inner rect of the real letterboxed clip", () => {
    const rect = stableContentRect([{ x: 0, y: 874, w: 1440, h: 810 }], W, H);
    expect(rect.full).toBe(false);
    expect(rect.y).toBe(874);
    expect(rect.h).toBe(810);
    expect(rect.w).toBe(W);
  });

  it("unions across samples — a bar must be black in EVERY frame to count", () => {
    const rect = stableContentRect(
      [
        { x: 0, y: 800, w: W, h: 900 },
        { x: 0, y: 400, w: W, h: 1300 },
      ],
      W,
      H,
    );
    expect(rect.y).toBe(400);
    expect(rect.y + rect.h).toBe(1700);
  });

  it("does not crop a legitimately dark shot to a sliver", () => {
    const rect = stableContentRect([{ x: 600, y: 1100, w: 200, h: 300 }], W, H);
    expect(rect.full).toBe(true);
  });

  it("ignores hairline bars — encoder padding is not a letterbox", () => {
    const rect = stableContentRect([{ x: 2, y: 4, w: W - 4, h: H - 8 }], W, H);
    expect(rect.full).toBe(true);
  });

  it("snaps sides independently, so a real top bar survives clean left/right edges", () => {
    const rect = stableContentRect([{ x: 2, y: 874, w: W - 4, h: 810 }], W, H);
    expect(rect.full).toBe(false);
    expect(rect.x).toBe(0);
    expect(rect.w).toBe(W);
    expect(rect.y).toBe(874);
  });

  it("keeps offsets and sizes even, expanding outward, for yuv420 encoders", () => {
    const rect = stableContentRect([{ x: 0, y: 875, w: W, h: 809 }], W, H);
    expect(rect.y % 2).toBe(0);
    expect(rect.h % 2).toBe(0);
    expect(rect.y).toBeLessThanOrEqual(875);
    expect(rect.y + rect.h).toBeGreaterThanOrEqual(875 + 809);
  });
});

describe("contentRectTimeline (PLAN Task C — mixed framing)", () => {
  const W = 1440;
  const H = 2560;
  const BOX = { x: 0, y: 876, w: W, h: 808 };
  const FULL = { x: 0, y: 0, w: W, h: H };

  const at = (rects: Array<{ x: number; y: number; w: number; h: number }>, step = 1) =>
    rects.map((r, i) => ({ ...r, tSec: i * step }));

  it("splits a source whose framing changes mid-take", () => {
    const timeline = contentRectTimeline(
      at([BOX, BOX, BOX, FULL, FULL, FULL, BOX, BOX, BOX]),
      W,
      H,
      9,
    );
    expect(timeline).toHaveLength(3);
    expect(timeline[0]!.rect.full).toBe(false);
    expect(timeline[1]!.rect.full).toBe(true);
    expect(timeline[2]!.rect.full).toBe(false);
    expect(timeline[0]!.startSec).toBe(0);
    expect(timeline[2]!.endSec).toBeCloseTo(9, 6);
    for (let i = 1; i < timeline.length; i++) {
      expect(timeline[i]!.startSec).toBeCloseTo(timeline[i - 1]!.endSec, 6);
    }
  });

  it("one anomalous dark sample does not become its own crop segment", () => {
    const timeline = contentRectTimeline(at([FULL, FULL, FULL, BOX, FULL, FULL, FULL]), W, H, 7);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]!.rect.full).toBe(true);
  });

  it("a run too short in WALL TIME is absorbed even with enough samples", () => {
    const dense = at([FULL, FULL, FULL, BOX, BOX, BOX, FULL, FULL, FULL], 0.1);
    const timeline = contentRectTimeline(dense, W, H, 0.9);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]!.rect.full).toBe(true);
  });

  it("boundaries land between the samples that disagree, not on top of one", () => {
    const timeline = contentRectTimeline(at([BOX, BOX, BOX, FULL, FULL, FULL]), W, H, 6);
    expect(timeline[0]!.endSec).toBeGreaterThan(2);
    expect(timeline[0]!.endSec).toBeLessThan(3);
  });
});

describe("materializeTimeline (2026-08-16 incident)", () => {
  const seq = (
    parts: Array<[number, { x: number; y: number; w: number; h: number; full: boolean }]>,
  ) => {
    let t = 0;
    return parts.map(([dur, rect]) => {
      const seg = { startSec: t, endSec: t + dur, rect };
      t += dur;
      return seg;
    });
  };

  it("a 2% dark strip on one side is not a framing change (2026-08-16 incident)", () => {
    const W = 3456;
    const H = 2234;
    const FULL = { x: 0, y: 0, w: W, h: H, full: true };
    const STRIP = { x: 0, y: 0, w: 3384, h: H, full: false };
    const out = materializeTimeline(
      seq([
        [100, FULL],
        [100, STRIP],
        [100, FULL],
        [100, STRIP],
        [100, FULL],
      ]),
      W,
      H,
      500,
    );
    expect(out).toEqual([{ startSec: 0, endSec: 500, rect: FULL }]);
  });

  it("a real letterboxed strip stays material", () => {
    const W = 1440;
    const H = 2560;
    const FULL = { x: 0, y: 0, w: W, h: H, full: true };
    const STRIP = { x: 0, y: 876, w: W, h: 808, full: false };
    const out = materializeTimeline(
      seq([
        [20, STRIP],
        [20, FULL],
        [20, STRIP],
      ]),
      W,
      H,
      60,
    );
    expect(out).toHaveLength(3);
    expect(out[0]!.rect).toEqual(STRIP);
    expect(out[1]!.rect).toEqual(FULL);
    expect(out[2]!.rect).toEqual(STRIP);
  });

  it("a framing class under 5% of runtime is absorbed", () => {
    const W = 3456;
    const H = 2234;
    const FULL = { x: 0, y: 0, w: W, h: H, full: true };
    const ODD = { x: 0, y: 0, w: 2848, h: H, full: false };
    const out = materializeTimeline(
      seq([
        [710, FULL],
        [15, ODD],
        [710, FULL],
      ]),
      W,
      H,
      1435,
    );
    expect(out).toEqual([{ startSec: 0, endSec: 1435, rect: FULL }]);
  });
});
