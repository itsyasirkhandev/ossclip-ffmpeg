import { describe, expect, it } from "vitest";
import type { SceneCue } from "@ossclip/core";
import {
  CAPTION_HALF_BAND,
  DEFAULT_FACE,
  FULL_BLEED_GRAPHIC_SLOT,
  HEAD_ABOVE_FACE,
  LANDSCAPE_FRAME,
  LANDSCAPE_SAFE_AREA,
  safeAreaFor,
  safeRectFor,
  LAYOUT_TRANSITION_SEC,
  PORTRAIT_FRAME,
  SAFE_AREA,
  SAFE_RECT,
  backdropOpacityAt,
  captionAnchorAt,
  captionFontSizeFor,
  clampGraphicRect,
  graphicSlotFor,
  headFitsSlot,
  layoutSlots,
  objectPosYFor,
  videoSlotAt,
} from "../src/stage";
import {
  LANDSCAPE_LAYOUTS,
  LayoutSchema,
  SCENE_REGISTRY,
  SceneComponentIdSchema,
  ZOOM_MAX_SCALE,
} from "@ossclip/core";

const cue = (layout: SceneCue["layout"], startSec: number, endSec: number): SceneCue => ({
  id: `${layout}-${startSec}`,
  layout,
  component: "TitleCard",
  props: { title: "X" },
  startSec,
  endSec,
});

