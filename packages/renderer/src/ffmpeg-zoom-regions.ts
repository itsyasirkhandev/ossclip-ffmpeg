import {
  ZOOM_SPEED_RAMP_SEC,
  type ZoomEasing,
  type ZoomRegion,
  type ZoomSegment,
} from "@clipyk/core/browser";

export interface EdlZoomParams {
  spans?: ReadonlyArray<{ srcIn: number; srcOut: number; outIn?: number; outOut?: number }>;
  zoomPlan?: readonly ZoomSegment[];
  punch?: { scale?: number; allowed?: readonly boolean[] } | null;
  staticCamera?: boolean;
  sourceFit?: "cover" | "contain";
}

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
    default: {
      const exhaustive: never = easing;
      return exhaustive;
    }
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

function resolveSpanOutRange(
  sp: { srcIn: number; srcOut: number; outIn?: number; outOut?: number },
  cursor: number,
): { outIn: number; outOut: number } {
  const outIn = sp.outIn ?? cursor;
  const outOut = sp.outOut ?? outIn + Math.max(0, sp.srcOut - sp.srcIn);
  return { outIn, outOut };
}

function collectPunchTerms(
  spans: ReadonlyArray<{ srcIn: number; srcOut: number; outIn?: number; outOut?: number }>,
  delta: string,
  allowed: readonly boolean[] | undefined,
): string[] {
  let punched = false;
  let cursor = 0;
  const terms: string[] = [];
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i]!;
    const prev = i > 0 ? spans[i - 1] : undefined;
    if (prev && sp.srcIn - prev.srcOut >= 0.15) punched = !punched;
    const { outIn, outOut } = resolveSpanOutRange(sp, cursor);
    cursor = outOut;
    const isAllowed = !allowed || allowed[i] !== false;
    if (punched && isAllowed && outOut > outIn + 0.01) {
      terms.push(`${delta}*between(t,${fmt(outIn)},${fmt(outOut)})`);
    }
  }
  return terms;
}

function computePunchScaleExpr(
  spans:
    | ReadonlyArray<{ srcIn: number; srcOut: number; outIn?: number; outOut?: number }>
    | undefined,
  punch: { scale?: number; allowed?: readonly boolean[] } | null | undefined,
): string | null {
  const activeScale = punch?.scale ?? 1.07;
  if (!spans || spans.length < 2 || !Number.isFinite(activeScale) || activeScale <= 1.001) {
    return null;
  }
  const terms = collectPunchTerms(spans, fmt(activeScale - 1), punch?.allowed);
  return terms.length > 0 ? `(1+${terms.join("+")})` : null;
}

function computeZoomPlanScaleExpr(
  zoomPlan: readonly ZoomSegment[] | undefined,
  sourceFit: "cover" | "contain" | undefined,
): string | null {
  if (sourceFit === "contain" || !zoomPlan || zoomPlan.length === 0) return null;
  const valid = zoomPlan.filter(
    (s) =>
      Number.isFinite(s.startSec) &&
      Number.isFinite(s.endSec) &&
      s.endSec > s.startSec + 0.01 &&
      (Math.abs(s.from - 1) > 0.001 || Math.abs(s.to - 1) > 0.001),
  );
  if (valid.length === 0) return null;
  let expr = "1";
  for (let i = valid.length - 1; i >= 0; i--) {
    const seg = valid[i]!;
    const s = fmt(seg.startSec);
    const e = fmt(seg.endSec);
    const d = fmt(seg.endSec - seg.startSec);
    const p = `clip((t-${s})/${d},0,1)`;
    const eased = `(${fmt(seg.from)}+${fmt(seg.to - seg.from)}*(0.5-0.5*cos(PI*${p})))`;
    expr = `if(between(t,${s},${e}),${eased},${expr})`;
  }
  return expr;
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

export function hasActiveOutputZoom(
  regions: readonly ZoomRegion[] | undefined,
  edlZoom?: EdlZoomParams,
): boolean {
  if (validFfmpegZoomRegions(regions).length > 0) return true;
  if (!edlZoom || edlZoom.staticCamera) return false;
  return Boolean(
    computePunchScaleExpr(edlZoom.spans, edlZoom.punch) ||
    computeZoomPlanScaleExpr(edlZoom.zoomPlan, edlZoom.sourceFit),
  );
}

export function appendZoomRegionFilters(
  filterParts: string[],
  inputLabel: string,
  regions: readonly ZoomRegion[] | undefined,
  width: number,
  height: number,
  edlZoom?: EdlZoomParams,
): string {
  const valid = validFfmpegZoomRegions(regions);
  const punchExpr =
    edlZoom && !edlZoom.staticCamera ? computePunchScaleExpr(edlZoom.spans, edlZoom.punch) : null;
  const planExpr =
    edlZoom && !edlZoom.staticCamera
      ? computeZoomPlanScaleExpr(edlZoom.zoomPlan, edlZoom.sourceFit)
      : null;
  if (valid.length === 0 && !punchExpr && !planExpr) return inputLabel;

  const w = Math.max(2, Math.round(width / 2) * 2);
  const h = Math.max(2, Math.round(height / 2) * 2);

  const edlBase =
    punchExpr && planExpr ? `(${punchExpr})*(${planExpr})` : (punchExpr ?? planExpr ?? "1");

  let scaleExpr = edlBase;
  let originXExpr = "0.5";
  let originYExpr = "0.5";
  if (valid.length > 0) {
    const zr = buildZoomRegionExpressions(valid);
    const anyRegionCond = valid
      .map((r) => `between(t,${fmt(r.startSec)},${fmt(r.endSec)})`)
      .join("+");
    scaleExpr = `if(${anyRegionCond},${zr.scaleExpr},${edlBase})`;
    originXExpr = zr.originXExpr;
    originYExpr = zr.originYExpr;
  }

  const scaledW = `trunc(${w}*(${scaleExpr})/2)*2`;
  const scaledH = `trunc(${h}*(${scaleExpr})/2)*2`;
  const outLabel = "[vzoomreg]";
  filterParts.push(
    `${inputLabel}scale=w='${scaledW}':h='${scaledH}':eval=frame:flags=lanczos,` +
      `crop=w=${w}:h=${h}:x='min((${scaledW})-ow,max(0,round((${originXExpr})*(${scaledW}-ow))))':y='min((${scaledH})-oh,max(0,round((${originYExpr})*(${scaledH}-oh))))'${outLabel}`,
  );
  return outLabel;
}
