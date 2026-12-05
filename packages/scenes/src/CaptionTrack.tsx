import type { FrameSize } from "./geometry";
import React from "react";
import {
  AbsoluteFill,
  Sequence,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  captionAnchorOf,
  captionsNeedNastaliq,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import { safeAreaFor, activeCueAt } from "./stage";
import {
  captionFontFamilyFor,
  captionLineHeightFor,
  captionStrokePx,
  captionTypography,
  resolveCaptionFontSize,
} from "./caption-track-utils";
import { withStableKeys } from "@ossclip/core/browser";
import { frameWindow } from "./frames";
import { captionAnchorAvoiding, regionsDuring, type OccupiedRegion } from "./source-fit";
import { CAPTION_POP_SEC, easeOutQuad } from "./motion";

export interface CaptionTrackProps {
  lines: CaptionLine[];
  /** Scene cues, for layout-aware anchoring/visibility. Empty = always visible. */
  cues?: SceneCue[];
  /** Vertical center of the caption block, as a fraction of frame height. */
  verticalAnchor?: number;
  /** Explicit size wins outright; unset = frame-derived (`captionFontSizeFor`). */
  fontSizePx?: number;
  activeColor?: string;
  /**
   * Design tokens for the caption type (F6, 2026-08-16): `fontDisplay` and
   * `fg` replace the historical literals so a config theme reaches the
   * captions. Optional and absent-means-the-old-literals (`captionTypography`)
   * so pre-theme callers and render-props render unchanged.
   */
  theme?: Theme;
  /**
   * The comment-CTA word: at the moment it is ASKED FOR, the caption word
   * renders quoted and capitalized — reinforcing the ask for muted viewers
   * (FINDINGS §16).
   */
  ctaKeyword?: string;
  /**
   * When the ask is on screen, in output seconds — the CTA cue's own window.
   * Required for the treatment to apply at all: quoting marks *the word you
   * type in the comments*, so styling every ordinary use of it (nine times in
   * one take) inverts the meaning and devalues the real ask (FINDINGS §22).
   */
  ctaWindow?: { startSec: number; endSec: number };
  /**
   * Bands where the SOURCE already has burned-in text. Captions relocate to
   * clear them but are NEVER hidden — they are the accessibility layer, so a
   * crowded caption still beats a missing one (FINDINGS §26).
   */
  sourceTextRegions?: OccupiedRegion[];
  /** Output-time windows in which no caption line renders (e.g. full-screen overlay cards). */
  hideDuring?: { start: number; end: number }[];
}

export const DEFAULT_CAPTION_ANCHOR = 0.76;

/**
 * A caption word may sit slightly outside the cue that carries the ask — the
 * cue starts at its anchor's first word, and speech runs on either side. The
 * window is narrow enough that a near miss is glaring and the next occurrence
 * of the word is seconds away, so a small pad is free insurance.
 */
const CTA_WINDOW_PAD_SEC = 0.4;

/** `agents.` → `"AGENTS".` — quote-and-caps the word, punctuation kept outside. */
function ctaDisplay(text: string, keyword: string | undefined): string {
  if (!keyword) return text;
  const core = text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
  if (core.toLowerCase() !== keyword.toLowerCase()) return text;
  return text.replace(core, `"${core.toUpperCase()}"`);
}

/** Is this caption word inside the CTA moment? No window ⇒ no treatment. */
function inCtaWindow(
  startSec: number,
  window: { startSec: number; endSec: number } | undefined,
): boolean {
  if (!window) return false;
  return (
    startSec >= window.startSec - CTA_WINDOW_PAD_SEC &&
    startSec <= window.endSec + CTA_WINDOW_PAD_SEC
  );
}

export function captionAnchorForLine(
  cues: readonly SceneCue[],
  sourceTextRegions: readonly OccupiedRegion[],
  line: { start: number; end: number },
  frame: FrameSize,
  verticalAnchor: number,
): { anchor: number; scale: number } {
  const active = cues.length > 0 ? activeCueAt(cues, line.start) : null;
  const anchor =
    active?.captionY !== undefined
      ? active.captionY
      : cues.length > 0 || sourceTextRegions.length > 0
        ? captionAnchorAvoiding(
            active?.layout ?? "full-bleed",
            regionsDuring(sourceTextRegions, line.start, line.end),
            active?.graphicRect,
            frame,
          )
        : verticalAnchor;
  return { anchor, scale: active?.captionScale ?? 1 };
}

export function hiddenAtFrame(
  absFrame: number,
  windows: readonly { start: number; end: number }[],
  fps: number,
): boolean {
  return windows.some((w) => {
    const { from, durationInFrames } = frameWindow(w.start, w.end, fps);
    return absFrame >= from && absFrame < from + durationInFrames;
  });
}

const CAPTION_CHAR_EM = 0.66;
const CAPTION_WORD_GAP_EM = 0.28;

export function estimateCaptionRows(
  words: readonly string[],
  fontSizePx: number,
  availableWidthPx: number,
): number {
  let rows = 1;
  let used = 0;
  for (const word of words) {
    const w = word.length * CAPTION_CHAR_EM * fontSizePx;
    const next = used === 0 ? w : used + CAPTION_WORD_GAP_EM * fontSizePx + w;
    if (used > 0 && next > availableWidthPx) {
      rows += 1;
      used = w;
    } else {
      used = next;
    }
  }
  return rows;
}

export interface CaptionGeometryOpts {
  cues?: readonly SceneCue[];
  sourceTextRegions?: readonly OccupiedRegion[];
  frame: FrameSize;
  verticalAnchor?: number;
  fontSizePx?: number;
}

function captionBlockExtent(line: CaptionLine, opts: CaptionGeometryOpts): { top: number; bottom: number } {
  const { frame } = opts;
  const { anchor, scale } = captionAnchorForLine(
    opts.cues ?? [],
    opts.sourceTextRegions ?? [],
    line,
    frame,
    opts.verticalAnchor ?? DEFAULT_CAPTION_ANCHOR,
  );
  const fontPx = resolveCaptionFontSize(opts.fontSizePx, frame) * scale;
  const texts = line.words.map((w) => w.text);
  const direction = lineDirection(texts.join(" "));
  const safe = safeAreaFor(frame);
  const rows = estimateCaptionRows(texts, fontPx, frame.width * (1 - safe.left - safe.right));
  const half = (rows * ((fontPx * captionLineHeightFor(direction)) / frame.height)) / 2;
  return { top: anchor - half, bottom: anchor + half };
}

export function captionBlockTop(line: CaptionLine, opts: CaptionGeometryOpts): number {
  return captionBlockExtent(line, opts).top;
}

export function captionBlockBottom(line: CaptionLine, opts: CaptionGeometryOpts): number {
  return captionBlockExtent(line, opts).bottom;
}

export function captionTopAtFor(
  lines: readonly CaptionLine[],
  opts: CaptionGeometryOpts,
): (tSec: number) => number | null {
  return (tSec) => {
    let top: number | null = null;
    for (const line of lines) {
      if (tSec < line.start || tSec >= line.end) continue;
      const t = captionBlockTop(line, opts);
      top = top === null ? t : Math.min(top, t);
    }
    return top;
  };
}

export function captionBottomAtFor(
  lines: readonly CaptionLine[],
  opts: CaptionGeometryOpts,
): (tSec: number) => number | null {
  return (tSec) => {
    let bottom: number | null = null;
    for (const line of lines) {
      if (tSec < line.start || tSec >= line.end) continue;
      const b = captionBlockBottom(line, opts);
      bottom = bottom === null ? b : Math.max(bottom, b);
    }
    return bottom;
  };
}



/**
 * Registers the bundled Nastaliq face for this render. FontFace + delayRender
 * rather than a <style> @font-face: the render seeks and screenshots, so a
 * lazily-fetched stylesheet font can miss the first captioned frames — the
 * same no-wall-clock reasoning as the word-pop animation above. Mounted only
 * when a line actually lays out RTL (`captionsNeedNastaliq`, the predicate
 * produce's font copy shares), so pure-Latin runs fetch nothing. A load
 * FAILURE continues the render on the fallback stack instead of cancelling:
 * captions are the accessibility layer, and a wrong font still beats a dead
 * render.
 */
const NastaliqFontLoader: React.FC = () => {
  const [handle] = React.useState(() => delayRender(`load ${NASTALIQ_FONT_NAME}`));
  React.useEffect(() => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        continueRender(handle);
      }
    };
    const face = new FontFace(
      NASTALIQ_FONT_NAME,
      `url("${staticFile(NASTALIQ_FONT_REL)}") format("truetype")`,
      // The captions render at fontWeight 900; declaring the (nominally 700)
      // Bold face AS 900 makes it the exact match there, so the browser never
      // synthetic-bolds Nastaliq's already-dense strokes on top.
      { weight: "900" },
    );
    face.load().then((loaded) => {
      document.fonts.add(loaded);
      finish();
    }, finish);
    return finish;
  }, [handle]);
  return null;
};

