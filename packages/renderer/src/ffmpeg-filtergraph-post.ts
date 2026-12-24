import { escapeFilterPath } from "./ffmpeg-subtitles";
import type { ZoomRegion } from "@clipyk/core/browser";
import { appendZoomRegionFilters, type EdlZoomParams } from "./ffmpeg-zoom-regions";
import type { FfmpegCoverSpec } from "./ffmpeg-effects";
import type { FfmpegSceneGraphicSpec } from "./ffmpeg-scenes";

export interface FfmpegOverlaySpec {
  filePath: string;
  atSec: number;
  endSec: number;
  look: "overlay" | "card";
  align?: "bottom" | "center";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FfmpegSfxSpec {
  filePath: string;
  atSec: number;
  gain: number;
}

export interface FfmpegWatermarkSpec {
  filePath: string;
  x: number;
  y: number;
}

export function isValidFfmpegOverlay(o: FfmpegOverlaySpec): boolean {
  const nums = [o.atSec, o.endSec, o.x, o.y, o.w, o.h];
  return (
    o.filePath.length > 0 &&
    nums.every(Number.isFinite) &&
    o.atSec >= 0 &&
    o.endSec > o.atSec &&
    o.w >= 2 &&
    o.h >= 2
  );
}

function isValidFfmpegSfx(s: FfmpegSfxSpec): boolean {
  return (
    s.filePath.length > 0 &&
    Number.isFinite(s.atSec) &&
    s.atSec >= 0 &&
    Number.isFinite(s.gain) &&
    s.gain > 0
  );
}

export function isValidSceneGraphic(g: FfmpegSceneGraphicSpec): boolean {
  const nums = [g.startSec, g.endSec, g.x, g.y, g.w, g.h];
  return (
    g.filePath.length > 0 &&
    nums.every(Number.isFinite) &&
    g.startSec >= 0 &&
    g.endSec > g.startSec &&
    g.w >= 2 &&
    g.h >= 2
  );
}

function resolvePositiveFps(fps: number | undefined): number {
  return fps !== undefined && Number.isFinite(fps) && fps > 0 ? fps : 30;
}

function staticImageLoopPrefix(fps: number, durSec: number): string {
  return `loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB),trim=duration=${durSec.toFixed(3)}`;
}

export function assFilterExpr(assPath: string, assFontsDir?: string | null): string {
  const base = `ass=filename='${escapeFilterPath(assPath)}'`;
  return assFontsDir ? `${base}:fontsdir='${escapeFilterPath(assFontsDir)}'` : base;
}

export function appendSfxFilters(
  filterParts: string[],
  baseAudioLabel: string,
  firstInputIndex: number,
  sfx?: readonly FfmpegSfxSpec[],
): { audioOutLabel: string; sfxInputs: string[] } {
  const valid = (sfx ?? []).filter(isValidFfmpegSfx);
  if (valid.length === 0) return { audioOutLabel: baseAudioLabel, sfxInputs: [] };
  const sfxInputs: string[] = [];
  const labels: string[] = [];
  filterParts.push(`${baseAudioLabel}aformat=sample_fmts=fltp:channel_layouts=stereo[abase]`);
  for (let i = 0; i < valid.length; i++) {
    const s = valid[i]!;
    const idx = firstInputIndex + i;
    const delayMs = Math.max(0, Math.round(s.atSec * 1000));
    const gain = Math.min(2, Math.max(0, s.gain));
    const label = `[sfx${i}]`;
    sfxInputs.push(s.filePath);
    labels.push(label);
    filterParts.push(
      `[${idx}:a]aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${gain.toFixed(3)},adelay=${delayMs}:all=1${label}`,
    );
  }
  filterParts.push(
    `[abase]${labels.join("")}amix=inputs=${1 + valid.length}:duration=first:dropout_transition=0:normalize=0[amixed]`,
  );
  return { audioOutLabel: "[amixed]", sfxInputs };
}

function overlayFilterChain(
  ov: FfmpegOverlaySpec,
  idx: number,
  i: number,
  isGif: boolean,
  fps: number,
): {
  scaledLabel: string;
  scaleFilter: string;
  ox: string;
  oy: string;
  enable: string;
} {
  const enable = `between(t,${ov.atSec.toFixed(3)},${ov.endSec.toFixed(3)})`;
  const boxW = Math.max(2, Math.round(ov.w));
  const boxH = Math.max(2, Math.round(ov.h));
  const boxX = Math.round(ov.x);
  const boxY = Math.round(ov.y);
  const dur = Math.max(0.05, ov.endSec - ov.atSec);
  const enterDur = Math.min(0.25, dur * 0.4);
  const exitDur = Math.min(0.25, dur * 0.4);
  const fadeOutStart = Math.max(0, dur - exitDur);
  const scaledLabel = `[ovimg${i}]`;
  const timingExpr = isGif
    ? `trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS`
    : staticImageLoopPrefix(fps, dur);
  const scaleFilter =
    `[${idx}:v]scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease:flags=lanczos,` +
    `format=rgba,${timingExpr},` +
    `fade=t=in:st=0:d=${enterDur.toFixed(3)}:alpha=1,` +
    `fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${exitDur.toFixed(3)}:alpha=1,` +
    `setpts=PTS+${ov.atSec.toFixed(3)}/TB${scaledLabel}`;
  const ox = `${boxX}+(${boxW}-w)/2`;
  const baseOy = ov.align === "bottom" ? `${boxY}+${boxH}-h` : `${boxY}+(${boxH}-h)/2`;
  const oy = `${baseOy}+round(18*pow(max(0,1-(t-${ov.atSec.toFixed(3)})/${enterDur.toFixed(3)}),2))`;
  return { scaledLabel, scaleFilter, ox, oy, enable };
}

export function appendOverlayFilters(
  filterParts: string[],
  inputLabel: string,
  firstInputIndex: number,
  overlays?: readonly FfmpegOverlaySpec[],
  finalLabel = "[vout]",
  fps?: number,
): { videoOutLabel: string; overlayInputs: Array<{ filePath: string; isGif: boolean }> } {
  const valid = (overlays ?? []).filter(isValidFfmpegOverlay);
  if (valid.length === 0) {
    return { videoOutLabel: inputLabel, overlayInputs: [] };
  }
  const resolvedFps = resolvePositiveFps(fps);
  const overlayInputs: Array<{ filePath: string; isGif: boolean }> = [];
  let curLabel = inputLabel;
  for (let i = 0; i < valid.length; i++) {
    const ov = valid[i]!;
    const idx = firstInputIndex + i;
    const isGif = ov.filePath.toLowerCase().endsWith(".gif");
    overlayInputs.push({ filePath: ov.filePath, isGif });
    const step = overlayFilterChain(ov, idx, i, isGif, resolvedFps);
    if (ov.look === "card") {
      const cardLabel = `[ovcard${i}]`;
      filterParts.push(
        `${curLabel}drawbox=x=0:y=0:w=iw:h=ih:color=black@0.92:t=fill:enable='${step.enable}'${cardLabel}`,
      );
      curLabel = cardLabel;
    }
    filterParts.push(step.scaleFilter);
    const nextLabel = i === valid.length - 1 ? "[vovdone]" : `[vov${i}]`;
    filterParts.push(
      `${curLabel}${step.scaledLabel}overlay=x='${step.ox}':y='${step.oy}':enable='${step.enable}':eof_action=pass${nextLabel}`,
    );
    curLabel = nextLabel;
  }
  filterParts.push(`${curLabel}format=yuv420p${finalLabel}`);
  return { videoOutLabel: finalLabel, overlayInputs };
}

function sceneGraphicFadeFilters(
  ent: FfmpegSceneGraphicSpec["entrance"],
  tr: FfmpegSceneGraphicSpec["transition"],
  enterDur: number,
  fadeOutStart: number,
  exitDur: number,
): string {
  const hasEnt = ent !== undefined && ent !== "default" && ent !== "none";
  const hasEnterFade = hasEnt || (tr !== "none" && tr !== "wipe");
  const hasExitFade = !(tr === "none" && !hasEnt);
  const parts: string[] = [];
  if (hasEnterFade) parts.push(`fade=t=in:st=0:d=${enterDur.toFixed(3)}:alpha=1`);
  if (hasExitFade)
    parts.push(`fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${exitDur.toFixed(3)}:alpha=1`);
  return parts.length > 0 ? `${parts.join(",")},` : "";
}

function sceneGraphicPopScale(ent: FfmpegSceneGraphicSpec["entrance"], enterDur: number): string {
  if (ent !== "pop") return "";
  const d = enterDur.toFixed(3);
  const easeOut = `(1-pow(max(0,1-t/${d}),2))`;
  return `scale=w='trunc((iw*(0.88+0.12*${easeOut}))/2)*2':h='trunc((ih*(0.88+0.12*${easeOut}))/2)*2':eval=frame,`;
}

function sceneGraphicOverlayPos(
  g: FfmpegSceneGraphicSpec,
  box: { x: number; y: number; w: number; h: number },
  enterDur: number,
  exitDur: number,
): { ox: string; oy: string } {
  const ent = g.entrance;
  const tr = g.transition;
  const enterFrac = `max(0,1-(t-${g.startSec.toFixed(3)})/${enterDur.toFixed(3)})`;
  const exitFrac = `max(0,1-(${g.endSec.toFixed(3)}-t)/${exitDur.toFixed(3)})`;
  const xTerms: string[] = [String(box.x)];
  if (ent === "pop") xTerms.push(`(${box.w}-w)/2`);
  if (tr === "slide") xTerms.push(`round(48*pow(${enterFrac},2))`);
  if (ent === "slide-left") xTerms.push(`round(36*pow(${enterFrac},2))`);

  const hasEnt = ent !== undefined && ent !== "default" && ent !== "none";
  const hasExitFade = !(tr === "none" && !hasEnt);
  const yTerms: string[] = [String(box.y)];
  if (ent === "pop") yTerms.push(`(${box.h}-h)/2`);
  if (ent === "slide-up") yTerms.push(`round(28*pow(${enterFrac},2))`);
  if (hasExitFade) yTerms.push(`round(18*pow(${exitFrac},2))`);
  return { ox: xTerms.join("+"), oy: yTerms.join("+") };
}

function appendSingleSceneGraphic(
  filterParts: string[],
  sceneGraphicInputs: Array<{ filePath: string; loop: boolean }>,
  curLabel: string,
  nextIdx: number,
  i: number,
  g: FfmpegSceneGraphicSpec,
  fps: number,
): { videoOutLabel: string; nextIdx: number } {
  const enable = `between(t,${g.startSec.toFixed(3)},${g.endSec.toFixed(3)})`;
  const dur = Math.max(0.05, g.endSec - g.startSec);
  const enterDur = Math.max(0.02, Math.min(g.enterSec, dur * 0.45));
  const exitDur = Math.max(0.02, Math.min(g.exitSec, dur * 0.45));
  const fadeOutStart = Math.max(0, dur - exitDur);
  const box = {
    x: Math.max(0, Math.round(g.x)),
    y: Math.max(0, Math.round(g.y)),
    w: Math.max(2, Math.round(g.w)),
    h: Math.max(2, Math.round(g.h)),
  };

  let idx = nextIdx;
  const graphicIdx = idx++;
  sceneGraphicInputs.push({ filePath: g.filePath, loop: false });
  const gLabel = `[sgimg${i}]`;
  const sourcePrefix = g.isVideo === true ? "" : `${staticImageLoopPrefix(fps, dur)},`;
  const fadeFilters = sceneGraphicFadeFilters(
    g.entrance,
    g.transition,
    enterDur,
    fadeOutStart,
    exitDur,
  );
  const popFilter = sceneGraphicPopScale(g.entrance, enterDur);
  const wipeDur = g.textAnimation === "typewriter" ? Math.min(1.2, dur * 0.5) : enterDur;
  const wipeSec = Math.max(0.05, wipeDur).toFixed(3);
  const wipeFilter =
    g.transition === "wipe" || g.textAnimation === "typewriter"
      ? `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(X,W*(1-pow(max(0,1-T/${wipeSec}),2))),alpha(X,Y),0)':enable='lt(t,${wipeSec})',`
      : "";
  const scalePrefix = g.isVideo === true ? "" : `scale=${box.w}:${box.h}:flags=lanczos,`;
  filterParts.push(
    `[${graphicIdx}:v]${scalePrefix}format=rgba,${sourcePrefix}` +
      `${fadeFilters}${wipeFilter}${popFilter}` +
      `setpts=PTS+${g.startSec.toFixed(3)}/TB${gLabel}`,
  );
  const { ox, oy } = sceneGraphicOverlayPos(g, box, enterDur, exitDur);
  const nextLabel = `[vsg${i}]`;
  filterParts.push(
    `${curLabel}${gLabel}overlay=x='${ox}':y='${oy}':enable='${enable}':eof_action=pass${nextLabel}`,
  );
  return { videoOutLabel: nextLabel, nextIdx: idx };
}

function appendSceneGraphicFilters(
  filterParts: string[],
  inputLabel: string,
  firstInputIndex: number,
  fps: number,
  sceneGraphics?: readonly FfmpegSceneGraphicSpec[],
): { videoOutLabel: string; sceneGraphicInputs: Array<{ filePath: string; loop: boolean }> } {
  const valid = (sceneGraphics ?? []).filter(isValidSceneGraphic);
  if (valid.length === 0) {
    return { videoOutLabel: inputLabel, sceneGraphicInputs: [] };
  }
  const sceneGraphicInputs: Array<{ filePath: string; loop: boolean }> = [];
  let nextIdx = firstInputIndex;
  let curLabel = inputLabel;

  for (let i = 0; i < valid.length; i++) {
    const res = appendSingleSceneGraphic(
      filterParts,
      sceneGraphicInputs,
      curLabel,
      nextIdx,
      i,
      valid[i]!,
      fps,
    );
    curLabel = res.videoOutLabel;
    nextIdx = res.nextIdx;
  }
  return { videoOutLabel: curLabel, sceneGraphicInputs };
}

function appendCoverInVideoFilter(
  filterParts: string[],
  curLabel: string,
  idx: number,
  width: number,
  height: number,
  fps: number,
  c: FfmpegCoverSpec,
): string {
  const covScaled = "[vcovimg]";
  const fadeExpr =
    c.fadeDurSec > 0
      ? `,fade=t=out:st=${c.fadeStartSec.toFixed(3)}:d=${c.fadeDurSec.toFixed(3)}:alpha=1`
      : "";
  filterParts.push(
    `[${idx}:v]scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${width}:${height},setsar=1,format=rgba,${staticImageLoopPrefix(fps, c.durationSec)}${fadeExpr}${covScaled}`,
  );
  const covOut = "[vcov]";
  filterParts.push(
    `${curLabel}${covScaled}overlay=x=0:y=0:enable='between(t,0,${c.durationSec.toFixed(3)})':eof_action=pass${covOut}`,
  );
  return covOut;
}

function appendWatermarkAndCoverFilters(params: {
  filterParts: string[];
  inputLabel: string;
  firstInputIndex: number;
  width: number;
  height: number;
  fps: number;
  watermark?: FfmpegWatermarkSpec;
  coverInVideo?: FfmpegCoverSpec;
  zoomRegions?: readonly ZoomRegion[];
  edlZoom?: EdlZoomParams;
}): { videoOutLabel: string; watermarkInput?: string; coverInput?: string } {
  let curLabel = params.inputLabel;
  let nextIdx = params.firstInputIndex;
  let watermarkInput: string | undefined;
  let coverInput: string | undefined;

  if (params.watermark) {
    const idx = nextIdx++;
    watermarkInput = params.watermark.filePath;
    const wmLabel = "[vwm]";
    params.filterParts.push(
      `${curLabel}[${idx}:v]overlay=x=${Math.round(params.watermark.x)}:y=${Math.round(params.watermark.y)}${wmLabel}`,
    );
    curLabel = wmLabel;
  }

  if (params.coverInVideo) {
    const idx = nextIdx++;
    coverInput = params.coverInVideo.filePath;
    curLabel = appendCoverInVideoFilter(
      params.filterParts,
      curLabel,
      idx,
      params.width,
      params.height,
      params.fps,
      params.coverInVideo,
    );
  }

  if (watermarkInput || coverInput) {
    params.filterParts.push(`${curLabel}format=yuv420p[vout]`);
    curLabel = "[vout]";
  }
  return { videoOutLabel: curLabel, watermarkInput, coverInput };
}

function appendBehindSpeakerStage(opts: {
  filterParts: string[];
  curLabel: string;
  nextIdx: number;
  fps: number;
  width: number;
  height: number;
  behindGraphics: readonly FfmpegSceneGraphicSpec[];
  behindSpeakerMatte?: { mattePath: string; windows: readonly [number, number][] } | null;
}): {
  curLabel: string;
  nextIdx: number;
  inputs: Array<{ filePath: string; loop: boolean }>;
} {
  const { filterParts, curLabel, fps, width, height, behindGraphics, behindSpeakerMatte } = opts;
  let { nextIdx } = opts;
  if (behindGraphics.length === 0) return { curLabel, nextIdx, inputs: [] };
  if (!behindSpeakerMatte) {
    const bgSg = appendSceneGraphicFilters(filterParts, curLabel, nextIdx, fps, behindGraphics);
    return {
      curLabel: bgSg.videoOutLabel,
      nextIdx: nextIdx + bgSg.sceneGraphicInputs.length,
      inputs: bgSg.sceneGraphicInputs,
    };
  }
  const enableExpr = behindSpeakerMatte.windows
    .map(([s, e]) => `between(t,${s.toFixed(3)},${e.toFixed(3)})`)
    .join("+");
  filterParts.push(`${curLabel}split=2[v_bbase][v_bspk]`);
  filterParts.push(
    `[v_bbase]drawbox=x=0:y=0:w=iw:h=ih:color=0x0a0d14@1:t=fill:enable='${enableExpr}'[v_bdark]`,
  );
  const bgSg = appendSceneGraphicFilters(filterParts, "[v_bdark]", nextIdx, fps, behindGraphics);
  const inputs = [...bgSg.sceneGraphicInputs];
  nextIdx += inputs.length;

  const matteIdx = nextIdx;
  inputs.push({ filePath: behindSpeakerMatte.mattePath, loop: false });
  nextIdx += 1;

  filterParts.push(
    `[${matteIdx}:v]scale=${width}:${height}:flags=bicubic,format=gray,lut=y='clip((val-16)*255/219,0,255)'[v_bmatte]`,
  );
  filterParts.push(`[v_bspk]format=yuva420p[v_bspka]`);
  const fgY = height > width ? Math.round(height * 0.22) : Math.round(height * 0.14);
  filterParts.push(`[v_bspka][v_bmatte]alphamerge[v_bfg]`);
  filterParts.push(
    `${bgSg.videoOutLabel}[v_bfg]overlay=0:${fgY}:enable='${enableExpr}':eof_action=pass[v_bmerged]`,
  );
  return { curLabel: "[v_bmerged]", nextIdx, inputs };
}

export function appendPostStagePipeline(params: {
  filterParts: string[];
  stageOutLabel: string;
  firstInputIndex: number;
  width: number;
  height: number;
  fps?: number;
  assPath?: string | null;
  assFontsDir?: string | null;
  sceneGraphics?: readonly FfmpegSceneGraphicSpec[];
  behindSpeakerMatte?: { mattePath: string; windows: readonly [number, number][] } | null;
  overlays?: readonly FfmpegOverlaySpec[];
  watermark?: FfmpegWatermarkSpec;
  coverInVideo?: FfmpegCoverSpec;
  zoomRegions?: readonly ZoomRegion[];
  edlZoom?: EdlZoomParams;
}): {
  videoOutLabel: string;
  sceneGraphicInputs: Array<{ filePath: string; loop: boolean }>;
  overlayInputs: Array<{ filePath: string; isGif: boolean }>;
  watermarkInput?: string;
  coverInput?: string;
} {
  const fps = resolvePositiveFps(params.fps);
  let curLabel = appendZoomRegionFilters(
    params.filterParts,
    params.stageOutLabel,
    params.zoomRegions,
    params.width,
    params.height,
    params.edlZoom,
  );
  let nextIdx = params.firstInputIndex;

  const allGraphics = params.sceneGraphics ?? [];
  const behindGraphics = allGraphics.filter((g) => g.layer === "behind");
  const frontGraphics = allGraphics.filter((g) => g.layer !== "behind");
  const combinedSceneGraphicInputs: Array<{ filePath: string; loop: boolean }> = [];

  const behindRes = appendBehindSpeakerStage({
    filterParts: params.filterParts,
    curLabel,
    nextIdx,
    fps,
    width: params.width,
    height: params.height,
    behindGraphics,
    behindSpeakerMatte: params.behindSpeakerMatte,
  });
  curLabel = behindRes.curLabel;
  nextIdx = behindRes.nextIdx;
  combinedSceneGraphicInputs.push(...behindRes.inputs);

  const fgSg = appendSceneGraphicFilters(params.filterParts, curLabel, nextIdx, fps, frontGraphics);
  combinedSceneGraphicInputs.push(...fgSg.sceneGraphicInputs);
  curLabel = fgSg.videoOutLabel;
  nextIdx += fgSg.sceneGraphicInputs.length;
  const sg = { videoOutLabel: curLabel, sceneGraphicInputs: combinedSceneGraphicInputs };

  const validOverlays = (params.overlays ?? []).filter(isValidFfmpegOverlay);
  const hasTail = Boolean(params.watermark || params.coverInVideo);
  const hasOverlays = validOverlays.length > 0;

  if (params.assPath) {
    const assOut = hasOverlays || hasTail ? "[vpostass]" : "[vout]";
    params.filterParts.push(
      `${curLabel}${assFilterExpr(params.assPath, params.assFontsDir)}${assOut}`,
    );
    curLabel = assOut;
  }

  const ov = appendOverlayFilters(
    params.filterParts,
    curLabel,
    nextIdx,
    validOverlays,
    hasTail ? "[vpostov]" : "[vout]",
    fps,
  );
  curLabel = ov.videoOutLabel;
  nextIdx += ov.overlayInputs.length;

  const tail = appendWatermarkAndCoverFilters({
    filterParts: params.filterParts,
    inputLabel: curLabel,
    firstInputIndex: nextIdx,
    width: params.width,
    height: params.height,
    fps,
    watermark: params.watermark,
    coverInVideo: params.coverInVideo,
  });
  curLabel = tail.videoOutLabel;

  if (curLabel !== "[vout]") {
    params.filterParts.push(`${curLabel}format=yuv420p[vout]`);
    curLabel = "[vout]";
  }

  return {
    videoOutLabel: curLabel,
    sceneGraphicInputs: sg.sceneGraphicInputs,
    overlayInputs: ov.overlayInputs,
    watermarkInput: tail.watermarkInput,
    coverInput: tail.coverInput,
  };
}
