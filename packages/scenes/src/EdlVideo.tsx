import React, { useMemo } from "react";
import { AbsoluteFill, OffthreadVideo, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import type { KeptSpan, ResolvedRedaction, ResolvedScreenFocus } from "@clipyk/core/browser";
import { frameWindow, playableSpans } from "./frames";
import { gainAtSec, type GainSegment } from "./edl-audio";
import { withStableKeys } from "@clipyk/core/browser";
import { punchScalesFor, type PunchPlan } from "./punch-plan";
import { activeRedactionsAt, redactionOverlayStyle } from "./redactions";
import {
  activeScreenFocusAt,
  screenFocusBorderStyle,
  screenFocusSpotlightStyles,
  screenFocusZoomAt,
} from "./screen-focus";

export interface EdlVideoProps {
  src: string;
  /** Kept spans from the TimeMap (plain JSON — precomputed in the pipeline). */
  spans: KeptSpan[];
  /** Scale applied on alternating segments to conceal jump cuts. */
  punchInScale?: number;
  /**
   * The face-only punch plan from render-props (punch-plan.ts). When present
   * its scale replaces `punchInScale` and its mask gates which spans render
   * it; absent/null is the LEGACY contract — `punchInScale` everywhere — so
   * every pre-feature render-props renders unchanged. Callers gate the raw
   * JSON through `punchPropsFor` first (parse, never coerce).
   */
  punch?: PunchPlan | null;
  /** Removed gaps shorter than this don't toggle the punch-in (cut is invisible anyway). */
  punchThresholdSec?: number;
  /** Audio micro-fade at each cut boundary, in seconds. */
  audioFadeSec?: number;
  /**
   * What shows where the video doesn't reach. Black by default — with a
   * cover-cropped source it never shows at all. Under `--source-fit contain`
   * the picture is INSET in its slot, so this backing would paint black bars
   * over the stage's own backdrop; the composition passes `transparent` there
   * and lets the backdrop through.
   */
  background?: string;
  /**
   * Per-window user gain (cue `video.volume`), output clock. Empty/absent =
   * unity everywhere — the pre-feature tree, byte for byte.
   */
  gain?: readonly GainSegment[];
  /**
   * Renders the spans with NO audio.
   */
  muted?: boolean;
  /**
   * Resolved credential redaction masks in OUTPUT time and normalized 0..1
   * source-frame coordinates. Optional and absent-means-none so pre-feature
   * render-props mount zero extra DOM.
   */
  redactions?: readonly ResolvedRedaction[];
  /**
   * Resolved screen-recording focus zooms and spotlight/box highlights in
   * OUTPUT time and normalized 0..1 source-frame coordinates.
   */
  screenFocus?: readonly ResolvedScreenFocus[];
}

/**
 * Plays the kept spans of the source back-to-back — the EDL made visible.
 * Jump cuts are concealed by alternating a slight punch-in whenever the
 * removed gap is long enough to produce a visible jump.
 */
/** One window of user audio gain on the OUTPUT clock (cue windows). */

const EMPTY_GAIN: NonNullable<EdlVideoProps["gain"]> = [];

export const EdlVideo: React.FC<EdlVideoProps> = ({
  src,
  spans: rawSpans,
  punchInScale = 1.07,
  punch = null,
  punchThresholdSec = 0.15,
  audioFadeSec = 0.01,
  background = "black",
  gain = EMPTY_GAIN,
  muted = false,
  redactions,
  screenFocus,
}) => {
  const { fps } = useVideoConfig();

  // A span whose source window rounds to zero frames would mount
  // <OffthreadVideo trimBefore={n} trimAfter={n}> — a Remotion validation
  // THROW that blanks the whole Player (the 2026-08-31 ADK crash). Filtered
  // here, not just at the writers, so docs saved by older versions render.
  const spans = useMemo(() => playableSpans(rawSpans, fps), [rawSpans, fps]);

  // Extracted to punch-plan.ts so the mask/parity interaction is testable
  // without mounting a composition; the loop there is the reference
  // implementation the Premiere export mirrors.
  const scales = useMemo(
    () => punchScalesFor(spans, punch, punchInScale, punchThresholdSec),
    [spans, punch, punchInScale, punchThresholdSec],
  );

  const fadeFrames = Math.max(1, Math.round(audioFadeSec * fps));

  return (
    <AbsoluteFill style={{ backgroundColor: background }}>
      {withStableKeys(spans, (sp) => `${sp.srcIn}-${sp.srcOut}-${sp.outIn}`).map(
        ({ key: spanKey, item: sp, index: i }) => {
          // §115: from the end TIME. Beyond stacking two spans for a frame, a
          // duration that is one frame long also skews the fade ramp below,
          // which measures against `durationInFrames`.
          const { from, durationInFrames } = frameWindow(sp.outIn, sp.outOut, fps);
          // premountFor 3s, up from 1s (field report 2026-08-31): each span is
          // its own <video> seeking a large mezzanine, and one second of
          // premount was not always enough — entering the next span played
          // black/silent until a scrub-back forced a reload. Three seconds
          // costs at most one extra warm element and covers a cold seek.
          return (
            <Sequence
              key={spanKey}
              from={from}
              durationInFrames={durationInFrames}
              premountFor={fps * 3}
            >
              <AbsoluteFill style={{ transform: `scale(${scales[i]})`, overflow: "hidden" }}>
                <ScreenFocusStage screenFocus={screenFocus} from={from}>
                  <OffthreadVideo
                    src={src}
                    trimBefore={Math.round(sp.srcIn * fps)}
                    trimAfter={Math.round(sp.srcOut * fps)}
                    // A span whose media is STILL not ready pauses the player
                    // instead of playing on silently over a black frame — the
                    // stall is visible and recovers by itself, where the silent
                    // variant looked broken until the user scrubbed (same field
                    // report).
                    pauseWhenBuffering
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      // Crop bias set by VideoStage per layout (§11) — vertical
                      // for a portrait source, horizontal for a landscape one.
                      objectPosition: "var(--clipyk-obj-x, 50%) var(--clipyk-obj-y, 50%)",
                    }}
                    volume={(f) => {
                      // Checked before the fade so a muted copy reports 0 for the
                      // whole span rather than fading at its edges.
                      if (muted) return 0;
                      const fade = Math.max(
                        0,
                        Math.min(1, (f + 1) / fadeFrames, (durationInFrames - f) / fadeFrames),
                      );
                      // User gain composes ON the fade. Boosts above 1 land in
                      // the render via allowAmplificationDuringRender below, and
                      // in the Player via its WebAudio gain node — which is OFF
                      // by default: without useWebAudioApi the preview path is
                      // literally `element.volume = Math.min(volume, 1)`
                      // (remotion/use-amplification, shouldUseTraditionalVolume),
                      // so a 200% take sounded identical to 100% (field report
                      // 2026-08-31). Enabled only when a boost exists — the
                      // routed-through-AudioContext path is the exception, not
                      // the default audio graph.
                      return fade * gainAtSec(gain, (from + f) / fps);
                    }}
                    allowAmplificationDuringRender
                    useWebAudioApi={gain.some((g) => g.gain > 1)}
                  />
                  {redactions && redactions.length > 0 ? (
                    <RedactionMaskLayer redactions={redactions} from={from} />
                  ) : null}
                </ScreenFocusStage>
              </AbsoluteFill>
            </Sequence>
          );
        },
      )}
    </AbsoluteFill>
  );
};

