import { LayoutSchema, SceneComponentIdSchema, SceneSchema } from "@clipyk/core";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod/v4";
import {
  buildCaptionChoreographySchemaDoc,
  buildScenesSchemaDoc,
  buildScreenPlanSchemaDoc,
  buildSfxPlanSchemaDoc,
  runSchemaCommand,
} from "./schema-cmd";

describe("schema-cmd", () => {
  it("builds scenes schema doc with all 26 scene components and valid layouts", () => {
    const doc = buildScenesSchemaDoc();
    const expectedComponents = SceneComponentIdSchema.options;
    const validLayouts = new Set<string>(LayoutSchema.options);

    expect(doc.topic).toBe("scenes");
    expect(doc.layouts).toEqual(LayoutSchema.options);
    expect(Object.keys(doc.components).toSorted()).toEqual([...expectedComponents].toSorted());
    expect(Object.keys(doc.components)).toHaveLength(26);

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

  it("builds caption-choreography schema doc and outputs valid JSON", () => {
    const doc = buildCaptionChoreographySchemaDoc();
    expect(doc.topic).toBe("caption-choreography");
    expect(doc.roles).toEqual(["hook", "body", "impact"]);
    expect(doc.example.phrases.length).toBeGreaterThan(0);

    let written = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      written += String(chunk);
      return true;
    });
    try {
      runSchemaCommand("caption-choreography", { json: true });
      const parsed: unknown = JSON.parse(written);
      expect(parsed).toMatchObject({ topic: "caption-choreography" });
    } finally {
      spy.mockRestore();
    }
  });

  it("builds sfx-plan schema doc and outputs valid JSON", () => {
    const doc = buildSfxPlanSchemaDoc();
    expect(doc.topic).toBe("sfx-plan");
    expect(doc.levels).toEqual(["subtle", "normal", "meme"]);
    expect(doc.example.placements.length).toBeGreaterThan(0);

    let written = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      written += String(chunk);
      return true;
    });
    try {
      runSchemaCommand("sfx-plan", { json: true });
      const parsed: unknown = JSON.parse(written);
      expect(parsed).toMatchObject({ topic: "sfx-plan" });
    } finally {
      spy.mockRestore();
    }
  });

  it("builds screen-plan schema doc and outputs valid JSON", () => {
    const doc = buildScreenPlanSchemaDoc();
    expect(doc.topic).toBe("screen-plan");
    expect(doc.example.focus.length).toBeGreaterThan(0);

    let written = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      written += String(chunk);
      return true;
    });
    try {
      runSchemaCommand("screen-plan", { json: true });
      const parsed: unknown = JSON.parse(written);
      expect(parsed).toMatchObject({ topic: "screen-plan" });
    } finally {
      spy.mockRestore();
    }
  });

  it("throws on unsupported schema topics", () => {
    expect(() => runSchemaCommand("unknown")).toThrow(
      /Supported topics: scenes, caption-choreography, caption-themes, theme, sfx-plan, screen-plan/,
    );
  });
});
