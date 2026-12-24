import React from "react";
import { AbsoluteFill, staticFile } from "remotion";
import { graphicsOff, visibleSceneCues } from "./graphics-visibility";
import {
  CaptionTrack,
  CoverInVideo,
  EdlVideo,
  OverlayTrack,
  SceneLayer,
  SfxTrack,
  VideoStage,
  Watermark,
  captionThemeFor,
  colorGradePropsFor,
  coverInVideoPropsFor,
  overlayCuesFor,
  overlayGeometryFor,
  punchPropsFor,
  redactionsPropsFor,
  screenFocusPropsFor,
  sfxCuesFor,
  showCaptions,
  showWatermark,
  type CaptionTrackProps,
  type ColorGradeProps,
  type CoverInVideoProps,
  type OverlayCueProps,
  type PunchPlan,
  type SfxCueProps,
} from "@clipyk/scenes";
import {
  type CaptionChoreography,
  type CaptionLine,
  type CaptionThemeId,
  type ContentRectSegment,
  type FaceCrop,
  type FramingSegment,
  type FrameStyle,
  type KeptSpan,
  type RenderSettings,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type SceneCue,
  type Theme,
  type ZoomRegion,
  type ZoomSegment,
} from "@clipyk/core/browser";
import type { RelightConfig } from "@clipyk/core/browser";

/**
 * Plain-JSON props, fully precomputed by the pipeline. The composition stays
 * dumb: no cutting logic, no source-time anywhere — output time only.
 * Stage order (PHASE1 §1): backdrop+video slot → scene graphics → captions.
 * The EDL video (and its audio) is mounted continuously across every scene.
 */
/**
 * Re-exported for the editor, whose import surface is this module plus
 * `@clipyk/core/browser`: the safe-area guide it draws while dragging must
 * come from the SAME constant the stage lays out against, or the guide
 * drifts from the geometry it claims to show.
 */
export {
  SAFE_AREA,
  clampGraphicRect,
  graphicSlotFor,
  layoutSlots,
  safeAreaFor,
} from "@clipyk/scenes";

