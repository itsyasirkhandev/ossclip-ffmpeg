import type { SceneCue } from "./scene-schema";
import type { TimeMap } from "./timemap";
import { SPLIT_MIN_PIECE_SEC } from "./overrides";

/**
 * Carve KEPT (vetoed) and DISMISSED cleanup removals out of the plain-take
 * cues, so revived material is a first-class block instead of an invisible
 * stretch annexed by its neighbour (cut-review rework, 2026-08-26).
 *
 * Why annexation happens without this: the live memo's `retimeForPreview`
 * only remaps EXISTING cue endpoints, and `TimeMap.toSource` at a seam
 * returns the earlier preimage (timemap.ts's own boundary doc), so the cue
 * after the seam starts exactly where the revived material begins — the
 * stretch belongs to it, carries no id of its own, and cannot be selected,
 * labeled, split, or trimmed.
 *
 * ONE implementation, two callers (the `applyCleanupChoices` pattern):
 * produce carves between `fillPlainCues` and `splitCues` with this run's
 * map, so `take-kept-*` ids exist server-side and framing edits on them
 * survive a re-render; the editor carves after `retimeForPreview` with
 * `livePreviewMap`'s newMap, so the block appears the moment a chip is
 * clicked. Same ranges, same map semantics — the two cannot drift.
 */

export interface KeptRange {
  /** SOURCE seconds of the removal the user kept or dismissed. */
  srcIn: number;
  srcOut: number;
  /**
   * A dismissed range carves the same stable block but WITHOUT the `kept`
   * tag: dismissed material is ordinary footage and must render as a normal
   * take, while a vetoed-kept range renders in the revived state.
   */
  dismissed?: boolean;
}

/**
 * The carved cue's id, from the range's SOURCE milliseconds — stable across
 * re-cuts, veto toggles and re-produces by construction (§155: key on the
 * property the disruption cannot move), so a framing edit on the revived
 * block survives all of them.
 */
export function keptTakeId(srcIn: number): string {
  return `take-kept-${Math.round(srcIn * 1000)}`;
}

/**
 * Output-clock clip starts for plain-take fill: each kept span's start, plus
 * the mapped output edges of every kept or dismissed range.
 */
export function keptClipStarts(map: TimeMap, kept: readonly KeptRange[]): number[] {
  const edges = kept.flatMap((r) => {
    const a = map.toOutput(r.srcIn);
    const b = map.toOutput(r.srcOut);
    return [...(a !== null ? [a] : []), ...(b !== null ? [b] : [])];
  });
  return [...map.spans.map((s) => s.outIn), ...edges];
}

/** Below this, a leading/trailing remainder of the carved cue is float dust
 * from seam math, not a piece anyone can edit — it folds into the carved
 * block instead of surviving as a sliver cue. */
const REMAINDER_EPS = 0.05;

function survivingOutputWindow(
  range: KeptRange,
  map: TimeMap,
): { outIn: number | null; outOut: number | null } {
  const outIn = map.toOutput(range.srcIn);
  const outOut = map.toOutput(range.srcOut);
  if (outIn !== null && outOut !== null) return { outIn, outOut };
  const overlapping = map.spans.filter((s) => s.srcOut > range.srcIn && s.srcIn < range.srcOut);
  if (overlapping.length === 0) return { outIn: null, outOut: null };
  const first = overlapping[0]!;
  const last = overlapping[overlapping.length - 1]!;
  return {
    outIn: first.outIn + (Math.max(range.srcIn, first.srcIn) - first.srcIn),
    outOut: last.outIn + (Math.min(range.srcOut, last.srcOut) - last.srcIn),
  };
}

export interface CarveResult {
  cues: SceneCue[];
  reports: string[];
}

/**
 * For each range: map its source edges onto `map`'s output clock (exact —
 * a kept range is interior to a merged keep span) and split the covering
 * PLAIN cue into up-to-three pieces, the middle one becoming the
 * `take-kept-<srcInMs>` block. Rules, each stated where enforced:
 *
 *  - a range shorter than `SPLIT_MIN_PIECE_SEC` carves nothing (chip-only,
 *    reported) — deliberately below `MIN_PLAIN_SEC` (0.6, fill.ts), because
 *    this is real footage the user asked to see, not an assembler gap;
 *  - a range covered by a GRAPHIC cue is left alone with a report — the
 *    graphic owns that window;
 *  - a range whose block already exists (produce carved it server-side, or
 *    an earlier call did) is skipped — carving is idempotent;
 *  - a range not fully inside one plain cue carves the part that is, with a
 *    report — never two cues sharing one id.
 */
