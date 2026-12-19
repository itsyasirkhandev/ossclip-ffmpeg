import type React from "react";
import { staticFile } from "remotion";
import { z } from "zod/v4";
import type { Rect } from "./stage";

/**
 * One library overlay as the renderer sees it — core's `OverlayCue`,
 * re-declared structurally because scenes does not depend on core's resolver
 * at runtime (the `SfxCueProps` posture).
 */
export interface OverlayCueProps {
  /** The placement id — ties a rendered overlay back to the editor's chip. */
  id: string;
  /** `library/<id>.<ext>` under the render's public dir, or a `/media/…` / http(s) URL. */
  file: string;
  /** A label only (ruling R8) — GIF-vs-still is the file's extension. */
  kind: "logo" | "image" | "gif";
  look: "overlay" | "card";
  atSec: number;
  endSec: number;
  /** A hand-placed box (core `OverlayCue.rect`); absent = automatic placement. */
  rect?: Rect;
}

const unitFrac = () => z.number().min(0).max(1);
const minBoxFrac = () => z.number().min(0.02).max(1);

const OverlayCuePropsSchema = z
  .object({
    id: z.string().min(1),
    file: z.string().min(1),
    kind: z.enum(["logo", "image", "gif"]),
    look: z.enum(["overlay", "card"]),
    // zod v4 numbers already refuse NaN and ±Infinity.
    atSec: z.number().nonnegative(),
    endSec: z.number(),
    // Core's OverlayRectSchema bounds, re-declared (scenes does not import
    // core at runtime). A mangled rect costs the cue, not the frame.
    rect: z.object({ x: unitFrac(), y: unitFrac(), w: minBoxFrac(), h: minBoxFrac() }).optional(),
  })
  .refine((c) => c.endSec > c.atSec);

/**
 * The render-props `overlayCues` gate — `sfxCuesFor`'s posture: parsed, never
 * coerced (CLAUDE.md). render-props.json is hand-editable and every
 * pre-feature file has no key at all, so an absent key is no track, and a
 * mangled entry costs that entry only — never an `undefined` src, a
 * NaN-frame Sequence, or a typo'd `look: "crad"` silently drawn as an overlay
 * when the author asked for a card.
 */
export function overlayCuesFor(raw: unknown): OverlayCueProps[] {
  if (!Array.isArray(raw)) return [];
  const out: OverlayCueProps[] = [];
  for (const entry of raw) {
    const parsed = OverlayCuePropsSchema.safeParse(entry);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/**
 * GIF vs still by the file's EXTENSION, never by `kind` (ruling R8): `kind` is
 * a library label the author can set to anything, and handing a PNG to the
 * GIF decoder (or a GIF to `<Img>`, which renders only its first frame in a
 * seeked render) is decided by the bytes the extension names.
 */
export function isGifFile(file: string): boolean {
  return /\.gif$/i.test(file.split(/[?#]/)[0] ?? "");
}

/**
 * A rooted path or a URL passes through untouched, everything else is a name
 * in the render's public dir — ProductionComposition's cover rule, widened to
 * a leading `/` so the editor can hand over its `/media/library/…` workdir
 * copy (spec §Rendering, Preview). Resolver injected so the rule is testable
 * outside a Remotion bundle.
 */
export function overlaySrc(file: string, resolve: (f: string) => string = staticFile): string {
  return /^(\/|(?:https?|blob|data):)/.test(file) ? file : resolve(file);
}

/**
 * The overlay's entrance scale for a spring progress — anim.ts `pop`'s exact
 * curve (0.9 → 1), as a number so it can be applied about the image's own
 * bottom edge rather than as a frame-level transform string.
 */
export function overlayEntranceScale(progress: number): number {
  return 0.9 + 0.1 * progress;
}

/** Spec §Rendering, Animation: "fade out over the last ~0.25s". */
const FADE_OUT_SEC = 0.25;
/** The card's black fades in this fast — a cut-like beat, not a dissolve. */
const CARD_FADE_IN_SEC = 0.15;

/** Opacity multiplier for the exit: 1 until the last 0.25s, then down to 0. */
export function overlayFadeOut(localFrame: number, durationInFrames: number, fps: number): number {
  const fadeFrames = FADE_OUT_SEC * fps;
  return Math.max(0, Math.min(1, (durationInFrames - localFrame) / fadeFrames));
}

/** The card backdrop's entrance: 0 → 1 over 0.15s. */
export function cardBackdropOpacity(localFrame: number, fps: number): number {
  return Math.max(0, Math.min(1, localFrame / (CARD_FADE_IN_SEC * fps)));
}

/**
 * The positioned element for an image rect, entrance scale included.
 *
 * The scale lives ON this element, origin its own bottom-centre, and that
 * placement is the point: scaled on a full-frame layer with `center bottom`,
 * the origin was the FRAME's bottom edge, so a 0.9 scale pulled every point
 * toward it — a box ending a gap above the captions dropped ~31px into them
 * during each entrance (task-4 review, round 1). About its own bottom edge, a
 * scale ≤ 1 can only shrink the image up and inward from where the box ends.
 * `scale` absent = no transform (the card's image, which pops on its layer
 * about the frame's centre — the box's own centre too).
 */
export function overlayImageStyle(
  r: Rect,
  scale?: number,
  origin: "center bottom" | "center" = "center bottom",
): React.CSSProperties {
  return {
    position: "absolute",
    left: `${r.x * 100}%`,
    top: `${r.y * 100}%`,
    width: `${r.w * 100}%`,
    height: `${r.h * 100}%`,
    ...(scale === undefined ? {} : { transform: `scale(${scale})`, transformOrigin: origin }),
  };
}
