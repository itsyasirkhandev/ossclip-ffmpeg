import { describe, expect, it } from "vite-plus/test";
import type { SceneCue } from "@clipyk/core";
import {
  CAPTION_HALF_BAND,
  DEFAULT_FACE,
  HEAD_ABOVE_FACE,
  LANDSCAPE_FRAME,
  LAYOUT_TRANSITION_SEC,
  PORTRAIT_FRAME,
  backdropOpacityAt,
  headFitsSlot,
  layoutSlots,
  objectPosYFor,
  safeAreaFor,
  safeRectFor,
  videoSlotAt,
} from "../src/stage";
import {
  LANDSCAPE_LAYOUTS,
  LayoutSchema,
  SCENE_REGISTRY,
  SceneComponentIdSchema,
} from "@clipyk/core";

const cue = (layout: SceneCue["layout"], startSec: number, endSec: number): SceneCue => ({
  id: `${layout}-${startSec}`,
  layout,
  component: "TitleCard",
  props: { title: "X" },
  startSec,
  endSec,
});

describe("layoutSlots", () => {
  const FRAME_CASES = [
    { name: "portrait", frame: PORTRAIT_FRAME, layouts: LayoutSchema.options },
    { name: "landscape", frame: LANDSCAPE_FRAME, layouts: LANDSCAPE_LAYOUTS },
  ] as const;

  it("every graphic slot sits inside its frame's safe area", () => {
    const TOP_FULL_WIDTH_PORTRAIT = new Set(["graphic-top", "speaker-card", "behind-speaker"]);
    for (const { name, frame, layouts } of FRAME_CASES) {
      const safe = safeRectFor(frame);
      for (const layout of layouts) {
        const g = layoutSlots(layout, DEFAULT_FACE, [], frame).graphic;
        if (!g) continue;
        const tag = `${layout} (${name})`;
        const bounds =
          name === "portrait" && TOP_FULL_WIDTH_PORTRAIT.has(layout)
            ? { x: 0.04, y: 0.05, w: 0.92, h: 0.55 }
            : safe;
        expect(g.x, tag).toBeGreaterThanOrEqual(bounds.x - 1e-9);
        expect(g.y, tag).toBeGreaterThanOrEqual(bounds.y - 1e-9);
        expect(g.x + g.w, tag).toBeLessThanOrEqual(bounds.x + bounds.w + 1e-9);
        expect(g.y + g.h, tag).toBeLessThanOrEqual(bounds.y + bounds.h + 1e-9);
      }
    }
  });

  it("every layout shows captions, inside its frame's safe area, clear of the graphic (§2/§6)", () => {
    for (const { name, frame, layouts } of FRAME_CASES) {
      const safe = safeAreaFor(frame);
      for (const layout of layouts) {
        const slots = layoutSlots(layout, DEFAULT_FACE, [], frame);
        const a = slots.captionAnchor;
        const bandTop = a - CAPTION_HALF_BAND;
        const bandBottom = a + CAPTION_HALF_BAND;
        const tag = `${layout} (${name})`;
        expect(bandTop, tag).toBeGreaterThanOrEqual(safe.top);
        expect(bandBottom, tag).toBeLessThanOrEqual(1 - safe.bottom + 1e-9);
        const overlap = slots.graphic
          ? Math.min(bandBottom, slots.graphic.y + slots.graphic.h) -
            Math.max(bandTop, slots.graphic.y)
          : 0;
        expect(overlap, `captions overlap graphic in ${tag}`).toBeLessThanOrEqual(0);
      }
    }
  });

  it("the split layouts split along the frame's LONG edge (§54)", () => {
    const left = layoutSlots("split-left", DEFAULT_FACE, [], LANDSCAPE_FRAME);
    const right = layoutSlots("split-right", DEFAULT_FACE, [], LANDSCAPE_FRAME);
    expect(left.video.rect).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(right.video.rect).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(left.graphic!.x).toBeGreaterThan(0.5);
    expect(right.graphic!.x + right.graphic!.w).toBeLessThan(0.5 + 1e-9);
    for (const l of ["split-left", "split-right"] as const) {
      const p = layoutSlots(l, DEFAULT_FACE, [], PORTRAIT_FRAME);
      expect(p.video.rect, l).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
      expect(p.graphic!.y, l).toBeGreaterThan(0.5);
    }
  });

  it("pip video slot is square in pixels (a true circle)", () => {
    const { rect } = layoutSlots("pip-bubble").video;
    expect(rect.w * 1080).toBeCloseTo(rect.h * 1920, 3);
  });

  it("every alternate layout has a graphic slot at least as tall as the default's", () => {
    for (const id of SceneComponentIdSchema.options) {
      const meta = SCENE_REGISTRY[id];
      const base = layoutSlots(meta.defaultLayout).graphic;
      for (const alt of meta.altLayouts) {
        const slot = layoutSlots(alt).graphic;
        expect(slot, `${id} alternate ${alt} has no graphic slot`).not.toBeNull();
        expect(
          slot!.h,
          `${id}: ${alt} is shorter than ${meta.defaultLayout}`,
        ).toBeGreaterThanOrEqual(base!.h);
        expect(alt, `${id} lists its own default as an alternate`).not.toBe(meta.defaultLayout);
      }
    }
  });
});

