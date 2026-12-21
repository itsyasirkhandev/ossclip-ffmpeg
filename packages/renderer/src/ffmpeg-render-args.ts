import { resolve } from "node:path";
import type { NativeVideoEncoder } from "./ffmpeg-encoder";
export interface FfmpegOverlayInput {
  filePath: string;
  isGif: boolean;
}

export interface FfmpegTimedImageInput {
  filePath: string;
  loop: boolean;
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
  const frameArgs = (params.frameInputs ?? []).flatMap((file) => [
    "-framerate",
    fpsStr,
    "-i",
    resolve(file),
  ]);
  const stageArgs = (params.stageExtraInputs ?? []).flatMap((file) => [
    "-framerate",
    fpsStr,
    "-i",
    resolve(file),
  ]);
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
  const watermarkArgs = params.watermarkInput
    ? ["-framerate", fpsStr, "-i", resolve(params.watermarkInput)]
    : [];
  const coverArgs = params.coverInput
    ? ["-framerate", fpsStr, "-i", resolve(params.coverInput)]
    : [];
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
  videoEncoder?: NativeVideoEncoder;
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
  const preset = params.preset ?? process.env.CLIPYK_FFMPEG_PRESET ?? "veryfast";
  const crf =
    params.crf !== undefined ? String(params.crf) : (process.env.CLIPYK_FFMPEG_CRF ?? "20");

  return [
    "-v",
    "error",
    "-y",
    ...collectPrimaryInputArgs(params, fpsStr),
    ...collectPostInputArgs(params, fpsStr),
    "-filter_complex_script",
    resolve(params.filterScriptPath),
    "-map",
    "[vout]",
    "-map",
    params.audioOutLabel,
    ...(params.videoEncoder === "h264_videotoolbox"
      ? ["-c:v", "h264_videotoolbox", "-q:v", "65", "-allow_sw", "1", "-pix_fmt", "yuv420p"]
      : ["-c:v", "libx264", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p"]),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-progress",
    "pipe:1",
    ...(params.chunkWindow
      ? [
          "-ss",
          String(Math.max(0, params.chunkWindow.startSec)),
          "-t",
          String(
            Math.max(0.05, params.chunkWindow.endSec - Math.max(0, params.chunkWindow.startSec)),
          ),
          "-video_track_timescale",
          "90000",
          "-avoid_negative_ts",
          "make_zero",
        ]
      : []),
    resolve(params.outPath),
  ];
}
