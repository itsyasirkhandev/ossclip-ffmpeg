import { describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCueDrift, computeMeanAbsDiff, loadAuditCues } from "./screen-audit";

describe("screen-audit", () => {
  test("computeMeanAbsDiff returns 0 for identical buffers and 1 for black vs white", () => {
    const a = new Uint8Array([0, 0, 0, 0]);
    const b = new Uint8Array([255, 255, 255, 255]);
    expect(computeMeanAbsDiff(a, a)).toBe(0);
    expect(computeMeanAbsDiff(a, b)).toBe(1);
  });

  test("classifyCueDrift passes when stationary or only small local text changes", () => {
    expect(classifyCueDrift(0.01, 0.02, 0.01, 0.03)).toEqual({ status: "ok", issues: [] });
    // Local text/code appears inside rect while whole frame is stationary -> still ok
    expect(classifyCueDrift(0.01, 0.14, 0.01, 0.02)).toEqual({ status: "ok", issues: [] });
  });

  test("classifyCueDrift flags start-drift and end-drift when both frame and rect shift", () => {
    const res = classifyCueDrift(0.08, 0.15, 0.09, 0.2);
    expect(res.status).toBe("drift");
    expect(res.issues).toHaveLength(2);
  });

  test("loadAuditCues reads screen-plan.json focus cues", () => {
    const dir = mkdtempSync(join(tmpdir(), "screen-audit-test-"));
    try {
      const planPath = join(dir, "screen-plan.json");
      writeFileSync(
        planPath,
        JSON.stringify({
          focus: [
            {
              id: "click-btn",
              srcStart: 27.8,
              srcEnd: 28.5,
              rect: { x: 0.04, y: 0.45, w: 0.92, h: 0.09 },
            },
          ],
        }),
      );
      const cues = loadAuditCues({ screenPlan: planPath });
      expect(cues).toEqual([
        {
          id: "click-btn",
          startSec: 27.8,
          endSec: 28.5,
          rect: { x: 0.04, y: 0.45, w: 0.92, h: 0.09 },
        },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
