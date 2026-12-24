import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { parseFfmpegProgress } from "@clipyk/core";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { resolveNativeVideoEncoder } from "./ffmpeg-encoder";
import { defaultTheme, frameGeometry } from "@clipyk/core/browser";
import {
  captionThemeFor,
  cardRect,
  colorGradePropsFor,
  overlayBoxForCue,
  overlayCuesFor,
  overlayFits,
  overlayGeometryFor,
  redactionsPropsFor,
  sfxCuesFor,
  showCaptions,
  showWatermark,
} from "@clipyk/scenes";
import type { CoverCompProps } from "./CoverComposition";
import type { ProductionCompProps } from "./ProductionComposition";
import { renderWatermarkPng, resolveCoverInVideoSpec, writeColorGradeLut } from "./ffmpeg-effects";
import {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateFfconcatScript,
  type FfmpegOverlaySpec,
  type FfmpegSfxSpec,
  type FfmpegStageLayoutSpec,
} from "./ffmpeg-filtergraph";
import { ensureBehindSpeakerMatte } from "./ffmpeg-matte";
import { ensureRelitSourceVideo } from "./ffmpeg-relight";
import { rasterizeSceneGraphics } from "./ffmpeg-scenes";
import { graphicsOff, visibleSceneCues } from "./graphics-visibility";
import { needsStageLayoutGraph, preparePipMasks } from "./ffmpeg-stage";
import { assFilterExpr } from "./ffmpeg-filtergraph-post";
import { generateAssSubtitles, generateCoverAss, resolveCaptionFontsDir } from "./ffmpeg-subtitles";
import { rasterizeSvgOverlays } from "./ffmpeg-svg";
import { ensureFrameAssets } from "./frame-assets";
import type { RenderJobOptions } from "./render-options";
import type { FrameGraphSpec } from "./ffmpeg-filtergraph";

export {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateFfconcatScript,
} from "./ffmpeg-filtergraph";
export { generateAssSubtitles, generateCoverAss } from "./ffmpeg-subtitles";

/**
 * Update render progress from an incoming chunk of ffmpeg's `-progress` stream.
 */
export function parseFfmpegRenderProgress(
  carry: string,
  chunk: string,
  totalDurationSec: number,
): { carry: string; progress?: number } {
  const text = carry + chunk;
  const lastNewline = text.lastIndexOf("\n");
  if (lastNewline < 0) return { carry: text };
  const nextCarry = text.slice(lastNewline + 1);
  const parsed = parseFfmpegProgress(text.slice(0, lastNewline + 1));
  if (parsed.outTimeSec === undefined || !Number.isFinite(parsed.outTimeSec)) {
    return { carry: nextCarry };
  }
  const duration = Math.max(0.1, totalDurationSec);
  const pct = Math.min(0.99, Math.max(0, parsed.outTimeSec / duration));
  return { carry: nextCarry, progress: pct };
}

function toPixelOverlaySpec(
  filePath: string,
  cue: { atSec: number; endSec: number; look: "overlay" | "card"; rect?: unknown },
  rect: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
): FfmpegOverlaySpec {
  const align: "bottom" | "center" = cue.look === "overlay" && !cue.rect ? "bottom" : "center";
  return {
    filePath,
    atSec: cue.atSec,
    endSec: cue.endSec,
    look: cue.look,
    align,
    x: Math.round(rect.x * width),
    y: Math.round(rect.y * height),
    w: Math.round(rect.w * width),
    h: Math.round(rect.h * height),
  };
}

function resolveFfmpegSfxSpecs(props: ProductionCompProps, publicDir: string): FfmpegSfxSpec[] {
  const cues = sfxCuesFor(props.sfxCues);
  const out: FfmpegSfxSpec[] = [];
  for (const c of cues) {
    const filePath = isAbsolute(c.soundFile) ? c.soundFile : join(publicDir, c.soundFile);
    if (!existsSync(filePath)) continue;
    out.push({ filePath, atSec: c.atSec, gain: c.gain });
  }
  return out;
}

function resolveOverlayRect(
  cue: ReturnType<typeof overlayCuesFor>[number],
  fps: number,
  frameSize: { width: number; height: number },
  geom: ReturnType<typeof overlayGeometryFor>,
) {
  if (cue.rect) return cue.rect;
  if (cue.look === "card") return cardRect(frameSize);
  const box = overlayBoxForCue(
    cue,
    fps,
    frameSize,
    geom.captionTopAt,
    geom.graphicRectAt,
    geom.captionBottomAt,
  );
  return overlayFits(box, frameSize) ? box : null;
}

