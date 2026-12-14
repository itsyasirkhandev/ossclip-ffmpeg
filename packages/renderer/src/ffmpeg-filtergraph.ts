import { resolve } from "node:path";
import type { FaceCrop, ResolvedRedaction, ResolvedScreenFocus, SceneCue, ZoomRegion } from "@ossclip/core/browser";
import type { FramingSegment } from "@ossclip/core/browser";
import { hasActiveOutputZoom, type EdlZoomParams } from "./ffmpeg-zoom-regions";
import type { FfmpegCoverSpec } from "./ffmpeg-effects";
import {
  appendOverlayFilters,
  appendPostStagePipeline,
  appendSfxFilters,
  assFilterExpr,
  isValidFfmpegOverlay,
  isValidSceneGraphic,
  type FfmpegOverlaySpec,
  type FfmpegSfxSpec,
  type FfmpegWatermarkSpec,
} from "./ffmpeg-filtergraph-post";
import { appendRedactionFilters } from "./ffmpeg-redactions";
import { appendScreenFocusFilters } from "./ffmpeg-screen-focus";
import type { FfmpegSceneGraphicSpec } from "./ffmpeg-scenes";
import { appendSceneAudioVolumeFilters, appendStageLayoutFilters } from "./ffmpeg-stage";
import { escapeFilterPath } from "./ffmpeg-subtitles";

export type {
  FfmpegOverlaySpec,
  FfmpegSfxSpec,
  FfmpegWatermarkSpec,
} from "./ffmpeg-filtergraph-post";

export interface FfmpegOverlayInput {
  filePath: string;
  isGif: boolean;
}

export interface FfmpegTimedImageInput {
  filePath: string;
  loop: boolean;
}

export interface FfmpegStageLayoutSpec {
  cues: readonly SceneCue[];
  themeBg: string;
  face?: FaceCrop | null;
  sourceFit?: "cover" | "contain";
  pipMaskPaths: ReadonlyMap<string, string>;
}

/** What `frame-assets.ts` built, resolved to the paths ffmpeg will read. */
export interface FrameGraphSpec {
  /** Content box + radius, from the one shared `frameGeometry`. */
  geometry: {
    content: { x: number; y: number; width: number; height: number };
    radius: number;
  };
  /** Absolute paths, in the order `frameInputs` must carry them. */
  background: string;
  mask?: string;
  shadow?: string;
  border?: string;
}

interface SharedFinalizeParams {
  width: number;
  height: number;
  fps?: number;
  cropVf?: string;
  assPath?: string | null;
  assFontsDir?: string | null;
  stageLayout?: FfmpegStageLayoutSpec;
  sceneGraphics?: readonly FfmpegSceneGraphicSpec[];
  overlays?: readonly FfmpegOverlaySpec[];
  watermark?: FfmpegWatermarkSpec;
  coverInVideo?: FfmpegCoverSpec;
  zoomRegions?: readonly ZoomRegion[];
  edlZoom?: EdlZoomParams;
}

interface VideoGraphResult {
  filterComplex: string;
  videoOutLabel: string;
  audioOutLabel: string;
  frameInputs: string[];
  stageExtraInputs: string[];
  sceneGraphicInputs: FfmpegTimedImageInput[];
  overlayInputs: FfmpegOverlayInput[];
  watermarkInput?: string;
  coverInput?: string;
}

/**
 * Generates an ffconcat demuxer script for fast sequential cuts.
 */
export function generateFfconcatScript(
  videoPath: string,
  spans: ReadonlyArray<{ srcIn: number; srcOut: number }>,
) {
  const escaped = resolve(videoPath).replace(/\\/g, "/").replace(/'/g, "\\'");
  const lines = ["ffconcat version 1.0"];
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i]!;
    lines.push(`file '${escaped}'`);
    if (i > 0) lines.push(`inpoint ${s.srcIn.toFixed(4)}`);
    lines.push(`outpoint ${s.srcOut.toFixed(4)}`);
  }
  return lines.join("\n") + "\n";
}