describe("layoutSlots", () => {
  it("defines slots for every layout, inside the frame", () => {
    for (const layout of LayoutSchema.options) {
      const slots = layoutSlots(layout);
      for (const r of [slots.video.rect, slots.graphic].filter(Boolean) as Array<{
        x: number; y: number; w: number; h: number;
      }>) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });

  // Frame-aware loops (R15 §54): the invariants hold per FRAME, not per
  // layout in the abstract. Portrait checks every layout (all are reachable
  // from the editor's layout switch in a 9:16 project); landscape checks the
  // layouts landscape actually stages (LANDSCAPE_LAYOUTS — produce remaps
  // everything else away), against the landscape safe margins.
  const FRAME_CASES = [
    { name: "portrait", frame: PORTRAIT_FRAME, layouts: LayoutSchema.options },
    { name: "landscape", frame: LANDSCAPE_FRAME, layouts: LANDSCAPE_LAYOUTS },
  ] as const;

  it("every graphic slot sits inside its frame's safe area", () => {
    for (const { name, frame, layouts } of FRAME_CASES) {
      const safe = safeRectFor(frame);
      for (const layout of layouts) {
        const g = layoutSlots(layout, DEFAULT_FACE, [], frame).graphic;
        if (!g) continue;
        const tag = `${layout} (${name})`;
        expect(g.x, tag).toBeGreaterThanOrEqual(safe.x - 1e-9);
        expect(g.y, tag).toBeGreaterThanOrEqual(safe.y - 1e-9);
        expect(g.x + g.w, tag).toBeLessThanOrEqual(safe.x + safe.w + 1e-9);
        expect(g.y + g.h, tag).toBeLessThanOrEqual(safe.y + safe.h + 1e-9);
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
        if (slots.graphic) {
          const overlap =
            Math.min(bandBottom, slots.graphic.y + slots.graphic.h) -
            Math.max(bandTop, slots.graphic.y);
          expect(overlap, `captions overlap graphic in ${tag}`).toBeLessThanOrEqual(0);
        }
      }
    }
  });

  it("the split layouts split along the frame's LONG edge (§54)", () => {
    // Landscape: side-by-side halves, mirrored — the side is the point.
    const left = layoutSlots("split-left", DEFAULT_FACE, [], LANDSCAPE_FRAME);
    const right = layoutSlots("split-right", DEFAULT_FACE, [], LANDSCAPE_FRAME);
    expect(left.video.rect).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(right.video.rect).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(left.graphic!.x).toBeGreaterThan(0.5);
    expect(right.graphic!.x + right.graphic!.w).toBeLessThan(0.5 + 1e-9);
    // Portrait: the same idea stacks — a literal half-width slot in 9:16
    // would be a sliver, so both sides share one stacked geometry.
    for (const l of ["split-left", "split-right"] as const) {
      const p = layoutSlots(l, DEFAULT_FACE, [], PORTRAIT_FRAME);
      expect(p.video.rect, l).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
      expect(p.graphic!.y, l).toBeGreaterThan(0.5);
    }
  });

  it("lower-third keeps the picture whole and the card in the bottom band (§54)", () => {
    for (const frame of [LANDSCAPE_FRAME, PORTRAIT_FRAME]) {
      const slots = layoutSlots("lower-third", DEFAULT_FACE, [], frame);
      expect(slots.video.rect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
      expect(slots.video.blurPx).toBe(0);
      // The band sits in the frame's lower half and above the safe floor.
      expect(slots.graphic!.y).toBeGreaterThan(0.5);
      // Captions clear the band from above.
      expect(slots.captionAnchor + CAPTION_HALF_BAND).toBeLessThanOrEqual(slots.graphic!.y);
    }
  });

  it("captions never cover a sharp, visible face", () => {
    // video-top: the face fills the top block — the caption band starts below it.
    const vt = layoutSlots("video-top");
    expect(vt.captionAnchor - CAPTION_HALF_BAND).toBeGreaterThanOrEqual(
      vt.video.rect.y + vt.video.rect.h,
    );
    // pip-bubble: band ends above the bubble.
    const pip = layoutSlots("pip-bubble");
    expect(pip.captionAnchor + CAPTION_HALF_BAND).toBeLessThanOrEqual(pip.video.rect.y);
    // full-bleed: face occupies the upper half — captions stay in the lower third.
    expect(layoutSlots("full-bleed").captionAnchor).toBeGreaterThanOrEqual(0.6);
  });

  it("pip video slot is square in pixels (a true circle)", () => {
    const { rect } = layoutSlots("pip-bubble").video;
    expect(rect.w * 1080).toBeCloseTo(rect.h * 1920, 3);
  });

  it("every alternate layout has a graphic slot at least as tall as the default's", () => {
    // FINDINGS §20 variety must not re-open §1/§12: components size their type
    // against their DEFAULT slot, so a shorter alternate would overflow.
    for (const id of SceneComponentIdSchema.options) {
      const meta = SCENE_REGISTRY[id];
      const base = layoutSlots(meta.defaultLayout).graphic;
      for (const alt of meta.altLayouts) {
        const slot = layoutSlots(alt).graphic;
        // full-bleed has no slot of its own (graphics there use the R13
        // fallback band) — the registry should never PLAN a scene onto it.
        expect(slot, `${id} alternate ${alt} has no graphic slot`).not.toBeNull();
        expect(slot!.h, `${id}: ${alt} is shorter than ${meta.defaultLayout}`).toBeGreaterThanOrEqual(
          base!.h,
        );
        expect(alt, `${id} lists its own default as an alternate`).not.toBe(meta.defaultLayout);
      }
    }
  });
});

describe("landscape caption anchors (user screenshot 2026-08-16)", () => {
  // The frame-agnostic anchors put landscape captions mid-frame — 0.7 of a
  // 16:9 frame is chest height, not a lower third. Pin BOTH sides of every
  // branch: the portrait literals must stay byte-identical, and each
  // landscape anchor sits lower but under the legal ceiling
  // 0.835 = 1 − LANDSCAPE_SAFE_AREA.bottom − CAPTION_HALF_BAND.
  const CEILING = 1 - LANDSCAPE_SAFE_AREA.bottom - CAPTION_HALF_BAND;
  const CASES = [
    { layout: "full-bleed", portrait: 0.7, landscape: 0.8 },
    { layout: "pip-bubble", portrait: 0.61, landscape: 0.78 },
    { layout: "graphic-only", portrait: 0.73, landscape: 0.8 },
    { layout: "blurred-behind", portrait: 0.69, landscape: 0.8 },
  ] as const;

  it("pins the portrait literals and the lowered landscape anchors", () => {
    for (const { layout, portrait, landscape } of CASES) {
      expect(layoutSlots(layout, DEFAULT_FACE, [], PORTRAIT_FRAME).captionAnchor, layout).toBe(
        portrait,
      );
      const l = layoutSlots(layout, DEFAULT_FACE, [], LANDSCAPE_FRAME).captionAnchor;
      expect(l, layout).toBe(landscape);
      expect(l, layout).toBeGreaterThanOrEqual(portrait);
    }
  });

  it("EVERY layout's landscape anchor stays under the ceiling — branched or not", () => {
    // lower-third and the splits branched before this change; the ceiling is
    // the shared invariant all of them answer to.
    for (const layout of LayoutSchema.options) {
      const a = layoutSlots(layout, DEFAULT_FACE, [], LANDSCAPE_FRAME).captionAnchor;
      expect(a, layout).toBeLessThanOrEqual(CEILING + 1e-9);
    }
  });
});

describe("captionFontSizeFor", () => {
  it("keeps the historical 64 in portrait and drops to 44 in landscape", () => {
    // 64 ≈ 3.3% of a 1080x1920 frame's height; the same 64 in 1920x1080 is
    // 5.9% and reads as a billboard (user complaint 2026-08-16). 44 ≈ 4% of
    // 1080 — lower-third scale, not billboard scale.
    expect(captionFontSizeFor(PORTRAIT_FRAME)).toBe(64);
    expect(captionFontSizeFor(LANDSCAPE_FRAME)).toBe(44);
  });
});

describe("graphicSlotFor (R13 — layout never vetoes the component)", () => {
  it("resolves a non-null slot for EVERY layout — switching layouts can't hide a graphic", () => {
    for (const layout of LayoutSchema.options) {
      const slot = graphicSlotFor({ layout });
      expect(slot, layout).not.toBeNull();
      expect(slot.w, layout).toBeGreaterThan(0);
      expect(slot.h, layout).toBeGreaterThan(0);
    }
  });

  it("full-bleed falls back to the dedicated band, which is safe-area legal as-is", () => {
    expect(graphicSlotFor({ layout: "full-bleed" })).toEqual(FULL_BLEED_GRAPHIC_SLOT);
    // The fallback must already satisfy the same invariant every layout's own
    // slot is pinned to — clamping it is a no-op.
    expect(clampGraphicRect(FULL_BLEED_GRAPHIC_SLOT)).toEqual(FULL_BLEED_GRAPHIC_SLOT);
  });

  it("full-bleed's fallback band stays clear of its caption band", () => {
    // The slot table deliberately keeps full-bleed's graphic null (plain cues
    // must not make captions dodge an empty band), so the §2/§6 loop above
    // never checks this pair — pin it here.
    const anchor = layoutSlots("full-bleed").captionAnchor;
    expect(anchor - CAPTION_HALF_BAND).toBeGreaterThanOrEqual(
      FULL_BLEED_GRAPHIC_SLOT.y + FULL_BLEED_GRAPHIC_SLOT.h,
    );
  });

  it("a cue's own rect wins over the layout slot, clamped into the safe area", () => {
    const slot = graphicSlotFor({
      layout: "blurred-behind",
      graphicRect: { x: 0, y: 0, w: 0.5, h: 0.3 },
    });
    expect(slot.x).toBeGreaterThanOrEqual(SAFE_RECT.x);
    expect(slot.y).toBeGreaterThanOrEqual(SAFE_RECT.y);
  });

  it("every non-full-bleed layout resolves to its own slot table entry", () => {
    for (const layout of LayoutSchema.options) {
      if (layout === "full-bleed") continue;
      expect(graphicSlotFor({ layout })).toEqual(layoutSlots(layout).graphic);
    }
  });
});

describe("face-aware crop bias (FINDINGS §13/§19)", () => {
  const vtRect = layoutSlots("video-top").video.rect;

  /**
   * Where the head box lands inside the band, as fractions of slot height.
   * 0 is the top of the band, 1 the bottom — so `crown >= 0` means the top of
   * the head is visible and `chin <= 1` means the mouth is.
   */
  const headInSlot = (rect: typeof vtRect, face: { centerYFrac: number; sizeFrac?: number }) => {
    const slotH = rect.h * 1920;
    const displayedH = ((rect.w * 1080) * 1920) / 1080;
    const offset = objectPosYFor(rect, face) * (displayedH - slotH);
    const size = face.sizeFrac ?? DEFAULT_FACE.sizeFrac;
    const crownFrac = face.centerYFrac - size / 2 - HEAD_ABOVE_FACE * size;
    return {
      crown: (crownFrac * displayedH - offset) / slotH,
      chin: ((face.centerYFrac + size / 2) * displayedH - offset) / slotH,
      headFits: headFitsSlot(rect, face),
    };
  };

  it("a full-height slot needs no bias", () => {
    expect(objectPosYFor({ x: 0, y: 0, w: 1, h: 1 }, DEFAULT_FACE)).toBe(0.5);
  });

  it("never returns NaN when sizeFrac is absent (it is optional on the schema)", () => {
    for (const layout of LayoutSchema.options) {
      const p = objectPosYFor(layoutSlots(layout).video.rect, { centerYFrac: 0.38 });
      expect(Number.isFinite(p), layout).toBe(true);
    }
  });

  it("keeps the mouth in shot for every plausible framing", () => {
    // The §13 regression was a cut chin. It must be impossible, whether or
    // not the whole head fits.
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
        if (headFits) {
          expect(crown, `centre ${centerYFrac} size ${sizeFrac}`).toBeGreaterThanOrEqual(-1e-9);
        }
      }
    }
  });

  it("shows more headroom than centring the face box did (the §19 fix)", () => {
    // Reproduces the reported measurement: face centre 37.7% down the source.
    // The old formula seated the face centre at 0.42 of the band.
    const face = { centerYFrac: 0.377, sizeFrac: 0.2 };
    const slotH = vtRect.h * 1920;
    const displayedH = 1920;
    const previous = (face.centerYFrac * displayedH - 0.42 * slotH) / (displayedH - slotH);
    expect(objectPosYFor(vtRect, face)).toBeLessThan(previous);
  });

  it("is monotonic in the face position and clamped at the source edges", () => {
    expect(objectPosYFor(vtRect, { centerYFrac: 0.45 })).toBeGreaterThan(
      objectPosYFor(vtRect, { centerYFrac: 0.3 }),
    );
    expect(objectPosYFor(vtRect, { centerYFrac: 0.02 })).toBe(0);
    expect(objectPosYFor(vtRect, { centerYFrac: 0.98 })).toBe(1);
  });

  it("leaves room for the zoom to breathe without clipping the mouth", () => {
    // §15 scales slot content by up to ZOOM_MAX_SCALE about 50% 40%, eating
    // 0.6·(1−1/s) off the bottom of the band at its peak.
    const bite = 0.6 * (1 - 1 / ZOOM_MAX_SCALE);
    for (const sizeFrac of [0.15, 0.22]) {
      const { chin } = headInSlot(vtRect, { centerYFrac: 0.38, sizeFrac });
      expect(chin).toBeLessThanOrEqual(1 - bite + 1e-9);
    }
  });

  it("threads the measured face through videoSlotAt", () => {
    const cues = [cue("video-top", 2, 6)];
    const low = videoSlotAt(cues, 4, { centerYFrac: 0.45 });
    const high = videoSlotAt(cues, 4, { centerYFrac: 0.3 });
    expect(low.objectPosY).toBeGreaterThan(high.objectPosY);
  });
});

