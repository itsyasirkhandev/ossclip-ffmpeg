import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TimeMap } from "@ossclip/core";
import { describe, expect, it } from "vite-plus/test";
import { PhaseTimer } from "../src/phase-timing";
import { shouldRepairTranscript } from "../src/produce/editorial-resolvers";
import { resolveCaptionChoreographyStep } from "../src/produce/stage-producer-choreography";
import type { ProduceOptions } from "../src/produce/types";

describe("caption-choreography CLI & no-llm", () => {
  it("loads deterministic --caption-choreography JSON when provider is null (--no-llm)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-choreo-cli-"));
    try {
      const choreoPath = join(dir, "caption-choreography.json");
      writeFileSync(
        choreoPath,
        JSON.stringify({
          phrases: [{ startSrcSec: 0.1, endSrcSec: 1.2, role: "hook" }],
          words: { w100: { emphasisScale: 1.3 } },
        }),
      );

      const opts: ProduceOptions = {
        cleanup: "standard",
        render: false,
        mezzanine: false,
        noLlm: true,
        captionChoreography: choreoPath,
      };

      const result = await resolveCaptionChoreographyStep({
        opts,
        cfg: {} as never,
        work: dir,
        provider: null,
        providerName: "mock",
        llmFallbackName: undefined,
        choreographCaptionsOn: false,
        landscape: false,
        transcript: { words: [], text: "" },
        map: new TimeMap([{ start: 0, end: 5 }]),
        phases: new PhaseTimer(),
      });

      expect(result).toEqual({
        phrases: [{ startSrcSec: 0.1, endSrcSec: 1.2, role: "hook" }],
        words: { w100: { emphasisScale: 1.3 } },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("disables transcript repair when noLlm is true", () => {
    expect(shouldRepairTranscript({ noLlm: true, captions: true, produce: true })).toBe(false);
    expect(shouldRepairTranscript({ noLlm: false, captions: true })).toBe(true);
  });
});
