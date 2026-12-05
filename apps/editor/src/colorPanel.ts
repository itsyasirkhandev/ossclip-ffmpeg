import {
  GRADE_PRESETS,
  gradeToSvgFilterSpec,
  resolveGradeToLook,
  type ColorGrade,
  type SvgGradeFilterSpec,
} from "@ossclip/core/browser";

export interface LutMenuItem {
  id: string;
  title: string;
  file: string;
}

export interface LutMenu {
  items: LutMenuItem[];
  issues: Array<{ file: string; message: string }>;
  configGrade: ColorGrade | null;
}

export const EMPTY_LUT_MENU: LutMenu = { items: [], issues: [], configGrade: null };

export const GRADE_PRESET_IDS: string[] = Object.keys(GRADE_PRESETS);

const TWEAK_KEYS = [
  "intensity",
  "exposure",
  "temperature",
  "saturation",
  "contrast",
] as const;

function extractGradeTweaks(current: ColorGrade | false | undefined): Partial<ColorGrade> {
  if (!current) return {};
  const tweaks: Partial<ColorGrade> = {};
  for (const key of TWEAK_KEYS) {
    if (current[key] !== undefined) tweaks[key] = current[key];
  }
  return tweaks;
}

export function gradeSourceValue(
  docGrade: ColorGrade | false | undefined,
  configGrade: ColorGrade | null,
): string {
  if (docGrade === false) return "off";
  if (docGrade === undefined) return configGrade !== null ? "default" : "off";
  if (docGrade.lut !== undefined) return `lut:${docGrade.lut}`;
  return `preset:${docGrade.preset ?? ""}`;
}

export function gradeForSource(
  value: string,
  current: ColorGrade | false | undefined,
): ColorGrade | false | undefined {
  if (value === "default") return undefined;
  if (value === "off") return false;
  const tweaks = extractGradeTweaks(current);
  if (value.startsWith("lut:")) return { lut: value.slice("lut:".length), ...tweaks };
  return { preset: value.slice("preset:".length), ...tweaks };
}

export function effectiveGrade(
  docGrade: ColorGrade | false | undefined,
  configGrade: ColorGrade | null,
): ColorGrade | null {
  if (docGrade === false) return null;
  if (docGrade !== undefined) return docGrade;
  return configGrade;
}

export function gradeSliderState(grade: ColorGrade): {
  intensity: number;
  exposure: number;
  temperature: number;
  saturation: number;
  contrast: number;
} {
  const defaultIntensity =
    grade.preset !== undefined
      ? (GRADE_PRESETS as Partial<Record<string, { defaultIntensity: number }>>)[grade.preset]
          ?.defaultIntensity ?? 1
      : 1;
  return {
    intensity: grade.intensity ?? defaultIntensity,
    exposure: grade.exposure ?? 0,
    temperature: grade.temperature ?? 0,
    saturation: grade.saturation ?? 1,
    contrast: grade.contrast ?? 1,
  };
}

export function configGradeName(configGrade: ColorGrade): string {
  return configGrade.lut !== undefined ? `LUT ${configGrade.lut}` : (configGrade.preset ?? "grade");
}

export function liveGradeSpec(
  docGrade: ColorGrade | false | undefined,
  bakedSpec: SvgGradeFilterSpec | undefined,
): SvgGradeFilterSpec | undefined {
  if (docGrade === false) return undefined;
  if (docGrade === undefined) return bakedSpec;
  if (docGrade.lut !== undefined) return undefined;
  const resolved = resolveGradeToLook(docGrade);
  return resolved.kind === "preset" ? gradeToSvgFilterSpec(resolved) : undefined;
}
