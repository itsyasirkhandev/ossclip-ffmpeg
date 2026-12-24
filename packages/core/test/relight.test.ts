import { describe, expect, test } from "vite-plus/test";
import {
  OverrideDocSchema,
  parseRelightConfig,
  RELIGHT_PRESET_IDS,
  RELIGHT_PRESETS,
  RelightConfigSchema,
  resolveRelightConfig,
} from "../src";

describe("relight schema and presets", () => {
  test("every preset id has valid defaults", () => {
    for (const id of RELIGHT_PRESET_IDS) {
      const resolved = resolveRelightConfig({ preset: id });
      const meta = RELIGHT_PRESETS[id];
      expect(resolved).toEqual({
        preset: id,
        intensity: meta.defaultIntensity,
        backgroundDim: meta.defaultBackgroundDim,
        rimStrength: meta.defaultRimStrength,
      });
    }
  });

  test("rejects unknown preset and out-of-range slider values", () => {
    expect(RelightConfigSchema.safeParse({ preset: "neon-disco" }).success).toBe(false);
    expect(RelightConfigSchema.safeParse({ preset: "golden-hour", intensity: 1.5 }).success).toBe(
      false,
    );
    expect(RelightConfigSchema.safeParse({ preset: "two-tone", backgroundDim: -0.1 }).success).toBe(
      false,
    );
    expect(RelightConfigSchema.safeParse({ preset: "studio-portrait", extra: true }).success).toBe(
      false,
    );
  });

  test("parseRelightConfig returns null for absent, false, or invalid values", () => {
    expect(parseRelightConfig(undefined)).toBeNull();
    expect(parseRelightConfig(null)).toBeNull();
    expect(parseRelightConfig(false)).toBeNull();
    expect(parseRelightConfig({ preset: "invalid" })).toBeNull();
    expect(parseRelightConfig({ preset: "studio-portrait", intensity: 0.75 })).toEqual({
      preset: "studio-portrait",
      intensity: 0.75,
    });
  });

  test("OverrideDocSchema accepts relight omitted, false, or configured", () => {
    const omitted = OverrideDocSchema.parse({});
    expect(omitted.relight).toBeUndefined();

    const disabled = OverrideDocSchema.parse({ relight: false });
    expect(disabled.relight).toBe(false);

    const enabled = OverrideDocSchema.parse({
      relight: { preset: "golden-hour", intensity: 0.9, backgroundDim: 0.65, rimStrength: 0.7 },
    });
    expect(enabled.relight).toEqual({
      preset: "golden-hour",
      intensity: 0.9,
      backgroundDim: 0.65,
      rimStrength: 0.7,
    });
  });
});
