import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { parseCssColor, type FaceCrop, type Layout, type SceneCue } from "@ossclip/core/browser";
import { DEFAULT_FACE, layoutSlots } from "@ossclip/scenes/geometry";
import { FRAME_ASSET_DIR } from "./frame-assets";

export interface StageLayoutFilterParams {
  filterParts: string[];
  inputLabel: string;
  cues: readonly SceneCue[];
  stageWidth: number;
  stageHeight: number;
  themeBg: string;
  face?: FaceCrop | null;
  sourceFit?: "cover" | "contain";
  firstExtraInputIndex: number;
  pipMaskPaths: ReadonlyMap<string, string>;
}

export interface StageLayoutFilterResult {
  videoOutLabel: string;
  extraInputs: string[];
}

interface PipGeometry {
  xPx: number;
  yPx: number;
  wPx: number;
  hPx: number;
  radiusPx: number;
  maskKey: string;
  objectPosX: number;
  objectPosY: number;
}

interface StageOverlayContext {
  filterParts: string[];
  stageW: number;
  stageH: number;
  effectiveFace: FaceCrop;
  bgHex: string;
  sourceFit: "cover" | "contain";
  branchLabels: ReadonlyMap<number, string>;
  segmentMaskLabels: ReadonlyMap<number, string>;
}

function toEvenDim(px: number, maxPx?: number): number {
  const rounded = Math.max(2, Math.round(px / 2) * 2);
  if (maxPx === undefined) return rounded;
  const maxEven = Math.max(2, Math.floor(maxPx / 2) * 2);
  return Math.min(rounded, maxEven);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function fmtNum(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(6)));
}