function appendTrimOrConcatInputs(
  filterParts: string[],
  spans: ReadonlyArray<{ srcIn: number; srcOut: number }>,
  useConcatDemuxer: boolean,
): { videoOutLabel: string; audioOutLabel: string } {
  if (useConcatDemuxer) {
    const headIn = spans[0]?.srcIn ?? 0;
    if (headIn > 0) {
      filterParts.push(`[0:v]trim=start=${headIn.toFixed(4)},setpts=PTS-STARTPTS[vhead]`);
      filterParts.push(`[0:a]atrim=start=${headIn.toFixed(4)},asetpts=PTS-STARTPTS,aresample=async=1[aout]`);
      return { videoOutLabel: "[vhead]", audioOutLabel: "[aout]" };
    }
    filterParts.push(`[0:a]aresample=async=1[aout]`);
    return { videoOutLabel: "[0:v]", audioOutLabel: "[aout]" };
  }
  if (spans.length === 0) {
    return { videoOutLabel: "[0:v]", audioOutLabel: "[0:a]" };
  }
  const vLabels: string[] = [];
  const aLabels: string[] = [];
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i]!;
    const vLabel = `[v${i}]`;
    const aLabel = `[a${i}]`;
    filterParts.push(`[0:v]trim=start=${s.srcIn.toFixed(4)}:end=${s.srcOut.toFixed(4)},setpts=PTS-STARTPTS${vLabel}`);
    filterParts.push(`[0:a]atrim=start=${s.srcIn.toFixed(4)}:end=${s.srcOut.toFixed(4)},asetpts=PTS-STARTPTS${aLabel}`);
    vLabels.push(vLabel);
    aLabels.push(aLabel);
  }
  const concatIn = vLabels.map((v, i) => `${v}${aLabels[i]}`).join("");
  filterParts.push(`${concatIn}concat=n=${spans.length}:v=1:a=1[vcat][acat]`);
  return { videoOutLabel: "[vcat]", audioOutLabel: "[acat]" };
}

function collectFrameInputs(frame: FrameGraphSpec): {
  frameInputs: string[];
  idxBackground: number;
  idxMask?: number;
  idxShadow?: number;
  idxBorder?: number;
} {
  const frameInputs = [frame.background];
  let next = 1;
  const idxBackground = next++;
  const pushOpt = (file: string | undefined): number | undefined => {
    if (!file) return undefined;
    frameInputs.push(file);
    return next++;
  };
  return {
    frameInputs,
    idxBackground,
    idxMask: pushOpt(frame.mask),
    idxShadow: pushOpt(frame.shadow),
    idxBorder: pushOpt(frame.border),
  };
}

function appendFrameOverlayStep(
  parts: string[],
  base: string,
  inputIdx: number | undefined,
  filterExpr: string,
  nextLabel: string,
): string {
  if (inputIdx === undefined) return base;
  parts.push(`${base}[${inputIdx}:v]${filterExpr}${nextLabel}`);
  return nextLabel;
}

function appendStageVideoSource(
  parts: string[],
  inputLabel: string,
  cropVf: string | undefined,
  stageLayout: FfmpegStageLayoutSpec,
  stageWidth: number,
  stageHeight: number,
  firstExtraInputIndex: number,
): { videoOutLabel: string; extraInputs: string[] } {
  let stageSrc = inputLabel;
  if (cropVf) {
    parts.push(`${stageSrc}${cropVf}[vcrop]`);
    stageSrc = "[vcrop]";
  }
  return appendStageLayoutFilters({
    filterParts: parts,
    inputLabel: stageSrc,
    cues: stageLayout.cues,
    stageWidth,
    stageHeight,
    themeBg: stageLayout.themeBg,
    face: stageLayout.face,
    sourceFit: stageLayout.sourceFit,
    firstExtraInputIndex,
    pipMaskPaths: stageLayout.pipMaskPaths,
  });
}

