import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFile } from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";
import { parseCssColor, type FaceCrop, type Layout, type SceneCue } from "@clipyk/core/browser";
import { DEFAULT_FACE, layoutSlots } from "@clipyk/scenes/geometry";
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

interface TimedPlacement {
  enable: string;
  x: number;
  y: number;
}

interface BranchOverlayGroup {
  kind: "slotted" | "pip" | "full" | "blurred-custom";
  fitChain: string;
  maskKey?: string;
  placements: TimedPlacement[];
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
  const hex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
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
    isChangedMetric(video.scale, 1) || isChangedMetric(video.dx, 0) || isChangedMetric(video.dy, 0)
  );
}

function isActiveCueWindow(cue: SceneCue): boolean {
  return Number.isFinite(cue.startSec) && Number.isFinite(cue.endSec) && cue.endSec > cue.startSec;
}

function cueNeedsStageOverlay(cue: SceneCue): boolean {
  if (!isActiveCueWindow(cue)) return false;
  return !isDefaultStageLayout(cue.layout) || hasCustomVideoTransform(cue.video);
}

function cueWindowEnable(cue: SceneCue): string {
  return `between(t,${cue.startSec.toFixed(4)},${cue.endSec.toFixed(4)})`;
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
 * cues via `@napi-rs/canvas`, saved under `<publicDir>/frame/pip-mask-<key>.png`.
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
    const canvas = createCanvas(pip.wPx, pip.hPx);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, pip.wPx, pip.hPx);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.roundRect(0, 0, pip.wPx, pip.hPx, rx);
    ctx.fill();
    await writeFile(outPath, canvas.toBuffer("image/png"));
    masks.set(pip.maskKey, outPath);
  }
  return masks;
}

function buildCoordExpr(placements: readonly TimedPlacement[], axis: "x" | "y"): string {
  const first = placements[0]![axis];
  if (placements.every((p) => p[axis] === first)) {
    return String(first);
  }
  const counts = new Map<number, number>();
  for (const p of placements) {
    counts.set(p[axis], (counts.get(p[axis]) ?? 0) + 1);
  }
  let defaultVal = first;
  let maxCount = 0;
  for (const [val, count] of counts) {
    if (count > maxCount) {
      maxCount = count;
      defaultVal = val;
    }
  }
  let expr = String(defaultVal);
  for (let i = placements.length - 1; i >= 0; i--) {
    const p = placements[i]!;
    if (p[axis] === defaultVal) continue;
    expr = `if(${p.enable},${p[axis]},${expr})`;
  }
  return `'${expr}'`;
}

interface StageClassifyContext {
  stageW: number;
  stageH: number;
  effectiveFace: FaceCrop;
  sourceFit: "cover" | "contain";
  bgHex: string;
  pipMaskPaths: ReadonlyMap<string, string>;
}

interface BranchEntry {
  key: string;
  kind: BranchOverlayGroup["kind"];
  fitChain: string;
  placement: TimedPlacement;
  maskKey?: string;
}

const SLOTTED_LAYOUTS = new Set<Layout>(["split-left", "split-right", "video-top"]);

function buildPipBranchEntry(
  cue: SceneCue,
  enable: string,
  ctx: StageClassifyContext,
): BranchEntry {
  const pip = resolvePipGeometry(cue, ctx.stageW, ctx.stageH, ctx.effectiveFace);
  const fitChain = buildSlotFitChain(
    pip.wPx,
    pip.hPx,
    pip.objectPosX,
    pip.objectPosY,
    ctx.sourceFit,
    ctx.bgHex,
    cue.video,
  );
  const maskKey = pip.radiusPx > 0 && ctx.pipMaskPaths.has(pip.maskKey) ? pip.maskKey : undefined;
  return {
    key: `pip|${fitChain}|${maskKey ?? ""}`,
    kind: "pip",
    fitChain,
    placement: { enable, x: pip.xPx, y: pip.yPx },
    maskKey,
  };
}