function toFfmpegHex(cssColor: string): string {
  const c = parseCssColor(cssColor);
  if (!c) return "0x0b0b0e";
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `0x${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
}

function isDefaultStageLayout(layout: Layout): boolean {
  return layout === "full-bleed" || layout === "lower-third";
}

function isChangedMetric(value: number | undefined, defaultValue: number): boolean {
  return value !== undefined && Number.isFinite(value) && value !== defaultValue;
}

function hasCustomVideoTransform(video: SceneCue["video"]): boolean {
  if (!video) return false;
  return (
    isChangedMetric(video.scale, 1) ||
    isChangedMetric(video.dx, 0) ||
    isChangedMetric(video.dy, 0)
  );
}

function isActiveCueWindow(cue: SceneCue): boolean {
  return Number.isFinite(cue.startSec) && Number.isFinite(cue.endSec) && cue.endSec > cue.startSec;
}

function cueNeedsStageOverlay(cue: SceneCue): boolean {
  if (!isActiveCueWindow(cue)) return false;
  return !isDefaultStageLayout(cue.layout) || hasCustomVideoTransform(cue.video);
}

function resolveClampedProp(
  val: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function resolvePipGeometry(
  cue: SceneCue,
  stageWidth: number,
  stageHeight: number,
  face: FaceCrop,
): PipGeometry {
  const stageW = toEvenDim(stageWidth);
  const stageH = toEvenDim(stageHeight);
  const v = layoutSlots("pip-bubble", face, [], { width: stageW, height: stageH }).video;
  const pip = cue.pip;
  const rectX = resolveClampedProp(pip?.x, v.rect.x, 0, 1 - v.rect.w);
  const rectY = resolveClampedProp(pip?.y, v.rect.y, 0, 1 - v.rect.h);
  const cornerRadius = resolveClampedProp(pip?.cornerRadius, v.cornerRadius, 0, 1);

  const wPx = toEvenDim(v.rect.w * stageW, stageW);
  const hPx = toEvenDim(v.rect.h * stageH, stageH);
  const xPx = Math.max(0, Math.min(stageW - wPx, Math.round(rectX * stageW)));
  const yPx = Math.max(0, Math.min(stageH - hPx, Math.round(rectY * stageH)));
  const minDim = Math.min(wPx, hPx);
  const radiusPx = Math.min(minDim / 2, Math.max(0, (cornerRadius * minDim) / 2));

  return {
    xPx,
    yPx,
    wPx,
    hPx,
    radiusPx,
    maskKey: `${wPx}x${hPx}r${Math.round(radiusPx)}`,
    objectPosX: v.objectPosX,
    objectPosY: v.objectPosY,
  };
}

function buildBaseSlotFit(
  slotW: number,
  slotH: number,
  objectPosX: number,
  objectPosY: number,
  sourceFit: "cover" | "contain",
  bgHex: string,
): string {
  if (sourceFit === "contain") {
    return (
      `scale=${slotW}:${slotH}:force_original_aspect_ratio=decrease:flags=lanczos,` +
      `pad=${slotW}:${slotH}:(ow-iw)/2:(oh-ih)/2:color=${bgHex},setsar=1`
    );
  }
  const px = fmtNum(clamp01(objectPosX));
  const py = fmtNum(clamp01(objectPosY));
  return (
    `scale=${slotW}:${slotH}:force_original_aspect_ratio=increase:flags=lanczos,` +
    `crop=${slotW}:${slotH}:x='min(iw-${slotW},max(0,round((iw-${slotW})*${px})))':` +
    `y='min(ih-${slotH},max(0,round((ih-${slotH})*${py})))',setsar=1`
  );
}

function finiteNumberOr(val: number | undefined, fallback: number): number {
  return val !== undefined && Number.isFinite(val) ? val : fallback;
}

function appendVideoTransformChain(
  baseFit: string,
  slotW: number,
  slotH: number,
  bgHex: string,
  video: NonNullable<SceneCue["video"]>,
): string {
  const rawScale = finiteNumberOr(video.scale, 1);
  const scale = rawScale > 0 ? rawScale : 1;
  const dx = finiteNumberOr(video.dx, 0);
  const dy = finiteNumberOr(video.dy, 0);

  const scaledW = toEvenDim(slotW * scale);
  const scaledH = toEvenDim(slotH * scale);
  // Matches VideoStage.tsx `transformOrigin: "50% 40%"` + `translate(dx, dy) scale(s)`.
  const imgX = 0.5 * (slotW - scaledW) + dx;
  const imgY = 0.4 * (slotH - scaledH) + dy;

  const srcCropX = Math.max(0, Math.round(-imgX));
  const srcCropY = Math.max(0, Math.round(-imgY));
  const dstPadX = Math.max(0, Math.round(imgX));
  const dstPadY = Math.max(0, Math.round(imgY));
  const visW = Math.min(scaledW - srcCropX, slotW - dstPadX);
  const visH = Math.min(scaledH - srcCropY, slotH - dstPadY);

  if (visW < 2 || visH < 2) {
    return `${baseFit},drawbox=x=0:y=0:w=iw:h=ih:color=${bgHex}:t=fill`;
  }
  if (visW === slotW && visH === slotH && dstPadX === 0 && dstPadY === 0) {
    return `${baseFit},scale=${scaledW}:${scaledH}:flags=lanczos,crop=${slotW}:${slotH}:${srcCropX}:${srcCropY},setsar=1`;
  }
  return (
    `${baseFit},scale=${scaledW}:${scaledH}:flags=lanczos,format=rgba,` +
    `crop=${visW}:${visH}:${srcCropX}:${srcCropY},` +
    `pad=${slotW}:${slotH}:${dstPadX}:${dstPadY}:color=${bgHex},setsar=1`
  );
}

function buildSlotFitChain(
  slotW: number,
  slotH: number,
  objectPosX: number,
  objectPosY: number,
  sourceFit: "cover" | "contain",
  bgHex: string,
  video?: SceneCue["video"],
): string {
  const baseFit = buildBaseSlotFit(slotW, slotH, objectPosX, objectPosY, sourceFit, bgHex);
  if (!video || !hasCustomVideoTransform(video)) {
    return baseFit;
  }
  return appendVideoTransformChain(baseFit, slotW, slotH, bgHex, video);
}

/**
 * Returns `true` only when at least one cue requires non-default stage layout
 * composition or per-cue video transform, keeping plain renders on the fast
 * default filtergraph.
 */
export function needsStageLayoutGraph(cues: readonly SceneCue[] | undefined): boolean {
  if (!cues || cues.length === 0) return false;
  return cues.some(cueNeedsStageOverlay);
}

/**
 * Generates deduplicated antialiased grayscale alpha mask PNGs for `pip-bubble`
 * cues via `sharp`, saved under `<publicDir>/frame/pip-mask-<key>.png`.
 */
export async function preparePipMasks(
  cues: readonly SceneCue[],
  stageSize: { width: number; height: number },
  publicDir: string,
): Promise<Map<string, string>> {
  const masks = new Map<string, string>();
  for (const cue of cues) {
    if (cue.layout !== "pip-bubble" || !isActiveCueWindow(cue)) continue;
    const pip = resolvePipGeometry(cue, stageSize.width, stageSize.height, DEFAULT_FACE);
    if (pip.radiusPx <= 0 || masks.has(pip.maskKey)) continue;

    const outPath = join(publicDir, FRAME_ASSET_DIR, `pip-mask-${pip.maskKey}.png`);
    await mkdir(dirname(outPath), { recursive: true });
    const rx = Number(pip.radiusPx.toFixed(2));
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${pip.wPx}" height="${pip.hPx}" viewBox="0 0 ${pip.wPx} ${pip.hPx}">` +
      `<rect x="0" y="0" width="${pip.wPx}" height="${pip.hPx}" rx="${rx}" ry="${rx}" fill="#ffffff"/>` +
      `</svg>`;
    await sharp(Buffer.from(svg))
      .flatten({ background: { r: 0, g: 0, b: 0 } })
      .grayscale()
      .png()
      .toFile(outPath);
    masks.set(pip.maskKey, outPath);
  }
  return masks;
}