function buildFrameGraph(spec: {
  frame: FrameGraphSpec;
  cropVf?: string;
  assPath: string | null;
  assFontsDir?: string | null;
  videoOutLabel: string;
  filterParts: string[];
  stageLayout?: FfmpegStageLayoutSpec;
  hasPostSteps: boolean;
}): { videoOutLabel: string; frameInputs: string[]; stageExtraInputs: string[] } {
  const g = spec.frame.geometry;
  const box = `${g.content.width}:${g.content.height}`;
  const parts = spec.filterParts;
  const { frameInputs, idxBackground, idxMask, idxShadow, idxBorder } = collectFrameInputs(spec.frame);

  parts.push(`[${idxBackground}:v]format=rgba[bgbase]`);
  const bgFull = appendFrameOverlayStep(parts, "[bgbase]", idxShadow, "overlay=0:0", "[bged]");
  parts.push(`${bgFull}split=2[bgbox][bgunder]`);
  parts.push(`[bgbox]format=rgba,crop=${box}:${g.content.x}:${g.content.y}[bginner]`);

  let stageExtraInputs: string[] = [];
  if (spec.stageLayout) {
    const stageRes = appendStageVideoSource(
      parts,
      spec.videoOutLabel,
      spec.cropVf,
      spec.stageLayout,
      g.content.width,
      g.content.height,
      1 + frameInputs.length,
    );
    stageExtraInputs = stageRes.extraInputs;
    parts.push(`${stageRes.videoOutLabel}setsar=1,format=rgba[vpic]`);
  } else {
    const prep = spec.cropVf ? `${spec.cropVf},` : "";
    const fitted = `${box}:force_original_aspect_ratio=decrease:flags=lanczos`;
    parts.push(`${spec.videoOutLabel}${prep}scale=${fitted},setsar=1,format=rgba[vpic]`);
  }
  parts.push(`[bginner][vpic]overlay=(W-w)/2:(H-h)/2[vbox]`);

  const boxed = appendFrameOverlayStep(parts, "[vbox]", idxMask, "alphamerge", "[boxed]");
  parts.push(`[bgunder]${boxed}overlay=${g.content.x}:${g.content.y}[comp]`);
  const composed = appendFrameOverlayStep(parts, "[comp]", idxBorder, "overlay=0:0", "[bordered]");

  if (spec.hasPostSteps) {
    parts.push(`${composed}format=yuv420p,setsar=1[vstageout]`);
    return { videoOutLabel: "[vstageout]", frameInputs, stageExtraInputs };
  }
  if (spec.assPath) {
    parts.push(`${composed}format=yuv420p,setsar=1[vpre]`);
    parts.push(`[vpre]${assFilterExpr(spec.assPath, spec.assFontsDir)}[vout]`);
  } else {
    parts.push(`${composed}format=yuv420p,setsar=1[vout]`);
  }
  return { videoOutLabel: "[vout]", frameInputs, stageExtraInputs };
}

function resolvePostStageSpecs(params: SharedFinalizeParams) {
  const validSceneGraphics = (params.sceneGraphics ?? []).filter(isValidSceneGraphic);
  const validOverlays = (params.overlays ?? []).filter(isValidFfmpegOverlay);
  const hasExtraPost = validSceneGraphics.length > 0 || hasActiveOutputZoom(params.zoomRegions, params.edlZoom) || Boolean(params.watermark || params.coverInVideo);
  return { validSceneGraphics, validOverlays, hasExtraPost };
}

function finalizeWithPostStage(
  filterParts: string[],
  stageOutLabel: string,
  audioOutLabel: string,
  frameInputs: string[],
  stageExtraInputs: string[],
  params: SharedFinalizeParams,
  validSceneGraphics: readonly FfmpegSceneGraphicSpec[],
  validOverlays: readonly FfmpegOverlaySpec[],
): VideoGraphResult {
  const post = appendPostStagePipeline({
    filterParts,
    stageOutLabel,
    firstInputIndex: 1 + frameInputs.length + stageExtraInputs.length,
    width: params.width,
    height: params.height,
    fps: params.fps,
    assPath: params.assPath,
    assFontsDir: params.assFontsDir,
    sceneGraphics: validSceneGraphics,
    overlays: validOverlays,
    watermark: params.watermark,
    coverInVideo: params.coverInVideo,
    zoomRegions: params.zoomRegions,
    edlZoom: params.edlZoom,
  });
  return {
    filterComplex: filterParts.join(";"),
    videoOutLabel: post.videoOutLabel,
    audioOutLabel,
    frameInputs,
    stageExtraInputs,
    sceneGraphicInputs: post.sceneGraphicInputs,
    overlayInputs: post.overlayInputs,
    watermarkInput: post.watermarkInput,
    coverInput: post.coverInput,
  };
}

