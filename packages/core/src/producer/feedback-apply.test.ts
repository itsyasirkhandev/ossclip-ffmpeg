import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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

  it("calls LlmProvider with open feedback and snapshot media and returns resolvedIds", async () => {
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
      renderProps: { captionTheme: "default", sceneCues: [] },
      overrideDoc: emptyOverrideDoc(),
    });

    expect(capturedReq).not.toBeNull();
    expect(capturedReq!.media).toEqual([
      { filePath: join(dir, "feedback", "fb_1.png"), mimeType: "image/png" },
    ]);
    expect(result.resolvedIds).toEqual(["fb_1"]);
    expect(result.updatedDoc.zoomRegions).toHaveLength(1);
  });
});