interface MaskAllocation {
  extraInputs: string[];
  /** Per active-segment index -> FFmpeg stream label for its PIP mask. */
  segmentMaskLabels: Map<number, string>;
}

function allocatePipMasks(
  filterParts: string[],
  activeSegments: readonly SceneCue[],
  stageW: number,
  stageH: number,
  effectiveFace: FaceCrop,
  firstExtraInputIndex: number,
  pipMaskPaths: ReadonlyMap<string, string>,
): MaskAllocation {
  const keyConsumers = new Map<string, number[]>();
  for (let i = 0; i < activeSegments.length; i++) {
    const cue = activeSegments[i]!;
    if (cue.layout !== "pip-bubble") continue;
    const pip = resolvePipGeometry(cue, stageW, stageH, effectiveFace);
    if (pip.radiusPx <= 0 || !pipMaskPaths.has(pip.maskKey)) continue;
    const list = keyConsumers.get(pip.maskKey) ?? [];
    list.push(i);
    keyConsumers.set(pip.maskKey, list);
  }

  const extraInputs: string[] = [];
  const segmentMaskLabels = new Map<number, string>();
  let uniqueIdx = 0;
  for (const [maskKey, consumers] of keyConsumers) {
    const maskPath = pipMaskPaths.get(maskKey)!;
    const inputIdx = firstExtraInputIndex + extraInputs.length;
    extraInputs.push(maskPath);
    if (consumers.length === 1) {
      segmentMaskLabels.set(consumers[0]!, `[${inputIdx}:v]`);
    } else {
      const splitLabels = consumers.map((_, k) => `[vstg_m${uniqueIdx}_${k}]`);
      filterParts.push(`[${inputIdx}:v]split=${consumers.length}${splitLabels.join("")}`);
      consumers.forEach((segIdx, k) => {
        segmentMaskLabels.set(segIdx, splitLabels[k]!);
      });
    }
    uniqueIdx++;
  }

  return { extraInputs, segmentMaskLabels };
}

function setupStageBranches(
  filterParts: string[],
  inputLabel: string,
  activeSegments: readonly SceneCue[],
): { baseInLabel: string; branchLabels: Map<number, string> } {
  const branchSegIndices = activeSegments
    .map((cue, i) => (cue.layout === "graphic-only" ? -1 : i))
    .filter((i) => i >= 0);

  const branchLabels = new Map<number, string>();
  if (branchSegIndices.length === 0) {
    return { baseInLabel: inputLabel, branchLabels };
  }
  const splitTargets = ["[vstg_base]", ...branchSegIndices.map((_, k) => `[vstg_in${k}]`)];
  filterParts.push(`${inputLabel}split=${splitTargets.length}${splitTargets.join("")}`);
  branchSegIndices.forEach((segIdx, k) => {
    branchLabels.set(segIdx, `[vstg_in${k}]`);
  });
  return { baseInLabel: "[vstg_base]", branchLabels };
}

function resolveStageSlot(ctx: StageOverlayContext, layout: Layout) {
  return layoutSlots(layout, ctx.effectiveFace, [], {
    width: ctx.stageW,
    height: ctx.stageH,
  }).video;
}

function appendGraphicOnlyOverlay(
  ctx: StageOverlayContext,
  _cue: SceneCue,
  _index: number,
  curLabel: string,
  enable: string,
  outLabel: string,
): void {
  ctx.filterParts.push(
    `${curLabel}drawbox=x=0:y=0:w=iw:h=ih:color=${ctx.bgHex}:t=fill:enable='${enable}'${outLabel}`,
  );
}