export interface ProductionCompProps {
  /** File name inside the render's public dir (or an absolute http(s) URL). */
  videoFileName: string;
  spans: KeptSpan[];
  captionLines: CaptionLine[];
  sceneCues: SceneCue[];
  theme: Theme;
  settings: RenderSettings;
  outputDurationSec: number;
  /** Measured face box (FINDINGS §13); null = fall back to assumed framing. */
  face?: FaceCrop | null;
  /** Micro zoom punches from phrase boundaries (FINDINGS §15). */
  zoomPlan?: ZoomSegment[];
  zoomRegions?: ZoomRegion[];
  /** Comment-CTA word — quoted+capitalized in captions at the ask (FINDINGS §16). */
  ctaKeyword?: string;
  /** When the ask is on screen; without it the keyword is never styled (§22). */
  ctaWindow?: { startSec: number; endSec: number };
  /**
   * Bands where the SOURCE already has text burned in (FINDINGS §26), in
   * OUTPUT time. Consumed twice: captions route around them, and the video
   * crop refuses to slice one in half (FINDINGS §36).
   */
  sourceTextRegions?: Array<{ y: number; h: number; startSec: number; endSec: number }>;
  /**
   * The source's framing over SOURCE time (PLAN Task C). Set only when the
   * framing CHANGES mid-take; a uniformly letterboxed source is already
   * cropped into the mezzanine and must not be cropped again here.
   */
  /** Optional video crop filter (e.g. crop=w:h:x:y) applied directly by ffmpeg-renderer. */
  cropVf?: string;
  contentTimeline?: ContentRectSegment[];
  /**
   * The render-time framing plan over SOURCE time (2026-08-16 incident) —
   * the props-based successor to the destructive normalization bake, which
   * crop+scale+re-encoded the mezzanine irreversibly. Windows are SOURCE
   * pixels, all sharing one aspect; preferred over `contentTimeline` when
   * both are present. Optional and absent-means-none, so every pre-existing
   * render-props.json parses and renders unchanged.
   */
  framingTimeline?: FramingSegment[];
  /** The source's own pixel dimensions, which the timeline is measured in. */
  sourceSize?: { width: number; height: number };
  /** How letterboxed stretches render: cover (default) or fit (option (b)). */
  contentCropMode?: "cover" | "fit";
  /**
   * How the SOURCE meets the slot (`--source-fit`): `cover` crops it to fill,
   * `contain` shows the whole frame inset against the backdrop. The landscape
   * escape hatch — a 16:9 take cover-cropped into 9:16 keeps 32% of its width.
   * Requires `sourceSize`; without it there is nothing to fit.
   */
  sourceFit?: "cover" | "contain";
  /**
   * OPT-IN "made with clipyk" credit (`--watermark` / config `watermark`).
   * Optional and absent-means-off so every pre-watermark render-props.json
   * parses and renders unchanged; strict `=== true` at the render gate
   * (`showWatermark`) so a hand-edited non-boolean can't coerce a credit on.
   */
  watermark?: boolean;
  /**
   * Global captions OFF switch (`--no-captions` / the editor's doc-global
   * `captionsHidden` override). Optional and absent-means-VISIBLE — captions
   * are the default, so every pre-feature render-props.json parses and
   * renders unchanged; strict `=== true` at the render gate (`showCaptions`)
   * so a hand-edited non-boolean falls back to visible, never to a silently
   * missing track.
   */
  captionsHidden?: boolean;
  /** Global graphics OFF switch: leaves out every graphic cue and image overlay. */
  graphicsHidden?: boolean;
  /**
   * `--no-zoom` (2026-08-13): kills the SECOND motion driver — EdlVideo's
   * cut punch-in — which an emptied `zoomPlan` can't reach. Optional and
   * absent-means-off (motion is the default), so every pre-flag
   * render-props.json parses and renders unchanged; strict `=== true` at
   * the spread below, same posture as `watermark`.
   */
  staticCamera?: boolean;
  /**
   * The face-only jump-cut punch plan (2026-08-16 incident, Task 6): one
   * scale plus a per-span mask of the spans allowed to render it. Optional
   * and ABSENT-MEANS-LEGACY — the 1.07 punch on every alternating span —
   * so every pre-feature render-props.json renders unchanged; the shape is
   * gated through `punchPropsFor` below (parse, never coerce), so a
   * hand-mangled plan also falls back to legacy rather than NaN scales.
   */
  punch?: PunchPlan;
  /**
   * OPT-IN cover overlay on the opening frames (`--cover-in-video` / config
   * `coverInVideo`), for the platforms that ignore an uploaded cover and use
   * frame 1. `fileName` is an image in the render's public dir (or an http(s)
   * URL, or the editor's `/media/…`); `durationSec` is OUTPUT seconds from
   * frame 0, derived by produce from the first word's start.
   *
   * Optional and absent-means-off so every pre-feature render-props.json
   * parses and renders BYTE-IDENTICALLY — this is an overlay, so a present
   * value changes pixels only, never the clock (core's cover-in-video.ts has
   * the §93 argument). Gated through `coverInVideoPropsFor` below (parse,
   * never coerce), so a hand-mangled entry falls back to no overlay rather
   * than a NaN-frame Sequence over the hook.
   */
  coverInVideo?: CoverInVideoProps;
  /**
   * `--sfx`: sound effects at output-time instants, already resolved from word
   * anchors and gain-multiplied by produce (`resolveSfxCues`). Files live under
   * the render's public dir as `sfx/<id>.<ext>`.
   *
   * Optional and absent-means-SILENCE, so every pre-feature render-props.json
   * parses and renders byte-identically — an absent key is not an empty track,
   * it is no track at all (the mount below is gated on a non-empty list, so a
   * silent run bundles no `<Audio>` and its audio graph is unchanged). Gated
   * through `sfxCuesFor` (parse, never coerce), so a hand-mangled entry falls
   * back to silence rather than an `undefined` src or a NaN-frame Sequence.
   */
  sfxCues?: SfxCueProps[];
  /**
   * `--grade`: the color grade as an SVG filter spec, fully precomputed by
   * produce (core's `gradeToSvgFilterSpec` — per-channel transfer tables plus
   * one 5x4 feColorMatrix). The composition stays dumb: it serializes the
   * numbers into a `<filter>`, no grade math in here or in scenes.
   *
   * Optional and absent-means-UNGRADED, so every pre-feature
   * render-props.json parses and renders byte-identically — an absent key
   * mounts zero new DOM, not an identity filter. Gated through
   * `colorGradePropsFor` below (parse, never coerce), so a hand-mangled spec
   * falls back to no grade rather than an feColorMatrix that blanks the
   * picture.
   */
  colorGrade?: ColorGradeProps;
  /** Optional baked .cube LUT filename inside the render's public dir. */
  colorGradeLutFile?: string;
  /** Optional local RVM Tier 1 Pro studio relighting config applied to source video before render. */
  relight?: RelightConfig | null;
  /**
   * Frame styling (`overrides.json` -> `frameStyle`): a background plus the
   * padding/radius/shadow/border chrome around the picture.
   *
   * Optional and ABSENT-MEANS-OFF so every pre-feature render-props.json
   * parses and renders byte-identically — an absent key builds no assets and
   * the ffmpeg graph is literally the string it always was. Both renderers
   * read this one key: the ffmpeg path composites the PNGs `frame-assets.ts`
   * generates, and `VideoStage` draws the same geometry in CSS, so the two
   * agree because they share `frameGeometry` rather than each having an
   * opinion about where the padded box is.
   */
  frameStyle?: FrameStyle;
  /**
   * Resolved credential redaction regions in OUTPUT time and normalized 0..1
   * source-frame coordinates. Optional and absent-means-none so every
   * pre-feature render-props.json parses and renders byte-identically — gated
   * through `redactionsPropsFor` below (parse, never coerce).
   */
  redactions?: ResolvedRedaction[];
  /** Screen-recording focus zoom and spotlight/box highlight cues in output time. */
  screenFocus?: ResolvedScreenFocus[];
  /** Library logos, images and GIFs on cue, resolved to output seconds. */
  overlayCues?: OverlayCueProps[];
  /** Visual caption theme preset (--caption-theme). Absent or "default" = historical styling. */
  captionTheme?: CaptionThemeId;
  /** Pre-override CLI/config caption theme, for editor reset fallback. */
  baseCaptionTheme?: CaptionThemeId;
  /** Source-anchored AI caption choreography (--choreograph-captions), for editor live rebuilds. */
  captionChoreography?: CaptionChoreography;
}

