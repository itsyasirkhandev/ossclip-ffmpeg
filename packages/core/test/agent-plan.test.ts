import { describe, expect, it } from "vitest";
import { applyAgentEditPlan, emptyOverrideDoc } from "../src/index";

describe("agent-plan", () => {
  it("applies focusCues, redactions, and cuts onto an empty OverrideDoc with deterministic IDs", () => {
    const res = applyAgentEditPlan(
      emptyOverrideDoc(),
      {
        mode: "replace",
        focusCues: [
          {
            srcStart: 2.0,
            srcEnd: 6.5,
            rect: { x: 0.1, y: 0.2, w: 0.4, h: 0.25 },
            kind: "zoom+highlight",
            zoomScale: 1.8,
            highlightStyle: "spotlight",
            color: "#38BDF8",
            reason: "Highlight terminal command",
          },
        ],
        redactions: [
          {
            srcStart: 4.0,
            srcEnd: 9.0,
            rect: { x: 0.2, y: 0.4, w: 0.35, h: 0.06 },
            style: "blur",
            label: "api-key",
          },
        ],
        cuts: [{ srcStart: 0, srcEnd: 1.5 }],
      },
      { sourceDurationSec: 12 },
    );

    expect(res.warnings).toEqual([]);
    expect(res.addedFocusIds).toEqual(["focus-agent-1"]);
    expect(res.addedRedactionIds).toEqual(["redact-agent-1"]);
    expect(res.addedCutCount).toBe(1);

    expect(res.doc.screenFocus).toHaveLength(1);
    expect(res.doc.screenFocus![0]).toMatchObject({
      id: "focus-agent-1",
      srcStart: 2.0,
      srcEnd: 6.5,
      kind: "zoom+highlight",
      zoomScale: 1.8,
      highlightStyle: "spotlight",
      color: "#38BDF8",
      source: "manual",
    });
    expect(res.doc.redactions).toHaveLength(1);
    expect(res.doc.redactions[0]).toMatchObject({
      id: "redact-agent-1",
      style: "blur",
      label: "api-key",
      source: "manual",
    });
    expect(res.doc.cuts).toEqual([
      { startSec: 0, endSec: 1.5, src: { startSec: 0, endSec: 1.5 } },
    ]);
  });

  it("merges updates by id and removes specified ids", () => {
    const first = applyAgentEditPlan(emptyOverrideDoc(), {
      focusCues: [
        {
          id: "zoom-1",
          srcStart: 1,
          srcEnd: 4,
          rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
          kind: "zoom",
          zoomScale: 1.5,
        },
        {
          id: "hl-2",
          srcStart: 5,
          srcEnd: 8,
          rect: { x: 0.2, y: 0.2, w: 0.4, h: 0.2 },
          kind: "highlight",
        },
      ],
      redactions: [
        {
          id: "secret-1",
          srcStart: 2,
          srcEnd: 7,
          rect: { x: 0.3, y: 0.3, w: 0.2, h: 0.05 },
          style: "blur",
        },
      ],
    });

    const second = applyAgentEditPlan(first.doc, {
      mode: "merge",
      focusCues: [
        {
          id: "zoom-1",
          srcStart: 1.5,
          srcEnd: 4.5,
          rect: { x: 0.15, y: 0.15, w: 0.3, h: 0.3 },
          kind: "zoom+highlight",
          zoomScale: 2.0,
        },
      ],
      removeFocusIds: ["hl-2"],
      removeRedactionIds: ["secret-1"],
    });

    expect(second.doc.screenFocus).toHaveLength(1);
    expect(second.doc.screenFocus![0]).toMatchObject({
      id: "zoom-1",
      srcStart: 1.5,
      srcEnd: 4.5,
      zoomScale: 2.0,
    });
    expect(second.doc.redactions).toEqual([]);
    expect(second.doc.hiddenScreenFocus).toEqual(["hl-2"]);
    expect(second.doc.hiddenRedactions).toEqual(["secret-1"]);
  });

  it("clamps rects and timestamps to source bounds and warns on overlapping zooms", () => {
    const res = applyAgentEditPlan(
      emptyOverrideDoc(),
      {
        focusCues: [
          {
            id: "z1",
            srcStart: 1,
            srcEnd: 5,
            rect: { x: 0.8, y: 0.8, w: 0.5, h: 0.5 },
            kind: "zoom",
            zoomScale: 1.6,
          },
          {
            id: "z2",
            srcStart: 3,
            srcEnd: 15,
            rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
            kind: "zoom+highlight",
            zoomScale: 1.5,
          },
        ],
      },
      { sourceDurationSec: 10 },
    );

    expect(res.doc.screenFocus![0]!.rect).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect(res.doc.screenFocus![1]!.srcEnd).toBe(10);
    expect(res.warnings.some((w) => w.includes("clamped focus cue \"z1\" rect"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("clamped focus cue \"z2\" to source duration"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("overlap"))).toBe(true);
  });
});
