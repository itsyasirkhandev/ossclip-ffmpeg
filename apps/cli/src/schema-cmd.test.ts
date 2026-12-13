import { LayoutSchema, SceneComponentIdSchema, SceneSchema } from "@ossclip/core";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod/v4";
import { buildScenesSchemaDoc, runSchemaCommand } from "./schema-cmd";

describe("schema-cmd", () => {
  it("builds scenes schema doc with all 16 scene components and valid layouts", () => {
    const doc = buildScenesSchemaDoc();
    const expectedComponents = SceneComponentIdSchema.options;
    const validLayouts = new Set<string>(LayoutSchema.options);

    expect(doc.topic).toBe("scenes");
    expect(doc.layouts).toEqual(LayoutSchema.options);
    expect(Object.keys(doc.components).sort()).toEqual([...expectedComponents].sort());
    expect(Object.keys(doc.components)).toHaveLength(18);

    for (const id of expectedComponents) {
      const comp = doc.components[id];
      expect(validLayouts.has(comp.defaultLayout)).toBe(true);
      for (const alt of comp.altLayouts) {
        expect(validLayouts.has(alt)).toBe(true);
      }
      expect(comp.whenToUse.length).toBeGreaterThan(0);
      expect(comp.propsSchema).toHaveProperty("type", "object");
      expect(comp.propsSchema).toHaveProperty("properties");
    }

    expect(doc.sceneArraySchema).toHaveProperty("type", "array");
    expect(() => z.array(SceneSchema).parse(doc.example)).not.toThrow();
  });

  it("outputs valid JSON when runSchemaCommand is called with --json", () => {
    let written = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      written += String(chunk);
      return true;
    });
    try {
      runSchemaCommand("scenes", { json: true });
      const parsed: unknown = JSON.parse(written);
      expect(parsed).toMatchObject({ topic: "scenes" });
      expect(parsed).toHaveProperty("components");
      expect(parsed).toHaveProperty("layouts");
    } finally {
      spy.mockRestore();
    }
  });

  it("throws on unsupported schema topics", () => {
    expect(() => runSchemaCommand("unknown")).toThrow(/Supported topics: scenes/);
  });
});
