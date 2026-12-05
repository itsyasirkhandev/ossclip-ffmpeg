import { resolve } from "node:path";
import type { ResolvedRedaction } from "@ossclip/core/browser";
import { appendRedactionFilters } from "./ffmpeg-redactions";
import { escapeFilterPath } from "./ffmpeg-subtitles";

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

export interface FfmpegOverlayInput {
  filePath: string;
  isGif: boolean;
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

function isValidFfmpegOverlay(o: FfmpegOverlaySpec): boolean {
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
  return s.filePath.length > 0 && Number.isFinite(s.atSec) && s.atSec >= 0 && Number.isFinite(s.gain) && s.gain > 0;
}

function appendSfxFilters(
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

function overlayFilterChain(ov: FfmpegOverlaySpec, idx: number, i: number): {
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
  const scaleFilter =
    `[${idx}:v]scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease:flags=lanczos,` +
    `format=rgba,trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS,` +
    `fade=t=in:st=0:d=${enterDur.toFixed(3)}:alpha=1,` +
    `fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${exitDur.toFixed(3)}:alpha=1,` +
    `setpts=PTS+${ov.atSec.toFixed(3)}/TB${scaledLabel}`;
  const ox = `${boxX}+(${boxW}-w)/2`;
  const baseOy = ov.align === "bottom" ? `${boxY}+${boxH}-h` : `${boxY}+(${boxH}-h)/2`;
  const oy = `${baseOy}+round(18*pow(max(0,1-(t-${ov.atSec.toFixed(3)})/${enterDur.toFixed(3)}),2))`;
  return { scaledLabel, scaleFilter, ox, oy, enable };
}

function appendOverlayFilters(
  filterParts: string[],
  inputLabel: string,
  firstInputIndex: number,
  overlays?: readonly FfmpegOverlaySpec[],
): { videoOutLabel: string; overlayInputs: FfmpegOverlayInput[] } {
  const valid = (overlays ?? []).filter(isValidFfmpegOverlay);
  if (valid.length === 0) {
    return { videoOutLabel: inputLabel, overlayInputs: [] };
  }
  const overlayInputs: FfmpegOverlayInput[] = [];
  let curLabel = inputLabel;
  for (let i = 0; i < valid.length; i++) {
    const ov = valid[i]!;
    const idx = firstInputIndex + i;
    overlayInputs.push({ filePath: ov.filePath, isGif: ov.filePath.toLowerCase().endsWith(".gif") });
    const step = overlayFilterChain(ov, idx, i);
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
  filterParts.push(`${curLabel}format=yuv420p[vout]`);
  return { videoOutLabel: "[vout]", overlayInputs };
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

function buildFrameGraph(spec: {
  frame: FrameGraphSpec;
  cropVf?: string;
  assPath: string | null;
  videoOutLabel: string;
  filterParts: string[];
}): { videoOutLabel: string; frameInputs: string[] } {
  const g = spec.frame.geometry;
  const box = `${g.content.width}:${g.content.height}`;
  const parts = spec.filterParts;
  const { frameInputs, idxBackground, idxMask, idxShadow, idxBorder } = collectFrameInputs(spec.frame);
  const prep = spec.cropVf ? `${spec.cropVf},` : "";
  const fitted = `${box}:force_original_aspect_ratio=decrease:flags=lanczos`;

  parts.push(`[${idxBackground}:v]format=rgba[bgbase]`);
  const bgFull = appendFrameOverlayStep(parts, "[bgbase]", idxShadow, "overlay=0:0", "[bged]");
  parts.push(`${bgFull}split=2[bgbox][bgunder]`);
  parts.push(`[bgbox]format=rgba,crop=${box}:${g.content.x}:${g.content.y}[bginner]`);
  parts.push(`${spec.videoOutLabel}${prep}scale=${fitted},setsar=1,format=rgba[vpic]`);
  parts.push(`[bginner][vpic]overlay=(W-w)/2:(H-h)/2[vbox]`);

  const boxed = appendFrameOverlayStep(parts, "[vbox]", idxMask, "alphamerge", "[boxed]");
  parts.push(`[bgunder]${boxed}overlay=${g.content.x}:${g.content.y}[comp]`);
  const composed = appendFrameOverlayStep(parts, "[comp]", idxBorder, "overlay=0:0", "[bordered]");

  if (spec.assPath) {
    parts.push(`${composed}format=yuv420p,setsar=1[vpre]`);
    parts.push(`[vpre]ass='${escapeFilterPath(spec.assPath)}'[vout]`);
  } else {
    parts.push(`${composed}format=yuv420p,setsar=1[vout]`);
  }
  return { videoOutLabel: "[vout]", frameInputs };
}

function finalizeFramedFilterGraph(
  filterParts: string[],
  videoOutLabel: string,
  audioOutLabel: string,
  params: { frame: FrameGraphSpec; cropVf?: string; assPath?: string | null; overlays?: readonly FfmpegOverlaySpec[] },
) {
  const graph = buildFrameGraph({
    frame: params.frame,
    cropVf: params.cropVf,
    assPath: params.assPath ?? null,
    videoOutLabel,
    filterParts,
  });
  const validOverlays = (params.overlays ?? []).filter(isValidFfmpegOverlay);
  if (validOverlays.length === 0) {
    return {
      filterComplex: filterParts.join(";"),
      videoOutLabel: graph.videoOutLabel,
      audioOutLabel,
      frameInputs: graph.frameInputs,
      overlayInputs: [] as FfmpegOverlayInput[],
    };
  }
  const lastIdx = filterParts.length - 1;
  filterParts[lastIdx] = filterParts[lastIdx]!.replace(/\[vout\]$/, "[vpreov]");
  const ov = appendOverlayFilters(filterParts, "[vpreov]", 1 + graph.frameInputs.length, validOverlays);
  return {
    filterComplex: filterParts.join(";"),
    videoOutLabel: ov.videoOutLabel,
    audioOutLabel,
    frameInputs: graph.frameInputs,
    overlayInputs: ov.overlayInputs,
  };
}

function finalizePlainFilterGraph(
  filterParts: string[],
  videoOutLabel: string,
  audioOutLabel: string,
  params: { width: number; height: number; cropVf?: string; assPath?: string | null; overlays?: readonly FfmpegOverlaySpec[] },
) {
  const validOverlays = (params.overlays ?? []).filter(isValidFfmpegOverlay);
  const hasOverlays = validOverlays.length > 0;
  const prep = params.cropVf ? `${params.cropVf},` : "";
  const fittedLabel = params.assPath ? "[vfitout]" : hasOverlays ? "[vpreov]" : "[vout]";
  filterParts.push(
    `${videoOutLabel}${prep}scale=${params.width}:${params.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${params.width}:${params.height}:(ow-iw)/2:(oh-ih)/2,setsar=1${fittedLabel}`,
  );
  if (params.assPath) {
    filterParts.push(`[vfitout]ass='${escapeFilterPath(params.assPath)}'${hasOverlays ? "[vpreov]" : "[vout]"}`);
  }
  const ov = appendOverlayFilters(filterParts, "[vpreov]", 1, validOverlays);
  return {
    filterComplex: filterParts.join(";"),
    videoOutLabel: hasOverlays ? ov.videoOutLabel : "[vout]",
    audioOutLabel,
    frameInputs: [] as string[],
    overlayInputs: ov.overlayInputs,
  };
}

export function buildFfmpegFilterGraph(params: {
  spans?: ReadonlyArray<{ srcIn: number; srcOut: number }>;
  cropVf?: string;
  width: number;
  height: number;
  assPath?: string | null;
  useConcatDemuxer?: boolean;
  frame?: FrameGraphSpec;
  redactions?: readonly ResolvedRedaction[];
  overlays?: readonly FfmpegOverlaySpec[];
  sfx?: readonly FfmpegSfxSpec[];
}) {
  const spans = params.spans ?? [];
  const filterParts: string[] = [];
  const initial = appendTrimOrConcatInputs(filterParts, spans, Boolean(params.useConcatDemuxer));
  const videoOutLabel = appendRedactionFilters(filterParts, initial.videoOutLabel, params.redactions);

  const videoGraph = params.frame
    ? finalizeFramedFilterGraph(filterParts, videoOutLabel, initial.audioOutLabel, {
        frame: params.frame,
        cropVf: params.cropVf,
        assPath: params.assPath,
        overlays: params.overlays,
      })
    : finalizePlainFilterGraph(filterParts, videoOutLabel, initial.audioOutLabel, params);

  const sfxFirstIdx = 1 + videoGraph.frameInputs.length + videoGraph.overlayInputs.length;
  const sfxParts: string[] = [];
  const sfxRes = appendSfxFilters(sfxParts, videoGraph.audioOutLabel, sfxFirstIdx, params.sfx);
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
  overlayInputs?: readonly FfmpegOverlayInput[];
  sfxInputs?: readonly string[];
  fps?: number;
}) {
  const preset = params.preset ?? process.env.OSSCLIP_FFMPEG_PRESET ?? "veryfast";
  const crf = params.crf !== undefined ? String(params.crf) : (process.env.OSSCLIP_FFMPEG_CRF ?? "20");
  const inputArgs = params.concatScriptPath
    ? ["-f", "concat", "-safe", "0", "-i", resolve(params.concatScriptPath)]
    : ["-i", resolve(params.inputVideo)];
  const frameArgs = (params.frameInputs ?? []).flatMap((file) => [
    "-framerate", String(params.fps ?? 30), "-i", resolve(file),
  ]);
  const overlayArgs = (params.overlayInputs ?? []).flatMap((item) =>
    item.isGif
      ? ["-ignore_loop", "0", "-i", resolve(item.filePath)]
      : ["-loop", "1", "-framerate", String(params.fps ?? 30), "-i", resolve(item.filePath)],
  );
  const sfxArgs = (params.sfxInputs ?? []).flatMap((file) => ["-i", resolve(file)]);

  return [
    "-v", "error",
    "-y",
    ...inputArgs,
    ...frameArgs,
    ...overlayArgs,
    ...sfxArgs,
    "-filter_complex_script", resolve(params.filterScriptPath),
    "-map", "[vout]",
    "-map", params.audioOutLabel,
    "-c:v", "libx264",
    "-preset", preset,
    "-crf", crf,
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "192k",
    "-progress", "pipe:1",
    resolve(params.outPath),
  ];
}
