import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Redaction } from "./redactions-schema";
import type { ScreenFocusCue } from "./screen-focus";
import {
  loadScreenPlan,
  mergeScreenPlanWithExisting,
  ScreenPlanSchema,
} from "./screen-plan";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ossclip-screen-plan-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("screen-plan", () => {
  describe("ScreenPlanSchema", () => {
    it("validates zoom, spotlight, and PII blur boxes with defaults", () => {
      const parsed = ScreenPlanSchema.parse({
        focus: [
          {
            id: "zoom-terminal",
            srcStart: 4.0,
            srcEnd: 9.5,
            rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 },
            kind: "zoom",
            zoomScale: 1.8,
            reason: "CLI output detail",
          },
          {
            id: "spotlight-button",
            srcStart: 12.0,
            srcEnd: 15.0,
            rect: { x: 0.6, y: 0.1, w: 0.2, h: 0.1 },
            kind: "highlight",
            highlightStyle: "spotlight",
          },
        ],
        redactions: [
          {
            id: "pii-api-key",
            srcStart: 2.0,
            srcEnd: 10.0,
            rect: { x: 0.25, y: 0.45, w: 0.35, h: 0.05 },
            style: "blur",
            label: "API key",
          },
        ],
      });

      expect(parsed.focus).toHaveLength(2);
      expect(parsed.focus[0]?.zoomScale).toBe(1.8);
      expect(parsed.focus[1]?.highlightStyle).toBe("spotlight");
      expect(parsed.redactions).toHaveLength(1);
      expect(parsed.redactions[0]?.style).toBe("blur");
    });

    it("defaults missing focus and redactions arrays to empty", () => {
      const parsed = ScreenPlanSchema.parse({});
      expect(parsed).toEqual({ focus: [], redactions: [] });
    });

    it("rejects invalid rect bounds, reversed timestamps, and out-of-range zoom", () => {
      expect(
        ScreenPlanSchema.safeParse({
          focus: [
            {
              id: "bad-rect",
              srcStart: 1,
              srcEnd: 3,
              rect: { x: -0.1, y: 0.2, w: 0.4, h: 0.4 },
            },
          ],
        }).success,
      ).toBe(false);

      expect(
        ScreenPlanSchema.safeParse({
          focus: [
            {
              id: "bad-time",
              srcStart: 5,
              srcEnd: 5,
              rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
            },
          ],
        }).success,
      ).toBe(false);

      expect(
        ScreenPlanSchema.safeParse({
          focus: [
            {
              id: "bad-zoom",
              srcStart: 1,
              srcEnd: 3,
              rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
              zoomScale: 4.5,
            },
          ],
        }).success,
      ).toBe(false);

      expect(
        ScreenPlanSchema.safeParse({
          redactions: [
            {
              id: "too-small",
              srcStart: 1,
              srcEnd: 3,
              rect: { x: 0.1, y: 0.1, w: 0.001, h: 0.1 },
            },
          ],
        }).success,
      ).toBe(false);
    });
  });

  describe("loadScreenPlan", () => {
    it("reads and validates a screen-plan.json file from disk", async () => {
      const dir = await makeTempDir();
      const filePath = join(dir, "screen-plan.json");
      await writeFile(
        filePath,
        JSON.stringify({
          focus: [
            {
              id: "f1",
              srcStart: 1,
              srcEnd: 4,
              rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
            },
          ],
          redactions: [
            {
              id: "r1",
              srcStart: 0,
              srcEnd: 5,
              rect: { x: 0.05, y: 0.05, w: 0.3, h: 0.05 },
              label: "email",
            },
          ],
        }),
        "utf8",
      );

      const loaded = await loadScreenPlan(filePath);
      expect(loaded.focus[0]?.id).toBe("f1");
      expect(loaded.redactions[0]?.id).toBe("r1");
    });

    it("throws clear error messages on missing file, invalid JSON, or schema error", async () => {
      const dir = await makeTempDir();

      await expect(loadScreenPlan(join(dir, "missing.json"))).rejects.toThrow(
        /Failed to read screen plan/,
      );

      const badJsonPath = join(dir, "bad.json");
      await writeFile(badJsonPath, "{ not-json", "utf8");
      await expect(loadScreenPlan(badJsonPath)).rejects.toThrow(
        /Invalid JSON in screen plan/,
      );

      const badSchemaPath = join(dir, "invalid-schema.json");
      await writeFile(
        badSchemaPath,
        JSON.stringify({
          redactions: [
            {
              id: "r-bad",
              srcStart: 5,
              srcEnd: 2,
              rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
            },
          ],
        }),
        "utf8",
      );
      await expect(loadScreenPlan(badSchemaPath)).rejects.toThrow(
        /Invalid screen plan in/,
      );
    });
  });

  describe("mergeScreenPlanWithExisting", () => {
    it("merges agent-authored cues with existing ones, overriding matching ids and sorting", () => {
      const existingFocus: ScreenFocusCue[] = [
        {
          id: "auto-1",
          srcStart: 10,
          srcEnd: 14,
          rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
          kind: "zoom",
          zoomScale: 1.5,
          highlightStyle: "spotlight",
          color: "#FACC15",
          easeSec: 0.35,
          source: "auto",
        },
        {
          id: "shared-focus",
          srcStart: 2,
          srcEnd: 4,
          rect: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 },
          kind: "zoom",
          zoomScale: 1.4,
          highlightStyle: "spotlight",
          color: "#FACC15",
          easeSec: 0.35,
          source: "auto",
        },
      ];

      const existingRedactions: Redaction[] = [
        {
          id: "auto-secret",
          srcStart: 8,
          srcEnd: 12,
          rect: { x: 0.1, y: 0.8, w: 0.3, h: 0.05 },
          style: "blur",
          source: "auto",
        },
      ];

      const plan = ScreenPlanSchema.parse({
        focus: [
          {
            id: "shared-focus",
            srcStart: 2,
            srcEnd: 5,
            rect: { x: 0.25, y: 0.25, w: 0.35, h: 0.35 },
            kind: "zoom+highlight",
            zoomScale: 2.0,
          },
        ],
        redactions: [
          {
            id: "agent-email-blur",
            srcStart: 1,
            srcEnd: 6,
            rect: { x: 0.5, y: 0.02, w: 0.25, h: 0.04 },
            style: "pixelate",
            label: "email header",
          },
        ],
      });

      const merged = mergeScreenPlanWithExisting(
        plan,
        existingFocus,
        existingRedactions,
      );

      expect(merged.focus.map((c) => c.id)).toEqual(["shared-focus", "auto-1"]);
      expect(merged.focus[0]?.zoomScale).toBe(2.0);
      expect(merged.focus[0]?.source).toBe("manual");
      expect(merged.focus[1]?.source).toBe("auto");

      expect(merged.redactions.map((r) => r.id)).toEqual([
        "agent-email-blur",
        "auto-secret",
      ]);
      expect(merged.redactions[0]?.source).toBe("manual");
      expect(merged.redactions[1]?.source).toBe("auto");
    });
  });
});