function buildCaptionTrackProps(
  props: ProductionCompProps,
  cardWindows: Array<{ start: number; end: number }>,
  resolvedCaptionTheme: CaptionThemeId,
  watermarkOn: boolean,
): CaptionTrackProps {
  return {
    lines: props.captionLines,
    cues: props.sceneCues,
    activeColor: props.theme.accent,
    theme: props.theme,
    ctaKeyword: props.ctaKeyword,
    ctaWindow: props.ctaWindow,
    sourceTextRegions: props.sourceTextRegions,
    ...(cardWindows.length > 0 ? { hideDuring: cardWindows } : {}),
    ...(resolvedCaptionTheme !== "default" ? { captionTheme: resolvedCaptionTheme } : {}),
    ...(props.face !== undefined ? { face: props.face } : {}),
    ...(watermarkOn ? { watermark: true } : {}),
  };
}

function prepareCompositionData(args: {
  videoFileName: string;
  sourceFit?: ProductionCompProps["sourceFit"];
  staticCamera?: boolean;
  punch?: ProductionCompProps["punch"];
  coverInVideo?: ProductionCompProps["coverInVideo"];
  sfxCues?: ProductionCompProps["sfxCues"];
  colorGrade?: ProductionCompProps["colorGrade"];
  redactions?: ProductionCompProps["redactions"];
  screenFocus?: ProductionCompProps["screenFocus"];
  overlayCues?: ProductionCompProps["overlayCues"];
}) {
  const src = /^(?:https?|blob|data):/.test(args.videoFileName)
    ? args.videoFileName
    : staticFile(args.videoFileName);
  const punchPlan =
    args.sourceFit === "contain" || args.staticCamera === true ? null : punchPropsFor(args.punch);
  const coverInVideoProps = coverInVideoPropsFor(args.coverInVideo);
  const sfx = sfxCuesFor(args.sfxCues);
  const grade = colorGradePropsFor(args.colorGrade);
  const resolvedRedactions = redactionsPropsFor(args.redactions);
  const resolvedScreenFocus = screenFocusPropsFor(args.screenFocus);
  const overlays = overlayCuesFor(args.overlayCues);
  const cardWindows = overlays
    .filter((c) => c.look === "card")
    .map((c) => ({ start: c.atSec, end: c.endSec }));
  return {
    src,
    punchPlan,
    coverInVideoProps,
    sfx,
    grade,
    resolvedRedactions,
    resolvedScreenFocus,
    overlays,
    cardWindows,
  };
}

