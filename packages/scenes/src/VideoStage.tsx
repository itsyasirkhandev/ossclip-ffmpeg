import React from "react";
import { AbsoluteFill, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type {
  ContentRectSegment,
  FaceCrop,
  FrameStyle,
  FramingSegment,
  SceneCue,
  Theme,
  ZoomRegion,
  ZoomSegment,
} from "@clipyk/core/browser";
import {
  frameBackgroundCss,
  frameBorderCss,
  frameGeometry,
  frameShadowCss,
  zoomRegionTransformAt,
  zoomScaleAt,
} from "@clipyk/core/browser";
import { activeCueAt, backdropOpacityAt, contentTransformFor, videoSlotAt } from "./stage";
import {
  activeCropBox,
  sourceFitBox,
  type ContentCropMode,
  type SourceFit,
  type SpanLike,
} from "./content-crop";
import { colorGradeFilterId, stageFilterFor, type ColorGradeProps } from "./color-grade";

/**
 * `background.file` -> a URL. The same rule EdlVideo applies to a cover file:
 * an absolute URL passes through untouched, anything else is a name in the
 * render's public dir, which is where produce stages it (see the staging block
 * there for why it never lands at the public root).
 */
const frameImage = (file: string): string =>
  /^(?:https?|blob|data):/.test(file) ? file : staticFile(file);

/**
 * The stage (PHASE1 §1): a solid backdrop that fades in when a scene demotes
 * the speaker, and an animated video slot (rect, circular mask, blur, dim)
 * that the EDL video renders inside. The children — <EdlVideo> — stay mounted
 * at all times, so the BASE AUDIO TRACK IS CONTINUOUS regardless of layout.
 */
export const VideoStage: React.FC<{
  cues: SceneCue[];
  theme: Theme;
  /** Measured face box; null/undefined falls back to the assumed selfie framing. */
  face?: FaceCrop | null;
  /** Micro zoom punches (FINDINGS §15), precomputed from phrase boundaries. */
  zoomPlan?: ZoomSegment[];
  /** User-placed or auto-generated zoom regions with focal point & easing. */
  zoomRegions?: ZoomRegion[];
  /**
   * Burned-in text in the source, in OUTPUT time. The crop window is nudged so
   * it never slices one of these bands in half (FINDINGS §36).
   */
  sourceTextRegions?: Array<{ y: number; h: number; startSec: number; endSec: number }>;
  /**
   * The source's framing over SOURCE time (PLAN Task C). Present only for a
   * source whose framing CHANGES mid-take — a uniformly letterboxed one is
   * cropped by ffmpeg into the mezzanine long before this runs, and passing a
   * timeline for it would crop the same bars twice.
   */
  contentTimeline?: ContentRectSegment[];
  /**
   * The render-time framing plan over SOURCE time — the props-based successor
   * to the destructive normalization bake (2026-08-16 incident). Preferred
   * over `contentTimeline` when present: the plan was computed FROM that
   * timeline and already accounts for the bars. Absent means no plan, so
   * every pre-existing render-props renders unchanged.
   */
  framingTimeline?: FramingSegment[];
  /** Kept spans, needed to read the timeline's SOURCE clock at an output time. */
  spans?: SpanLike[];
  /** The source's own pixel dimensions — the frame the timeline is measured in. */
  sourceSize?: { width: number; height: number };
  /**
   * How a letterboxed stretch renders: `cover` fills the slot from the strip
   * (face-biased crop), `fit` insets the strip whole — the fallback when the
   * strip is too small to cover without visible softening (option (b)).
   */
  contentCropMode?: ContentCropMode;
  /**
   * How the SOURCE meets the slot (`--source-fit`). `contain` shows the whole
   * frame inset against the backdrop instead of cover-cropping it — the
   * landscape escape hatch. Needs `sourceSize` to know the frame's shape;
   * without it there is nothing to fit and this falls back to cover.
   */
  sourceFit?: SourceFit;
  /**
   * The `--grade` SVG filter spec, already parsed by the composition
   * (`colorGradePropsFor` — parse, never coerce). Absent/null means no grade
   * and ZERO new DOM: no `<svg>`, no `url()` in the filter list, so a
   * grade-less render builds the exact tree it always did.
   */
  colorGrade?: ColorGradeProps | null;
  /**
   * The project-wide background + frame (PHASE1 frame styling). ABSENT MEANS
   * OFF, and the component then returns the exact tree it built before this
   * existed — one wrapper div added, not a conditional layer inside the stage,
   * so a project without the feature is byte-identical in the browser too.
   *
   * When present the stage is inset by `frameGeometry`'s padding inside a
   * chrome box that carries the radius, border and shadow. The chrome box's
   * own background is OPAQUE BLACK, matching the rasterizer: `pad` there fills
   * with black (alphamerge replaces alpha rather than combining it, so a
   * transparent pad would be overwritten anyway), which is why letterbox bars
   * inside the framed box read black on both surfaces.
   */
  frameStyle?: FrameStyle;
  children: React.ReactNode;
}> = (props) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const computed = computeVideoStageState({
    cues: props.cues,
    t,
    outFrame: { width, height },
    face: props.face,
    zoomPlan: props.zoomPlan,
    zoomRegions: props.zoomRegions,
    sourceTextRegions: props.sourceTextRegions,
    sourceSize: props.sourceSize,
    sourceFit: props.sourceFit ?? "cover",
    colorGrade: props.colorGrade,
    frameStyle: props.frameStyle,
    themeBg: props.theme.bg,
  });

  return (
    <StageShell frameStyle={props.frameStyle} chrome={computed.chrome} themeBg={props.theme.bg}>
      <StageContent
        colorGrade={props.colorGrade}
        computed={computed}
        themeBg={props.theme.bg}
        contentTimeline={props.contentTimeline}
        framingTimeline={props.framingTimeline}
        spans={props.spans}
        sourceSize={props.sourceSize}
        contentCropMode={props.contentCropMode ?? "cover"}
        tSec={t}
      >
        {props.children}
      </StageContent>
    </StageShell>
  );
};

