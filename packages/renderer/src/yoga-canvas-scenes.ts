import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { type Canvas, createCanvas, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import type { SceneComponentId, SceneCue, Theme } from "@clipyk/core/browser";
import { fitScale, graphicSlotFor } from "@clipyk/scenes/geometry";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { buildFfmpegRawPipeArgs, runFfmpegFramePipe } from "./ffmpeg-pipe-encoder";
import { compensateEdits } from "./ffmpeg-scene-svg-utils";
import {
  drawBulletList,
  drawRuleCard,
  drawStatCard,
  drawStrikethroughReveal,
  drawTitleCard,
  type YogaCanvasRenderContext,
} from "./yoga-canvas-cards";
import {
  drawAnnotationSpotlight,
  drawKeyShortcut,
  drawMetricChart,
  drawSplitCompare,
} from "./yoga-canvas-charts";
import {
  drawChatMock,
  drawFlowDiagram,
  drawScreenshotFrame,
  drawTerminalMock,
} from "./yoga-canvas-diagrams";
import { drawBrowserDocCard, drawRadialGauge, drawSocialPostCard } from "./yoga-canvas-mehul";
import { drawPodiumCompare } from "./yoga-canvas-mehul-charts";
import {
  drawFeatureMatrix,
  drawIdeWalkthrough,
  drawKineticHeadline,
  drawLinkedVideoCard,
} from "./yoga-canvas-mehul-extra";
import {
  drawCodeCard,
  drawTechBadge,
  drawUploadProgress,
  drawValidationChecklist,
} from "./yoga-canvas-overlays";
import {
  clamp01,
  createMeasureContext,
  ensureCanvasFonts,
  loadOptionalImage,
} from "./yoga-canvas-primitives";

type CanvasComponentRenderer = (ctx: YogaCanvasRenderContext) => number;

const OVER_VIDEO_LAYOUTS = new Set<SceneCue["layout"]>(["lower-third", "full-bleed"]);

const MIN_ANIMATED_CUE_DURATION_SEC = 0.4;

const COMPONENT_RENDERERS: Readonly<Record<SceneComponentId, CanvasComponentRenderer>> = {
  TitleCard: drawTitleCard,
  StatCard: drawStatCard,
  RuleCard: drawRuleCard,
  StrikethroughReveal: drawStrikethroughReveal,
  FlowDiagram: drawFlowDiagram,
  TerminalMock: drawTerminalMock,
  ChatMock: drawChatMock,
  ScreenshotFrame: drawScreenshotFrame,
  BulletList: drawBulletList,
  IsometricDiagram: () => 0,
  TechBadge: drawTechBadge,
  ValidationChecklist: drawValidationChecklist,
  UploadProgress: drawUploadProgress,
  CodeCard: drawCodeCard,
  KeyShortcut: drawKeyShortcut,
  SplitCompare: drawSplitCompare,
  AnnotationSpotlight: drawAnnotationSpotlight,
  MetricChart: drawMetricChart,
  SocialPostCard: drawSocialPostCard,
  BrowserDocCard: drawBrowserDocCard,
  RadialGauge: drawRadialGauge,
  PodiumCompare: drawPodiumCompare,
  IdeWalkthrough: drawIdeWalkthrough,
  LinkedVideoCard: drawLinkedVideoCard,
  KineticHeadline: drawKineticHeadline,
  FeatureMatrix: drawFeatureMatrix,
};

export interface RenderSceneClipOptions {
  readonly ffmpegPath?: string;
  readonly workDir?: string;
  readonly fps?: number;
  readonly preset?: string;
  readonly crf?: number;
  readonly threads?: number;
}

function isRenderableCue(cue: SceneCue): boolean {
  return (
    cue.kind !== "plain" &&
    Boolean(cue.component) &&
    Boolean(cue.props) &&
    cue.component !== "IsometricDiagram"
  );
}

export function isAnimatedSceneCue(cue: SceneCue): boolean {
  if (!isRenderableCue(cue)) return false;
  return cue.endSec - cue.startSec >= MIN_ANIMATED_CUE_DURATION_SEC;
}

export function isAnimatedGraphicOnlyCue(cue: SceneCue): boolean {
  return (cue.layout === "graphic-only" || cue.layout === "graphic-top") && isAnimatedSceneCue(cue);
}

function snapSlotDim(raw: number, even: boolean): number {
  return even ? Math.max(2, Math.round(raw / 2) * 2) : Math.max(1, Math.round(raw));
}

function resolveSlotGeometry(
  cue: SceneCue,
  frame: { width: number; height: number },
  evenDimensions: boolean,
) {
  const slot = graphicSlotFor(cue, frame);
  const slotW = snapSlotDim(slot.w * frame.width, evenDimensions);
  const slotH = snapSlotDim(slot.h * frame.height, evenDimensions);
  const padPx = OVER_VIDEO_LAYOUTS.has(cue.layout) ? Math.min(24, Math.round(slotH * 0.12)) : 0;
  const innerBox = {
    widthPx: Math.max(1, slotW - padPx * 2),
    heightPx: Math.max(1, slotH - padPx * 2),
  };
  const scale = fitScale(cue.component!, cue.props!, innerBox);
  return {
    slot,
    slotW,
    slotH,
    contentH: innerBox.heightPx,
    scale,
    layoutW: innerBox.widthPx / scale,
    layoutH: innerBox.heightPx / scale,
    edits: compensateEdits(cue.elements, scale),
  };
}

async function prepareSceneRenderContext(
  cue: SceneCue,
  frame: { width: number; height: number },
  evenDimensions: boolean,
  screenshotDataUri?: string,
) {
  ensureCanvasFonts();
  const geo = resolveSlotGeometry(cue, frame, evenDimensions);
  const canvas = createCanvas(geo.slotW, geo.slotH);
  const ctx = canvas.getContext("2d");
  const measureCtx = createMeasureContext();
  const propImg =
    typeof cue.props?.thumbnailSrc === "string"
      ? cue.props.thumbnailSrc
      : typeof cue.props?.avatarSrc === "string"
        ? cue.props.avatarSrc
        : undefined;
  const image = await loadOptionalImage(screenshotDataUri ?? propImg);
  return { geo, canvas, ctx, measureCtx, image };
}

interface CueLayoutMetrics {
  readonly fullHeight: number;
  readonly effectiveScale: number;
}

function measureCueLayout(
  measureCtx: SKRSContext2D,
  cue: SceneCue,
  theme: Theme,
  geo: ReturnType<typeof resolveSlotGeometry>,
  image?: Image,
): CueLayoutMetrics {
  const renderer = COMPONENT_RENDERERS[cue.component!];
  if (!renderer) return { fullHeight: 0, effectiveScale: geo.scale };
  const fullHeight = renderer({
    ctx: measureCtx,
    props: cue.props ?? {},
    theme,
    width: geo.layoutW,
    height: geo.layoutH,
    edits: geo.edits,
    image,
    progress: 1,
  });
  const effectiveScale =
    fullHeight > 0 && fullHeight * geo.scale > geo.contentH
      ? (geo.contentH * 0.96) / fullHeight
      : geo.scale;
  return { fullHeight, effectiveScale };
}

function buildOpaqueBackdropCanvas(slotW: number, slotH: number, bg: string): Canvas {
  const bgCanvas = createCanvas(slotW, slotH);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = bg;
  bgCtx.fillRect(0, 0, slotW, slotH);
  const spot = bgCtx.createRadialGradient(
    slotW * 0.5,
    slotH * 0.38,
    slotW * 0.06,
    slotW * 0.5,
    slotH * 0.45,
    Math.max(slotW, slotH) * 0.72,
  );
  spot.addColorStop(0, "rgba(26, 34, 52, 0.42)");
  spot.addColorStop(1, "rgba(10, 13, 20, 0)");
  bgCtx.fillStyle = spot;
  bgCtx.fillRect(0, 0, slotW, slotH);
  return bgCanvas;
}

function drawCueToContext(
  ctx: SKRSContext2D,
  metrics: CueLayoutMetrics,
  cue: SceneCue,
  theme: Theme,
  geo: ReturnType<typeof resolveSlotGeometry>,
  progress: number,
  opaqueBackground: boolean,
  image?: Image,
  backdropCanvas?: Canvas,
): void {
  const renderer = COMPONENT_RENDERERS[cue.component!];
  if (!renderer) return;
  const props = cue.props ?? {};

  if (opaqueBackground && backdropCanvas) {
    ctx.drawImage(backdropCanvas, 0, 0);
  } else {
    ctx.clearRect(0, 0, geo.slotW, geo.slotH);
    if (opaqueBackground) {
      ctx.drawImage(buildOpaqueBackdropCanvas(geo.slotW, geo.slotH, theme.bg), 0, 0);
    }
  }

  ctx.save();
  if (cue.layout === "behind-speaker") {
    ctx.translate(geo.slotW / 2, 12);
    ctx.scale(metrics.effectiveScale, metrics.effectiveScale);
    ctx.translate(-geo.layoutW / 2, 0);
  } else {
    ctx.translate(geo.slotW / 2, geo.slotH / 2);
    ctx.scale(metrics.effectiveScale, metrics.effectiveScale);
    ctx.translate(-geo.layoutW / 2, -metrics.fullHeight / 2);
  }
  renderer({
    ctx,
    props,
    theme,
    width: geo.layoutW,
    height: geo.layoutH,
    edits: geo.edits,
    image,
    progress,
  });
  ctx.restore();
}

export async function renderSceneGraphicCanvasPng(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  screenshotDataUri?: string,
  progress = 1,
): Promise<Buffer | null> {
  if (!isRenderableCue(cue)) return null;
  const { geo, canvas, ctx, measureCtx, image } = await prepareSceneRenderContext(
    cue,
    frame,
    false,
    screenshotDataUri,
  );
  const metrics = measureCueLayout(measureCtx, cue, theme, geo, image);
  drawCueToContext(ctx, metrics, cue, theme, geo, clamp01(progress), false, image);
  return canvas.toBuffer("image/png");
}

export function computeSceneFrameSchedule(
  durationSec: number,
  fps: number,
): {
  totalFrames: number;
  animatedFrames: number;
  holdTailFrames: number;
  animSec: number;
} {
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  const animSec = Math.min(1.1, Math.max(0.35, durationSec * 0.55));
  // Pipe up through the first frame where progress reaches 1, then hold that exact frame via tpad.
  const animatedFrames = Math.min(totalFrames, Math.ceil(animSec * fps) + 1);
  return { totalFrames, animatedFrames, holdTailFrames: totalFrames - animatedFrames, animSec };
}

export async function renderSceneGraphicClip(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  outPath: string,
  screenshotDataUri?: string,
  opts: RenderSceneClipOptions = {},
): Promise<string> {
  if (!isRenderableCue(cue)) {
    throw new Error(
      `renderSceneGraphicClip does not handle component "${cue.component ?? "none"}"`,
    );
  }

  const { fps = 30, ffmpegPath, preset = "ultrafast", crf = 14, threads, workDir } = opts;
  const resolvedOut = resolve(outPath);
  await mkdir(dirname(resolvedOut), { recursive: true });
  const durationSec = Math.max(0.2, cue.endSec - cue.startSec);
  const { geo, canvas, ctx, measureCtx, image } = await prepareSceneRenderContext(
    cue,
    frame,
    true,
    screenshotDataUri,
  );

  const opaqueBackground = cue.layout === "graphic-only" || cue.layout === "graphic-top";
  const alpha = !opaqueBackground;
  const schedule = computeSceneFrameSchedule(durationSec, fps);
  const metrics = measureCueLayout(measureCtx, cue, theme, geo, image);
  const backdropCanvas = opaqueBackground
    ? buildOpaqueBackdropCanvas(geo.slotW, geo.slotH, theme.bg)
    : undefined;
  const tmpPath = `${resolvedOut}.tmp.${process.pid}.${alpha ? "mov" : "mp4"}`;
  const ffmpegBin = resolveFfmpegBin(ffmpegPath);
  const args = buildFfmpegRawPipeArgs(
    geo.slotW,
    geo.slotH,
    fps,
    tmpPath,
    preset,
    crf,
    schedule.holdTailFrames,
    alpha,
    threads,
  );

  try {
    await runFfmpegFramePipe({
      ffmpegBin,
      args,
      totalFrames: schedule.animatedFrames,
      cwd: workDir,
      renderFrame: (frameIdx) => {
        const progress = clamp01(frameIdx / fps / schedule.animSec);
        drawCueToContext(
          ctx,
          metrics,
          cue,
          theme,
          geo,
          progress,
          opaqueBackground,
          image,
          backdropCanvas,
        );
        return canvas.data();
      },
    });
    await rename(tmpPath, resolvedOut);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }
  return resolvedOut;
}
