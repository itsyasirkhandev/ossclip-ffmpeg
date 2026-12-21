import type { CSSProperties } from "react";
import { z } from "zod/v4";
import {
  RedactionRectSchema,
  RedactionStyleSchema,
  type RedactionStyle,
  type ResolvedRedaction,
} from "@clipyk/core/browser";

/**
 * Pure Remotion/preview helpers for credential redaction overlays.
 *
 * Pure and JSX-free (`sfx-track.ts` / `color-grade.ts` posture): the props
 * gate, active-window check, and style mapping are the whole behavior, and
 * `packages/scenes` carries no jsdom — separating them here keeps every rule
 * directly unit-testable without mounting a composition.
 */

const resolvedRedactionSchema = z
  .object({
    id: z.string(),
    outStart: z.number().finite().nonnegative(),
    outEnd: z.number().finite().nonnegative(),
    rect: RedactionRectSchema,
    style: RedactionStyleSchema,
  })
  .refine((r) => r.outEnd > r.outStart);

/**
 * Gate raw `redactions` JSON from `render-props.json` per entry (parse, never
 * coerce — `sfxCuesFor` posture). Absent/non-array values yield `[]`, and any
 * malformed entry is dropped instead of passing NaN coordinates or inverted
 * windows to CSS or FFmpeg.
 */
export function redactionsPropsFor(value: unknown) {
  if (!Array.isArray(value)) return [] as ResolvedRedaction[];
  const out: ResolvedRedaction[] = [];
  for (const entry of value) {
    const parsed = resolvedRedactionSchema.safeParse(entry);
    if (parsed.success) {
      out.push(parsed.data);
    }
  }
  return out;
}

/**
 * Active redactions at output time `tSec` (inclusive `[outStart, outEnd]`,
 * matching FFmpeg's `between(t, outStart, outEnd)`).
 */
export function activeRedactionsAt(redactions: readonly ResolvedRedaction[], tSec: number) {
  if (!Number.isFinite(tSec)) return [] as ResolvedRedaction[];
  return redactions.filter((r) => tSec >= r.outStart && tSec <= r.outEnd);
}

/**
 * Style-specific visual properties for a redaction mask in browser preview.
 * Exported separately so tests can verify the CSS treatment per style without
 * constructing full `ResolvedRedaction` objects.
 */
export function redactionMaskVisualStyle(style: RedactionStyle): CSSProperties {
  switch (style) {
    case "blur":
      return {
        backdropFilter: "blur(22px)",
        WebkitBackdropFilter: "blur(22px)",
        backgroundColor: "rgba(0,0,0,0.08)",
      };
    case "pixelate":
      return {
        backdropFilter: "blur(12px) contrast(1.1)",
        WebkitBackdropFilter: "blur(12px) contrast(1.1)",
        backgroundColor: "rgba(0,0,0,0.12)",
      };
    case "solid":
      return {
        backgroundColor: "#000",
      };
    default: {
      const exhaustive: never = style;
      return exhaustive;
    }
  }
}

/**
 * Full inline CSS for a redaction overlay placed inside `EdlVideo`'s
 * per-span `<AbsoluteFill>` wrapper (normalized `0..1` source-frame rect,
 * `pointerEvents: "none"` so editor video drag hit-testing still passes through).
 */
export function redactionOverlayStyle(redaction: ResolvedRedaction): CSSProperties {
  return {
    position: "absolute",
    left: `${redaction.rect.x * 100}%`,
    top: `${redaction.rect.y * 100}%`,
    width: `${redaction.rect.w * 100}%`,
    height: `${redaction.rect.h * 100}%`,
    pointerEvents: "none",
    ...redactionMaskVisualStyle(redaction.style),
  };
}