const StageShell: React.FC<{
  frameStyle: FrameStyle | undefined;
  chrome: ReturnType<typeof computeVideoStageState>["chrome"];
  themeBg: string;
  children: React.ReactNode;
}> = ({ frameStyle, chrome, themeBg, children }) => {
  if (!frameStyle || !chrome) return <AbsoluteFill>{children}</AbsoluteFill>;
  return (
    <FramedStageChrome frameStyle={frameStyle} chrome={chrome} themeBg={themeBg}>
      {children}
    </FramedStageChrome>
  );
};

const StageMedia: React.FC<{
  fitContain: boolean;
  sourceSize: { width: number; height: number } | undefined;
  slotSize: { width: number; height: number };
  contentTimeline: ContentRectSegment[] | undefined;
  framingTimeline: FramingSegment[] | undefined;
  spans: SpanLike[] | undefined;
  contentCropMode: ContentCropMode;
  tSec: number;
  posX: number;
  posY: number;
  children: React.ReactNode;
}> = ({
  fitContain,
  sourceSize,
  slotSize,
  contentTimeline,
  framingTimeline,
  spans,
  contentCropMode,
  tSec,
  posX,
  posY,
  children,
}) => {
  if (fitContain) {
    return (
      <FitBox source={sourceSize!} slot={slotSize}>
        {children}
      </FitBox>
    );
  }
  return (
    <ContentCrop
      timeline={contentTimeline}
      framing={framingTimeline}
      spans={spans}
      sourceSize={sourceSize}
      mode={contentCropMode}
      tSec={tSec}
      slot={slotSize}
      posX={posX}
      posY={posY}
    >
      {children}
    </ContentCrop>
  );
};

const StageContent: React.FC<{
  colorGrade: ColorGradeProps | null | undefined;
  computed: ReturnType<typeof computeVideoStageState>;
  themeBg: string;
  contentTimeline: ContentRectSegment[] | undefined;
  framingTimeline: FramingSegment[] | undefined;
  spans: SpanLike[] | undefined;
  sourceSize: { width: number; height: number } | undefined;
  contentCropMode: ContentCropMode;
  tSec: number;
  children: React.ReactNode;
}> = ({
  colorGrade,
  computed,
  themeBg,
  contentTimeline,
  framingTimeline,
  spans,
  sourceSize,
  contentCropMode,
  tSec,
  children,
}) => (
  <>
    {colorGrade && computed.gradeId ? (
      <ColorGradeFilterDefs gradeId={computed.gradeId} colorGrade={colorGrade} />
    ) : null}
    <AbsoluteFill style={{ background: themeBg, opacity: computed.backdrop }} />
    <div data-edit-video={computed.activeCueId} style={computed.slotStyle}>
      <div style={computed.mediaStyle}>
        <StageMedia
          fitContain={computed.fitContain}
          sourceSize={sourceSize}
          slotSize={computed.slotSize}
          contentTimeline={contentTimeline}
          framingTimeline={framingTimeline}
          spans={spans}
          contentCropMode={contentCropMode}
          tSec={tSec}
          posX={computed.slot.objectPosX}
          posY={computed.slot.objectPosY}
        >
          {children}
        </StageMedia>
      </div>
      <div
        style={{ position: "absolute", inset: 0, background: "black", opacity: computed.slot.dim }}
      />
    </div>
  </>
);

