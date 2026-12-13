import { describe, expect, it } from "vite-plus/test";
import { overlayBoxForCue, overlayFits, overlayRect } from "../src/overlay-rect";
import {
  CAPTION_HALF_BAND,
  LANDSCAPE_FRAME,
  PORTRAIT_FRAME,
  SAFE_AREA,
  layoutSlots,
  safeAreaFor,
} from "../src/stage";

const EPS = 1e-9;

describe("overlayRect", () => {
  it("box height capped inside SAFE_AREA (ruling R2: the image is contained in it)", () => {
    for (const frame of [PORTRAIT_FRAME, LANDSCAPE_FRAME]) {
      const safe = safeAreaFor(frame);
      for (const captionTop of [0.3, 0.5, 0.7, 0.95, null]) {
        const r = overlayRect({ frame, captionTop });
        expect(r.y).toBeGreaterThanOrEqual(safe.top - EPS);
        expect(r.y + r.h).toBeLessThanOrEqual(1 - safe.bottom + EPS);
        expect(r.h * frame.height).toBeLessThanOrEqual(frame.width / 3 + EPS);
      }
    }
    const low = overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.95 });
    expect(low.y + low.h).toBeLessThanOrEqual(1 - SAFE_AREA.bottom + EPS);
  });

  it("graphicRect between → avoids it; neither fits → may overlap graphic, never captions", () => {
    const high = { x: 0.07, y: 0.12, w: 0.77, h: 0.2 };
    const a = overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.66, graphicRect: high });
    expect(a.y).toBeGreaterThanOrEqual(high.y + high.h);
    expect(a.y + a.h).toBeLessThanOrEqual(0.66);

    const mid = { x: 0.07, y: 0.4, w: 0.77, h: 0.22 };
    const b = overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.66, graphicRect: mid });
    expect(b.y).toBeCloseTo(SAFE_AREA.top);
    expect(b.y + b.h).toBeLessThanOrEqual(mid.y);

    const only = layoutSlots("graphic-only").graphic!;
    const captionTop = layoutSlots("graphic-only").captionAnchor - CAPTION_HALF_BAND;
    const c = overlayRect({ frame: PORTRAIT_FRAME, captionTop, graphicRect: only });
    expect(c.y + c.h).toBeLessThanOrEqual(captionTop);
    expect(c.h).toBeGreaterThan(0);

    const side = { x: 0.04, y: 0.3, w: 0.2, h: 0.3 };
    expect(overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.66, graphicRect: side })).toEqual(
      overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.66 }),
    );
  });

  it("captions placed high → the box goes BELOW the caption block, not to nothing (ruling R19)", () => {
    const r = overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.1, captionBottom: 0.18 });
    expect(r.y).toBeCloseTo(0.18 + 0.02);
    expect(r.h).toBeCloseTo(360 / 1920);
    expect(r.y + r.h).toBeLessThanOrEqual(1 - SAFE_AREA.bottom + EPS);
    expect(overlayFits(r, PORTRAIT_FRAME)).toBe(true);
    expect(overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.1 }).h).toBe(0);
  });
});

describe("overlayBoxForCue", () => {
  it("clears the HIGHEST caption top seen over the window, so the box never hops", () => {
    const captionTopAt = (t: number) => (t < 1.5 ? 0.66 : 0.5);
    const r = overlayBoxForCue(
      { atSec: 1, endSec: 2.5 },
      30,
      PORTRAIT_FRAME,
      captionTopAt,
      () => undefined,
      () => null,
    );
    expect(r).toEqual(overlayRect({ frame: PORTRAIT_FRAME, captionTop: 0.5 }));
  });
});
