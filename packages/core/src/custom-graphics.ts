import { z } from "zod/v4";
import { clampRedactionRect, RedactionRectSchema, type RedactionRect } from "./redactions-schema";
import type { TimeMap } from "./timemap";

/**
 * Custom agent-authored graphics and animations (SVG diagrams, PNG visuals,
 * animated GIFs, or transparent WebM/MOV/MP4 motion clips) anchored in SOURCE
 * seconds and projected onto OUTPUT seconds through the shared TimeMap.
 */

export const CUSTOM_GRAPHIC_LOOKS = ["overlay", "card"] as const;
export const CustomGraphicLookSchema = z.enum(CUSTOM_GRAPHIC_LOOKS);
export type CustomGraphicLook = z.infer<typeof CustomGraphicLookSchema>;

export const CUSTOM_GRAPHIC_ALIGNS = ["center", "bottom"] as const;
export const CustomGraphicAlignSchema = z.enum(CUSTOM_GRAPHIC_ALIGNS);
export type CustomGraphicAlign = z.infer<typeof CustomGraphicAlignSchema>;

export const CustomGraphicBaseSchema = z.object({
  id: z.string().min(1),
  filePath: z.string().min(1),
  srcStart: z.number().finite().nonnegative(),
  srcEnd: z.number().finite().nonnegative(),
  rect: RedactionRectSchema,
  look: CustomGraphicLookSchema.default("overlay"),
  align: CustomGraphicAlignSchema.default("center"),
  label: z.string().max(120).optional(),
});

export const CustomGraphicSchema = CustomGraphicBaseSchema.refine((g) => g.srcEnd > g.srcStart, {
  message: "customGraphic srcEnd must be greater than srcStart",
});

export type CustomGraphic = z.infer<typeof CustomGraphicSchema>;
export type CustomGraphicInput = z.input<typeof CustomGraphicSchema>;

export interface ResolvedCustomGraphic {
  id: string;
  filePath: string;
  outStart: number;
  outEnd: number;
  rect: RedactionRect;
  look: CustomGraphicLook;
  align: CustomGraphicAlign;
  label?: string;
}

const OVERLAP_EPS = 1e-9;

function projectGraphicOntoSpans(
  raw: CustomGraphic | CustomGraphicInput,
  timeMap: TimeMap,
): ResolvedCustomGraphic[] {
  if (!(raw.srcEnd > raw.srcStart)) return [];
  const base = {
    id: raw.id,
    filePath: raw.filePath,
    rect: clampRedactionRect(raw.rect),
    look: raw.look ?? "overlay",
    align: raw.align ?? "center",
    ...(raw.label ? { label: raw.label } : {}),
  };
  return timeMap.spans.flatMap((sp) => {
    const start = Math.max(raw.srcStart, sp.srcIn);
    const end = Math.min(raw.srcEnd, sp.srcOut);
    if (end - start <= OVERLAP_EPS) return [];
    return [{ ...base, outStart: sp.outIn + (start - sp.srcIn), outEnd: sp.outIn + (end - sp.srcIn) }];
  });
}

export function resolveCustomGraphics(
  graphics: readonly (CustomGraphic | CustomGraphicInput)[],
  timeMap: TimeMap,
): ResolvedCustomGraphic[] {
  return graphics
    .flatMap((raw) => projectGraphicOntoSpans(raw, timeMap))
    .sort((a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd);
}
