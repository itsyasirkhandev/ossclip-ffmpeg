import { getElementProp, type MotionElement, type MotionScene } from "@clipyk/core";

export type InspectionFlagKind =
  | "dead-zone"
  | "offscreen"
  | "collision"
  | "paced-fast"
  | "paced-slow"
  | "invisible";

export interface InspectionFlag {
  readonly kind: InspectionFlagKind;
  readonly severity: "warn" | "info";
  readonly elementId?: string;
  readonly timeSec?: number;
  readonly message: string;
}

export interface ElementLifecycle {
  readonly id: string;
  readonly kind: MotionElement["kind"];
  readonly line: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly activeDurationSec: number;
  readonly animatedProps: readonly string[];
}

export interface AnimationMapReport {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationSec: number;
  readonly elements: readonly ElementLifecycle[];
  readonly deadZones: ReadonlyArray<{ readonly startSec: number; readonly endSec: number }>;
  readonly flags: readonly InspectionFlag[];
  readonly asciiGantt: string;
}

export interface InspectMotionOptions {
  /** Minimum static interval in seconds to flag as a dead zone (default: 1.0). */
  readonly deadZoneThresholdSec?: number;
  /** Minimum tween span in seconds before flagging `paced-fast` (default: 0.2). */
  readonly fastThresholdSec?: number;
  /** Maximum tween span in seconds before flagging `paced-slow` (default: 2.5). */
  readonly slowThresholdSec?: number;
}