function resolveOneFfmpegOverlay(
  cue: ReturnType<typeof overlayCuesFor>[number],
  publicDir: string,
  fps: number,
  frameSize: { width: number; height: number },
  geom: ReturnType<typeof overlayGeometryFor>,
): FfmpegOverlaySpec | null {
  const filePath = isAbsolute(cue.file) ? cue.file : join(publicDir, cue.file);
  if (!existsSync(filePath)) return null;
  const rect = resolveOverlayRect(cue, fps, frameSize, geom);
  return rect ? toPixelOverlaySpec(filePath, cue, rect, frameSize.width, frameSize.height) : null;
}

function buildOverlayGeometryArgs(
  props: ProductionCompProps,
  frame: { width: number; height: number },
) {
  const captionTheme = captionThemeFor(props.captionTheme);
  return {
    captionLines: props.captionLines ?? [],
    sceneCues: props.sceneCues ?? [],
    sourceTextRegions: props.sourceTextRegions ?? [],
    captionsHidden: props.captionsHidden,
    frame,
    captionTheme: captionTheme !== "default" ? captionTheme : undefined,
    face: props.face,
    watermark: showWatermark(props.watermark),
  };
}

function resolveFfmpegOverlaySpecs(
  props: ProductionCompProps,
  publicDir: string,
  width: number,
  height: number,
): FfmpegOverlaySpec[] {
  const resolved = overlayCuesFor(props.overlayCues);
  if (resolved.length === 0) return [];
  const frameSize = { width, height };
  const geom = overlayGeometryFor(buildOverlayGeometryArgs(props, frameSize));
  const fps = props.settings?.fps ?? 30;
  return resolved
    .map((cue) => resolveOneFfmpegOverlay(cue, publicDir, fps, frameSize, geom))
    .filter((spec): spec is FfmpegOverlaySpec => spec !== null);
}

function resolveInputVideo(videoFileName: string, publicDir: string): string {
  const direct = isAbsolute(videoFileName) ? videoFileName : join(publicDir, videoFileName);
  if (existsSync(direct)) return direct;
  const mezz = join(publicDir, "mezzanine.mp4");
  if (existsSync(mezz)) return mezz;
  const fallback = join(publicDir, "video.mp4");
  return existsSync(fallback) ? fallback : direct;
}

async function prepareAssFile(
  props: ProductionCompProps,
  publicDir: string,
  width: number,
  height: number,
  cardWindows: ReadonlyArray<{ start: number; end: number }>,
): Promise<{ assPath: string | null; assFontsDir?: string }> {
  if (
    !showCaptions(props.captionsHidden) ||
    !props.captionLines ||
    props.captionLines.length === 0
  ) {
    return { assPath: null };
  }
  const assPath = join(publicDir, "subtitles.ass");
  const assContent = generateAssSubtitles(props.captionLines, width, height, props.theme, {
    cues: props.sceneCues,
    ctaKeyword: props.ctaKeyword,
    ctaWindow: props.ctaWindow,
    sourceTextRegions: props.sourceTextRegions,
    hideDuring: cardWindows.length > 0 ? cardWindows : undefined,
    captionTheme: props.captionTheme,
    face: props.face,
    watermark: showWatermark(props.watermark),
    sourceFit: props.sourceFit,
    sourceSize: props.sourceSize,
  });
  await writeFile(assPath, assContent, "utf8");
  const assFontsDir = resolveCaptionFontsDir(publicDir, props.captionLines);
  return { assPath, assFontsDir };
}

async function prepareConcatScript(
  inputVideo: string,
  spans: ReadonlyArray<{ srcIn: number; srcOut: number }>,
  publicDir: string,
): Promise<string | undefined> {
  if (spans.length === 0) return undefined;
  const concatScriptPath = join(publicDir, "concat_list.txt");
  await writeFile(concatScriptPath, generateFfconcatScript(inputVideo, spans), "utf8");
  return concatScriptPath;
}