function resolveAutoZoom(
  zoomPlan: ZoomSegment[] | undefined,
  slot: ReturnType<typeof videoSlotAt>,
  autoZoom: boolean,
  fitContain: boolean,
  t: number,
): number {
  if (!autoZoom || fitContain || !zoomPlan || zoomPlan.length === 0) return 1;
  const zoomDamp = Math.max(0, slot.opacity * (1 - 0.6 * slot.cornerRadius));
  return 1 + (zoomScaleAt(zoomPlan, t) - 1) * zoomDamp;
}

function resolveStageContentTransform(
  zoomPlan: ZoomSegment[] | undefined,
  regionScale: number,
  slot: ReturnType<typeof videoSlotAt>,
  userVideo: SceneCue["video"],
  fitContain: boolean,
  t: number,
): string | undefined {
  const uv = userVideo ?? {};
  const zoom = resolveAutoZoom(zoomPlan, slot, uv.autoZoom !== false, fitContain, t);
  return contentTransformFor(zoom * regionScale, uv.scale ?? 1, uv.dx ?? 0, uv.dy ?? 0);
}

function buildStageSlotStyle(
  slot: ReturnType<typeof videoSlotAt>,
  wPx: number,
  hPx: number,
  bgColor: string | undefined,
): React.CSSProperties {
  const radiusPx = (slot.cornerRadius * Math.min(wPx, hPx)) / 2;
  return {
    position: "absolute",
    left: `${slot.rect.x * 100}%`,
    top: `${slot.rect.y * 100}%`,
    width: wPx,
    height: hPx,
    borderRadius: radiusPx,
    overflow: "hidden",
    opacity: slot.opacity,
    backgroundColor: bgColor,
    boxShadow: slot.cornerRadius > 0.5 ? "0 18px 60px rgba(0,0,0,0.55)" : undefined,
  };
}

function resolveStageGeometry(
  cues: SceneCue[],
  t: number,
  outFrame: { width: number; height: number },
  face: FaceCrop | null | undefined,
  sourceTextRegions: Array<{ y: number; h: number; startSec: number; endSec: number }> | undefined,
  sourceSize: { width: number; height: number } | undefined,
  frameStyle: FrameStyle | undefined,
) {
  const chrome = frameStyle ? frameGeometry(frameStyle, outFrame, sourceSize) : undefined;
  const stageBox = chrome
    ? { width: chrome.content.width, height: chrome.content.height }
    : outFrame;
  const slot = videoSlotAt(cues, t, face ?? undefined, sourceTextRegions ?? [], stageBox);
  return {
    chrome,
    stageBox,
    slot,
    wPx: slot.rect.w * stageBox.width,
    hPx: slot.rect.h * stageBox.height,
  };
}

function buildStageMediaStyle(
  slot: ReturnType<typeof videoSlotAt>,
  gradeId: string | null,
  contentTransform: string | undefined,
  regionZoom: ReturnType<typeof zoomRegionTransformAt>,
): React.CSSProperties {
  const originX = regionZoom.activeId ? regionZoom.originX : 0.5;
  const originY = regionZoom.activeId ? regionZoom.originY : 0.4;
  return {
    position: "absolute",
    inset: 0,
    filter: stageFilterFor(gradeId, slot.blurPx),
    transform: contentTransform,
    transformOrigin: `${originX * 100}% ${originY * 100}%`,
    ["--clipyk-obj-y" as string]: `${slot.objectPosY * 100}%`,
    ["--clipyk-obj-x" as string]: `${slot.objectPosX * 100}%`,
  };
}

function computeVideoStageState(args: {
  cues: SceneCue[];
  t: number;
  outFrame: { width: number; height: number };
  face?: FaceCrop | null;
  zoomPlan?: ZoomSegment[];
  zoomRegions?: ZoomRegion[];
  sourceTextRegions?: Array<{ y: number; h: number; startSec: number; endSec: number }>;
  sourceSize?: { width: number; height: number };
  sourceFit: SourceFit;
  colorGrade?: ColorGradeProps | null;
  frameStyle?: FrameStyle;
  themeBg: string;
}) {
  const {
    cues,
    t,
    outFrame,
    face,
    zoomPlan,
    zoomRegions,
    sourceTextRegions,
    sourceSize,
    sourceFit,
    colorGrade,
    frameStyle,
    themeBg,
  } = args;
  const { chrome, slot, wPx, hPx } = resolveStageGeometry(
    cues,
    t,
    outFrame,
    face,
    sourceTextRegions,
    sourceSize,
    frameStyle,
  );
  const activeCue = activeCueAt(cues, t);
  const fitContain = Boolean(sourceFit === "contain" && sourceSize);
  const regionZoom = zoomRegionTransformAt(zoomRegions, t);
  const contentTransform = resolveStageContentTransform(
    zoomPlan,
    regionZoom.scale,
    slot,
    activeCue?.video,
    fitContain,
    t,
  );
  const gradeId = colorGrade ? colorGradeFilterId(colorGrade) : null;
  const slotBg = fitContain && !chrome ? themeBg : undefined;
  return {
    chrome,
    slot,
    backdrop: backdropOpacityAt(cues, t),
    slotSize: { width: wPx, height: hPx },
    activeCueId: activeCue?.id,
    fitContain,
    gradeId,
    slotStyle: buildStageSlotStyle(slot, wPx, hPx, slotBg),
    mediaStyle: buildStageMediaStyle(slot, gradeId, contentTransform, regionZoom),
  };
}

