import { ZOOM_SPEED_RAMP_SEC, type ZoomEasing, type ZoomRegion } from "@ossclip/core/browser";

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function fmt(n: number): string {
  return Number(n.toFixed(4)).toString();
}

export function easingExpr(pExpr: string, easing: ZoomEasing): string {
  switch (easing) {
    case "smooth":
      return `pow(${pExpr},3)*(${pExpr}*(${pExpr}*6-15)+10)`;
    case "balanced":
      return `(0.5-0.5*cos(PI*${pExpr}))`;
    case "dynamic":
      return `(1-pow(2,-10*${pExpr}))`;
    case "gentle-spring":
      return `max(0,1-exp(-5.2*${pExpr})*cos(1.35*PI*${pExpr}))`;
    case "bouncy-spring":
      return `max(0,1-exp(-3.6*${pExpr})*cos(2.35*PI*${pExpr}))`;
  }
}

function regionScaleExpr(r: ZoomRegion): string {
  const dur = r.endSec - r.startSec;
  const ramp = Math.min(ZOOM_SPEED_RAMP_SEC[r.speed] ?? 0.45, dur * 0.42);
  const s = fmt(r.startSec);
  const e = fmt(r.endSec);
  const rm = fmt(Math.max(0.02, ramp));
  const pIn = `clip((t-${s})/${rm},0,1)`;
  const pOut = `clip((${e}-t)/${rm},0,1)`;
  const factor = `if(lt(t-${s},${rm}),${easingExpr(pIn, r.easing)},if(lt(${e}-t,${rm}),${easingExpr(pOut, r.easing)},1))`;
  return `(1+${fmt(r.scale - 1)}*${factor})`;
}

export function validFfmpegZoomRegions(regions: readonly ZoomRegion[] | undefined): ZoomRegion[] {
  if (!regions || regions.length === 0) return [];
  return regions.filter(
    (r) =>
      Number.isFinite(r.startSec) &&
      Number.isFinite(r.endSec) &&
      r.endSec > r.startSec + 0.05 &&
      Number.isFinite(r.scale) &&
      r.scale > 1.01,
  );
}

export function buildZoomRegionExpressions(regions: readonly ZoomRegion[]): {
  scaleExpr: string;
  originXExpr: string;
  originYExpr: string;
} {
  let scaleExpr = "1";
  let originXExpr = "0.5";
  let originYExpr = "0.5";
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i]!;
    const cond = `between(t,${fmt(r.startSec)},${fmt(r.endSec)})`;
    scaleExpr = `if(${cond},${regionScaleExpr(r)},${scaleExpr})`;
    originXExpr = `if(${cond},${fmt(clamp01(r.x))},${originXExpr})`;
    originYExpr = `if(${cond},${fmt(clamp01(r.y))},${originYExpr})`;
  }
  return { scaleExpr, originXExpr, originYExpr };
}

export function appendZoomRegionFilters(
  filterParts: string[],
  inputLabel: string,
  regions: readonly ZoomRegion[] | undefined,
  width: number,
  height: number,
): string {
  const valid = validFfmpegZoomRegions(regions);
  if (valid.length === 0) return inputLabel;
  const w = Math.max(2, Math.round(width / 2) * 2);
  const h = Math.max(2, Math.round(height / 2) * 2);
  const { scaleExpr, originXExpr, originYExpr } = buildZoomRegionExpressions(valid);
  const scaledW = `trunc(${w}*(${scaleExpr})/2)*2`;
  const scaledH = `trunc(${h}*(${scaleExpr})/2)*2`;
  const outLabel = "[vzoomreg]";
  filterParts.push(
    `${inputLabel}scale=w='${scaledW}':h='${scaledH}':eval=frame:flags=lanczos,` +
      `crop=w=${w}:h=${h}:x='min((${scaledW})-ow,max(0,round((${originXExpr})*(${scaledW}-ow))))':y='min((${scaledH})-oh,max(0,round((${originYExpr})*(${scaledH}-oh))))'${outLabel}`,
  );
  return outLabel;
}