function buildEdlVideoProps(args: {
  src: string;
  spans: ProductionCompProps["spans"];
  sceneCues: ProductionCompProps["sceneCues"];
  punchPlan: PunchPlan | null;
  sourceFit: ProductionCompProps["sourceFit"];
  staticCamera: boolean | undefined;
  resolvedRedactions: ReturnType<typeof redactionsPropsFor>;
  resolvedScreenFocus: ReturnType<typeof screenFocusPropsFor>;
}) {
  const gainSegments = args.sceneCues.flatMap((c) =>
    c.video?.volume !== undefined && c.video.volume !== 1
      ? [{ startSec: c.startSec, endSec: c.endSec, gain: c.video.volume }]
      : [],
  );
  return {
    src: args.src,
    spans: args.spans,
    ...(gainSegments.length > 0 ? { gain: gainSegments } : {}),
    ...(args.punchPlan ? { punch: args.punchPlan } : {}),
    ...(args.sourceFit === "contain" ? { punchInScale: 1, background: "transparent" } : {}),
    ...(args.staticCamera === true ? { punchInScale: 1 } : {}),
    ...(args.resolvedRedactions.length > 0 ? { redactions: args.resolvedRedactions } : {}),
    ...(args.resolvedScreenFocus.length > 0 ? { screenFocus: args.resolvedScreenFocus } : {}),
  };
}

const EmptyProductionFallback: React.FC = () => (
  <AbsoluteFill
    style={{
      backgroundColor: "#111",
      color: "#888",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "monospace",
      fontSize: 40,
    }}
  >
    no production loaded
  </AbsoluteFill>
);

const ProductionOverlays: React.FC<{
  props: ProductionCompProps;
  captionsVisible: boolean;
  resolvedCaptionTheme: CaptionThemeId;
  watermarkOn: boolean;
  sfx: SfxCueProps[];
  overlays: OverlayCueProps[];
  cardWindows: Array<{ start: number; end: number }>;
  coverInVideoProps: CoverInVideoProps | null;
  overlayGeometry: ReturnType<typeof overlayGeometryFor>;
}> = ({
  props,
  captionsVisible,
  resolvedCaptionTheme,
  watermarkOn,
  sfx,
  overlays,
  cardWindows,
  coverInVideoProps,
  overlayGeometry,
}) => {
  const captionTrackProps = buildCaptionTrackProps(
    props,
    cardWindows,
    resolvedCaptionTheme,
    watermarkOn,
  );
  return (
    <>
      {sfx.length > 0 ? <SfxTrack cues={sfx} /> : null}
      {captionsVisible ? <CaptionTrack {...captionTrackProps} /> : null}
      {overlays.length > 0 ? (
        <OverlayTrack
          cues={overlays}
          captionTopAt={overlayGeometry.captionTopAt}
          captionBottomAt={overlayGeometry.captionBottomAt}
          graphicRectAt={overlayGeometry.graphicRectAt}
        />
      ) : null}
      {watermarkOn ? (
        <Watermark
          theme={props.theme}
          frame={{ width: props.settings.width, height: props.settings.height }}
        />
      ) : null}
      {coverInVideoProps ? <CoverInVideo cover={coverInVideoProps} /> : null}
    </>
  );
};