function mintKeptCueInHole(
  out: SceneCue[],
  id: string,
  range: KeptRange,
  outIn: number,
  outOut: number,
  label: string,
  reports: string[],
): void {
  const overlapping = out.some((c) => c.startSec < outOut - 1e-6 && c.endSec > outIn + 1e-6);
  if (overlapping) {
    reports.push(`${label} straddles existing cues — no block carved`);
    return;
  }
  const neighbour = [...out]
    .filter((c) => c.kind === "plain")
    .toSorted((a, b) => Math.abs(a.startSec - outIn) - Math.abs(b.startSec - outIn))[0];
  const minted: SceneCue = {
    id,
    kind: "plain",
    layout: neighbour?.layout ?? "video-top",
    ...(neighbour?.video !== undefined ? { video: neighbour.video } : {}),
    startSec: outIn,
    endSec: outOut,
    ...(range.dismissed === true ? {} : { kept: { srcIn: range.srcIn, srcOut: range.srcOut } }),
  };
  const insertAt = out.findIndex((c) => c.startSec >= outOut - 1e-6);
  out.splice(insertAt === -1 ? out.length : insertAt, 0, minted);
}

function spliceCarvedIntoHost(
  out: SceneCue[],
  hostIndex: number,
  id: string,
  range: KeptRange,
  outIn: number,
  outOut: number,
  label: string,
  reports: string[],
): void {
  const host = out[hostIndex]!;
  if (host.kind !== "plain") {
    reports.push(`${label} sits under graphic "${host.id}" — the graphic keeps the window`);
    return;
  }
  const end = Math.min(outOut, host.endSec);
  if (end < outOut - 1e-6) {
    reports.push(
      `${label} crosses out of take "${host.id}" — carved up to its edge (${end.toFixed(3)}s)`,
    );
  }
  const carved: SceneCue = {
    ...host,
    id,
    startSec: Math.max(host.startSec, outIn),
    endSec: end,
    ...(range.dismissed === true ? {} : { kept: { srcIn: range.srcIn, srcOut: range.srcOut } }),
  };
  const lead = outIn - host.startSec;
  const tail = host.endSec - end;
  const pieces: SceneCue[] = [
    ...(lead >= REMAINDER_EPS ? [{ ...host, endSec: outIn }] : []),
    lead >= REMAINDER_EPS ? carved : { ...carved, startSec: host.startSec },
    ...(tail >= REMAINDER_EPS ? [{ ...host, startSec: end }] : []),
  ];
  if (tail < REMAINDER_EPS) {
    pieces[pieces.length - 1] = { ...pieces[pieces.length - 1]!, endSec: host.endSec };
  }
  out.splice(hostIndex, 1, ...pieces);
}

function carveSingleKeptRange(
  out: SceneCue[],
  range: KeptRange,
  map: TimeMap,
  reports: string[],
): void {
  const id = keptTakeId(range.srcIn);
  const label = `kept range ${range.srcIn.toFixed(3)}–${range.srcOut.toFixed(3)}s`;
  if (out.some((c) => c.id === id || c.id.startsWith(`${id}@`))) return;
  if (range.srcOut - range.srcIn < SPLIT_MIN_PIECE_SEC) {
    reports.push(`${label} is shorter than ${SPLIT_MIN_PIECE_SEC}s — shown in the lane only`);
    return;
  }
  const { outIn, outOut } = survivingOutputWindow(range, map);
  if (outIn === null || outOut === null || outOut <= outIn) {
    reports.push(`${label} is not in this cut — no block carved`);
    return;
  }
  const hostIndex = out.findIndex((c) => c.startSec <= outIn + 1e-6 && c.endSec > outIn + 1e-6);
  if (hostIndex === -1) mintKeptCueInHole(out, id, range, outIn, outOut, label, reports);
  else spliceCarvedIntoHost(out, hostIndex, id, range, outIn, outOut, label, reports);
}

export function carveKeptTakes(
  cues: readonly SceneCue[],
  ranges: readonly KeptRange[],
  map: TimeMap,
): CarveResult {
  const out = [...cues];
  const reports: string[] = [];
  for (const range of ranges) carveSingleKeptRange(out, range, map, reports);
  return { cues: out, reports };
}