describe("face-aware crop bias (FINDINGS §13/§19)", () => {
  const vtRect = layoutSlots("video-top").video.rect;

  const headInSlot = (rect: typeof vtRect, face: { centerYFrac: number; sizeFrac?: number }) => {
    const slotH = rect.h * 1920;
    const displayedH = (rect.w * 1080 * 1920) / 1080;
    const offset = objectPosYFor(rect, face) * (displayedH - slotH);
    const size = face.sizeFrac ?? DEFAULT_FACE.sizeFrac;
    const crownFrac = face.centerYFrac - size / 2 - HEAD_ABOVE_FACE * size;
    return {
      crown: (crownFrac * displayedH - offset) / slotH,
      chin: ((face.centerYFrac + size / 2) * displayedH - offset) / slotH,
      headFits: headFitsSlot(rect, face),
    };
  };

  it("keeps the mouth in shot for every plausible framing", () => {
    for (const centerYFrac of [0.25, 0.3, 0.38, 0.45, 0.55]) {
      for (const sizeFrac of [0.15, 0.22, 0.3, 0.4]) {
        const { chin } = headInSlot(vtRect, { centerYFrac, sizeFrac });
        expect(chin, `centre ${centerYFrac} size ${sizeFrac}`).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });

  it("keeps the crown in shot whenever the head geometrically fits", () => {
    for (const centerYFrac of [0.25, 0.3, 0.38, 0.45, 0.55]) {
      for (const sizeFrac of [0.15, 0.22, 0.3, 0.4]) {
        const { crown, headFits } = headInSlot(vtRect, { centerYFrac, sizeFrac });
        expect(
          headFits ? crown : 0,
          `centre ${centerYFrac} size ${sizeFrac}`,
        ).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });
});

describe("videoSlotAt", () => {
  const cues = [cue("pip-bubble", 2, 6)];

  it("reaches the target layout mid-cue and morphs at the edges", () => {
    const mid = videoSlotAt(cues, 4);
    expect(mid).toEqual(layoutSlots("pip-bubble").video);
    const entering = videoSlotAt(cues, 2 + LAYOUT_TRANSITION_SEC / 2);
    const full = layoutSlots("full-bleed").video;
    const pip = layoutSlots("pip-bubble").video;
    expect(entering.rect.w).toBeLessThan(full.rect.w);
    expect(entering.rect.w).toBeGreaterThan(pip.rect.w);
  });

  it("transitions cue→cue without snapping through full-bleed", () => {
    const chained = [cue("pip-bubble", 2, 6), cue("graphic-only", 6, 10)];
    const justBeforeBoundary = videoSlotAt(chained, 6 - 0.01);
    expect(justBeforeBoundary.opacity).toBeLessThan(0.2);
    expect(justBeforeBoundary.rect.w).toBeCloseTo(layoutSlots("pip-bubble").video.rect.w, 5);
  });

  it("does not snap back at the exact boundary between adjacent cues", () => {
    const chained = [cue("full-bleed", 0, 3), cue("split-left", 3, 6)];
    const before = videoSlotAt(chained, 3 - 0.01);
    const atBoundary = videoSlotAt(chained, 3);
    const splitW = layoutSlots("split-left").video.rect.w;
    expect(before.rect.w).toBeCloseTo(splitW, 1);
    expect(atBoundary.rect.w).toBeCloseTo(splitW, 5);
    expect(backdropOpacityAt(chained, 3 - 0.01)).toBeGreaterThan(0.9);
    expect(backdropOpacityAt(chained, 3)).toBe(1);
  });
});

describe("caption + backdrop timelines", () => {
  const cues = [cue("graphic-only", 2, 6)];

  it("backdrop fades in and out around the cue", () => {
    expect(backdropOpacityAt(cues, 1)).toBe(0);
    expect(backdropOpacityAt(cues, 4)).toBe(1);
    const entering = backdropOpacityAt(cues, 2 + LAYOUT_TRANSITION_SEC / 2);
    expect(entering).toBeGreaterThan(0.2);
    expect(entering).toBeLessThan(0.8);
    expect(backdropOpacityAt(cues, 6.5)).toBe(0);
  });

  it("shows opaque stage backdrop for all non-full-bleed layouts (matching FFmpeg export)", () => {
    const backdropLayouts: SceneCue["layout"][] = [
      "split-left",
      "split-right",
      "video-top",
      "pip-bubble",
      "graphic-only",
    ];
    for (const layout of backdropLayouts) {
      expect(backdropOpacityAt([cue(layout, 2, 6)], 4), layout).toBe(1);
    }

    const fullFrameLayouts: SceneCue["layout"][] = ["full-bleed", "lower-third", "blurred-behind"];
    for (const layout of fullFrameLayouts) {
      expect(backdropOpacityAt([cue(layout, 2, 6)], 4), layout).toBe(0);
    }
  });

  it("keeps backdrop solid across adjacent split and pip/graphic cues", () => {
    const chained = [cue("split-left", 2, 6), cue("split-right", 6, 10)];
    expect(backdropOpacityAt(chained, 6 - 0.01)).toBe(1);
    expect(backdropOpacityAt(chained, 6 + 0.01)).toBe(1);
  });
});