const LineView: React.FC<{
  line: CaptionLine;
  /** This line's first word's index in the WHOLE caption stream — the id the
   * editor's retype override keys on (`OverrideDoc.captions`). */
  wordOffset: number;
  verticalAnchor: number;
  fontSizePx: number;
  activeColor: string;
  /** Resolved by `captionTypography` in the parent — one resolution per track. */
  fontFamily: string;
  textColor: string;
  ctaKeyword?: string;
  ctaWindow?: { startSec: number; endSec: number };
  fromFrame: number;
  hideDuring?: { start: number; end: number }[];
}> = ({
  line,
  wordOffset,
  verticalAnchor,
  fontSizePx,
  activeColor,
  fontFamily,
  textColor,
  ctaKeyword,
  ctaWindow,
  fromFrame,
  hideDuring,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  if (hideDuring && hiddenAtFrame(fromFrame + frame, hideDuring, fps)) return null;
  const safeArea = safeAreaFor({ width, height });
  // The parent <Sequence> starts at line.start, so local frame 0 === line.start.
  const t = line.start + frame / fps;
  // Per-line, from the text itself (first-strong, see lineDirection): Urdu
  // captions were laying out LTR (Urdu field test 2026-08-05). On the flex
  // row `direction: rtl` reverses the VISUAL order of the word spans and the
  // wrap direction; the highlight below is keyed to each word's own
  // start/end times, not to position, so it still walks in spoken order.
  // Mixed runs INSIDE a word (Latin, digits) are the browser's bidi to
  // resolve against this direction — never hand-reordered here.
  const direction = lineDirection(line.words.map((w) => w.text).join(" "));
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          top: `${verticalAnchor * 100}%`,
          left: 0,
          right: 0,
          transform: "translateY(-50%)",
          direction,
          display: "flex",
          justifyContent: "center",
          gap: "0.28em",
          flexWrap: "wrap",
          // Keep caption text clear of the platform's right-hand action rail.
          paddingLeft: `${safeArea.left * 100}%`,
          paddingRight: `${safeArea.right * 100}%`,
          // Direction-keyed (bundled Nastaliq, 2026-08-17): RTL lines lead
          // with the bundled face and get its deeper line box; LTR lines are
          // byte-identical to before — see the two helpers for the metrics.
          fontFamily: captionFontFamilyFor(direction, fontFamily),
          fontWeight: 900,
          fontSize: fontSizePx,
          lineHeight: captionLineHeightFor(direction),
          textAlign: "center",
          color: textColor,
          WebkitTextStroke: `${captionStrokePx(fontSizePx)}px rgba(0,0,0,0.85)`,
          paintOrder: "stroke fill",
          // Shadow blur rides the font for the same reason as the stroke
          // (portrait byte-identical: 64 → 24).
          textShadow: `0 4px ${(fontSizePx * 24) / 64}px rgba(0,0,0,0.55)`,
        }}
      >
        {withStableKeys(line.words, (w) => `${w.start}-${w.end}-${w.text}`).map(({ key: wordKey, item: w, index: i }) => {
          const held = Math.max(w.end, w.start + 0.12);
          const inWindow = t >= w.start && t <= held;
          // Ramp from the word's OWN start, then hold — frame-driven, because
          // the CSS transition this replaces only ever animated in the
          // editor's real-time <Player>; the render seeks and screenshots,
          // so no wall-clock time passes and the scale snapped (spec
          // 2026-08-04). Same ease as the layer's entrance and exit.
          const p = inWindow ? Math.min(1, (t - w.start) / CAPTION_POP_SEC) : 0;
          const pop = easeOutQuad(p);
          return (
            <span
              key={wordKey}
              // The editor double-click retypes a word in place; the RAW text
              // rides along because the rendered text may be CTA-decorated,
              // and the retype's stale-guard must compare against the truth.
              data-caption-word={wordOffset + i}
              data-caption-text={w.text}
              // The word's SOURCE start, which is what the edit is keyed on
              // (§137). These attributes are the whole contract between this
              // file and the editor's Overlay — it hit-tests the Player's DOM
              // and holds no caption lines of its own — so the anchor has to
              // travel the same channel as the text. OMITTED when the word has
              // no usable anchor (`captionAnchorOf` is core's single definition
              // of that, so this cannot drift from the apply side): a pre-§137
              // render-props.json has no `srcStart` at all, and the editor
              // treats the missing attribute as "this word cannot be retyped".
              // Never `NaN` — a shared garbage anchor is the failure §137
              // exists to remove.
              data-caption-src={captionAnchorOf(w) === null ? undefined : w.srcStart}
              style={{
                display: "inline-block",
                // Words are individually hit-testable for the editor (the
                // parent layer stays pointer-events: none); harmless in the
                // render, where nothing dispatches events.
                pointerEvents: "auto",
                transform: pop > 0 ? `scale(${1 + 0.08 * pop})` : "scale(1)",
                // Colour stays keyed to the window, not the ramp: colour has
                // no in-between worth animating, and lerping it would fight
                // the stroke.
                color: inWindow ? activeColor : textColor,
              }}
            >
              {/* Per WORD, not per line: a line straddling the cue boundary
                  styles only the word actually inside the ask. */}
              {ctaDisplay(w.text, inCtaWindow(w.start, ctaWindow) ? ctaKeyword : undefined)}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

/**
 * Word-timed kinetic captions. All timings are OUTPUT time. When scene cues
 * are provided, each line is anchored per the active layout's caption slot
 * and hidden entirely while a graphic owns the frame (PHASE1 §1).
 */
export const CaptionTrack: React.FC<CaptionTrackProps> = ({
  lines,
  cues = [],
  verticalAnchor = DEFAULT_CAPTION_ANCHOR,
  fontSizePx,
  activeColor = "#FFE14D",
  theme,
  ctaKeyword,
  ctaWindow,
  sourceTextRegions = [],
  hideDuring,
}) => {
  const { fps, width, height } = useVideoConfig();
  const frame = { width, height };
  // Frame-derived default (2026-08-16): an explicit prop still wins outright.
  const resolvedFont = resolveCaptionFontSize(fontSizePx, frame);
  // One resolution for the whole track — every line shares the theme's type.
  const { fontFamily, color: textColor } = captionTypography(theme);
  // Each line's first-word index in the whole stream, so a word's id is
  // stable regardless of which line the layout put it on.
  const offsets: number[] = [];
  let running = 0;
  for (const line of lines) {
    offsets.push(running);
    running += line.words.length;
  }
  return (
    <AbsoluteFill>
      {/* Mounted once for the whole track, and only when some line is RTL —
          the same predicate produce keys the font copy on, so the fetch and
          the file can't disagree. */}
      {captionsNeedNastaliq(lines) ? <NastaliqFontLoader /> : null}
      {withStableKeys(lines, (line) => `${line.start}-${line.end}-${line.words[0]?.text ?? ""}`).map(({ key: lineKey, item: line, index: i }) => {
        const { anchor, scale } = captionAnchorForLine(cues, sourceTextRegions, line, frame, verticalAnchor);
        const { from, durationInFrames } = frameWindow(line.start, line.end, fps);
        return (
          <Sequence key={lineKey} from={from} durationInFrames={durationInFrames}>
            <LineView
              line={line}
              wordOffset={offsets[i]!}
              verticalAnchor={anchor}
              fontSizePx={resolvedFont * scale}
              activeColor={activeColor}
              fontFamily={fontFamily}
              textColor={textColor}
              ctaKeyword={ctaKeyword}
              ctaWindow={ctaWindow}
              fromFrame={from}
              hideDuring={hideDuring && hideDuring.length > 0 ? hideDuring : undefined}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
