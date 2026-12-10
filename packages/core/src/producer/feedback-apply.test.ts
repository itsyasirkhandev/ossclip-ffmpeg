import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyOverrideDoc } from "../overrides-doc-schema";
import type { LlmCompleteRequest, LlmProvider } from "./provider";
import {
  applyFeedbackRevisionPlan,
  applyFeedbackWithProvider,
  type FeedbackRevisionPlan,
} from "./feedback-apply";

describe("feedback-apply", () => {
  it("merges scene patches, theme overrides, captionTheme, and zoom regions into OverrideDoc", () => {
    const doc = emptyOverrideDoc();
    const plan: FeedbackRevisionPlan = {
      summary: "Adjusted scene headline, accent color, and added zoom",
      captionTheme: "founder",
      themePatch: { accent: "#22C55E" },
      scenePatches: [
        {
          sceneId: "scene-1",
          layout: "split-left",
          propsPatch: { headline: "Updated Headline" },
        },
      ],
      zoomRegionsToAdd: [
        { startSec: 12, endSec: 15, x: 0.4, y: 0.3, scale: 1.5 },
      ],
      resolvedIds: ["fb_1"],
    };

    const updated = applyFeedbackRevisionPlan(doc, plan);
    expect(updated.captionTheme).toBe("founder");
    expect(updated.theme.accent).toBe("#22C55E");
    expect(updated.scenes["scene-1"]?.layout).toBe("split-left");
    expect(updated.scenes["scene-1"]?.props).toEqual({ headline: "Updated Headline" });
    expect(updated.zoomRegions).toHaveLength(1);
    expect(updated.zoomRegions?.[0]?.scale).toBe(1.5);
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
        const plan: FeedbackRevisionPlan = {
          summary: "Zoomed closer on diagram",
          scenePatches: [],
          zoomRegionsToAdd: [{ startSec: 5, endSec: 7, x: 0.5, y: 0.4, scale: 1.4 }],
          resolvedIds: ["fb_1"],
        };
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