describe("videoSlotAt", () => {
  const cues = [cue("pip-bubble", 2, 6)];

  it("is full-bleed outside any cue", () => {
    expect(videoSlotAt(cues, 0.5)).toEqual(layoutSlots("full-bleed").video);
    expect(videoSlotAt(cues, 7)).toEqual(layoutSlots("full-bleed").video);
  });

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
    // Leaving pip toward graphic-only: opacity should be heading to 0,
    // but the rect stays pip-sized (both layouts share the pip rect).
    expect(justBeforeBoundary.opacity).toBeLessThan(0.2);
    expect(justBeforeBoundary.rect.w).toBeCloseTo(layoutSlots("pip-bubble").video.rect.w, 5);
  });
});

describe("pip override (R14 §52 — roundness and placement per scene)", () => {
  const base = layoutSlots("pip-bubble").video;

  it("moves the bubble and reshapes its mask mid-cue", () => {
    const cues = [{ ...cue("pip-bubble", 2, 6), pip: { cornerRadius: 0.25, x: 0.1, y: 0.3 } }];
    const mid = videoSlotAt(cues, 4);
    expect(mid.rect.x).toBe(0.1);
    expect(mid.rect.y).toBe(0.3);
    expect(mid.cornerRadius).toBe(0.25);
    // Size is not the override's to change — only placement and roundness.
    expect(mid.rect.w).toBe(base.rect.w);
    expect(mid.rect.h).toBe(base.rect.h);
  });

  it("partial override keeps the layout's own values for the rest", () => {
    const cues = [{ ...cue("pip-bubble", 2, 6), pip: { cornerRadius: 0 } }];
    const mid = videoSlotAt(cues, 4);
    expect(mid.cornerRadius).toBe(0);
    expect(mid.rect).toEqual(base.rect);
  });

  it("clamps placement so the bubble stays on-frame", () => {
    const cues = [{ ...cue("pip-bubble", 2, 6), pip: { x: 1, y: 1 } }];
    const mid = videoSlotAt(cues, 4);
    expect(mid.rect.x + mid.rect.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(mid.rect.y + mid.rect.h).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("is IGNORED under any other layout — a bubble property must not bend a full frame", () => {
    const cues = [{ ...cue("blurred-behind", 2, 6), pip: { cornerRadius: 0.5, y: 0.1 } }];
    expect(videoSlotAt(cues, 4)).toEqual(layoutSlots("blurred-behind").video);
  });

  it("the morph eases toward the OVERRIDDEN bubble, not the stock one", () => {
    const cues = [{ ...cue("pip-bubble", 2, 6), pip: { y: 0.2 } }];
    const entering = videoSlotAt(cues, 2 + LAYOUT_TRANSITION_SEC / 2);
    // Halfway in from full-bleed (y=0): easing toward y=0.2 keeps the rect's
    // y strictly below the STOCK bubble's midpoint path (stock y=0.66).
    expect(entering.rect.y).toBeLessThan(0.66 / 2);
    expect(entering.rect.y).toBeGreaterThan(0);
  });
});

describe("caption + backdrop timelines", () => {
  const cues = [cue("graphic-only", 2, 6)];
  it("captions stay visible while a graphic owns the frame, in its reserved band", () => {
    expect(captionAnchorAt(cues, 1)).toBe(layoutSlots("full-bleed").captionAnchor);
    expect(captionAnchorAt(cues, 4)).toBe(layoutSlots("graphic-only").captionAnchor);
    expect(captionAnchorAt(cues, 8)).toBe(layoutSlots("full-bleed").captionAnchor);
  });
  it("captionAnchorAt honors the frame; omitting it still means portrait", () => {
    expect(captionAnchorAt(cues, 4, LANDSCAPE_FRAME)).toBe(
      layoutSlots("graphic-only", DEFAULT_FACE, [], LANDSCAPE_FRAME).captionAnchor,
    );
    expect(captionAnchorAt(cues, 8, LANDSCAPE_FRAME)).toBe(
      layoutSlots("full-bleed", DEFAULT_FACE, [], LANDSCAPE_FRAME).captionAnchor,
    );
    expect(captionAnchorAt(cues, 4)).toBe(layoutSlots("graphic-only").captionAnchor);
  });
  it("backdrop fades in and out around the cue", () => {
    expect(backdropOpacityAt(cues, 1)).toBe(0);
    expect(backdropOpacityAt(cues, 4)).toBe(1);
    const entering = backdropOpacityAt(cues, 2 + LAYOUT_TRANSITION_SEC / 2);
    expect(entering).toBeGreaterThan(0.2);
    expect(entering).toBeLessThan(0.8);
    expect(backdropOpacityAt(cues, 6.5)).toBe(0);
  });
});

