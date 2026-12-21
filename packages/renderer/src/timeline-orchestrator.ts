import type { AudioFrameBands } from "./audio-intelligence";
import { SPRING_PRESETS, springValue, type SpringConfig } from "./motion-engine";

export type StaggerOrder = "forward" | "reverse" | "center" | "edges";

export interface TimelineCueSpec {
  readonly id: string;
  /** Absolute start time in seconds (ignored if `after` or `atMarker` is set). */
  readonly startSec?: number;
  /** Start relative to the end of another cue's duration (or its start when `align: "start"`). */
  readonly after?: string;
  /** Anchor relative to `after` cue's `"end"` (default) or `"start"`. */
  readonly align?: "start" | "end";
  /** Start relative to a named marker in `TimelineSpec.markers`. */
  readonly atMarker?: string;
  /** Offset in seconds added to the resolved anchor time (default: 0). */
  readonly offsetSec?: number;
  /** Active duration in seconds (default: 0.6). */
  readonly durationSec?: number;
  /** Optional spring physics configuration; when omitted, smooth cubic ease-out is used. */
  readonly spring?: SpringConfig;
  /** Snap resolved start time to the nearest audio beat within `maxSnapSec` (default: 0.12s). */
  readonly snapToBeat?: boolean;
  readonly maxSnapSec?: number;
}

export interface TimelineSpec {
  readonly markers?: Readonly<Record<string, number>>;
  readonly cues: readonly TimelineCueSpec[];
  /** Optional per-frame audio bands from `analyzeAudioIntelligence` for beat-snapping. */
  readonly audioBands?: readonly AudioFrameBands[];
  /** FPS corresponding to `audioBands` (default: 30). */
  readonly fps?: number;
}

export interface ResolvedTimelineCue {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly spring?: SpringConfig;
}

export interface CompiledTimeline {
  readonly cues: ReadonlyMap<string, ResolvedTimelineCue>;
  readonly ordered: readonly ResolvedTimelineCue[];
  readonly markers: Readonly<Record<string, number>>;
  readonly totalDurationSec: number;
}

export interface CueEvaluation {
  readonly id: string;
  /** Eased or spring-driven progress (springs may overshoot > 1). */
  readonly progress: number;
  /** Linear clamped progress in [0, 1]. */
  readonly rawProgress: number;
  /** True while `timeSec >= startSec && timeSec <= endSec`. */
  readonly active: boolean;
  /** True once `timeSec >= endSec`. */
  readonly completed: boolean;
  /** Elapsed seconds since `startSec` (negative before start). */
  readonly localSec: number;
}

export interface StaggerOptions {
  /** Delay step between consecutive stagger ranks in seconds (default: 0.08). */
  readonly stepSec?: number;
  /** Ordering strategy across items (default: "forward"). */
  readonly order?: StaggerOrder;
  /** Spring physics configuration (default: SPRING_PRESETS.snappy). */
  readonly spring?: SpringConfig;
}

export interface StaggerEvaluation {
  readonly progress: number;
  readonly delaySec: number;
  readonly active: boolean;
}

function extractBeatTimes(bands: readonly AudioFrameBands[] | undefined, fps: number): number[] {
  if (!bands || bands.length === 0) return [];
  const beats: number[] = [];
  for (let i = 0; i < bands.length; i++) {
    if (bands[i]?.isBeat) beats.push(i / fps);
  }
  return beats;
}

function snapTimeToNearestBeat(
  timeSec: number,
  beatTimes: readonly number[],
  maxSnapSec: number,
): number {
  let best = timeSec;
  let bestDist = maxSnapSec;
  for (const beat of beatTimes) {
    const dist = Math.abs(beat - timeSec);
    if (dist <= bestDist) {
      bestDist = dist;
      best = beat;
    }
  }
  return best;
}

function resolveAnchorTime(
  cue: TimelineCueSpec,
  resolved: ReadonlyMap<string, ResolvedTimelineCue>,
  markers: Readonly<Record<string, number>>,
): number {
  if (cue.after !== undefined) {
    const prev = resolved.get(cue.after);
    if (!prev) {
      throw new Error(`Timeline cue "${cue.id}" references unknown "after" cue "${cue.after}"`);
    }
    return cue.align === "start" ? prev.startSec : prev.endSec;
  }
  if (cue.atMarker !== undefined) {
    const markerSec = markers[cue.atMarker];
    if (markerSec === undefined) {
      throw new Error(`Timeline cue "${cue.id}" references unknown marker "${cue.atMarker}"`);
    }
    return markerSec;
  }
  return cue.startSec ?? 0;
}