function appendFullStageOverlay(
  ctx: StageOverlayContext,
  cue: SceneCue,
  index: number,
  curLabel: string,
  enable: string,
  outLabel: string,
  postFitFilter = "",
): void {
  const inBranch = ctx.branchLabels.get(index)!;
  const slot = resolveStageSlot(ctx, cue.layout);
  const fitChain = buildSlotFitChain(
    ctx.stageW,
    ctx.stageH,
    slot.objectPosX,
    slot.objectPosY,
    ctx.sourceFit,
    ctx.bgHex,
    cue.video,
  );
  const branchLabel = `[vstg_b${index}]`;
  ctx.filterParts.push(`${inBranch}${fitChain}${postFitFilter}${branchLabel}`);
  ctx.filterParts.push(`${curLabel}${branchLabel}overlay=x=0:y=0:enable='${enable}'${outLabel}`);
}

function appendBlurredBehindOverlay(
  ctx: StageOverlayContext,
  cue: SceneCue,
  index: number,
  curLabel: string,
  enable: string,
  outLabel: string,
): void {
  appendFullStageOverlay(
    ctx,
    cue,
    index,
    curLabel,
    enable,
    outLabel,
    ",gblur=sigma=11,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.55:t=fill",
  );
}

function appendSlottedOverlay(
  ctx: StageOverlayContext,
  cue: SceneCue,
  index: number,
  curLabel: string,
  enable: string,
  outLabel: string,
): void {
  const inBranch = ctx.branchLabels.get(index)!;
  const slot = resolveStageSlot(ctx, cue.layout);
  const slotW = toEvenDim(slot.rect.w * ctx.stageW, ctx.stageW);
  const slotH = toEvenDim(slot.rect.h * ctx.stageH, ctx.stageH);
  const slotX = Math.max(0, Math.min(ctx.stageW - slotW, Math.round(slot.rect.x * ctx.stageW)));
  const slotY = Math.max(0, Math.min(ctx.stageH - slotH, Math.round(slot.rect.y * ctx.stageH)));
  const bgLabel = `[vstg_bg${index}]`;
  const branchLabel = `[vstg_b${index}]`;
  const fitChain = buildSlotFitChain(
    slotW,
    slotH,
    slot.objectPosX,
    slot.objectPosY,
    ctx.sourceFit,
    ctx.bgHex,
    cue.video,
  );
  ctx.filterParts.push(
    `${curLabel}drawbox=x=0:y=0:w=iw:h=ih:color=${ctx.bgHex}:t=fill:enable='${enable}'${bgLabel}`,
  );
  ctx.filterParts.push(`${inBranch}${fitChain}${branchLabel}`);
  ctx.filterParts.push(`${bgLabel}${branchLabel}overlay=x=${slotX}:y=${slotY}:enable='${enable}'${outLabel}`);
}

function appendPipBubbleOverlay(
  ctx: StageOverlayContext,
  cue: SceneCue,
  index: number,
  curLabel: string,
  enable: string,
  outLabel: string,
): void {
  const inBranch = ctx.branchLabels.get(index)!;
  const pip = resolvePipGeometry(cue, ctx.stageW, ctx.stageH, ctx.effectiveFace);
  const bgLabel = `[vstg_bg${index}]`;
  const fitChain = buildSlotFitChain(
    pip.wPx,
    pip.hPx,
    pip.objectPosX,
    pip.objectPosY,
    ctx.sourceFit,
    ctx.bgHex,
    cue.video,
  );
  ctx.filterParts.push(
    `${curLabel}drawbox=x=0:y=0:w=iw:h=ih:color=${ctx.bgHex}:t=fill:enable='${enable}'${bgLabel}`,
  );
  const maskLabel = ctx.segmentMaskLabels.get(index);
  const branchLabel = `[vstg_b${index}]`;
  if (pip.radiusPx > 0 && maskLabel) {
    const rawLabel = `[vstg_pipraw${index}]`;
    ctx.filterParts.push(`${inBranch}${fitChain},format=rgba${rawLabel}`);
    ctx.filterParts.push(`${rawLabel}${maskLabel}alphamerge${branchLabel}`);
  } else {
    ctx.filterParts.push(`${inBranch}${fitChain},format=rgba${branchLabel}`);
  }
  ctx.filterParts.push(`${bgLabel}${branchLabel}overlay=x=${pip.xPx}:y=${pip.yPx}:enable='${enable}'${outLabel}`);
}