interface Bounds2D {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

interface TimeInterval {
  start: number;
  end: number;
}

function elementLabel(el: MotionElement, index: number): string {
  const snippet = el.text ? `:${el.text.slice(0, 10)}` : "";
  return `${el.kind}#${index + 1}(L${el.line}${snippet})`;
}

function elementBoundsAt(el: MotionElement, timeSec: number, scene: MotionScene): Bounds2D {
  const x = getElementProp(el, "x", scene.header.width / 2, timeSec, 0, 0);
  const y = getElementProp(el, "y", scene.header.height / 2, timeSec, 0, 0);
  const defW = el.kind === "text" ? Math.max(80, (el.text?.length ?? 6) * 24) : 120;
  const defH = el.kind === "text" ? getElementProp(el, "size", 48, timeSec, 0, 0) : 80;
  const w = getElementProp(el, "w", defW, timeSec, 0, 0);
  const h = getElementProp(el, "h", defH, timeSec, 0, 0);
  return { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
}

function boxesOverlap(a: Bounds2D, b: Bounds2D): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function buildAsciiGantt(elements: readonly ElementLifecycle[], durationSec: number): string {
  const cols = 40;
  const dur = Math.max(0.01, durationSec);
  const header = `0.0s ${".".repeat(cols - 10)} ${dur.toFixed(1)}s`;
  const lines = [`${"Element".padEnd(20)} | ${header}`];
  for (const el of elements) {
    const startCol = Math.max(0, Math.min(cols - 1, Math.floor((el.startSec / dur) * cols)));
    const endCol = Math.max(startCol + 1, Math.min(cols, Math.ceil((el.endSec / dur) * cols)));
    const bar =
      " ".repeat(startCol) +
      "█".repeat(Math.max(1, endCol - startCol)) +
      " ".repeat(Math.max(0, cols - endCol));
    lines.push(`${el.id.slice(0, 20).padEnd(20)} | ${bar}`);
  }
  return lines.join("\n");
}

function checkSpanPacing(
  id: string,
  prop: string,
  t0: number,
  span: number,
  fastThreshold: number,
  slowThreshold: number,
  flags: InspectionFlag[],
): void {
  if (span > 0 && span < fastThreshold) {
    flags.push({
      kind: "paced-fast",
      severity: "info",
      elementId: id,
      timeSec: t0,
      message: `${id}.${prop} animates in ${span.toFixed(2)}s (< ${fastThreshold}s)`,
    });
  } else if (span > slowThreshold) {
    flags.push({
      kind: "paced-slow",
      severity: "info",
      elementId: id,
      timeSec: t0,
      message: `${id}.${prop} animates over ${span.toFixed(2)}s (> ${slowThreshold}s)`,
    });
  }
}

function checkElementVisibilityAndBounds(
  el: MotionElement,
  id: string,
  midT: number,
  scene: MotionScene,
  flags: InspectionFlag[],
): void {
  const opacity = getElementProp(el, "opacity", 1, midT, 0, 0);
  if (opacity <= 0.01) {
    flags.push({
      kind: "invisible",
      severity: "warn",
      elementId: id,
      timeSec: midT,
      message: `${id} has near-zero opacity (${opacity.toFixed(2)}) at mid-lifecycle`,
    });
  }
  const { width, height } = scene.header;
  const b = elementBoundsAt(el, midT, scene);
  if (b.x1 < 0 || b.x0 > width || b.y1 < 0 || b.y0 > height) {
    flags.push({
      kind: "offscreen",
      severity: "warn",
      elementId: id,
      timeSec: midT,
      message: `${id} is positioned completely outside ${width}x${height} at t=${midT.toFixed(2)}s`,
    });
  }
}

function inspectElementTracks(
  el: MotionElement,
  id: string,
  scene: MotionScene,
  fastThreshold: number,
  slowThreshold: number,
  intervals: TimeInterval[],
  flags: InspectionFlag[],
): ElementLifecycle {
  const { duration } = scene.header;
  let minT = duration;
  let maxT = 0;
  const animatedProps: string[] = [];

  for (const track of el.tracks) {
    if (track.keys.length === 0) continue;
    animatedProps.push(track.prop);
    for (let k = 0; k < track.keys.length - 1; k += 1) {
      const t0 = track.keys[k]!.time;
      const t1 = track.keys[k + 1]!.time;
      minT = Math.min(minT, t0);
      maxT = Math.max(maxT, t1);
      intervals.push({ start: t0, end: t1 });
      checkSpanPacing(id, track.prop, t0, t1 - t0, fastThreshold, slowThreshold, flags);
    }
  }

  const hasRange = animatedProps.length > 0 && minT <= maxT;
  const startSec = hasRange ? minT : 0;
  const endSec = hasRange ? maxT : duration;
  checkElementVisibilityAndBounds(el, id, (startSec + endSec) / 2, scene, flags);
  return {
    id,
    kind: el.kind,
    line: el.line,
    startSec,
    endSec,
    activeDurationSec: Math.max(0, endSec - startSec),
    animatedProps,
  };
}

function findDeadZones(
  intervals: TimeInterval[],
  duration: number,
  threshold: number,
  flags: InspectionFlag[],
): Array<{ readonly startSec: number; readonly endSec: number }> {
  intervals.sort((a, b) => a.start - b.start);
  const merged: TimeInterval[] = [];
  for (const iv of intervals) {
    const last = merged[merged.length - 1];
    if (!last || iv.start > last.end) merged.push({ ...iv });
    else last.end = Math.max(last.end, iv.end);
  }
  const deadZones: Array<{ readonly startSec: number; readonly endSec: number }> = [];
  let cursor = 0;
  for (const iv of merged) {
    if (iv.start - cursor >= threshold) deadZones.push({ startSec: cursor, endSec: iv.start });
    cursor = Math.max(cursor, iv.end);
  }
  if (duration - cursor >= threshold) deadZones.push({ startSec: cursor, endSec: duration });
  for (const dz of deadZones) {
    flags.push({
      kind: "dead-zone",
      severity: "info",
      timeSec: dz.startSec,
      message: `No animated tracks between ${dz.startSec.toFixed(2)}s and ${dz.endSec.toFixed(2)}s`,
    });
  }
  return deadZones;
}

function detectTextCollisions(scene: MotionScene, flags: InspectionFlag[]): void {
  const midScene = scene.header.duration / 2;
  const textEls = scene.elements
    .map((el, idx) => ({ el, id: elementLabel(el, idx) }))
    .filter((entry) => entry.el.kind === "text");
  for (let i = 0; i < textEls.length; i += 1) {
    for (let j = i + 1; j < textEls.length; j += 1) {
      const a = textEls[i]!;
      const b = textEls[j]!;
      if (
        getElementProp(a.el, "opacity", 1, midScene, 0, 0) <= 0.05 ||
        getElementProp(b.el, "opacity", 1, midScene, 0, 0) <= 0.05
      ) {
        continue;
      }
      if (
        boxesOverlap(elementBoundsAt(a.el, midScene, scene), elementBoundsAt(b.el, midScene, scene))
      ) {
        flags.push({
          kind: "collision",
          severity: "warn",
          elementId: `${a.id},${b.id}`,
          timeSec: midScene,
          message: `Text elements "${a.id}" and "${b.id}" overlap at t=${midScene.toFixed(2)}s`,
        });
      }
    }
  }
}

/**
 * Deterministically inspect a `.motion` scene for element lifecycles, dead zones,
 * offscreen placements, text/element collisions, and pacing issues
 * (HyperFrames `inspect` / `animation-map.json` parity).
 */
export function inspectMotionScene(
  scene: MotionScene,
  opts: InspectMotionOptions = {},
): AnimationMapReport {
  const { width, height, fps, duration } = scene.header;
  const flags: InspectionFlag[] = [];
  const intervals: TimeInterval[] = [];
  const lifecycles = scene.elements.map((el, idx) =>
    inspectElementTracks(
      el,
      elementLabel(el, idx),
      scene,
      opts.fastThresholdSec ?? 0.2,
      opts.slowThresholdSec ?? 2.5,
      intervals,
      flags,
    ),
  );
  const deadZones = findDeadZones(intervals, duration, opts.deadZoneThresholdSec ?? 1.0, flags);
  detectTextCollisions(scene, flags);

  return {
    width,
    height,
    fps,
    durationSec: duration,
    elements: lifecycles,
    deadZones,
    flags,
    asciiGantt: buildAsciiGantt(lifecycles, duration),
  };
}
