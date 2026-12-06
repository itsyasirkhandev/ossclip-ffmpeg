import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  runAgentFrames,
  runAgentInspect,
  runAgentPlan,
  runAgentPlanClear,
  runAgentPreview,
  runAgentRender,
} from "../src/agent-workflow";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe.skipIf(!hasFfmpeg)("agent-workflow end-to-end", () => {
  it("runs inspect → frames --grid → plan → preview → render deterministically on a real video", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "ossclip-agent-e2e-"));
    try {
      const srcMp4 = join(tmp, "demo.mp4");
      const outMp4 = join(tmp, "demo-edited.mp4");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=640x360:rate=24:duration=3.0",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo:d=3.0",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        srcMp4,
      ]);

      // 1. Inspect
      const inspected = await runAgentInspect(srcMp4);
      expect(inspected.probe.width).toBe(640);
      expect(inspected.probe.height).toBe(360);
      expect(inspected.probe.duration).toBeGreaterThan(2.5);
      expect(existsSync(join(inspected.workdir, "agent-session.json"))).toBe(true);

      // 2. Extract grid frames using the workdir directly
      const frames = await runAgentFrames(inspected.workdir, {
        at: [0.5, 1.5, 2.5],
        grid: true,
      });
      expect(frames.grid).toBe(true);
      expect(frames.frames).toHaveLength(3);
      for (const f of frames.frames) {
        expect(existsSync(f.path)).toBe(true);
        expect(statSync(f.path).size).toBeGreaterThan(500);
      }

      // 3. Apply agent edit plan (redaction blur + spotlight zoom + cut)
      const planned = await runAgentPlan(inspected.workdir, {
        mode: "replace",
        redactions: [
          {
            id: "blur-secret",
            srcStart: 0.4,
            srcEnd: 2.6,
            rect: { x: 0.2, y: 0.3, w: 0.25, h: 0.08 },
            style: "blur",
            label: "pat-token",
          },
        ],
        focusCues: [
          {
            id: "zoom-cmd",
            srcStart: 0.8,
            srcEnd: 2.2,
            rect: { x: 0.15, y: 0.2, w: 0.45, h: 0.3 },
            kind: "zoom+highlight",
            zoomScale: 1.5,
            highlightStyle: "spotlight",
            color: "#FACC15",
            easeSec: 0.2,
            reason: "Focus on terminal output",
          },
        ],
        cuts: [{ srcStart: 0, srcEnd: 0.3 }],
      });
      expect(planned.totals).toEqual({ focusCues: 1, redactions: 1, cuts: 1 });
      expect(existsSync(planned.overridesPath)).toBe(true);

      // 4. Visual preview verification frames
      const preview = await runAgentPreview(inspected.workdir);
      expect(preview.previews.length).toBeGreaterThanOrEqual(1);
      const firstPreview = preview.previews[0]!;
      expect(firstPreview.activeFocusIds).toContain("zoom-cmd");
      expect(firstPreview.activeRedactionIds).toContain("blur-secret");
      expect(existsSync(firstPreview.path)).toBe(true);
      expect(statSync(firstPreview.path).size).toBeGreaterThan(1000);

      // 5. Deterministic FFmpeg render (zero whisper, zero LLM)
      const rendered = await runAgentRender(inspected.workdir, { out: outMp4 });
      expect(rendered.rendered).toBe(true);
      expect(rendered.mode).toBe("direct-ffmpeg");
      expect(rendered.focusCueCount).toBe(1);
      expect(rendered.redactionCount).toBe(1);
      expect(rendered.cutCount).toBe(1);
      expect(rendered.outputDurationSec).toBeLessThan(rendered.sourceDurationSec);
      expect(existsSync(outMp4)).toBe(true);
      expect(statSync(outMp4).size).toBeGreaterThan(2000);

      // 6. Clear plan works cleanly
      const cleared = await runAgentPlanClear(inspected.workdir);
      expect(cleared.totals).toEqual({ focusCues: 0, redactions: 0, cuts: 0 });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
