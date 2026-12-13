import { describe, expect, it } from "vite-plus/test";
import {
  ADDED_OFFERED,
  SCENE_REGISTRY,
  addFormFields,
  addFormProps,
  scalarPropControls,
} from "../src/browser";

describe("addFormFields & addFormProps", () => {
  it("produces valid schema-derived fields for every ADDED_OFFERED component", () => {
    for (const comp of ADDED_OFFERED) {
      const fields = addFormFields(comp);
      expect(fields.length).toBeGreaterThan(0);
      for (const f of fields) {
        if (f.kind === "text") expect(f.max).toBeGreaterThan(0);
        if (f.kind === "list") {
          expect(f.min).toBeGreaterThan(0);
          expect(f.max).toBeGreaterThanOrEqual(f.min);
          expect(f.itemMax).toBeGreaterThan(0);
        }
        if (f.kind === "messages") {
          expect(f.min).toBeGreaterThan(0);
          expect(f.from.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("shapes text-object lists into { text } objects and drops foreign keys", () => {
    const props = addFormProps("StrikethroughReveal", {
      lines: ["Old way", "New way"],
      title: "stale key from TitleCard",
    });
    expect(props).toEqual({ lines: [{ text: "Old way" }, { text: "New way" }] });
    expect(SCENE_REGISTRY.StrikethroughReveal.propsSchema.safeParse(props).success).toBe(true);
  });

  it("leaves scalarPropControls unchanged for non-text props", () => {
    const controls = scalarPropControls("StatCard");
    expect(Array.isArray(controls)).toBe(true);
  });
});