function finalizeSimpleFramedGraph(
  filterParts: string[],
  videoOutLabel: string,
  audioOutLabel: string,
  params: SharedFinalizeParams & { frame: FrameGraphSpec },
  validOverlays: readonly FfmpegOverlaySpec[],
): VideoGraphResult {
  const graph = buildFrameGraph({
    frame: params.frame,
    cropVf: params.cropVf,
    assPath: params.assPath ?? null,
    assFontsDir: params.assFontsDir,
    videoOutLabel,
    filterParts,
    stageLayout: params.stageLayout,
    hasPostSteps: false,
  });
  if (validOverlays.length === 0) {
    return {
      filterComplex: filterParts.join(";"),
      videoOutLabel: graph.videoOutLabel,
      audioOutLabel,
      frameInputs: graph.frameInputs,
      stageExtraInputs: graph.stageExtraInputs,
      sceneGraphicInputs: [],
      overlayInputs: [],
    };
  }
  const lastIdx = filterParts.length - 1;
  filterParts[lastIdx] = filterParts[lastIdx]!.replace(/\[vout\]$/, "[vpreov]");
  const ov = appendOverlayFilters(
    filterParts,
    "[vpreov]",
    1 + graph.frameInputs.length + graph.stageExtraInputs.length,
    validOverlays,
    "[vout]",
    params.fps,
  );
  return {
    filterComplex: filterParts.join(";"),
    videoOutLabel: ov.videoOutLabel,
    audioOutLabel,
    frameInputs: graph.frameInputs,
    stageExtraInputs: graph.stageExtraInputs,
    sceneGraphicInputs: [],
    overlayInputs: ov.overlayInputs,
  };
}

function finalizeFramedFilterGraph(
  filterParts: string[],
  videoOutLabel: string,
  audioOutLabel: string,
  params: SharedFinalizeParams & { frame: FrameGraphSpec },
): VideoGraphResult {
  const { validSceneGraphics, validOverlays, hasExtraPost } = resolvePostStageSpecs(params);
  if (!hasExtraPost) {
    return finalizeSimpleFramedGraph(filterParts, videoOutLabel, audioOutLabel, params, validOverlays);
  }
  const graph = buildFrameGraph({
    frame: params.frame,
    cropVf: params.cropVf,
    assPath: null,
    videoOutLabel,
    filterParts,
    stageLayout: params.stageLayout,
    hasPostSteps: true,
  });
  return finalizeWithPostStage(
    filterParts,
    graph.videoOutLabel,
    audioOutLabel,
    graph.frameInputs,
    graph.stageExtraInputs,
    params,
    validSceneGraphics,
    validOverlays,
  );
}

function finalizeSimplePlainGraph(
  filterParts: string[],
  videoOutLabel: string,
  audioOutLabel: string,
  params: SharedFinalizeParams,
  validOverlays: readonly FfmpegOverlaySpec[],
): VideoGraphResult {
  const hasOverlays = validOverlays.length > 0;
  const prep = params.cropVf ? `${params.cropVf},` : "";
  const tailLabel = hasOverlays ? "[vpreov]" : "[vout]";
  const fittedLabel = params.assPath ? "[vfitout]" : tailLabel;
  filterParts.push(
    `${videoOutLabel}${prep}scale=${params.width}:${params.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${params.width}:${params.height}:(ow-iw)/2:(oh-ih)/2,setsar=1${fittedLabel}`,
  );
  if (params.assPath) {
    filterParts.push(`[vfitout]${assFilterExpr(params.assPath, params.assFontsDir)}${tailLabel}`);
  }
  const ov = appendOverlayFilters(filterParts, "[vpreov]", 1, validOverlays, "[vout]", params.fps);
  return {
    filterComplex: filterParts.join(";"),
    videoOutLabel: hasOverlays ? ov.videoOutLabel : "[vout]",
    audioOutLabel,
    frameInputs: [],
    stageExtraInputs: [],
    sceneGraphicInputs: [],
    overlayInputs: ov.overlayInputs,
  };
}

