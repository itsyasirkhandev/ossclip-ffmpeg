import { z } from "zod/v4";

/**
 * Local RVM Tier 1 Pro studio relighting schema and preset catalog.
 *
 * Pure module (zod only, zero Node built-ins) so `@clipyk/core`, `@clipyk/core/browser`,
 * `@clipyk/renderer`, `@clipyk/editor`, and `@clipyk/cli` all validate and normalize
 * the exact same shape.
 */
export const RELIGHT_PRESET_IDS = ["golden-hour", "two-tone", "studio-portrait"] as const;

export const RelightPresetIdSchema = z.enum(RELIGHT_PRESET_IDS);
export type RelightPresetId = z.infer<typeof RelightPresetIdSchema>;

export const RelightConfigSchema = z.strictObject({
  /** Studio lighting preset id. */
  preset: RelightPresetIdSchema,
  /** 0..1 overall blend between raw footage and relit output. Default: preset default. */
  intensity: z.number().min(0).max(1).optional(),
  /** 0..1 background darkening / studio room falloff strength. Default: preset default. */
  backgroundDim: z.number().min(0).max(1).optional(),
  /** 0..1 directional silhouette hair/shoulder rim light strength. Default: preset default. */
  rimStrength: z.number().min(0).max(1).optional(),
});
export type RelightConfig = z.infer<typeof RelightConfigSchema>;

export interface RelightPresetMeta {
  readonly id: RelightPresetId;
  readonly label: string;
  readonly description: string;
  readonly defaultIntensity: number;
  readonly defaultBackgroundDim: number;
  readonly defaultRimStrength: number;
}

export const RELIGHT_PRESETS: Record<RelightPresetId, RelightPresetMeta> = {
  "golden-hour": {
    id: "golden-hour",
    label: "Golden Hour",
    description: "Warm sunlit key from upper-right with diagonal window rays and golden hair rim.",
    defaultIntensity: 1,
    defaultBackgroundDim: 0.7,
    defaultRimStrength: 0.75,
  },
  "two-tone": {
    id: "two-tone",
    label: "Two Tone",
    description: "Moody low-key split lighting: cool cyan-teal left and deep crimson-red right.",
    defaultIntensity: 1,
    defaultBackgroundDim: 0.85,
    defaultRimStrength: 0.8,
  },
  "studio-portrait": {
    id: "studio-portrait",
    label: "Studio Portrait",
    description:
      "Crisp softbox beauty key, dark charcoal room, and royal-indigo practical wall glow.",
    defaultIntensity: 1,
    defaultBackgroundDim: 0.85,
    defaultRimStrength: 0.8,
  },
};

export interface ResolvedRelightConfig {
  readonly preset: RelightPresetId;
  readonly intensity: number;
  readonly backgroundDim: number;
  readonly rimStrength: number;
}

/** Normalize a validated `RelightConfig` by filling omitted sliders with the preset's defaults. */
export function resolveRelightConfig(config: RelightConfig): ResolvedRelightConfig {
  const meta = RELIGHT_PRESETS[config.preset];
  return {
    preset: config.preset,
    intensity: config.intensity ?? meta.defaultIntensity,
    backgroundDim: config.backgroundDim ?? meta.defaultBackgroundDim,
    rimStrength: config.rimStrength ?? meta.defaultRimStrength,
  };
}

/** Parse an unknown relight value cleanly; returns null if absent, false, or invalid. */
export function parseRelightConfig(value: unknown): RelightConfig | null {
  if (value === null || value === undefined || value === false) return null;
  const parsed = RelightConfigSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
