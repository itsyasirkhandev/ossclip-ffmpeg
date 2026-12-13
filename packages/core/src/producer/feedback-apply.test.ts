import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod/v4";
import { emptyOverrideDoc } from "../overrides-doc-schema";
import type { LlmCompleteRequest, LlmProvider } from "./provider";
import {
  FeedbackRevisionPlanSchema,
  applyFeedbackRevisionPlan,
  applyFeedbackWithProvider,
  type FeedbackRevisionPlan,
} from "./feedback-apply";

function assertNoOpenRecordsOrRefs(node: unknown, path = "$"): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    node.forEach((item, i) => assertNoOpenRecordsOrRefs(item, `${path}[${i}]`));
    return;
  }
  const obj = node as Record<string, unknown>;
  expect(obj.$ref, `unexpected $ref at ${path}`).toBeUndefined();
  if (obj.additionalProperties !== undefined && obj.additionalProperties !== false) {
    throw new Error(`unexpected open additionalProperties at ${path}`);
  }
  for (const [k, v] of Object.entries(obj)) {
    assertNoOpenRecordsOrRefs(v, `${path}.${k}`);
  }
}

describe("feedback-apply", () => {
  it("emits a strict JSON schema with no $ref or open records for Gemini responseSchema", () => {
    const jsonSchema = z.toJSONSchema(FeedbackRevisionPlanSchema);
    assertNoOpenRecordsOrRefs(jsonSchema);
  });

  it("merges scene patches, theme overrides, captionTheme, zoom, redactions, addedScenes, and captions into OverrideDoc", () => {
    const doc = emptyOverrideDoc();
    const plan: FeedbackRevisionPlan = FeedbackRevisionPlanSchema.parse({
      summary: "Adjusted scene headline, accent color, added zoom, blur, graphic, and caption fix",
      captionTheme: "founder",
      themePatch: { accent: "#22C55E" },
      scenePatches: [
        {
          sceneId: "scene-1",
          layout: "split-left",
          propsEntries: [{ key: "headline", valueJson: JSON.stringify("Updated Headline") }],
        },
      ],
      zoomRegionsToAdd: [{ startSec: 12, endSec: 15, x: 0.4, y: 0.3, scale: 1.5 }],
      redactionsToAdd: [
        {
          srcStart: 4,
          srcEnd: 6,
          rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
          style: "pixelate",
          label: "API key",
        },
      ],
      hiddenRedactionsToAdd: ["auto-redact-1"],
      addedScenesToAdd: [
        {
          component: "TitleCard",
          srcStart: 8,
          srcEnd: 11,
          propsEntries: [{ key: "title", valueJson: JSON.stringify("Key Insight") }],
        },
      ],
      captionEditsToAdd: [{ key: "w5000", text: "Convex", was: "convex" }],
      captionWordsToHide: [{ key: "w6000", was: "uh" }],
      resolvedIds: ["fb_1"],
    });

    const updated = applyFeedbackRevisionPlan(doc, plan);
    expect(updated.captionTheme).toBe("founder");
    expect(updated.theme.accent).toBe("#22C55E");
    expect(updated.scenes["scene-1"]?.layout).toBe("split-left");
    expect(updated.scenes["scene-1"]?.props).toEqual({ headline: "Updated Headline" });
    expect(updated.zoomRegions).toHaveLength(1);
    expect(updated.zoomRegions?.[0]?.scale).toBe(1.5);
    expect(updated.redactions).toHaveLength(1);
    expect(updated.redactions[0]?.style).toBe("pixelate");
    expect(updated.redactions[0]?.label).toBe("API key");
    expect(updated.hiddenRedactions).toEqual(["auto-redact-1"]);
    expect(updated.addedScenes).toHaveLength(1);
    expect(updated.addedScenes?.[0]?.id).toBe("added-1");
    expect(updated.addedScenes?.[0]?.props).toEqual({ title: "Key Insight" });
    expect(updated.captions.w5000).toEqual({ text: "Convex", was: "convex" });
    expect(updated.captionWordsHidden.w6000).toEqual({ was: "uh" });
  });

  it("applies global look, cuts, splits, cleanup, screen focus, take looks, sfx, overlays, and expanded scene/caption edits", () => {
    const doc = {
      ...emptyOverrideDoc(),
      zoomRegions: [
        {
          id: "zoom-old",
          startSec: 1,
          endSec: 3,
          x: 0.5,
          y: 0.5,
          scale: 1.3,
          speed: "mellow" as const,
          easing: "balanced" as const,
        },
      ],
      cuts: [{ startSec: 1, endSec: 2, src: { startSec: 1, endSec: 2 } }],
    };
    const spans = [{ srcIn: 0, srcOut: 20, outIn: 0, outOut: 20 }];
    const plan = FeedbackRevisionPlanSchema.parse({
      summary: "Full timeline edit",
      captionsHidden: true,
      graphicsHidden: true,
      colorGrade: { enabled: true, preset: "warm", exposure: 0.15, saturation: 1.1 },
      frameStylePatch: {
        backgroundType: "gradient",
        gradientStart: "#111111",
        gradientEnd: "#222222",
        padding: 20,
        radius: 16,
      },
      scenePatches: [
        {
          sceneId: "scene-2",
          hidden: false,
          component: "StatCard",
          timing: { srcStart: 5, srcEnd: 9 },
          graphicRect: { x: 0.1, y: 0.1, w: 0.8, h: 0.6 },
          video: { scale: 1.2, dx: 10, dy: -5, volume: 0.8 },
          pip: { cornerRadius: 0.25, x: 0.7, y: 0.7 },
          entrance: "pop",
          transition: "fade",
          textAnimation: "typewriter",
          elementPatches: [{ elementId: "title", dx: 12, dy: -8, scale: 1.1 }],
        },
      ],
      zoomRegionIdsToRemove: ["zoom-old"],
      screenFocusToAdd: [
        {
          srcStart: 3,
          srcEnd: 6,
          rect: { x: 0.2, y: 0.2, w: 0.4, h: 0.3 },
          kind: "zoom+highlight",
          zoomScale: 1.8,
        },
      ],
      hiddenScreenFocusToAdd: ["auto-focus-1"],
      takeLooksToAdd: [{ srcIn: 10, srcOut: 14, layout: "pip-bubble", captionY: 0.85 }],
      cutsToRemoveIndices: [0],
      cutsToAdd: [{ startSec: 15, endSec: 17 }],
      splitsToAdd: [{ src: 12, ownFraming: true }],
      cleanupPatch: {
        reasons: [{ reason: "filler", keep: true }],
        keepRanges: [{ srcIn: 6, srcOut: 7.5 }],
        dismissRanges: [{ srcIn: 18, srcOut: 19 }],
      },
      sfxAdded: [{ soundId: "pop", word: 4, gain: 0.9 }],
      sfxEdits: [{ placementKey: "whoosh@2", muted: true }],
      overlayAdded: [{ entryId: "ov-1", word: 5, look: "card", durationSec: 2.5 }],
      overlayEdits: [{ placementId: "ov-p-1", removed: true }],
      captionRangeEditsToAdd: [
        { fromKey: "w2000", toKey: "w3000", text: "Hello world", was: "helo world" },
      ],
      captionLineTimingPatches: [{ lineKey: "2.000-3.000", lead: -0.1, tail: 0.2 }],
      resolvedIds: ["fb_1"],
    });

    const updated = applyFeedbackRevisionPlan(doc, plan, spans);
    expect(updated.captionsHidden).toBe(true);
    expect(updated.graphicsHidden).toBe(true);
    expect(updated.colorGrade).toEqual({ preset: "warm", exposure: 0.15, saturation: 1.1 });
    expect(updated.frameStyle?.padding).toBe(20);
    expect(updated.frameStyle?.background).toMatchObject({
      type: "gradient",
      start: "#111111",
      end: "#222222",
    });
    expect(updated.scenes["scene-2"]?.component).toBe("StatCard");
    expect(updated.scenes["scene-2"]?.timing).toEqual({ srcStart: 5, srcEnd: 9 });
    expect(updated.scenes["scene-2"]?.video).toEqual({ scale: 1.2, dx: 10, dy: -5, volume: 0.8 });
    expect(updated.scenes["scene-2"]?.pip).toEqual({ cornerRadius: 0.25, x: 0.7, y: 0.7 });
    expect(updated.scenes["scene-2"]?.elements.title).toEqual({ dx: 12, dy: -8, scale: 1.1 });
    expect(updated.zoomRegions).toEqual([]);
    expect(updated.screenFocus).toHaveLength(1);
    expect(updated.hiddenScreenFocus).toEqual(["auto-focus-1"]);
    expect(updated.takeLooks).toHaveLength(1);
    expect(updated.cuts).toEqual([{ startSec: 15, endSec: 17, src: { startSec: 15, endSec: 17 } }]);
    expect(updated.splits).toHaveLength(1);
    expect(updated.splits[0]?.src).toBe(12);
    expect(updated.splits[0]?.ownFraming).toBe(true);
    expect(updated.cleanup.reasons.filler).toBe(false);
    expect(updated.cleanup.kept).toEqual([{ srcIn: 6, srcOut: 7.5 }]);
    expect(updated.cleanup.dismissed).toEqual([{ srcIn: 18, srcOut: 19 }]);
    expect(updated.sfx?.added).toHaveLength(1);
    expect(updated.sfx?.edits["whoosh@2"]?.muted).toBe(true);
    expect(updated.overlays?.added).toHaveLength(1);
    expect(updated.overlays?.edits["ov-p-1"]?.removed).toBe(true);
    expect(updated.captionRangeEdits).toHaveLength(1);
    expect(updated.captionLineTiming["2.000-3.000"]).toEqual({ lead: -0.1, tail: 0.2 });
  });

  it("passes targeted transcript, removed spans, and compact scene cues to LlmProvider", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-fb-apply-"));
    await mkdir(join(dir, "feedback"), { recursive: true });
    await writeFile(join(dir, "feedback", "fb_1.png"), "png-bytes");

    let capturedReq: LlmCompleteRequest<unknown> | null = null;
    const provider: LlmProvider = {
      name: "mock-ai",
      usage: [],
      async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
        capturedReq = req as LlmCompleteRequest<unknown>;
        const plan = FeedbackRevisionPlanSchema.parse({
          summary: "Zoomed closer on diagram",
          zoomRegionsToAdd: [{ startSec: 5, endSec: 7, x: 0.5, y: 0.4, scale: 1.4 }],
          resolvedIds: ["fb_1"],
        });
        return plan as unknown as T;
      },
    };

    const result = await applyFeedbackWithProvider({
      provider,
      workdir: dir,
      comments: [
        {
          id: "fb_1",
          chunkId: "chunk-0000",
          timestampSec: 5,
          endTimestampSec: 7,
          frame: 150,
          box: { x: 0.2, y: 0.2, w: 0.5, h: 0.4 },
          note: "zoom closer on this diagram",
          status: "open",
          createdAt: new Date().toISOString(),
          snapshotPath: "feedback/fb_1.png",
        },
        {
          id: "fb_old",
          chunkId: "chunk-0000",
          timestampSec: 1,
          frame: 30,
          box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
          note: "already resolved",
          status: "resolved",
          createdAt: new Date().toISOString(),
        },
      ],
      renderProps: {
        captionTheme: "default",
        spans: [{ srcIn: 0, srcOut: 100, outIn: 0, outOut: 100 }],
        sceneCues: [
          {
            id: "scene-near",
            kind: "graphic",
            component: "TitleCard",
            startSec: 4,
            endSec: 8,
            props: { title: "Near" },
          },
          {
            id: "scene-far-plain",
            kind: "plain",
            startSec: 60,
            endSec: 80,
            props: { text: "Far" },
          },
        ],
      },
      transcript: {
        words: [
          { text: "hello", start: 5.2, end: 5.6 },
          { text: "far", start: 70, end: 70.5 },
        ],
      },
      production: {
        cutlist: [{ srcIn: 4.5, srcOut: 4.9, kind: "remove", reason: "filler" }],
        sfx: { placements: [{ soundId: "pop", word: 0 }] },
        overlays: { entries: [{ id: "ov1", name: "chart.png", kind: "image" }], placements: [] },
      },
      overrideDoc: emptyOverrideDoc(),
    });

    expect(capturedReq).not.toBeNull();
    expect(capturedReq!.media).toEqual([
      { filePath: join(dir, "feedback", "fb_1.png"), mimeType: "image/png" },
    ]);
    expect(capturedReq!.user).toContain("nearbyTranscriptWords");
    expect(capturedReq!.user).toContain("nearbyRemovedSpans");
    expect(capturedReq!.user).toContain('"title": "Near"');
    expect(capturedReq!.user).not.toContain('"text": "Far"');
    expect(capturedReq!.user).toContain("chart.png");
    expect(result.resolvedIds).toEqual(["fb_1"]);
    expect(result.updatedDoc.zoomRegions).toHaveLength(1);
  });

  it("passes targeted timeline elements and resolved properties to the AI provider", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-fb-target-"));
    let capturedUser = "";
    const provider: LlmProvider = {
      name: "mock",
      usage: [],
      async complete(req) {
        capturedUser = req.user;
        return req.schema.parse({
          summary: "Adjusted targeted zoom",
          resolvedCommentIds: ["fb_zoom"],
        });
      },
    };

    await applyFeedbackWithProvider({
      provider,
      workdir: dir,
      comments: [
        {
          id: "fb_zoom",
          chunkId: "chunk-0000",
          timestampSec: 4,
          endTimestampSec: 7,
          frame: 120,
          box: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 },
          note: "make this zoom tighter",
          status: "open",
          createdAt: new Date().toISOString(),
          target: {
            kind: "zoom",
            id: "z-1",
            label: "Zoom · 1.4x",
            startSec: 4,
            endSec: 7,
          },
        },
      ],
      renderProps: {
        spans: [{ srcIn: 0, srcOut: 20, outIn: 0, outOut: 20 }],
        zoomRegions: [{ id: "z-1", startSec: 4, endSec: 7, scale: 1.4, x: 0.5, y: 0.5 }],
      },
      overrideDoc: emptyOverrideDoc(),
    });

    const parsed = JSON.parse(capturedUser) as {
      openFeedback: Array<{ target?: { kind: string; id: string } }>;
      targetedElements: Array<{ commentId: string; resolved?: { id: string; scale: number } }>;
    };
    expect(parsed.openFeedback[0]?.target).toMatchObject({ kind: "zoom", id: "z-1" });
    expect(parsed.targetedElements).toHaveLength(1);
    expect(parsed.targetedElements[0]?.resolved).toMatchObject({ id: "z-1", scale: 1.4 });
  });
});