function buildPlainStageOutput(
  filterParts: string[],
  videoOutLabel: string,
  params: SharedFinalizeParams,
): { stageOutLabel: string; stageExtraInputs: string[] } {
  if (params.stageLayout) {
    const stageRes = appendStageVideoSource(
      filterParts,
      videoOutLabel,
      params.cropVf,
      params.stageLayout,
      params.width,
      params.height,
      1,
    );
    return { stageOutLabel: stageRes.videoOutLabel, stageExtraInputs: stageRes.extraInputs };
  }
  const prep = params.cropVf ? `${params.cropVf},` : "";
  filterParts.push(
    `${videoOutLabel}${prep}scale=${params.width}:${params.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${params.width}:${params.height}:(ow-iw)/2:(oh-ih)/2,setsar=1[vstageout]`,
  );
  return { stageOutLabel: "[vstageout]", stageExtraInputs: [] };
}

function finalizePlainFilterGraph(
  filterParts: string[],
  videoOutLabel: string,
  audioOutLabel: string,
  params: SharedFinalizeParams,
): VideoGraphResult {
  const { validSceneGraphics, validOverlays, hasExtraPost } = resolvePostStageSpecs(params);
  if (!params.stageLayout && !hasExtraPost) {
    return finalizeSimplePlainGraph(filterParts, videoOutLabel, audioOutLabel, params, validOverlays);
  }
  const { stageOutLabel, stageExtraInputs } = buildPlainStageOutput(filterParts, videoOutLabel, params);
  return finalizeWithPostStage(
    filterParts,
    stageOutLabel,
    audioOutLabel,
    [],
    stageExtraInputs,
    params,
    validSceneGraphics,
    validOverlays,
  );
}

function appendFinalSfx(videoGraph: VideoGraphResult, sfx?: readonly FfmpegSfxSpec[]) {
  const sfxFirstIdx =
    1 +
    videoGraph.frameInputs.length +
    videoGraph.stageExtraInputs.length +
    videoGraph.sceneGraphicInputs.length +
    videoGraph.overlayInputs.length +
    (videoGraph.watermarkInput ? 1 : 0) +
    (videoGraph.coverInput ? 1 : 0);
  const sfxParts: string[] = [];
  const sfxRes = appendSfxFilters(sfxParts, videoGraph.audioOutLabel, sfxFirstIdx, sfx);
  if (sfxParts.length === 0) {
    return { ...videoGraph, sfxInputs: [] as string[] };
  }
  return {
    ...videoGraph,
    filterComplex: `${videoGraph.filterComplex};${sfxParts.join(";")}`,
    audioOutLabel: sfxRes.audioOutLabel,
    sfxInputs: sfxRes.sfxInputs,
  };
}


