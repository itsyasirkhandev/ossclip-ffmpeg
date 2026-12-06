import { describe, expect, it } from "vitest";
import { applyAgentEditPlan, captionKeyFor, emptyOverrideDoc, getAgentCatalog } from "../src/index";

describe("agent-plan", () => {
  it("applies focusCues, redactions, scenes, custom graphics, captions, styling, and cuts deterministically", () => {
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
        scenes: [
          {
            component: "TitleCard",
            props: { eyebrow: "EXPLAINER", title: "How Caching Cuts Latency", emphasis: "10x" },
            srcStart: 0.5,
            srcEnd: 3.5,
          },
        ],
        graphics: [
          {
            filePath: "custom-assets/cache-flow.svg",
            srcStart: 5.0,
            srcEnd: 8.5,
            rect: { x: 0.55, y: 0.15, w: 0.4, h: 0.5 },
            look: "overlay",
            label: "Cache architecture diagram",
          },
        ],
        captionEdits: [{ srcStart: 1.25, was: "cash", text: "cache" }],
        hideCaptionWords: [{ srcStart: 2.1, was: "um" }],
        captionTheme: "punch",
        colorGrade: { preset: "punchy", intensity: 0.6 },
        frameStyle: { padding: 8, radius: 16 },
        theme: { accent: "#22D3EE" },
        cuts: [{ srcStart: 0, srcEnd: 1.5 }],
      },
      { sourceDurationSec: 12 },
    );

    expect(res.warnings).toEqual([]);
    expect(res.addedFocusIds).toEqual(["focus-agent-1"]);
    expect(res.addedRedactionIds).toEqual(["redact-agent-1"]);
    expect(res.addedSceneIds).toEqual(["added-1"]);
    expect(res.addedGraphicIds).toEqual(["gfx-agent-1"]);
    expect(res.addedCutCount).toBe(1);
    expect(res.appliedCaptionEditCount).toBe(2);

    expect(res.doc.addedScenes).toHaveLength(1);
    expect(res.doc.addedScenes![0]).toMatchObject({
      id: "added-1",
      component: "TitleCard",
      props: { eyebrow: "EXPLAINER", title: "How Caching Cuts Latency", emphasis: "10x" },
    });
    expect(res.doc.customGraphics).toHaveLength(1);
    expect(res.doc.customGraphics![0]).toMatchObject({
      id: "gfx-agent-1",
      filePath: "custom-assets/cache-flow.svg",
      look: "overlay",
    });
    expect(res.doc.captions[captionKeyFor(1.25)]).toEqual({ was: "cash", text: "cache" });
    expect(res.doc.captionWordsHidden[captionKeyFor(2.1)]).toEqual({ was: "um" });
    expect(res.doc.captionTheme).toBe("punch");
    expect(res.doc.colorGrade).toEqual({ preset: "punchy", intensity: 0.6 });
    expect(res.doc.frameStyle).toMatchObject({ padding: 8, radius: 16 });
    expect(res.doc.theme.accent).toBe("#22D3EE");
  });

  it("rejects invalid scene template props loudly at plan time", () => {
    expect(() =>
      applyAgentEditPlan(emptyOverrideDoc(), {
        scenes: [
          {
            component: "StatCard",
            props: { label: "Missing value field" },
            srcStart: 1,
            srcEnd: 3,
          },
        ],
      }),
    ).toThrow();
  });

  it("merges updates by id and removes specified focus, redaction, scene, and graphic ids", () => {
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
      scenes: [
        { id: "added-1", component: "FlowDiagram", props: { nodes: ["A", "B"] }, srcStart: 1, srcEnd: 3 },
      ],
      graphics: [
        { id: "gfx-1", filePath: "diagram.svg", srcStart: 2, srcEnd: 4, rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 } },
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
      removeSceneIds: ["added-1"],
      removeGraphicIds: ["gfx-1"],
    });

    expect(second.doc.screenFocus).toHaveLength(1);
    expect(second.doc.screenFocus![0]).toMatchObject({ id: "zoom-1", zoomScale: 2.0 });
    expect(second.doc.redactions).toEqual([]);
    expect(second.doc.addedScenes).toBeUndefined();
    expect(second.doc.customGraphics).toBeUndefined();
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
    expect(res.warnings.some((w) => w.includes('clamped focus cue "z1" rect'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('clamped focus cue "z2" to source duration'))).toBe(true);
    expect(res.warnings.some((w) => w.includes("overlap"))).toBe(true);
  });

  it("returns compact progressive-disclosure catalog sections without bloating output", () => {
    const index = getAgentCatalog();
    expect(Array.isArray(index.sections)).toBe(true);
    expect(JSON.stringify(index).length).toBeLessThan(1500);

    const titleCard = getAgentCatalog({ template: "TitleCard" });
    expect(titleCard.template).toBe("TitleCard");
    expect(titleCard.props).toBeDefined();

    const graphics = getAgentCatalog({ section: "graphics" });
    expect(graphics.section).toBe("graphics");
  });
});