async function prepareFrameSpec(
  props: ProductionCompProps,
  publicDir: string,
  width: number,
  height: number,
  ffmpegBin: string,
): Promise<FrameGraphSpec | undefined> {
  if (!props.frameStyle) return undefined;
  const geometry = frameGeometry(props.frameStyle, { width, height }, props.sourceSize);
  const assets = await ensureFrameAssets(
    { style: props.frameStyle, geometry, themeBg: props.theme?.bg ?? "#0B0B0E" },
    publicDir,
    ffmpegBin,
  );
  return {
    geometry,
    background: join(publicDir, assets.background),
    mask: assets.mask ? join(publicDir, assets.mask) : undefined,
    shadow: assets.shadow ? join(publicDir, assets.shadow) : undefined,
    border: assets.border ? join(publicDir, assets.border) : undefined,
  };
}

async function prepareStageLayoutSpec(
  props: ProductionCompProps,
  publicDir: string,
  stageWidth: number,
  stageHeight: number,
): Promise<FfmpegStageLayoutSpec | undefined> {
  const cues = props.sceneCues ?? [];
  if (!needsStageLayoutGraph(cues)) return undefined;
  const pipMaskPaths = await preparePipMasks(
    cues,
    { width: stageWidth, height: stageHeight },
    publicDir,
  );
  return {
    cues,
    themeBg: props.theme?.bg ?? defaultTheme.bg,
    face: props.face,
    sourceFit: props.sourceFit,
    sourceSize: props.sourceSize,
    pipMaskPaths,
  };
}

function attachProgressReader(
  child: ReturnType<typeof spawn>,
  totalDurationSec?: number,
  onProgress?: (pct: number) => void,
): void {
  if (!onProgress || totalDurationSec === undefined) return;
  let carry = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    const res = parseFfmpegRenderProgress(carry, chunk.toString(), totalDurationSec);
    carry = res.carry;
    if (res.progress !== undefined) onProgress(res.progress);
  });
}

function spawnFfmpegProcess(
  ffmpegBin: string,
  ffmpegArgs: string[],
  opts: {
    errorPrefix: string;
    totalDurationSec?: number;
    onProgress?: (pct: number) => void;
    cancelSignal?: (cancel: () => void) => void;
  },
): Promise<void> {
  return new Promise<void>((resolvePromise, rejectPromise) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(ffmpegBin, ffmpegArgs, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      rejectPromise(new Error(`ffmpeg spawn failed: ${(err as Error).message}`));
      return;
    }

    opts.cancelSignal?.(() => {
      child.kill("SIGKILL");
      rejectPromise(new Error("render cancelled"));
    });

    let stderrOutput = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrOutput += chunk.toString();
    });
    attachProgressReader(child, opts.totalDurationSec, opts.onProgress);

    child.on("error", (err) => {
      rejectPromise(new Error(`ffmpeg spawn failed: ${err.message}`));
    });
    child.on("close", (code) => {
      if (code === 0) {
        opts.onProgress?.(1.0);
        resolvePromise();
      } else {
        rejectPromise(new Error(`${opts.errorPrefix} (exit code ${code}): ${stderrOutput}`));
      }
    });
  });
}

function scaledEvenDimension(base: number | undefined, fallback: number, scale: number): number {
  return Math.max(2, 2 * Math.round(((base || fallback) * scale) / 2));
}

function resolveRenderDimensions(props: ProductionCompProps, opts: RenderJobOptions) {
  const scale = opts.scale ?? 1;
  const settings = props.settings;
  return {
    width: scaledEvenDimension(settings?.width, 1920, scale),
    height: scaledEvenDimension(settings?.height, 1080, scale),
    fps: settings?.fps ?? 30,
    spans: props.spans ?? [],
    ffmpegBin: resolveFfmpegBin(opts.ffmpegPath),
    theme: props.theme ?? defaultTheme,
  };
}

function nonEmptyOrUndefined<T>(items: T[]): T[] | undefined {
  return items.length > 0 ? items : undefined;
}

async function prepareStageAndMatte(
  props: ProductionCompProps,
  publicDir: string,
  dims: ReturnType<typeof resolveRenderDimensions>,
  inputVideo: string,
  frame: FrameGraphSpec | undefined,
) {
  const stageW = frame ? frame.geometry.content.width : dims.width;
  const stageH = frame ? frame.geometry.content.height : dims.height;
  const [stageLayout, behindSpeakerMatte] = await Promise.all([
    prepareStageLayoutSpec(props, publicDir, stageW, stageH),
    ensureBehindSpeakerMatte({
      sourcePath: inputVideo,
      spans: dims.spans.map((s) => ({ start: s.srcIn, end: s.srcOut })),
      cues: props.sceneCues ?? [],
      publicDir,
      fps: dims.fps,
      width: stageW,
      height: stageH,
      face: props.face ?? undefined,
      ffmpegBin: dims.ffmpegBin,
    }),
  ]);
  return { stageLayout, behindSpeakerMatte };
}