/**
 * Renders active redaction masks inside the span's `<AbsoluteFill>` wrapper so
 * punch-in, VideoStage zoom/pan, pip-bubble, contain, and frameStyle all
 * transform the mask in lockstep with the underlying video.
 */
const RedactionMaskLayer: React.FC<{
  redactions: readonly ResolvedRedaction[];
  from: number;
}> = ({ redactions, from }) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // Skip during `premountFor` warm-up frames before this span begins.
  if (localFrame < 0) return null;
  const active = activeRedactionsAt(redactions, (from + localFrame) / fps);
  if (active.length === 0) return null;
  return (
    <>
      {active.map((r) => (
        <div
          key={`${r.id}:${r.outStart}:${r.rect.x}:${r.rect.y}`}
          data-redaction-id={r.id}
          style={redactionOverlayStyle(r)}
        />
      ))}
    </>
  );
};

/**
 * Applies `screenFocus` spotlight/box highlights and smooth clamped region zoom
 * in source-frame coordinates AFTER redactions, matching `ffmpeg-screen-focus.ts`.
 * When `screenFocus` is absent or empty, renders `children` directly with zero
 * extra DOM.
 */
const ScreenFocusStage: React.FC<{
  screenFocus?: readonly ResolvedScreenFocus[];
  from: number;
  children: React.ReactNode;
}> = ({ screenFocus, from, children }) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!screenFocus || screenFocus.length === 0) {
    return <>{children}</>;
  }
  if (localFrame < 0) {
    return <AbsoluteFill>{children}</AbsoluteFill>;
  }
  const tSec = (from + localFrame) / fps;
  const active = activeScreenFocusAt(screenFocus, tSec);
  const zoom = screenFocusZoomAt(screenFocus, tSec);
  const zoomStyle: React.CSSProperties =
    zoom.scale > 1.0001
      ? {
          transformOrigin: "0 0",
          transform: `translate(${zoom.translateXPct}%, ${zoom.translateYPct}%) scale(${zoom.scale})`,
        }
      : {};
  return (
    <AbsoluteFill style={zoomStyle}>
      {children}
      {active.map((cue) => {
        const dimBoxes = screenFocusSpotlightStyles(cue);
        const border = screenFocusBorderStyle(cue);
        return (
          <React.Fragment key={`${cue.id}:${cue.outStart}:${cue.outEnd}`}>
            {dimBoxes.map((boxStyle) => (
              <div
                key={`${boxStyle.left}:${boxStyle.top}:${boxStyle.width}:${boxStyle.height}`}
                data-screen-focus-dim={cue.id}
                style={boxStyle}
              />
            ))}
            {border ? <div data-screen-focus-id={cue.id} style={border} /> : null}
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};