function buildSlottedBranchEntry(
  cue: SceneCue,
  enable: string,
  ctx: StageClassifyContext,
): BranchEntry {
  const slot = layoutSlots(cue.layout, ctx.effectiveFace, [], {
    width: ctx.stageW,
    height: ctx.stageH,
  }).video;
  const slotW = toEvenDim(slot.rect.w * ctx.stageW, ctx.stageW);
  const slotH = toEvenDim(slot.rect.h * ctx.stageH, ctx.stageH);
  const slotX = Math.max(0, Math.min(ctx.stageW - slotW, Math.round(slot.rect.x * ctx.stageW)));
  const slotY = Math.max(0, Math.min(ctx.stageH - slotH, Math.round(slot.rect.y * ctx.stageH)));
  const fitChain = buildSlotFitChain(
    slotW,
    slotH,
    slot.objectPosX,
    slot.objectPosY,
    ctx.sourceFit,
    ctx.bgHex,
    cue.video,
  );
  return {
    key: `slotted|${fitChain}`,
    kind: "slotted",
    fitChain,
    placement: { enable, x: slotX, y: slotY },
  };
}

function buildFullBranchEntry(
  cue: SceneCue,
  enable: string,
  ctx: StageClassifyContext,
): BranchEntry {
  const slot = layoutSlots(cue.layout, ctx.effectiveFace, [], {
    width: ctx.stageW,
    height: ctx.stageH,
  }).video;
  const fitChain = buildSlotFitChain(
    ctx.stageW,
    ctx.stageH,
    slot.objectPosX,
    slot.objectPosY,
    ctx.sourceFit,
    ctx.bgHex,
    cue.video,
  );
  const kind = cue.layout === "blurred-behind" ? "blurred-custom" : "full";
  return { key: `${kind}|${fitChain}`, kind, fitChain, placement: { enable, x: 0, y: 0 } };
}

function resolveBranchEntry(cue: SceneCue, enable: string, ctx: StageClassifyContext): BranchEntry {
  if (cue.layout === "pip-bubble") return buildPipBranchEntry(cue, enable, ctx);
  if (SLOTTED_LAYOUTS.has(cue.layout)) return buildSlottedBranchEntry(cue, enable, ctx);
  return buildFullBranchEntry(cue, enable, ctx);
}

function appendBranchEntry(
  groupByKey: Map<string, BranchOverlayGroup>,
  branchGroups: BranchOverlayGroup[],
  entry: BranchEntry,
): void {
  const existing = groupByKey.get(entry.key);
  if (existing) {
    existing.placements.push(entry.placement);
    return;
  }
  const group: BranchOverlayGroup = {
    kind: entry.kind,
    fitChain: entry.fitChain,
    maskKey: entry.maskKey,
    placements: [entry.placement],
  };
  groupByKey.set(entry.key, group);
  branchGroups.push(group);
}

function classifyStageSegments(
  activeSegments: readonly SceneCue[],
  ctx: StageClassifyContext,
): {
  inlineBlurEnables: string[];
  graphicOnlyEnables: string[];
  branchGroups: BranchOverlayGroup[];
} {
  const inlineBlurEnables: string[] = [];
  const graphicOnlyEnables: string[] = [];
  const groupByKey = new Map<string, BranchOverlayGroup>();
  const branchGroups: BranchOverlayGroup[] = [];

  for (const cue of activeSegments) {
    const enable = cueWindowEnable(cue);
    if (cue.layout === "graphic-only") {
      graphicOnlyEnables.push(enable);
    } else if (cue.layout === "blurred-behind" && !hasCustomVideoTransform(cue.video)) {
      inlineBlurEnables.push(enable);
    } else {
      appendBranchEntry(groupByKey, branchGroups, resolveBranchEntry(cue, enable, ctx));
    }
  }

  return { inlineBlurEnables, graphicOnlyEnables, branchGroups };
}

