import type { RenderJobOptions } from "./render-options";
import type { ProductionCompProps } from "./ProductionComposition";
import type { CoverCompProps } from "./CoverComposition";
import { renderProductionFfmpeg, renderCoverFfmpeg } from "./ffmpeg-renderer";

export type { ProductionCompProps } from "./ProductionComposition";
export type { CoverCompProps } from "./CoverComposition";
export type {
  CancelSignal,
  CancelSignalHandle,
  RenderJobOptions,
  RenderPhase,
} from "./render-options";
export { DEFAULT_OFFTHREAD_VIDEO_CACHE_BYTES, makeCancelSignal } from "./render-options";

export {
  renderProductionFfmpeg,
  renderCoverFfmpeg,
  generateAssSubtitles,
  generateCoverAss,
  parseFfmpegRenderProgress,
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateFfconcatScript,
} from "./ffmpeg-renderer";

/** Render a full production video using clipyk's native FFmpeg + Skia/Yoga pipeline. */
export async function renderProduction(
  props: ProductionCompProps,
  opts: RenderJobOptions,
): Promise<void> {
  opts.onPhase?.("rendering");
  await renderProductionFfmpeg(props, opts);
}

/** Render the cover still (1080x1920 JPEG) via clipyk's native FFmpeg pipeline. */
export async function renderCover(
  props: CoverCompProps,
  opts: { publicDir: string; outPath: string; browserExecutable?: string },
): Promise<void> {
  await renderCoverFfmpeg(props, opts);
}

export { renderIsometricDiagramSvg } from "./isometric-diagram-svg";
export {
  buildFfmpegRawPipeArgs,
  rasterizeIsometricDiagramPng,
  renderIsometricDiagramClip,
  type RenderIsometricDiagramOptions,
} from "./isometric-diagram-render";
export {
  encodeFramesWithFfmpeg,
  pumpFramesToStream,
  runFfmpegFramePipe,
  type EncodeFramesFfmpegOptions,
  type EncodeFramesFfmpegResult,
  type FfmpegPipeRunOptions,
  type RawPipeFrameInput,
} from "./ffmpeg-pipe-encoder";
export {
  computeMotionFrameSchedule,
  drawMotionFrame,
  rasterizeMotionPng,
  renderMotionContactSheetPng,
  renderMotionVideo,
  type RenderMotionOptions,
} from "./motion-canvas";
export { encodeMonoWav16, synthesizeMotionSfx } from "./motion-sfx";
export {
  buildLightLeakFilterSegment,
  computeLightLeakEnvelope,
  renderLightLeakFrameRgba,
  type LightLeakOptions,
  type LightLeakWindow,
} from "./ffmpeg-light-leaks";
export {
  blendFramesLinearLight,
  buildShutterMotionBlurFilter,
  linearToSrgb,
  srgbToLinear,
  type MotionBlurWindow,
  type ShutterMotionBlurOptions,
} from "./ffmpeg-motion-blur";

// Studio Motion, Audio Intelligence, Post-Processing, Parallel Worker, and Typography/Emoji Engines
export {
  SPRING_PRESETS,
  applyCameraTransform,
  evaluateCamera2D,
  renderFrameWithMotionBlur,
  solveSpring,
  springValue,
  type Camera2DState,
  type CameraKeyframe,
  type HandheldShakeConfig,
  type SpringConfig,
  type SpringRangeConfig,
  type SubframeMotionBlurOptions,
} from "./motion-engine";
export {
  analyzeAudioIntelligence,
  classifyFormantMouths,
  computeFftBandsFromPcm,
  decodeAudioMonoPcm,
  extractWordTimestamps,
  fftRadix2,
  rasterizeMouthCues,
  runRhubarbLipSync,
  type AnalyzeAudioOptions,
  type AudioFrameBands,
  type AudioIntelligenceResult,
  type MouthCue,
  type MouthShape,
  type WordTimestamp,
} from "./audio-intelligence";
export {
  applyPostProcessPass,
  buildPostProcessFilterGraph,
  type CinematicGradePreset,
  type PostProcessOptions,
} from "./post-process";
export {
  partitionFrameRanges,
  readParallelWorkerArgs,
  renderParallelVideo,
  type ParallelRenderOptions,
  type ParallelRenderSummary,
  type ParallelWorkerPayload,
  type ParallelWorkerResult,
} from "./parallel-render";
export {
  CLIPYK_FONTS,
  drawTextWithEmojis,
  drawVectorEmoji,
  measureRichTextWidth,
  parseRichTextRuns,
  registerClipykFonts,
  type DrawRichTextOptions,
  type RichTextRun,
  type SupportedVectorEmoji,
} from "./typography-emoji";
export {
  drawRichKineticText,
  ensurePretextCanvasShim,
  layoutRichKineticLines,
  measureRichKineticForYoga,
  prepareRichKineticText,
  type DrawRichKineticOptions,
  type KineticPositionedFragment,
  type KineticPositionedLine,
  type PreparedRichKineticBlock,
  type RichKineticLayout,
  type RichKineticRun,
} from "./pretext-kinetic";
export {
  activeCueIds,
  createTimeline,
  evaluateCue,
  evaluateStagger,
  type CompiledTimeline,
  type CueEvaluation,
  type ResolvedTimelineCue,
  type StaggerEvaluation,
  type StaggerOptions,
  type StaggerOrder,
  type TimelineCueSpec,
  type TimelineSpec,
} from "./timeline-orchestrator";
export {
  MESH_GRADIENT_PRESETS,
  drawMeshGradient,
  type DrawMeshGradientOptions,
  type MeshGradientOrb,
  type MeshGradientPreset,
  type MeshGradientPresetName,
} from "./mesh-gradient";

export {
  drawTakumiToCanvas,
  measureTakumiNode,
  renderTakumiPng,
  renderTakumiRgba,
  renderTakumiSvg,
  type DrawTakumiOptions,
  type TakumiRenderOptions,
} from "./takumi-scene";
export {
  createInProcessMp4Encoder,
  encodeFramesWithWebCodecs,
  type EncodeFramesWebCodecsOptions,
  type FrameInput,
  type InProcessMp4Encoder,
  type WebCodecsMp4Options,
} from "./webcodecs-encoder";

export { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