const ColorGradeFilterDefs: React.FC<{
  gradeId: string;
  colorGrade: ColorGradeProps;
}> = ({ gradeId, colorGrade }) => (
  <svg width={0} height={0} style={{ position: "absolute" }} aria-hidden>
    <filter id={gradeId} colorInterpolationFilters="sRGB">
      <feComponentTransfer>
        <feFuncR type="table" tableValues={colorGrade.tableR.join(" ")} />
        <feFuncG type="table" tableValues={colorGrade.tableG.join(" ")} />
        <feFuncB type="table" tableValues={colorGrade.tableB.join(" ")} />
      </feComponentTransfer>
      <feColorMatrix type="matrix" values={colorGrade.colorMatrix.join(" ")} />
    </filter>
  </svg>
);

const FramedStageChrome: React.FC<{
  frameStyle: FrameStyle;
  chrome: ReturnType<typeof frameGeometry>;
  themeBg: string;
  children: React.ReactNode;
}> = ({ frameStyle, chrome, themeBg, children }) => {
  const bw = frameStyle.borderWidth;
  return (
    <AbsoluteFill
      style={{
        background: frameBackgroundCss(frameStyle.background, frameImage) ?? themeBg,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: `${chrome.content.y}px ${chrome.content.x}px`,
          borderRadius: chrome.radius,
          overflow: "hidden",
          boxShadow: frameShadowCss(frameStyle),
        }}
      >
        <AbsoluteFill>{children}</AbsoluteFill>
      </div>
      {bw > 0 ? (
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: `${chrome.content.y - bw / 2}px ${chrome.content.x - bw / 2}px`,
            boxSizing: "border-box",
            border: frameBorderCss(frameStyle),
            borderRadius: chrome.radius + bw / 2,
            pointerEvents: "none",
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

/** Shows the whole source frame, centred inside the slot (`--source-fit contain`). */
const FitBox: React.FC<{
  source: { width: number; height: number };
  slot: { width: number; height: number };
  children: React.ReactNode;
}> = ({ source, slot, children }) => {
  const box = sourceFitBox(source, slot);
  return (
    <div
      style={{
        position: "absolute",
        width: box.width,
        height: box.height,
        left: box.left,
        top: box.top,
      }}
    >
      {children}
    </div>
  );
};

/**
 * Crops the video to the source's ACTIVE content rect (PLAN Task C).
 *
 * A no-op — literally the same `inset: 0` box as before — unless the source's
 * framing changes mid-take AND this moment is inside a letterboxed stretch.
 * Keeping the untouched path byte-identical is deliberate: the uniform case is
 * what every existing geometry test covers, and it must not drift because the
 * mixed case needed something.
 *
 * When it does apply, the FULL frame is sized and offset so the content rect
 * covers the slot. The resulting box carries the source's own aspect ratio, so
 * the video's `object-fit: cover` has no overflow left to crop and its
 * `object-position` becomes a no-op — the bias has already been spent here.
 *
 * A `framing` plan (2026-08-16) takes the same box-shaped path with its own
 * windows and bias; the which-crop-wins decision lives in `activeCropBox`, a
 * pure function, so this component stays a dumb box painter.
 */
const ContentCrop: React.FC<{
  timeline?: ContentRectSegment[];
  framing?: FramingSegment[];
  spans?: SpanLike[];
  sourceSize?: { width: number; height: number };
  mode: ContentCropMode;
  tSec: number;
  slot: { width: number; height: number };
  posX: number;
  posY: number;
  children: React.ReactNode;
}> = ({ timeline, framing, spans, sourceSize, mode, tSec, slot, posX, posY, children }) => {
  const box = activeCropBox(
    framing,
    timeline,
    spans ?? [],
    tSec,
    sourceSize,
    mode,
    slot,
    posX,
    posY,
  );
  if (!box) return <div style={{ position: "absolute", inset: 0 }}>{children}</div>;
  return (
    <div
      style={{
        position: "absolute",
        width: box.width,
        height: box.height,
        left: box.left,
        top: box.top,
      }}
    >
      {children}
    </div>
  );
};