function allocateGroupPipMasks(
  filterParts: string[],
  branchGroups: readonly BranchOverlayGroup[],
  firstExtraInputIndex: number,
  pipMaskPaths: ReadonlyMap<string, string>,
): { extraInputs: string[]; groupMaskLabels: Map<number, string> } {
  const keyConsumers = new Map<string, number[]>();
  for (let i = 0; i < branchGroups.length; i++) {
    const maskKey = branchGroups[i]!.maskKey;
    if (!maskKey || !pipMaskPaths.has(maskKey)) continue;
    const list = keyConsumers.get(maskKey) ?? [];
    list.push(i);
    keyConsumers.set(maskKey, list);
  }

  const extraInputs: string[] = [];
  const groupMaskLabels = new Map<number, string>();
  let uniqueIdx = 0;
  for (const [maskKey, consumers] of keyConsumers) {
    const maskPath = pipMaskPaths.get(maskKey)!;
    const inputIdx = firstExtraInputIndex + extraInputs.length;
    extraInputs.push(maskPath);
    if (consumers.length === 1) {
      groupMaskLabels.set(consumers[0]!, `[${inputIdx}:v]`);
    } else {
      const splitLabels = consumers.map((_, k) => `[vstg_m${uniqueIdx}_${k}]`);
      filterParts.push(`[${inputIdx}:v]split=${consumers.length}${splitLabels.join("")}`);
      consumers.forEach((groupIdx, k) => {
        groupMaskLabels.set(groupIdx, splitLabels[k]!);
      });
    }
    uniqueIdx++;
  }
  return { extraInputs, groupMaskLabels };
}

const BLURRED_BEHIND_SIGMA = 22;
const BLURRED_BEHIND_KEEP = 0.45; // 1 - dim (0.55), matching VideoStage.tsx black@0.55 overlay

/**
 * Matches VideoStage.tsx `blurred-behind` (`blur(22px)` + `rgba(0,0,0,0.55)`).
 * Uses `lutyuv` instead of `drawbox=color=black@0.55` because `drawbox` on
 * 4:2:0 YUV blends subsampled U/V planes in-place per 2x2 block (4x), leaving
 * ~4% chroma (`0.45^4`) and washing out colors.
 */
function buildBlurredBehindChain(enable: string): string {
  const k = BLURRED_BEHIND_KEEP;
  return (
    `gblur=sigma=${BLURRED_BEHIND_SIGMA}:enable='${enable}',` +
    `lutyuv=y='16+(val-16)*${k}':u='128+(val-128)*${k}':v='128+(val-128)*${k}':enable='${enable}'`
  );
}

function appendBranchOverlayGroup(params: {
  filterParts: string[];
  group: BranchOverlayGroup;
  index: number;
  inBranch: string;
  curLabel: string;
  bgHex: string;
  maskLabel?: string;
}): string {
  const { filterParts, group, index, inBranch, curLabel, bgHex, maskLabel } = params;
  const combinedEnable = group.placements.map((p) => p.enable).join("+");
  const xExpr = buildCoordExpr(group.placements, "x");
  const yExpr = buildCoordExpr(group.placements, "y");
  const branchLabel = `[vstg_b${index}]`;
  const outLabel = `[vstg_s${index}]`;

  if (group.kind === "blurred-custom") {
    filterParts.push(
      `${inBranch}${group.fitChain},${buildBlurredBehindChain(combinedEnable)}${branchLabel}`,
    );
    filterParts.push(
      `${curLabel}${branchLabel}overlay=x=0:y=0:enable='${combinedEnable}'${outLabel}`,
    );
    return outLabel;
  }

  if (group.kind === "full") {
    filterParts.push(`${inBranch}${group.fitChain}${branchLabel}`);
    filterParts.push(
      `${curLabel}${branchLabel}overlay=x=0:y=0:enable='${combinedEnable}'${outLabel}`,
    );
    return outLabel;
  }

  const bgLabel = `[vstg_bg${index}]`;
  filterParts.push(
    `${curLabel}drawbox=x=0:y=0:w=iw:h=ih:color=${bgHex}:t=fill:enable='${combinedEnable}'${bgLabel}`,
  );

  if (group.kind === "pip") {
    if (maskLabel) {
      const rawLabel = `[vstg_pipraw${index}]`;
      filterParts.push(`${inBranch}${group.fitChain},format=rgba${rawLabel}`);
      filterParts.push(
        `${rawLabel}${maskLabel}alphamerge=enable='${combinedEnable}'${branchLabel}`,
      );
    } else {
      filterParts.push(`${inBranch}${group.fitChain},format=rgba${branchLabel}`);
    }
  } else {
    filterParts.push(`${inBranch}${group.fitChain}${branchLabel}`);
  }

  filterParts.push(
    `${bgLabel}${branchLabel}overlay=x=${xExpr}:y=${yExpr}:enable='${combinedEnable}'${outLabel}`,
  );
  return outLabel;
}

