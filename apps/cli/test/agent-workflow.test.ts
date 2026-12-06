import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  runAgentCatalog,
  runAgentFrames,
  runAgentInspect,
  runAgentPlan,
  runAgentPlanClear,
  runAgentPreview,
  runAgentRender,
  runAgentTranscribe,
} from "../src/agent-workflow";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

describe.skipIf(!hasFfmpeg)("agent-workflow end-to-end", () => {
  it("runs inspect → catalog → frames --grid → plan (with custom SVG graphic) → preview → render deterministically", async () => {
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

      // 0. Compact catalog
      const cat = runAgentCatalog({ template: "FlowDiagram" });
      expect(cat.template).toBe("FlowDiagram");

      // 1. Inspect
      const inspected = await runAgentInspect(srcMp4);
      expect(inspected.probe.width).toBe(640);
      expect(inspected.probe.height).toBe(360);
      expect(inspected.probe.duration).toBeGreaterThan(2.5);
      expect(existsSync(join(inspected.workdir, "agent-session.json"))).toBe(true);

      // 2. Create a custom SVG explainer diagram inside the workdir
      const assetsDir = join(inspected.workdir, "custom-assets");
      mkdirSync(assetsDir, { recursive: true });
      const svgPath = join(assetsDir, "concept-diagram.svg");
      writeFileSync(
        svgPath,
        `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200">` +
          `<rect x="10" y="10" width="380" height="180" rx="18" fill="#0F172A" stroke="#38BDF8" stroke-width="6"/>` +
          `<circle cx="110" cy="100" r="36" fill="#38BDF8"/><circle cx="290" cy="100" r="36" fill="#FACC15"/>` +
          `</svg>`,
      );

      // 3. Extract grid frames using the workdir directly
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

      // 4. Apply agent edit plan (redaction blur + spotlight zoom + custom SVG graphic + cut)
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
        graphics: [
          {
            id: "gfx-concept",
            filePath: "custom-assets/concept-diagram.svg",
            srcStart: 0.8,
            srcEnd: 2.4,
            rect: { x: 0.55, y: 0.12, w: 0.4, h: 0.42 },
            look: "overlay",
            label: "Concept diagram",
          },
        ],
        cuts: [{ srcStart: 0, srcEnd: 0.3 }],
      });
      expect(planned.totals).toEqual({ focusCues: 1, redactions: 1, scenes: 0, graphics: 1, cuts: 1 });
      expect(existsSync(planned.overridesPath)).toBe(true);

      // 5. Visual preview verification frames (includes redaction + focus + rasterized SVG graphic)
      const preview = await runAgentPreview(inspected.workdir);
      expect(preview.previews.length).toBeGreaterThanOrEqual(1);
      const firstPreview = preview.previews[0]!;
      expect(firstPreview.activeFocusIds).toContain("zoom-cmd");
      expect(firstPreview.activeRedactionIds).toContain("blur-secret");
      expect(firstPreview.activeGraphicIds).toContain("gfx-concept");
      expect(existsSync(firstPreview.path)).toBe(true);
      expect(statSync(firstPreview.path).size).toBeGreaterThan(1000);

      // 6. Deterministic FFmpeg render (zero whisper, zero LLM, with custom SVG overlay composited)
      const rendered = await runAgentRender(inspected.workdir, { out: outMp4 });
      expect(rendered.rendered).toBe(true);
      expect(rendered.mode).toBe("direct-ffmpeg");
      expect(rendered.focusCueCount).toBe(1);
      expect(rendered.redactionCount).toBe(1);
      expect(rendered.graphicCount).toBe(1);
      expect(rendered.cutCount).toBe(1);
      expect(rendered.outputDurationSec).toBeLessThan(rendered.sourceDurationSec);
      expect(existsSync(outMp4)).toBe(true);
      expect(statSync(outMp4).size).toBeGreaterThan(2000);

      // 7. Compact transcript reading (using an injected transcript JSON, no whisper needed)
      const transcriptPath = join(tmp, "transcript.json");
      writeFileSync(
        transcriptPath,
        JSON.stringify({
          words: [
            { start: 0.2, end: 0.5, text: "Hello" },
            { start: 0.5, end: 0.9, text: "world." },
            { start: 1.8, end: 2.2, text: "Caching" },
            { start: 2.2, end: 2.6, text: "works." },
          ],
        }),
      );
      const compactTx = await runAgentTranscribe(inspected.workdir, {
        transcript: transcriptPath,
        quietStdout: true,
      });
      expect(compactTx.wordCount).toBe(4);
      expect(compactTx.segments?.length).toBeGreaterThanOrEqual(1);
      expect(compactTx.words).toBeUndefined();

      const windowedWords = await runAgentTranscribe(inspected.workdir, {
        words: true,
        fromSec: 1.5,
        toSec: 2.8,
        quietStdout: true,
      });
      expect(windowedWords.words).toHaveLength(2);
      expect(windowedWords.words![0]!.text).toBe("Caching");

      // 8. Clear plan works cleanly
      const cleared = await runAgentPlanClear(inspected.workdir);
      expect(cleared.totals).toEqual({ focusCues: 0, redactions: 0, scenes: 0, graphics: 0, cuts: 0 });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
