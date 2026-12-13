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
  drawChatMock,
  drawFlowDiagram,
  drawRuleCard,
  drawScreenshotFrame,
  drawStatCard,
  drawStrikethroughReveal,
  drawTerminalMock,
  drawTitleCard,
  type YogaCanvasRenderContext,
} from "./yoga-canvas-cards";
import {
  drawAnnotationSpotlight,
  drawCodeCard,
  drawKeyShortcut,
  drawMetricChart,
  drawSplitCompare,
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

export function isAnimatedGraphicOnlyCue(cue: SceneCue): boolean {
  if (cue.kind === "plain" || !cue.component || !cue.props) return false;
  if (cue.layout !== "graphic-only") return false;
  if (!ANIMATED_GRAPHIC_ONLY_COMPONENTS.has(cue.component)) return false;
  return cue.endSec - cue.startSec >= 0.4;
}

function resolveSlotGeometry(cue: SceneCue, frame: { width: number; height: number }, evenDimensions: boolean) {
  const slot = graphicSlotFor(cue, frame);
  const slotW = evenDimensions
    ? Math.max(2, Math.round((slot.w * frame.width) / 2) * 2)
    : Math.max(1, Math.round(slot.w * frame.width));
  const slotH = evenDimensions
    ? Math.max(2, Math.round((slot.h * frame.height) / 2) * 2)
    : Math.max(1, Math.round(slot.h * frame.height));
  const pad = OVER_VIDEO_LAYOUTS.has(cue.layout) ? Math.min(24, Math.round(slotH * 0.12)) : 0;
  const contentW = Math.max(1, slotW - pad * 2);
  const contentH = Math.max(1, slotH - pad * 2);
  const scale = fitScale(cue.component!, cue.props!, { widthPx: contentW, heightPx: contentH });
  const layoutW = contentW / scale;
  const layoutH = contentH / scale;
  const edits = compensateEdits(cue.elements, scale);
  return { slot, slotW, slotH, contentH, scale, layoutW, layoutH, edits };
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
  const props = cue.props ?? {};

  ctx.clearRect(0, 0, geo.slotW, geo.slotH);
  if (opaqueBackground) {
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, geo.slotW, geo.slotH);
  }

  // First pass on 4x4 measure context computes exact Yoga height at progress=1
  // so scale & vertical centering stay rock-steady across every animation frame.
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
  if (cue.kind === "plain" || !cue.component || !cue.props || cue.component === "IsometricDiagram") {
    return null;
  }

  ensureCanvasFonts();
  const geo = resolveSlotGeometry(cue, frame, false);
  const canvas = createCanvas(geo.slotW, geo.slotH);
  const ctx = canvas.getContext("2d");
  const measureCtx = createMeasureContext();
  const image = await loadOptionalImage(screenshotDataUri);

  drawCueToContext(ctx, measureCtx, cue, theme, geo, clamp01(progress), false, image);
  return canvas.toBuffer("image/png");
}

async function writeChunk(stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> {
  if (!stream.write(chunk)) {
    await once(stream, "drain");
  }
}

function waitForFfmpegExit(
  child: ChildProcess,
  ffmpegBin: string,
  getStderr: () => string,
): Promise<void> {
  return new Promise<void>((resolveExit, rejectExit) => {
    child.on("error", (err) => {
      rejectExit(new Error(`${ffmpegBin} failed to start: ${err.message}`));
    });
    child.on("close", (code) => {
      if (code !== 0) {
        rejectExit(
          new Error(`${ffmpegBin} exited with code ${code ?? "null"}:\n${getStderr().slice(-2000)}`),
        );
        return;
      }
      resolveExit();
    });
  });
}

function pipeSceneFrames(
  ctx: SKRSContext2D,
  canvas: ReturnType<typeof createCanvas>,
  measureCtx: SKRSContext2D,
  cue: SceneCue,
  theme: Theme,
  geo: ReturnType<typeof resolveSlotGeometry>,
  fps: number,
  durationSec: number,
  frameIdx: number,
  totalFrames: number,
  stdin: NodeJS.WritableStream,
  getWriteError: () => Error | undefined,
  image?: Image,
): Promise<void> {
  if (frameIdx >= totalFrames) {
    stdin.end();
    return Promise.resolve();
  }
  const streamErr = getWriteError();
  if (streamErr) return Promise.reject(streamErr);

  const animSec = Math.min(1.1, Math.max(0.35, durationSec * 0.55));
  const tSec = frameIdx / fps;
  const progress = clamp01(tSec / animSec);

  drawCueToContext(ctx, measureCtx, cue, theme, geo, progress, true, image);

  return writeChunk(stdin, canvas.data()).then(() =>
    pipeSceneFrames(
      ctx,
      canvas,
      measureCtx,
      cue,
      theme,
      geo,
      fps,
      durationSec,
      frameIdx + 1,
      totalFrames,
      stdin,
      getWriteError,
      image,
    ),
  );
}

export async function renderSceneGraphicClip(
  cue: SceneCue,
  theme: Theme,
  frame: { width: number; height: number },
  outPath: string,
  screenshotDataUri?: string,
  opts?: RenderSceneClipOptions,
): Promise<string> {
  if (cue.kind === "plain" || !cue.component || !cue.props || cue.component === "IsometricDiagram") {
    throw new Error(`renderSceneGraphicClip does not handle component "${cue.component ?? "none"}"`);
  }

  ensureCanvasFonts();
  const resolvedOut = resolve(outPath);
  await mkdir(dirname(resolvedOut), { recursive: true });

  const fps = opts?.fps ?? 30;
  const durationSec = Math.max(0.2, cue.endSec - cue.startSec);
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  const geo = resolveSlotGeometry(cue, frame, true);
  const canvas = createCanvas(geo.slotW, geo.slotH);
  const ctx = canvas.getContext("2d");
  const measureCtx = createMeasureContext();
  const image = await loadOptionalImage(screenshotDataUri);

  const ffmpegBin = resolveFfmpegBin(opts?.ffmpegPath);
  const tmpPath = `${resolvedOut}.tmp.${process.pid}.mp4`;
  const args = buildFfmpegRawPipeArgs(
    geo.slotW,
    geo.slotH,
    fps,
    tmpPath,
    opts?.preset ?? "ultrafast",
    opts?.crf ?? 14,
  );
  const child = spawn(ffmpegBin, args, {
    stdio: ["pipe", "ignore", "pipe"],
    ...(opts?.workDir !== undefined ? { cwd: opts.workDir } : {}),
  });

  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const exitPromise = waitForFfmpegExit(child, ffmpegBin, () => stderr);
  let writeError: Error | undefined;
  child.stdin.on("error", (err) => {
    writeError = err;
  });

  try {
    await pipeSceneFrames(
      ctx,
      canvas,
      measureCtx,
      cue,
      theme,
      geo,
      fps,
      durationSec,
      0,
      totalFrames,
      child.stdin,
      () => writeError,
      image,
    );
    await exitPromise;
    await rename(tmpPath, resolvedOut);
  } catch (err) {
    child.kill("SIGTERM");
    await exitPromise.catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }

  return resolvedOut;
}