export const ProductionComposition: React.FC<ProductionCompProps> = (props) => {
  const {
    videoFileName,
    spans,
    captionLines,
    sceneCues: allSceneCues,
    theme,
    settings,
    face,
    zoomPlan,
    zoomRegions,
    sourceTextRegions,
    contentTimeline,
    framingTimeline,
    sourceSize,
    contentCropMode,
    sourceFit,
    watermark,
    captionsHidden,
    graphicsHidden,
    staticCamera,
    punch,
    coverInVideo,
    sfxCues,
    colorGrade,
    frameStyle,
    redactions,
    screenFocus,
    overlayCues: allOverlayCues,
    captionTheme,
  } = props;
  const hideGraphics = graphicsOff(graphicsHidden);
  const sceneCues = React.useMemo(
    () => visibleSceneCues(allSceneCues, hideGraphics) as SceneCue[],
    [hideGraphics, allSceneCues],
  );
  const overlayCues = hideGraphics ? undefined : allOverlayCues;
  const captionsVisible = showCaptions(captionsHidden);
  const resolvedCaptionTheme = captionThemeFor(captionTheme);
  const watermarkOn = showWatermark(watermark);
  const overlayGeometry = React.useMemo(
    () =>
      overlayGeometryFor({
        captionLines,
        sceneCues,
        sourceTextRegions: sourceTextRegions ?? [],
        captionsHidden,
        frame: { width: settings.width, height: settings.height },
        ...(resolvedCaptionTheme !== "default" ? { captionTheme: resolvedCaptionTheme } : {}),
        ...(face !== undefined ? { face } : {}),
        ...(watermarkOn ? { watermark: true } : {}),
      }),
    [
      captionsHidden,
      captionLines,
      face,
      resolvedCaptionTheme,
      sceneCues,
      sourceTextRegions,
      settings.width,
      settings.height,
      watermarkOn,
    ],
  );
  if (!videoFileName) return <EmptyProductionFallback />;

  const prepared = prepareCompositionData({
    videoFileName,
    sourceFit,
    staticCamera,
    punch,
    coverInVideo,
    sfxCues,
    colorGrade,
    redactions,
    screenFocus,
    overlayCues,
  });
  const edlVideoProps = buildEdlVideoProps({
    src: prepared.src,
    spans,
    sceneCues,
    punchPlan: prepared.punchPlan,
    sourceFit,
    staticCamera,
    resolvedRedactions: prepared.resolvedRedactions,
    resolvedScreenFocus: prepared.resolvedScreenFocus,
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      <VideoStage
        cues={sceneCues}
        theme={theme}
        face={face}
        zoomPlan={zoomPlan}
        zoomRegions={zoomRegions}
        sourceTextRegions={sourceTextRegions}
        contentTimeline={contentTimeline}
        framingTimeline={framingTimeline}
        spans={spans}
        sourceSize={sourceSize}
        contentCropMode={contentCropMode}
        sourceFit={sourceFit}
        colorGrade={prepared.grade}
        frameStyle={frameStyle}
      >
        <EdlVideo {...edlVideoProps} />
      </VideoStage>
      <SceneLayer cues={sceneCues} theme={theme} />
      <ProductionOverlays
        props={{ ...props, sceneCues, overlayCues }}
        captionsVisible={captionsVisible}
        resolvedCaptionTheme={resolvedCaptionTheme}
        watermarkOn={watermarkOn}
        sfx={prepared.sfx}
        overlays={prepared.overlays}
        cardWindows={prepared.cardWindows}
        coverInVideoProps={prepared.coverInVideoProps}
        overlayGeometry={overlayGeometry}
      />
    </AbsoluteFill>
  );
};