function buildFramingTimelineCropVf(
  framingTimeline: readonly FramingSegment[] | undefined,
  spans: ReadonlyArray<{ srcIn: number; srcOut: number; outIn?: number; outOut?: number }>,
): string | undefined {
  if (!framingTimeline || framingTimeline.length === 0) return undefined;

  const intervals: Array<{ outStart: number; outEnd: number; x: number; y: number; w: number; h: number }> = [];
  if (spans.length === 0) {
    for (const seg of framingTimeline) {
      if (!(seg.endSec > seg.startSec) || seg.window.w < 2 || seg.window.h < 2) continue;
      intervals.push({
        outStart: seg.startSec,
        outEnd: seg.endSec,
        x: Math.max(0, Math.round(seg.window.x)),
        y: Math.max(0, Math.round(seg.window.y)),
        w: Math.max(2, Math.round(seg.window.w / 2) * 2),
        h: Math.max(2, Math.round(seg.window.h / 2) * 2),
      });
    }
  } else {
    let cursor = 0;
    for (const sp of spans) {
      const dur = Math.max(0, sp.srcOut - sp.srcIn);
      const outIn = sp.outIn ?? cursor;
      cursor = sp.outOut ?? outIn + dur;
      for (const seg of framingTimeline) {
        const oStart = Math.max(seg.startSec, sp.srcIn);
        const oEnd = Math.min(seg.endSec, sp.srcOut);
        if (oEnd - oStart <= 1e-6 || seg.window.w < 2 || seg.window.h < 2) continue;
        intervals.push({
          outStart: outIn + (oStart - sp.srcIn),
          outEnd: outIn + (oEnd - sp.srcIn),
          x: Math.max(0, Math.round(seg.window.x)),
          y: Math.max(0, Math.round(seg.window.y)),
          w: Math.max(2, Math.round(seg.window.w / 2) * 2),
          h: Math.max(2, Math.round(seg.window.h / 2) * 2),
        });
      }
    }
  }

  if (intervals.length === 0) return undefined;
  const first = intervals[0]!;
  const allSame = intervals.every(
    (iv) => iv.x === first.x && iv.y === first.y && iv.w === first.w && iv.h === first.h,
  );
  if (allSame) {
    return `crop=${first.w}:${first.h}:${first.x}:${first.y}`;
  }

  let xExpr = `${first.x}`;
  let yExpr = `${first.y}`;
  for (let i = intervals.length - 1; i >= 0; i--) {
    const iv = intervals[i]!;
    const cond = `between(t,${Number(iv.outStart.toFixed(4))},${Number(iv.outEnd.toFixed(4))})`;
    xExpr = `if(${cond},${iv.x},${xExpr})`;
    yExpr = `if(${cond},${iv.y},${yExpr})`;
  }
  return `crop=w=${first.w}:h=${first.h}:x='${xExpr}':y='${yExpr}'`;
}

export function buildFfmpegFilterGraph(params: {
  spans?: ReadonlyArray<{ srcIn: number; srcOut: number; outIn?: number; outOut?: number }>;
  cropVf?: string;
  framingTimeline?: readonly FramingSegment[];
  width: number;
  height: number;
  fps?: number;
  assPath?: string | null;
  assFontsDir?: string | null;
  useConcatDemuxer?: boolean;
  frame?: FrameGraphSpec;
  redactions?: readonly ResolvedRedaction[];
  screenFocus?: readonly ResolvedScreenFocus[];
  sourceSize?: { width: number; height: number };
  colorGradeLutPath?: string | null;
  stageLayout?: FfmpegStageLayoutSpec;
  sceneGraphics?: readonly FfmpegSceneGraphicSpec[];
  overlays?: readonly FfmpegOverlaySpec[];
  watermark?: FfmpegWatermarkSpec;
  coverInVideo?: FfmpegCoverSpec;
  sceneAudioCues?: readonly SceneCue[];
  sfx?: readonly FfmpegSfxSpec[];
  zoomRegions?: readonly ZoomRegion[];
  edlZoom?: EdlZoomParams;
}) {
  const spans = params.spans ?? [];
  const filterParts: string[] = [];
  const initial = appendTrimOrConcatInputs(filterParts, spans, Boolean(params.useConcatDemuxer));
  let videoOutLabel = appendRedactionFilters(filterParts, initial.videoOutLabel, params.redactions, params.sourceSize ?? { width: params.width, height: params.height });
  videoOutLabel = appendScreenFocusFilters(filterParts, videoOutLabel, params.screenFocus, params.sourceSize ?? { width: params.width, height: params.height });

  if (params.colorGradeLutPath) {
    filterParts.push(`${videoOutLabel}lut3d='${escapeFilterPath(params.colorGradeLutPath)}'[vgraded]`);
    videoOutLabel = "[vgraded]";
  }

  const baseAudioLabel = appendSceneAudioVolumeFilters(filterParts, initial.audioOutLabel, params.sceneAudioCues);
  const resolvedCropVf = params.cropVf ?? buildFramingTimelineCropVf(params.framingTimeline, spans);
  const graphParams = resolvedCropVf === params.cropVf ? params : { ...params, cropVf: resolvedCropVf };
  const videoGraph = graphParams.frame
    ? finalizeFramedFilterGraph(filterParts, videoOutLabel, baseAudioLabel, { ...graphParams, frame: graphParams.frame })
    : finalizePlainFilterGraph(filterParts, videoOutLabel, baseAudioLabel, graphParams);

  return appendFinalSfx(videoGraph, params.sfx);
}

