import { hasHighlight, hasZoom, type ResolvedScreenFocus } from "@ossclip/core/browser";
import { easingExpr } from "./ffmpeg-zoom-regions";

function formatNorm(n: number): string {
  return Number(Math.min(1, Math.max(0, n)).toFixed(6)).toString();
}

function formatPositiveNorm(n: number): string {
  return Number(Math.min(1, Math.max(0.0001, n)).toFixed(6)).toString();
}

function isValidFocusCue(c: ResolvedScreenFocus): boolean {
  const nums = [c.outStart, c.outEnd, c.rect.x, c.rect.y, c.rect.w, c.rect.h, c.zoomScale, c.easeSec];
  return nums.every(Number.isFinite) && c.outStart >= 0 && c.outEnd > c.outStart && c.rect.w > 0 && c.rect.h > 0;
}

function toFfmpegHexColor(hex: string): string {
  return /^#[0-9A-Fa-f]{6}$/.test(hex) ? `0x${hex.slice(1)}` : "0xFACC15";
}

function appendHighlightCue(
  filterParts: string[],
  curLabel: string,
  cue: ResolvedScreenFocus,
  idx: number,
): string {
  const x = formatNorm(cue.rect.x);
  const y = formatNorm(cue.rect.y);
  const w = formatPositiveNorm(cue.rect.w);
  const h = formatPositiveNorm(cue.rect.h);
  const right = formatNorm(Math.min(1, cue.rect.x + cue.rect.w));
  const bottom = formatNorm(Math.min(1, cue.rect.y + cue.rect.h));
  const enable = `between(t,${cue.outStart.toFixed(4)},${cue.outEnd.toFixed(4)})`;
  const color = toFfmpegHexColor(cue.color);

  const boxes: string[] = [];
  if (cue.highlightStyle === "spotlight") {
    if (cue.rect.y > 0.001) {
      boxes.push(`drawbox=x=0:y=0:w=iw:h='round(ih*${y})':color=black@0.48:t=fill:enable='${enable}'`);
    }
    if (cue.rect.y + cue.rect.h < 0.999) {
      boxes.push(
        `drawbox=x=0:y='round(ih*${bottom})':w=iw:h='max(0,ih-round(ih*${bottom}))':color=black@0.48:t=fill:enable='${enable}'`,
      );
    }
    if (cue.rect.x > 0.001) {
      boxes.push(
        `drawbox=x=0:y='round(ih*${y})':w='round(iw*${x})':h='max(2,round(ih*${h}))':color=black@0.48:t=fill:enable='${enable}'`,
      );
    }
    if (cue.rect.x + cue.rect.w < 0.999) {
      boxes.push(
        `drawbox=x='round(iw*${right})':y='round(ih*${y})':w='max(0,iw-round(iw*${right}))':h='max(2,round(ih*${h}))':color=black@0.48:t=fill:enable='${enable}'`,
      );
    }
  }

  // Crisp accent border around the highlighted region.
  boxes.push(
    `drawbox=x='round(iw*${x})':y='round(ih*${y})':w='max(2,round(iw*${w}))':h='max(2,round(ih*${h}))':color=${color}@0.95:t='max(3,round(iw*0.003))':enable='${enable}'`,
  );

  const outLabel = `[vhl${idx}]`;
  filterParts.push(`${curLabel}${boxes.join(",")}${outLabel}`);
  return outLabel;
}

function zoomRampExpr(cue: ResolvedScreenFocus): string {
  const s = cue.outStart.toFixed(4);
  const e = cue.outEnd.toFixed(4);
  const duration = cue.outEnd - cue.outStart;
  const ease = Math.min(cue.easeSec, duration * 0.45);
  if (ease <= 0.01) {
    return `between(t,${s},${e})`;
  }
  const rm = ease.toFixed(4);
  const easing = cue.easing ?? "balanced";
  const pIn = `clip((t-${s})/${rm},0,1)`;
  const pOut = `clip((${e}-t)/${rm},0,1)`;
  const factor = `if(lt(t-${s},${rm}),${easingExpr(pIn, easing)},if(lt(${e}-t,${rm}),${easingExpr(pOut, easing)},1))`;
  return `between(t,${s},${e})*${factor}`;
}

