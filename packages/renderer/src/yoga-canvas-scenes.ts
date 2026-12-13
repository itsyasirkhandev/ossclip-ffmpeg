import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createCanvas, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import type { SceneComponentId, SceneCue, Theme } from "@ossclip/core/browser";
import { fitScale, graphicSlotFor } from "@ossclip/scenes/geometry";
import { resolveFfmpegBin } from "./ffmpeg-bin";
import { compensateEdits } from "./ffmpeg-scene-svg-utils";
import { buildFfmpegRawPipeArgs } from "./isometric-diagram-render";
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

const ANIMATED_GRAPHIC_ONLY_COMPONENTS = new Set<SceneComponentId>([
  "MetricChart",
  "UploadProgress",
  "ValidationChecklist",
  "FlowDiagram",
  "TerminalMock",
  "CodeCard",
  "SplitCompare",
  "BulletList",
  "ChatMock",
  "StrikethroughReveal",
  "AnnotationSpotlight",
]);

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
};

export interface RenderSceneClipOptions {
  readonly ffmpegPath?: string;
  readonly workDir?: string;
  readonly fps?: number;
  readonly preset?: string;
  readonly crf?: number;
}

function isRenderableCue(cue: SceneCue): boolean {
  return cue.kind !== "plain" && Boolean(cue.component) && Boolean(cue.props) && cue.component !== "IsometricDiagram";
}

export function isAnimatedGraphicOnlyCue(cue: SceneCue): boolean {
  if (!isRenderableCue(cue) || cue.layout !== "graphic-only") return false;
  if (!ANIMATED_GRAPHIC_ONLY_COMPONENTS.has(cue.component!)) return false;
  return cue.endSec - cue.startSec >= 0.4;
}

function snapSlotDim(raw: number, even: boolean): number {
  return even ? Math.max(2, Math.round(raw / 2) * 2) : Math.max(1, Math.round(raw));
}

function resolveSlotGeometry(cue: SceneCue, frame: { width: number; height: number }, evenDimensions: boolean) {
  const slot = graphicSlotFor(cue, frame);
  const slotW = snapSlotDim(slot.w * frame.width, evenDimensions);
  const slotH = snapSlotDim(slot.h * frame.height, evenDimensions);
  const padPx = OVER_VIDEO_LAYOUTS.has(cue.layout) ? Math.min(24, Math.round(slotH * 0.12)) : 0;
  const innerBox = { widthPx: Math.max(1, slotW - padPx * 2), heightPx: Math.max(1, slotH - padPx * 2) };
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
  const image = await loadOptionalImage(screenshotDataUri);
  return { geo, canvas, ctx, measureCtx, image };
}