type StageOverlayHandler = (
  ctx: StageOverlayContext,
  cue: SceneCue,
  index: number,
  curLabel: string,
  enable: string,
  outLabel: string,
) => void;

const STAGE_OVERLAY_HANDLERS: Record<Layout, StageOverlayHandler> = {
  "graphic-only": appendGraphicOnlyOverlay,
  "blurred-behind": appendBlurredBehindOverlay,
  "split-left": appendSlottedOverlay,
  "split-right": appendSlottedOverlay,
  "video-top": appendSlottedOverlay,
  "pip-bubble": appendPipBubbleOverlay,
  "full-bleed": appendFullStageOverlay,
  "lower-third": appendFullStageOverlay,
};

function appendCueStageOverlay(
  ctx: StageOverlayContext,
  cue: SceneCue,
  index: number,
  curLabel: string,
): string {
  const enable = `between(t,${cue.startSec.toFixed(4)},${cue.endSec.toFixed(4)})`;
  const outLabel = `[vstg_s${index}]`;
  STAGE_OVERLAY_HANDLERS[cue.layout](ctx, cue, index, curLabel, enable, outLabel);
  return outLabel;
}

/**
 * Appends single-pass, frame-accurate stage layout filters onto `filterParts`
 * matching `VideoStage.tsx` and `stage.ts` across all 8 layouts plus per-cue
 * `video.scale`/`dx`/`dy` transforms.
 */
export function appendStageLayoutFilters(params: StageLayoutFilterParams): StageLayoutFilterResult {
  const stageW = toEvenDim(params.stageWidth);
  const stageH = toEvenDim(params.stageHeight);
  const effectiveFace = params.face ?? DEFAULT_FACE;
  const bgHex = toFfmpegHex(params.themeBg);
  const sourceFit = params.sourceFit ?? "cover";
  const activeSegments = params.cues.filter(cueNeedsStageOverlay);

  const { baseInLabel, branchLabels } = setupStageBranches(
    params.filterParts,
    params.inputLabel,
    activeSegments,
  );
  const baseSlot = layoutSlots("full-bleed", effectiveFace, [], { width: stageW, height: stageH }).video;
  const baseFitChain = buildSlotFitChain(stageW, stageH, baseSlot.objectPosX, baseSlot.objectPosY, sourceFit, bgHex);
  params.filterParts.push(`${baseInLabel}${baseFitChain}[vstg_0]`);

  const { extraInputs, segmentMaskLabels } = allocatePipMasks(
    params.filterParts,
    activeSegments,
    stageW,
    stageH,
    effectiveFace,
    params.firstExtraInputIndex,
    params.pipMaskPaths,
  );

  const ctx: StageOverlayContext = {
    filterParts: params.filterParts,
    stageW,
    stageH,
    effectiveFace,
    bgHex,
    sourceFit,
    branchLabels,
    segmentMaskLabels,
  };

  let curLabel = "[vstg_0]";
  for (let i = 0; i < activeSegments.length; i++) {
    curLabel = appendCueStageOverlay(ctx, activeSegments[i]!, i, curLabel);
  }
  return { videoOutLabel: curLabel, extraInputs };
}

/**
 * Chains timeline-enabled `volume` filters onto `audioInLabel` for any cue
 * whose `video.volume` differs from `1`. Returns `audioInLabel` unchanged when
 * no cue overrides volume.
 */
export function appendSceneAudioVolumeFilters(
  filterParts: string[],
  audioInLabel: string,
  cues: readonly SceneCue[] | undefined,
): string {
  if (!cues || cues.length === 0) return audioInLabel;
  const filters: string[] = [];
  for (const cue of cues) {
    const vol = cue.video?.volume;
    if (vol === undefined || !Number.isFinite(vol) || vol === 1 || !isActiveCueWindow(cue)) {
      continue;
    }
    const clampedVol = Math.min(4, Math.max(0, vol));
    const start = cue.startSec.toFixed(4);
    const end = cue.endSec.toFixed(4);
    filters.push(`volume=${clampedVol.toFixed(3)}:enable='between(t,${start},${end})'`);
  }
  if (filters.length === 0) return audioInLabel;
  const outLabel = "[ascenevol]";
  filterParts.push(`${audioInLabel}${filters.join(",")}${outLabel}`);
  return outLabel;
}