async function prepareRenderInputs(
  props: ProductionCompProps,
  opts: RenderJobOptions,
  dims: ReturnType<typeof resolveRenderDimensions>,
  inputVideo: string,
) {
  const { width, height, fps, spans, ffmpegBin, theme } = dims;
  const rawOverlaySpecs = resolveFfmpegOverlaySpecs(props, opts.publicDir, width, height);
  const cardWindows = rawOverlaySpecs
    .filter((o) => o.look === "card")
    .map((o) => ({ start: o.atSec, end: o.endSec }));
  const validGrade = colorGradePropsFor(props.colorGrade);
  const customLutPath =
    typeof props.colorGradeLutFile === "string" && props.colorGradeLutFile.length > 0
      ? join(opts.publicDir, props.colorGradeLutFile)
      : null;
  const resolveColorGradeLutPath = () => {
    if (customLutPath !== null && existsSync(customLutPath)) return Promise.resolve(customLutPath);
    return validGrade ? writeColorGradeLut(validGrade, opts.publicDir) : Promise.resolve(null);
  };

  const [
    assRes,
    concatScriptPath,
    frame,
    overlaySpecs,
    sceneGraphics,
    colorGradeLutPath,
    watermark,
  ] = await Promise.all([
    prepareAssFile(props, opts.publicDir, width, height, cardWindows),
    prepareConcatScript(inputVideo, spans, opts.publicDir),
    prepareFrameSpec(props, opts.publicDir, width, height, ffmpegBin),
    rasterizeSvgOverlays(rawOverlaySpecs, opts.publicDir),
    rasterizeSceneGraphics(
      props.sceneCues ?? [],
      theme,
      { width, height },
      opts.publicDir,
      props.graphicsHidden,
      ffmpegBin,
    ),
    resolveColorGradeLutPath(),
    showWatermark(props.watermark)
      ? renderWatermarkPng(theme, { width, height }, opts.publicDir)
      : Promise.resolve(undefined),
  ]);

  const { stageLayout, behindSpeakerMatte } = await prepareStageAndMatte(
    props,
    opts.publicDir,
    dims,
    inputVideo,
    frame,
  );

  return {
    assRes,
    concatScriptPath,
    frame,
    overlaySpecs: nonEmptyOrUndefined(overlaySpecs),
    sceneGraphics: nonEmptyOrUndefined(sceneGraphics),
    colorGradeLutPath,
    watermark,
    stageLayout,
    behindSpeakerMatte,
    redactions: props.redactions ? redactionsPropsFor(props.redactions) : undefined,
    sfxSpecs: nonEmptyOrUndefined(resolveFfmpegSfxSpecs(props, opts.publicDir)),
    coverInVideo: resolveCoverInVideoSpec(props.coverInVideo, opts.publicDir, fps) ?? undefined,
  };
}