function drawCueToContext(
  ctx: SKRSContext2D,
  measureCtx: SKRSContext2D,
  cue: SceneCue,
  theme: Theme,
  geo: ReturnType<typeof resolveSlotGeometry>,
  progress: number,
  opaqueBackground: boolean,
  image?: Image,
): void {
  const renderer = COMPONENT_RENDERERS[cue.component!];
  if (!renderer) return;
  const props = cue.props ?? {};

  ctx.clearRect(0, 0, geo.slotW, geo.slotH);
  if (opaqueBackground) {
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, geo.slotW, geo.slotH);
  }

  const fullHeight = renderer({
    ctx: measureCtx,
    props,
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

  ctx.save();
  ctx.translate(geo.slotW / 2, geo.slotH / 2);
  ctx.scale(effectiveScale, effectiveScale);
  ctx.translate(-geo.layoutW / 2, -fullHeight / 2);
  renderer({ ctx, props, theme, width: geo.layoutW, height: geo.layoutH, edits: geo.edits, image, progress });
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
  const { geo, canvas, ctx, measureCtx, image } = await prepareSceneRenderContext(cue, frame, false, screenshotDataUri);
  drawCueToContext(ctx, measureCtx, cue, theme, geo, clamp01(progress), false, image);
  return canvas.toBuffer("image/png");
}

function attachFfmpegExitPromise(child: ChildProcess, ffmpegBin: string, readStderr: () => string): Promise<void> {
  return new Promise<void>((resolveExit, rejectExit) => {
    child.once("error", (err) => rejectExit(new Error(`${ffmpegBin} start error: ${err.message}`)));
    child.once("close", (code) => {
      if (code === 0) {
        resolveExit();
        return;
      }
      rejectExit(new Error(`${ffmpegBin} failed (${code ?? "unknown"}):\n${readStderr().slice(-2000)}`));
    });
  });
}

interface ScenePipeState {
  readonly ctx: SKRSContext2D;
  readonly canvas: ReturnType<typeof createCanvas>;
  readonly measureCtx: SKRSContext2D;
  readonly cue: SceneCue;
  readonly theme: Theme;
  readonly geo: ReturnType<typeof resolveSlotGeometry>;
  readonly fps: number;
  readonly totalFrames: number;
  readonly animSec: number;
  readonly stdin: NodeJS.WritableStream;
  readonly getWriteError: () => Error | undefined;
  readonly image?: Image;
}

async function writeSceneFrameAt(state: ScenePipeState, frameIdx: number): Promise<void> {
  if (frameIdx >= state.totalFrames) return;
  const streamErr = state.getWriteError();
  if (streamErr) throw streamErr;
  const progress = clamp01(frameIdx / state.fps / state.animSec);
  drawCueToContext(state.ctx, state.measureCtx, state.cue, state.theme, state.geo, progress, true, state.image);
  if (!state.stdin.write(state.canvas.data())) {
    await once(state.stdin, "drain");
  }
  return writeSceneFrameAt(state, frameIdx + 1);
}

async function pipeAllSceneFrames(
  state: Omit<ScenePipeState, "totalFrames" | "animSec">,
  durationSec: number,
): Promise<void> {
  const totalFrames = Math.max(1, Math.round(durationSec * state.fps));
  const animSec = Math.min(1.1, Math.max(0.35, durationSec * 0.55));
  await writeSceneFrameAt({ ...state, totalFrames, animSec }, 0);
  state.stdin.end();
}

function openSceneEncoderProcess(
  width: number,
  height: number,
  fps: number,
  tmpPath: string,
  opts?: RenderSceneClipOptions,
) {
  const bin = resolveFfmpegBin(opts?.ffmpegPath);
  const args = buildFfmpegRawPipeArgs(width, height, fps, tmpPath, opts?.preset ?? "ultrafast", opts?.crf ?? 14);
  const proc = spawn(bin, args, {
    stdio: ["pipe", "ignore", "pipe"],
    ...(opts?.workDir !== undefined ? { cwd: opts.workDir } : {}),
  });
  let stderr = "";
  let pipeError: Error | undefined;
  proc.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  proc.stdin.on("error", (err) => { pipeError = err; });
  return {
    proc,
    done: attachFfmpegExitPromise(proc, bin, () => stderr),
    getWriteError: () => pipeError,
  };
}

export async function renderSceneGraphicClip(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  outPath: string,
  screenshotDataUri?: string,
  opts?: RenderSceneClipOptions,
): Promise<string> {
  if (!isRenderableCue(cue)) {
    throw new Error(`renderSceneGraphicClip does not handle component "${cue.component ?? "none"}"`);
  }

  const resolvedOut = resolve(outPath);
  await mkdir(dirname(resolvedOut), { recursive: true });
  const fps = opts?.fps ?? 30;
  const durationSec = Math.max(0.2, cue.endSec - cue.startSec);
  const { geo, canvas, ctx, measureCtx, image } = await prepareSceneRenderContext(cue, frame, true, screenshotDataUri);

  const tmpPath = `${resolvedOut}.tmp.${process.pid}.mp4`;
  const encoder = openSceneEncoderProcess(geo.slotW, geo.slotH, fps, tmpPath, opts);

  try {
    await pipeAllSceneFrames({ ctx, canvas, measureCtx, cue, theme, geo, fps, stdin: encoder.proc.stdin, getWriteError: encoder.getWriteError, image }, durationSec);
    await encoder.done;
    await rename(tmpPath, resolvedOut);
  } catch (err) {
    encoder.proc.kill("SIGTERM");
    await encoder.done.catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }
  return resolvedOut;
}
