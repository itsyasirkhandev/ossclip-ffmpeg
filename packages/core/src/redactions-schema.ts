import { z } from "zod/v4";
import type { TimeMap } from "./timemap";

export const REDACTION_STYLES = ["blur", "pixelate", "solid"] as const;
export const RedactionStyleSchema = z.enum(REDACTION_STYLES);
export type RedactionStyle = z.infer<typeof RedactionStyleSchema>;

export const MIN_REDACTION_RECT_SIZE = 0.005;

export const RedactionRectSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  w: z.number().finite().min(MIN_REDACTION_RECT_SIZE).max(1),
  h: z.number().finite().min(MIN_REDACTION_RECT_SIZE).max(1),
});
export type RedactionRect = z.infer<typeof RedactionRectSchema>;

export const RedactionSourceSchema = z.enum(["auto", "manual"]);
export type RedactionSource = z.infer<typeof RedactionSourceSchema>;

export const RedactionSchema = z
  .object({
    id: z.string(),
    srcStart: z.number().finite().nonnegative(),
    srcEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    style: RedactionStyleSchema.default("blur"),
    label: z.string().optional(),
    source: RedactionSourceSchema.optional(),
  })
  .refine((r) => r.srcEnd > r.srcStart, {
    message: "srcEnd must be greater than srcStart",
  });
export type Redaction = z.infer<typeof RedactionSchema>;
export type RedactionInput = z.input<typeof RedactionSchema>;

export interface ResolvedRedaction {
  id: string;
  outStart: number;
  outEnd: number;
  rect: RedactionRect;
  style: RedactionStyle;
}

const OVERLAP_EPS = 1e-9;

export function clampRedactionRect(rect: RedactionRect): RedactionRect {
  const w = Math.max(MIN_REDACTION_RECT_SIZE, Math.min(1, rect.w));
  const h = Math.max(MIN_REDACTION_RECT_SIZE, Math.min(1, rect.h));
  const x = Math.max(0, Math.min(1 - w, rect.x));
  const y = Math.max(0, Math.min(1 - h, rect.y));
  return { x, y, w, h };
}

export function mergeRedactions(
  autoRedactions: readonly Redaction[],
  manualRedactions: readonly Redaction[],
  hiddenIds: readonly string[] = [],
): Redaction[] {
  const hidden = hiddenIds.length > 0 ? new Set(hiddenIds) : null;
  const overriddenIds =
    manualRedactions.length > 0 ? new Set(manualRedactions.map((r) => r.id)) : null;
  const visibleAuto = autoRedactions.filter(
    (r) => !hidden?.has(r.id) && !overriddenIds?.has(r.id),
  );
  const visibleManual = hidden
    ? manualRedactions.filter((r) => !hidden.has(r.id))
    : [...manualRedactions];
  return [...visibleAuto, ...visibleManual];
}

export function resolveRedactions(
  redactions: readonly (Redaction | RedactionInput)[],
  timeMap: TimeMap,
  defaultStyle?: RedactionStyle,
): ResolvedRedaction[] {
  const out: ResolvedRedaction[] = [];
  for (const r of redactions) {
    if (!(r.srcEnd > r.srcStart)) continue;
    const style = r.style ?? defaultStyle ?? "blur";
    for (const sp of timeMap.spans) {
      const overlapStart = Math.max(r.srcStart, sp.srcIn);
      const overlapEnd = Math.min(r.srcEnd, sp.srcOut);
      if (overlapEnd - overlapStart <= OVERLAP_EPS) continue;
      out.push({
        id: r.id,
        outStart: sp.outIn + (overlapStart - sp.srcIn),
        outEnd: sp.outIn + (overlapEnd - sp.srcIn),
        rect: r.rect,
        style,
      });
    }
  }
  out.sort((a, b) => a.outStart - b.outStart || a.outEnd - b.outEnd);
  return out;
}