export async function renderProductionFfmpeg(
  rawProps: ProductionCompProps,
  opts: RenderJobOptions,
): Promise<void> {
  opts.onPhase?.("rendering");
  const hideGraphics = graphicsOff(rawProps.graphicsHidden);
  const props: ProductionCompProps = hideGraphics
    ? {
        ...rawProps,
        sceneCues: visibleSceneCues(
          rawProps.sceneCues ?? [],
          true,
        ) as ProductionCompProps["sceneCues"],
        overlayCues: undefined,
      }
    : rawProps;
  const rawInputVideo = resolveInputVideo(props.videoFileName, opts.publicDir);
  const dims = resolveRenderDimensions(props, opts);
  const relitVideo = await ensureRelitSourceVideo({
    sourcePath: rawInputVideo,
    relight: props.relight,
    publicDir: opts.publicDir,
    ffmpegBin: dims.ffmpegBin,
  });
  const inputVideo = relitVideo ?? rawInputVideo;
  const prepared = await prepareRenderInputs(props, opts, dims, inputVideo);

  const graph = buildFfmpegFilterGraph({
    spans: dims.spans,
    cropVf: props.cropVf,
    framingTimeline: props.framingTimeline,
    width: dims.width,
    height: dims.height,
    fps: dims.fps,
    assPath: prepared.assRes.assPath,
    assFontsDir: prepared.assRes.assFontsDir,
    useConcatDemuxer: dims.spans.length > 0,
    frame: prepared.frame,
    redactions: prepared.redactions,
    screenFocus: props.screenFocus,
    sourceSize: props.sourceSize,
    colorGradeLutPath: prepared.colorGradeLutPath,
    stageLayout: prepared.stageLayout,
    sceneGraphics: prepared.sceneGraphics,
    behindSpeakerMatte: prepared.behindSpeakerMatte,
    zoomRegions: props.zoomRegions,
    edlZoom: {
      spans: props.spans,
      zoomPlan: props.zoomPlan,
      punch: props.punch,
      staticCamera: props.staticCamera,
      sourceFit: props.sourceFit,
    },
    overlays: prepared.overlaySpecs,
    watermark: prepared.watermark,
    coverInVideo: prepared.coverInVideo,
    sceneAudioCues: props.sceneCues,
    sfx: prepared.sfxSpecs,
  });

  const filterScriptPath = join(opts.publicDir, "filter_complex.txt");
  await writeFile(filterScriptPath, graph.filterComplex, "utf8");

  const ffmpegArgs = buildFfmpegRenderArgs({
    inputVideo,
    concatScriptPath: prepared.concatScriptPath,
    filterScriptPath,
    audioOutLabel: graph.audioOutLabel,
    outPath: opts.outPath,
    preset: opts.preset,
    crf: opts.crf,
    videoEncoder: resolveNativeVideoEncoder(dims.ffmpegBin, { preset: opts.preset, crf: opts.crf }),
    frameInputs: graph.frameInputs,
    stageExtraInputs: graph.stageExtraInputs,
    sceneGraphicInputs: graph.sceneGraphicInputs,
    overlayInputs: graph.overlayInputs,
    watermarkInput: graph.watermarkInput,
    coverInput: graph.coverInput,
    sfxInputs: graph.sfxInputs,
    fps: dims.fps,
    chunkWindow: opts.chunkWindow,
  });

  return spawnFfmpegProcess(dims.ffmpegBin, ffmpegArgs, {
    errorPrefix: "ffmpeg render failed",
    totalDurationSec: opts.chunkWindow
      ? Math.max(0.05, opts.chunkWindow.endSec - Math.max(0, opts.chunkWindow.startSec))
      : props.outputDurationSec || 1,
    onProgress: opts.onProgress,
    cancelSignal: opts.cancelSignal,
  });
}

/**
 * Native FFmpeg cover renderer.
 */
export async function renderCoverFfmpeg(
  props: CoverCompProps,
  opts: { publicDir: string; outPath: string },
): Promise<void> {
  const src = isAbsolute(props.frameFileName)
    ? props.frameFileName
    : join(opts.publicDir, props.frameFileName);
  if (!existsSync(src)) {
    throw new Error(`cover frame not found: ${src}`);
  }

  const words = props.text.trim().split(/\s+/).filter(Boolean);
  const ffmpegBin = resolveFfmpegBin();

  if (words.length === 0) {
    const bareArgs = [
      "-v",
      "error",
      "-y",
      "-i",
      resolve(src),
      "-frames:v",
      "1",
      resolve(opts.outPath),
    ];
    return spawnFfmpegProcess(ffmpegBin, bareArgs, { errorPrefix: "ffmpeg cover render failed" });
  }

  const assPath = join(opts.publicDir, "cover.ass");
  await writeFile(assPath, generateCoverAss(props), "utf8");

  const vf = [
    "geq=r='r(X,Y)*(1-(0.15+0.40*(Y/H)))':g='g(X,Y)*(1-(0.15+0.40*(Y/H)))':b='b(X,Y)*(1-(0.15+0.40*(Y/H)))'",
    assFilterExpr(assPath),
  ].join(",");

  const bannerArgs = [
    "-v",
    "error",
    "-y",
    "-i",
    resolve(src),
    "-frames:v",
    "1",
    "-vf",
    vf,
    resolve(opts.outPath),
  ];
  return spawnFfmpegProcess(ffmpegBin, bannerArgs, { errorPrefix: "ffmpeg cover render failed" });
}
