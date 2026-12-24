import type { ResolvedRedaction } from "@clipyk/core/browser";

function formatNormCoord(n: number): string {
  return Number(Math.min(1, Math.max(0, n)).toFixed(6)).toString();
}

function formatPositiveNormSize(n: number): string {
  return Number(Math.min(1, Math.max(0.0001, n)).toFixed(6)).toString();
}

function isValidRenderRedaction(r: ResolvedRedaction): boolean {
  const nums = [r.outStart, r.outEnd, r.rect.x, r.rect.y, r.rect.w, r.rect.h];
  return (
    nums.every(Number.isFinite) &&
    r.outStart >= 0 &&
    r.outEnd > r.outStart &&
    r.rect.w > 0 &&
    r.rect.h > 0
  );
}

function isValidSize(size?: {
  width: number;
  height: number;
}): size is { width: number; height: number } {
  return Boolean(
    size &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width >= 2 &&
    size.height >= 2,
  );
}

function appendStyledRedactionStream(
  filterParts: string[],
  prefix: "vredb" | "vredp",
  downscaleExtra: string,
  upscaleFlags: "bicubic" | "neighbor",
  indices: readonly number[],
  sourceSize?: { width: number; height: number },
): Map<number, string> {
  const outputs = new Map<number, string>();
  if (indices.length === 0) return outputs;
  const fullLabel = indices.length === 1 ? `[${prefix}_s0]` : `[${prefix}_full]`;
  const upscaleW = isValidSize(sourceSize)
    ? String(Math.max(2, Math.round(sourceSize.width / 2) * 2))
    : "'iw*12'";
  const upscaleH = isValidSize(sourceSize)
    ? String(Math.max(2, Math.round(sourceSize.height / 2) * 2))
    : "'ih*12'";
  filterParts.push(
    `[${prefix}_in]scale=w='max(2,round(iw/12))':h='max(2,round(ih/12))':flags=area${downscaleExtra},scale=w=${upscaleW}:h=${upscaleH}:flags=${upscaleFlags}${fullLabel}`,
  );
  if (indices.length === 1) {
    outputs.set(indices[0]!, fullLabel);
    return outputs;
  }
  const labels = indices.map((_, k) => `[${prefix}_s${k}]`);
  filterParts.push(`${fullLabel}split=${labels.length}${labels.join("")}`);
  indices.forEach((idx, k) => outputs.set(idx, labels[k]!));
  return outputs;
}

function appendSingleRedaction(
  filterParts: string[],
  curLabel: string,
  r: ResolvedRedaction,
  i: number,
  blurOutputs: ReadonlyMap<number, string>,
  pixOutputs: ReadonlyMap<number, string>,
): string {
  const x = formatNormCoord(r.rect.x);
  const y = formatNormCoord(r.rect.y);
  const w = formatPositiveNormSize(r.rect.w);
  const h = formatPositiveNormSize(r.rect.h);
  const enable = `between(t,${r.outStart.toFixed(4)},${r.outEnd.toFixed(4)})`;
  const outLabel = `[vred${i}]`;

  if (r.style === "solid") {
    filterParts.push(
      `${curLabel}drawbox=x='round(iw*${x})':y='round(ih*${y})':w='max(2,round(iw*${w}))':h='max(2,round(ih*${h}))':color=black:t=fill:enable='${enable}'${outLabel}`,
    );
    return outLabel;
  }

  const srcLabel = r.style === "blur" ? blurOutputs.get(i)! : pixOutputs.get(i)!;
  const patchLabel = `[vredpatch${i}]`;
  const cropW = `min(iw,max(2,round(iw*${w}/2)*2))`;
  const cropH = `min(ih,max(2,round(ih*${h}/2)*2))`;
  const cropX = `min(iw-ow,max(0,round(iw*${x}/2)*2))`;
  const cropY = `min(ih-oh,max(0,round(ih*${y}/2)*2))`;
  const ovX = `min(W-w,max(0,round(W*${x}/2)*2))`;
  const ovY = `min(H-h,max(0,round(H*${y}/2)*2))`;

  filterParts.push(
    `${srcLabel}crop=w='${cropW}':h='${cropH}':x='${cropX}':y='${cropY}'${patchLabel}`,
  );
  filterParts.push(
    `${curLabel}${patchLabel}overlay=x='${ovX}':y='${ovY}':enable='${enable}'${outLabel}`,
  );
  return outLabel;
}

/**
 * Append output-time credential redaction filters onto `inputLabel` at full
 * source resolution, BEFORE any `cropVf`, `scale`, or `buildFrameGraph` stage.
 */
export function appendRedactionFilters(
  filterParts: string[],
  inputLabel: string,
  redactions?: readonly ResolvedRedaction[],
  sourceSize?: { width: number; height: number },
): string {
  const valid = (redactions ?? []).filter(isValidRenderRedaction);
  if (valid.length === 0) return inputLabel;

  const blurIndices = valid.flatMap((r, i) => (r.style === "blur" ? [i] : []));
  const pixIndices = valid.flatMap((r, i) => (r.style === "pixelate" ? [i] : []));

  let curLabel = inputLabel;
  const splitTargets = ["[vredmain]"];
  if (blurIndices.length > 0) splitTargets.push("[vredb_in]");
  if (pixIndices.length > 0) splitTargets.push("[vredp_in]");
  if (splitTargets.length > 1) {
    filterParts.push(`${inputLabel}split=${splitTargets.length}${splitTargets.join("")}`);
    curLabel = "[vredmain]";
  }

  const blurOutputs = appendStyledRedactionStream(
    filterParts,
    "vredb",
    ",gblur=sigma=2",
    "bicubic",
    blurIndices,
    sourceSize,
  );
  const pixOutputs = appendStyledRedactionStream(
    filterParts,
    "vredp",
    "",
    "neighbor",
    pixIndices,
    sourceSize,
  );

  for (let i = 0; i < valid.length; i++) {
    curLabel = appendSingleRedaction(filterParts, curLabel, valid[i]!, i, blurOutputs, pixOutputs);
  }
  return curLabel;
}
