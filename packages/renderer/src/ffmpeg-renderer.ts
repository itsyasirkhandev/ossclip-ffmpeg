import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { loadConfig, parseFfmpegProgress } from "@ossclip/core";
import { frameGeometry } from "@ossclip/core/browser";
import {
  cardRect,
  overlayBoxForCue,
  overlayCuesFor,
  overlayFits,
  overlayGeometryFor,
  redactionsPropsFor,
  sfxCuesFor,
} from "@ossclip/scenes";
import type { CoverCompProps } from "./CoverComposition";
import type { ProductionCompProps } from "./ProductionComposition";
import {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateFfconcatScript,
  type FfmpegOverlaySpec,
  type FfmpegSfxSpec,
  type FrameGraphSpec,
} from "./ffmpeg-filtergraph";
import { escapeFilterPath, generateAssSubtitles, generateCoverAss } from "./ffmpeg-subtitles";
import { rasterizeSvgOverlays } from "./ffmpeg-svg";
import { ensureFrameAssets } from "./frame-assets";
import type { RenderJobOptions } from "./render-options";

export {
  buildFfmpegFilterGraph,
  buildFfmpegRenderArgs,
  generateFfconcatScript,
  type FrameGraphSpec,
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
  const box = overlayBoxForCue(cue, fps, frameSize, geom.captionTopAt, geom.graphicRectAt, geom.captionBottomAt);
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

function resolveFfmpegOverlaySpecs(
  props: ProductionCompProps,
  publicDir: string,
  width: number,
  height: number,
): FfmpegOverlaySpec[] {
  const resolved = overlayCuesFor(props.overlayCues);
  if (resolved.length === 0) return [];
  const frameSize = { width, height };
  const geom = overlayGeometryFor({
    captionLines: props.captionLines ?? [],
    sceneCues: props.sceneCues ?? [],
    sourceTextRegions: props.sourceTextRegions ?? [],
    captionsHidden: props.captionsHidden,
    frame: frameSize,
  });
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

function resolveFfmpegBin(explicit?: string): string {
  const envBin = explicit ?? process.env.OSSCLIP_FFMPEG;
  if (envBin) return envBin;
  try {
    return loadConfig().ffmpegPath || "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}

async function prepareAssFile(
  props: ProductionCompProps,
  publicDir: string,
  width: number,
  height: number,
): Promise<string | null> {
  if (props.captionsHidden || !props.captionLines || props.captionLines.length === 0) return null;
  const assPath = join(publicDir, "subtitles.ass");
  await writeFile(assPath, generateAssSubtitles(props.captionLines, width, height, props.theme), "utf8");
  return assPath;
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

    let carry = "";
    if (opts.onProgress && opts.totalDurationSec !== undefined) {
      const duration = opts.totalDurationSec;
      const onProgress = opts.onProgress;
      child.stdout?.on("data", (chunk: Buffer) => {
        const res = parseFfmpegRenderProgress(carry, chunk.toString(), duration);
        carry = res.carry;
        if (res.progress !== undefined) onProgress(res.progress);
      });
    }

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

export async function renderProductionFfmpeg(
  props: ProductionCompProps,
  opts: RenderJobOptions,
): Promise<void> {
  opts.onPhase?.("rendering");
  const inputVideo = resolveInputVideo(props.videoFileName, opts.publicDir);
  const scale = opts.scale ?? 1;
  const width = Math.max(2, 2 * Math.round(((props.settings?.width || 1920) * scale) / 2));
  const height = Math.max(2, 2 * Math.round(((props.settings?.height || 1080) * scale) / 2));
  const spans = props.spans ?? [];
  const ffmpegBin = resolveFfmpegBin(opts.ffmpegPath);

  const [assPath, concatScriptPath, frame] = await Promise.all([
    prepareAssFile(props, opts.publicDir, width, height),
    prepareConcatScript(inputVideo, spans, opts.publicDir),
    prepareFrameSpec(props, opts.publicDir, width, height, ffmpegBin),
  ]);
  const redactions = props.redactions ? redactionsPropsFor(props.redactions) : undefined;
  const rawOverlaySpecs = resolveFfmpegOverlaySpecs(props, opts.publicDir, width, height);
  const overlaySpecs = await rasterizeSvgOverlays(rawOverlaySpecs, opts.publicDir);
  const sfxSpecs = resolveFfmpegSfxSpecs(props, opts.publicDir);

  const graph = buildFfmpegFilterGraph({
    spans,
    cropVf: props.cropVf,
    width,
    height,
    assPath,
    useConcatDemuxer: spans.length > 0,
    frame,
    redactions,
    overlays: overlaySpecs.length > 0 ? overlaySpecs : undefined,
    sfx: sfxSpecs.length > 0 ? sfxSpecs : undefined,
  });

  const filterScriptPath = join(opts.publicDir, "filter_complex.txt");
  await writeFile(filterScriptPath, graph.filterComplex, "utf8");

  const ffmpegArgs = buildFfmpegRenderArgs({
    inputVideo,
    concatScriptPath,
    filterScriptPath,
    audioOutLabel: graph.audioOutLabel,
    outPath: opts.outPath,
    preset: opts.preset,
    crf: opts.crf,
    frameInputs: graph.frameInputs,
    overlayInputs: graph.overlayInputs,
    sfxInputs: graph.sfxInputs,
    fps: props.settings?.fps,
  });

  return spawnFfmpegProcess(ffmpegBin, ffmpegArgs, {
    errorPrefix: "ffmpeg render failed",
    totalDurationSec: props.outputDurationSec || 1,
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
    const bareArgs = ["-v", "error", "-y", "-i", resolve(src), "-frames:v", "1", resolve(opts.outPath)];
    return spawnFfmpegProcess(ffmpegBin, bareArgs, { errorPrefix: "ffmpeg cover render failed" });
  }

  const assPath = join(opts.publicDir, "cover.ass");
  await writeFile(assPath, generateCoverAss(props), "utf8");

  const vf = [
    "geq=r='r(X,Y)*(1-(0.15+0.40*(Y/H)))':g='g(X,Y)*(1-(0.15+0.40*(Y/H)))':b='b(X,Y)*(1-(0.15+0.40*(Y/H)))'",
    `ass='${escapeFilterPath(assPath)}'`,
  ].join(",");

  const bannerArgs = ["-v", "error", "-y", "-i", resolve(src), "-frames:v", "1", "-vf", vf, resolve(opts.outPath)];
  return spawnFfmpegProcess(ffmpegBin, bannerArgs, { errorPrefix: "ffmpeg cover render failed" });
}
