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

export const CustomGraphicSchema = z
  .object({
    id: z.string().min(1),
    filePath: z.string().min(1),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    look: CustomGraphicLookSchema.default("overlay"),
    align: CustomGraphicAlignSchema.default("center"),
    label: z.string().max(120).optional(),
  })
  .refine((g) => g.srcEnd > g.srcStart, {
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

export function resolveCustomGraphics(
  graphics: readonly (CustomGraphic | CustomGraphicInput)[],
  timeMap: TimeMap,
): ResolvedCustomGraphic[] {
  const out: ResolvedCustomGraphic[] = [];
  for (const raw of graphics) {
    if (!(raw.srcEnd > raw.srcStart)) continue;
    const rect = clampRedactionRect(raw.rect);
    const look = raw.look ?? "overlay";
    const align = raw.align ?? "center";
    for (const sp of timeMap.spans) {
      const overlapStart = Math.max(raw.srcStart, sp.srcIn);
      const overlapEnd = Math.min(raw.srcEnd, sp.srcOut);
      if (overlapEnd - overlapStart <= OVERLAP_EPS) continue;
      out.push({
        id: raw.id,
        filePath: raw.filePath,
        outStart: sp.outIn + (overlapStart - sp.srcIn),
        outEnd: sp.outIn + (overlapEnd - sp.srcIn),
        rect,
        look,
        align,
        ...(raw.label ? { label: raw.label } : {}),
      });
    }
  }
  out.sort((a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd);
  return out;
}