export function clampZoomScaleToRect(zoomScale: number, rect: { w: number; h: number }): number {
  const maxSpan = Math.min(1, Math.max(rect.w, rect.h) + 0.04);
  if (!(maxSpan > 0)) return zoomScale;
  const maxSafe = Math.max(1, 1 / maxSpan);
  return Math.min(zoomScale, maxSafe);
}

function appendZoomPass(
  filterParts: string[],
  curLabel: string,
  zoomCues: readonly ResolvedScreenFocus[],
  sourceSize: { width: number; height: number },
): string {
  const w = Math.max(2, Math.round(sourceSize.width / 2) * 2);
  const h = Math.max(2, Math.round(sourceSize.height / 2) * 2);

  const scaleTerms = zoomCues.map((cue) => {
    const safeScale = clampZoomScaleToRect(cue.zoomScale, cue.rect);
    const delta = Number((safeScale - 1).toFixed(4));
    return `${delta}*${zoomRampExpr(cue)}`;
  });
  const scaleExpr = `1+${scaleTerms.join("+")}`;

  const cxTerms = zoomCues.map((cue) => {
    const cx = Math.min(1, Math.max(0, cue.rect.x + cue.rect.w / 2));
    const dx = Number((cx - 0.5).toFixed(6));
    const s = cue.outStart.toFixed(4);
    const e = cue.outEnd.toFixed(4);
    return `(${dx})*between(t,${s},${e})`;
  });
  const cyTerms = zoomCues.map((cue) => {
    const cy = Math.min(1, Math.max(0, cue.rect.y + cue.rect.h / 2));
    const dy = Number((cy - 0.5).toFixed(6));
    const s = cue.outStart.toFixed(4);
    const e = cue.outEnd.toFixed(4);
    return `(${dy})*between(t,${s},${e})`;
  });

  const cxExpr = `0.5+${cxTerms.join("+")}`;
  const cyExpr = `0.5+${cyTerms.join("+")}`;

  const scaledW = `trunc(${w}*(${scaleExpr})/2)*2`;
  const scaledH = `trunc(${h}*(${scaleExpr})/2)*2`;
  const outLabel = "[vsfocus]";
  filterParts.push(
    `${curLabel}scale=w='${scaledW}':h='${scaledH}':eval=frame,` +
      `crop=w=${w}:h=${h}:x='min((${scaledW})-ow,max(0,round((${scaledW})*(${cxExpr})-ow/2)))':y='min((${scaledH})-oh,max(0,round((${scaledH})*(${cyExpr})-oh/2)))'${outLabel}`,
  );
  return outLabel;
}

/**
 * Append screen-recording focus filters (spotlight/box highlights + smooth
 * region zoom) onto `inputLabel` at source resolution, AFTER redactions so
 * blurred PII stays redacted even when zoomed in.
 */
export function appendScreenFocusFilters(
  filterParts: string[],
  inputLabel: string,
  screenFocus?: readonly ResolvedScreenFocus[],
  sourceSize?: { width: number; height: number },
): string {
  const valid = (screenFocus ?? []).filter(isValidFocusCue);
  if (valid.length === 0) return inputLabel;

  let curLabel = inputLabel;
  let hlIdx = 0;
  for (const cue of valid) {
    if (!hasHighlight(cue.kind)) continue;
    curLabel = appendHighlightCue(filterParts, curLabel, cue, hlIdx++);
  }

  const zoomCues = valid.filter((c) => hasZoom(c.kind) && c.zoomScale > 1.001);
  if (
    zoomCues.length > 0 &&
    sourceSize &&
    Number.isFinite(sourceSize.width) &&
    Number.isFinite(sourceSize.height) &&
    sourceSize.width >= 2 &&
    sourceSize.height >= 2
  ) {
    curLabel = appendZoomPass(filterParts, curLabel, zoomCues, sourceSize);
  }

  return curLabel;
}