/**
 * Compile a declarative timeline of cues, markers, relative `after` chains,
 * and optional audio-beat snapping into an immutable frame-queryable structure.
 */
export function createTimeline(spec: TimelineSpec): CompiledTimeline {
  const markers = { ...spec.markers };
  const fps = spec.fps ?? 30;
  const beatTimes = extractBeatTimes(spec.audioBands, fps);
  const cues = new Map<string, ResolvedTimelineCue>();
  const ordered: ResolvedTimelineCue[] = [];
  let totalDurationSec = 0;

  for (const cue of spec.cues) {
    if (cues.has(cue.id)) {
      throw new Error(`Duplicate timeline cue id "${cue.id}"`);
    }
    const baseStart = resolveAnchorTime(cue, cues, markers) + (cue.offsetSec ?? 0);
    const snapped =
      cue.snapToBeat && beatTimes.length > 0
        ? snapTimeToNearestBeat(baseStart, beatTimes, cue.maxSnapSec ?? 0.12)
        : baseStart;
    const startSec = Math.max(0, snapped);
    const durationSec = Math.max(1e-4, cue.durationSec ?? 0.6);
    const endSec = startSec + durationSec;
    const entry: ResolvedTimelineCue = {
      id: cue.id,
      startSec,
      endSec,
      durationSec,
      spring: cue.spring,
    };
    cues.set(cue.id, entry);
    ordered.push(entry);
    totalDurationSec = Math.max(totalDurationSec, endSec);
  }

  return { cues, ordered, markers, totalDurationSec };
}

function easeOutCubic(t: number): number {
  const inv = 1 - Math.max(0, Math.min(1, t));
  return 1 - inv * inv * inv;
}

/** Evaluate a single named timeline cue deterministically at `timeSec`. */
export function evaluateCue(
  timeline: CompiledTimeline,
  id: string,
  timeSec: number,
): CueEvaluation {
  const cue = timeline.cues.get(id);
  if (!cue) {
    throw new Error(`Unknown timeline cue "${id}"`);
  }
  const localSec = timeSec - cue.startSec;
  const rawProgress = Math.max(0, Math.min(1, localSec / cue.durationSec));
  const progress = cue.spring
    ? springValue(timeSec, { from: 0, to: 1, delaySec: cue.startSec, ...cue.spring })
    : easeOutCubic(rawProgress);

  return {
    id: cue.id,
    progress,
    rawProgress,
    active: timeSec >= cue.startSec && timeSec <= cue.endSec,
    completed: timeSec >= cue.endSec,
    localSec,
  };
}

/** Return the IDs of all cues active at `timeSec`. */
export function activeCueIds(timeline: CompiledTimeline, timeSec: number): string[] {
  const active: string[] = [];
  for (const cue of timeline.ordered) {
    if (timeSec >= cue.startSec && timeSec <= cue.endSec) {
      active.push(cue.id);
    }
  }
  return active;
}

function staggerRank(index: number, count: number, order: StaggerOrder): number {
  if (count <= 1) return 0;
  const clamped = Math.max(0, Math.min(count - 1, index));
  if (order === "reverse") return count - 1 - clamped;
  const mid = (count - 1) / 2;
  if (order === "center") return Math.abs(clamped - mid);
  if (order === "edges") return mid - Math.abs(clamped - mid);
  return clamped;
}

/**
 * Evaluate deterministic spring-based stagger progress for item `index` out of `count`.
 * Supports `"forward"`, `"reverse"`, `"center"`, and `"edges"` stagger waves.
 */
export function evaluateStagger(
  startSec: number,
  index: number,
  count: number,
  timeSec: number,
  opts: StaggerOptions = {},
): StaggerEvaluation {
  const stepSec = opts.stepSec ?? 0.08;
  const order = opts.order ?? "forward";
  const spring = opts.spring ?? SPRING_PRESETS.snappy;
  const delaySec = startSec + staggerRank(index, count, order) * stepSec;
  const progress = springValue(timeSec, { from: 0, to: 1, delaySec, ...spring });

  return {
    progress,
    delaySec,
    active: timeSec >= delaySec,
  };
}