/**
 * Appends single-pass, frame-accurate stage layout filters onto `filterParts`
 * matching `VideoStage.tsx` and `stage.ts` across all 8 layouts plus per-cue
 * `video.scale`/`dx`/`dy` transforms.
 *
 * Performance: applies `blurred-behind` (without custom transform) and
 * `graphic-only` inline with `enable='...'` (no extra `split`/`scale`), and
 * deduplicates identical slot/PIP `scale` branches across cues so each unique
 * slot geometry is scaled at most once.
 */
export function appendStageLayoutFilters(params: StageLayoutFilterParams): StageLayoutFilterResult {
  const stageW = toEvenDim(params.stageWidth);
  const stageH = toEvenDim(params.stageHeight);
  const effectiveFace = params.face ?? DEFAULT_FACE;
  const bgHex = toFfmpegHex(params.themeBg);
  const sourceFit = params.sourceFit ?? "cover";
  const activeSegments = params.cues.filter(cueNeedsStageOverlay);

  const { inlineBlurEnables, graphicOnlyEnables, branchGroups } = classifyStageSegments(
    activeSegments,
    {
      stageW,
      stageH,
      effectiveFace,
      sourceFit,
      bgHex,
      pipMaskPaths: params.pipMaskPaths,
    },
  );

  let baseInLabel = params.inputLabel;
  if (branchGroups.length > 0) {
    const splitTargets = ["[vstg_base]", ...branchGroups.map((_, k) => `[vstg_in${k}]`)];
    params.filterParts.push(
      `${params.inputLabel}split=${splitTargets.length}${splitTargets.join("")}`,
    );
    baseInLabel = "[vstg_base]";
  }

  const baseSlot = layoutSlots("full-bleed", effectiveFace, [], {
    width: stageW,
    height: stageH,
  }).video;
  const baseFitChain = buildSlotFitChain(
    stageW,
    stageH,
    baseSlot.objectPosX,
    baseSlot.objectPosY,
    sourceFit,
    bgHex,
  );
  params.filterParts.push(`${baseInLabel}${baseFitChain}[vstg_0]`);

  let curLabel = "[vstg_0]";
  if (inlineBlurEnables.length > 0) {
    const blurEnable = inlineBlurEnables.join("+");
    params.filterParts.push(`${curLabel}${buildBlurredBehindChain(blurEnable)}[vstg_blur]`);
    curLabel = "[vstg_blur]";
  }

  if (graphicOnlyEnables.length > 0) {
    const graphicEnable = graphicOnlyEnables.join("+");
    params.filterParts.push(
      `${curLabel}drawbox=x=0:y=0:w=iw:h=ih:color=${bgHex}:t=fill:enable='${graphicEnable}'[vstg_go]`,
    );
    curLabel = "[vstg_go]";
  }

  const { extraInputs, groupMaskLabels } = allocateGroupPipMasks(
    params.filterParts,
    branchGroups,
    params.firstExtraInputIndex,
    params.pipMaskPaths,
  );

  for (let i = 0; i < branchGroups.length; i++) {
    curLabel = appendBranchOverlayGroup({
      filterParts: params.filterParts,
      group: branchGroups[i]!,
      index: i,
      inBranch: `[vstg_in${i}]`,
      curLabel,
      bgHex,
      maskLabel: groupMaskLabels.get(i),
    });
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
