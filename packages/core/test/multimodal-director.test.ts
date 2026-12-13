import { describe, expect, it } from "vite-plus/test";
import { produceScenes, producerSystem, resolveAiZoomRegions } from "../src/producer";
import type { LlmCompleteRequest, LlmProvider } from "../src/producer/provider";
import type { Transcript } from "../src/schema";

const SAMPLE_TRANSCRIPT: Transcript = {
  language: "en",
  words: [
    { text: "Look", start: 0.5, end: 0.8 },
    { text: "at", start: 0.8, end: 1.0 },
    { text: "this", start: 1.0, end: 1.3 },
    { text: "deploy", start: 1.3, end: 1.8 },
    { text: "button", start: 1.8, end: 2.3 },
    { text: "right", start: 2.3, end: 2.6 },
    { text: "here.", start: 2.6, end: 3.1 },
    { text: "It", start: 3.2, end: 3.4 },
    { text: "ships", start: 3.4, end: 3.8 },
    { text: "in", start: 3.8, end: 4.0 },
    { text: "five", start: 4.0, end: 4.4 },
    { text: "seconds.", start: 4.4, end: 5.0 },
  ],
};

describe("multimodal AI director pass", () => {
  it("adds multimodal director instructions only when video media is attached", () => {
    expect(producerSystem("16:9", false)).not.toContain("MULTIMODAL VIDEO DIRECTOR MODE");
    expect(producerSystem("16:9", true)).toContain("MULTIMODAL VIDEO DIRECTOR MODE");
  });

  it("resolves AI word-indexed zoomRegions into output seconds", () => {
    const regions = resolveAiZoomRegions(
      [
        {
          startWord: 2,
          endWord: 6,
          x: 0.72,
          y: 0.34,
          scale: 1.8,
          speed: "quick",
          easing: "dynamic",
        },
      ],
      SAMPLE_TRANSCRIPT,
      12,
    );
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({
      id: "ai-zoom-1",
      startSec: 0.5,
      endSec: 2.6,
      x: 0.72,
      y: 0.34,
      scale: 1.8,
      speed: "quick",
      easing: "dynamic",
      auto: true,
    });
  });

  it("forwards media to provider and preserves transition, textAnimation, and zoomRegions", async () => {
    const seenMedia: unknown[] = [];
    const provider: LlmProvider = {
      name: "mock-multimodal",
      usage: [],
      async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
        seenMedia.push(req.media);
        if (req.schemaName === "beat_sheet") {
          return {
            hook: "Ship in 5 seconds",
            coverText: "5s Deploy",
            moments: [
              {
                startWord: 0,
                endWord: 6,
                purpose: "hook",
                onScreenCopy: "5s Deploy",
                sceneKind: "TitleCard",
                transition: "slide",
                textAnimation: "pop-words",
                entrance: "pop",
              },
            ],
            zoomRegions: [
              {
                startWord: 2,
                endWord: 6,
                x: 0.8,
                y: 0.2,
                scale: 1.6,
                speed: "mellow",
                easing: "balanced",
              },
            ],
          } as T;
        }
        return { title: "5s Deploy" } as T;
      },
    };

    const res = await produceScenes(provider, {
      transcript: SAMPLE_TRANSCRIPT,
      outputDuration: 12,
      aspect: "16:9",
      media: [{ filePath: "/tmp/director-proxy.mp4", mimeType: "video/mp4" }],
    });

    expect(seenMedia[0]).toEqual([{ filePath: "/tmp/director-proxy.mp4", mimeType: "video/mp4" }]);
    expect(res.scenes[0]?.transition).toBe("slide");
    expect(res.scenes[0]?.textAnimation).toBe("pop-words");
    expect(res.scenes[0]?.entrance).toBe("pop");
    expect(res.zoomRegions).toHaveLength(1);
    expect(res.zoomRegions?.[0]?.x).toBe(0.8);
  });
});