interface RenderInputArgParams {
  inputVideo: string;
  concatScriptPath?: string;
  frameInputs?: string[];
  stageExtraInputs?: readonly string[];
  sceneGraphicInputs?: readonly FfmpegTimedImageInput[];
  overlayInputs?: readonly FfmpegOverlayInput[];
  watermarkInput?: string;
  coverInput?: string;
  sfxInputs?: readonly string[];
}

function collectPrimaryInputArgs(params: RenderInputArgParams, fpsStr: string): string[] {
  const inputArgs = params.concatScriptPath
    ? ["-f", "concat", "-safe", "0", "-i", resolve(params.concatScriptPath)]
    : ["-i", resolve(params.inputVideo)];
  const frameArgs = (params.frameInputs ?? []).flatMap((file) => ["-framerate", fpsStr, "-i", resolve(file)]);
  const stageArgs = (params.stageExtraInputs ?? []).flatMap((file) => ["-framerate", fpsStr, "-i", resolve(file)]);
  return [...inputArgs, ...frameArgs, ...stageArgs];
}

function collectPostInputArgs(params: RenderInputArgParams, fpsStr: string): string[] {
  const sceneGraphicArgs = (params.sceneGraphicInputs ?? []).flatMap((item) =>
    item.filePath.toLowerCase().endsWith(".mp4")
      ? ["-i", resolve(item.filePath)]
      : [...(item.loop ? ["-loop", "1"] : []), "-framerate", fpsStr, "-i", resolve(item.filePath)],
  );
  const overlayArgs = (params.overlayInputs ?? []).flatMap((item) =>
    item.isGif
      ? ["-ignore_loop", "0", "-i", resolve(item.filePath)]
      : ["-framerate", fpsStr, "-i", resolve(item.filePath)],
  );
  const watermarkArgs = params.watermarkInput ? ["-framerate", fpsStr, "-i", resolve(params.watermarkInput)] : [];
  const coverArgs = params.coverInput ? ["-framerate", fpsStr, "-i", resolve(params.coverInput)] : [];
  const sfxArgs = (params.sfxInputs ?? []).flatMap((file) => ["-i", resolve(file)]);
  return [...sceneGraphicArgs, ...overlayArgs, ...watermarkArgs, ...coverArgs, ...sfxArgs];
}

/**
 * Pure argv construction for ffmpeg rendering.
 */
export function buildFfmpegRenderArgs(params: {
  inputVideo: string;
  concatScriptPath?: string;
  filterScriptPath: string;
  audioOutLabel: string;
  outPath: string;
  preset?: string;
  crf?: number | string;
  frameInputs?: string[];
  stageExtraInputs?: readonly string[];
  sceneGraphicInputs?: readonly FfmpegTimedImageInput[];
  overlayInputs?: readonly FfmpegOverlayInput[];
  watermarkInput?: string;
  coverInput?: string;
  sfxInputs?: readonly string[];
  fps?: number;
  chunkWindow?: { startSec: number; endSec: number };
}) {
  const fpsStr = String(params.fps ?? 30);
  const preset = params.preset ?? process.env.OSSCLIP_FFMPEG_PRESET ?? "veryfast";
  const crf = params.crf !== undefined ? String(params.crf) : (process.env.OSSCLIP_FFMPEG_CRF ?? "20");

  return [
    "-v", "error", "-y",
    ...collectPrimaryInputArgs(params, fpsStr),
    ...collectPostInputArgs(params, fpsStr),
    "-filter_complex_script", resolve(params.filterScriptPath),
    "-map", "[vout]", "-map", params.audioOutLabel,
    "-c:v", "libx264", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", "-progress", "pipe:1",
    ...(params.chunkWindow ? ["-ss", String(Math.max(0, params.chunkWindow.startSec)), "-t", String(Math.max(0.05, params.chunkWindow.endSec - Math.max(0, params.chunkWindow.startSec))), "-video_track_timescale", "90000", "-avoid_negative_ts", "make_zero"] : []),
    resolve(params.outPath),
  ];
}
