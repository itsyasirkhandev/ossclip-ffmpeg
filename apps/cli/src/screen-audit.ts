import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

interface ScreenAuditRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenAuditCue {
  id: string;
  startSec: number;
  endSec: number;
  rect: ScreenAuditRect;
}

export interface CueDriftResult {
  id: string;
  startSec: number;
  endSec: number;
  startFrameMad: number;
  startRectMad: number;
  endFrameMad: number;
  endRectMad: number;
  status: "ok" | "drift";
  issues: string[];
}

const SAMPLE_SIDE = 32;
const SAMPLE_BYTES = SAMPLE_SIDE * SAMPLE_SIDE;
const FRAME_DRIFT_THRESHOLD = 0.045;
const RECT_DRIFT_THRESHOLD = 0.08;

export function computeMeanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += Math.abs(a[i]! - b[i]!);
  }
  return sum / (len * 255);
}

export function classifyCueDrift(
  startFrameMad: number,
  startRectMad: number,
  endFrameMad: number,
  endRectMad: number,
): { status: "ok" | "drift"; issues: string[] } {
  const issues: string[] = [];
  if (startFrameMad > FRAME_DRIFT_THRESHOLD && startRectMad > RECT_DRIFT_THRESHOLD) {
    issues.push("START differs from MID (scroll/transition before cue settles)");
  }
  if (endFrameMad > FRAME_DRIFT_THRESHOLD && endRectMad > RECT_DRIFT_THRESHOLD) {
    issues.push("END differs from MID (screen scrolled/transitioned before cue ended)");
  }
  return { status: issues.length > 0 ? "drift" : "ok", issues };
}

function normalizePlanCue(raw: Record<string, unknown>, isRenderProps: boolean): ScreenAuditCue | null {
  const id = typeof raw.id === "string" ? raw.id : null;
  const startSec = Number(isRenderProps ? raw.outStart : raw.srcStart);
  const endSec = Number(isRenderProps ? raw.outEnd : raw.srcEnd);
  const rect = raw.rect as Record<string, unknown> | undefined;
  if (!id || !Number.isFinite(startSec) || !Number.isFinite(endSec) || !rect) return null;
  const x = Number(rect.x);
  const y = Number(rect.y);
  const w = Number(rect.w);
  const h = Number(rect.h);
  if (![x, y, w, h].every((v) => Number.isFinite(v) && v >= 0)) return null;
  return { id, startSec, endSec, rect: { x, y, w, h } };
}

export function loadAuditCues(opts: { screenPlan?: string; renderProps?: string }): ScreenAuditCue[] {
  const filePath = opts.renderProps ?? opts.screenPlan;
  if (!filePath) {
    throw new Error("Pass --screen-plan <path> or --render-props <path>");
  }
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
  const isRenderProps = Boolean(opts.renderProps);
  const list = (isRenderProps ? parsed.screenFocus : parsed.focus) as unknown;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => normalizePlanCue(item as Record<string, unknown>, isRenderProps))
    .filter((c): c is ScreenAuditCue => c !== null);
}

function sampleGrayscale(videoPath: string, sec: number, filter: string): Uint8Array {
  const res = spawnSync(
    "ffmpeg",
    ["-v", "error", "-ss", sec.toFixed(3), "-i", videoPath, "-frames:v", "1", "-vf", filter, "-f", "rawvideo", "pipe:1"],
    { maxBuffer: 1024 * 1024 },
  );
  if (res.status !== 0 || !res.stdout || res.stdout.length < SAMPLE_BYTES) {
    return new Uint8Array(SAMPLE_BYTES);
  }
  return new Uint8Array(res.stdout.subarray(0, SAMPLE_BYTES));
}

function auditSingleCue(videoPath: string, cue: ScreenAuditCue): CueDriftResult {
  const pad = Math.min(0.04, Math.max(0.01, (cue.endSec - cue.startSec) * 0.1));
  const tStart = cue.startSec + pad;
  const tMid = (cue.startSec + cue.endSec) / 2;
  const tEnd = cue.endSec - pad;

  const fullFilter = `scale=${SAMPLE_SIDE}:${SAMPLE_SIDE},format=gray`;
  const { x, y, w, h } = cue.rect;
  const rectFilter = `crop=iw*${w.toFixed(4)}:ih*${h.toFixed(4)}:iw*${x.toFixed(4)}:ih*${y.toFixed(4)},scale=${SAMPLE_SIDE}:${SAMPLE_SIDE},format=gray`;

  const fStart = sampleGrayscale(videoPath, tStart, fullFilter);
  const fMid = sampleGrayscale(videoPath, tMid, fullFilter);
  const fEnd = sampleGrayscale(videoPath, tEnd, fullFilter);

  const rStart = sampleGrayscale(videoPath, tStart, rectFilter);
  const rMid = sampleGrayscale(videoPath, tMid, rectFilter);
  const rEnd = sampleGrayscale(videoPath, tEnd, rectFilter);

  const startFrameMad = computeMeanAbsDiff(fStart, fMid);
  const startRectMad = computeMeanAbsDiff(rStart, rMid);
  const endFrameMad = computeMeanAbsDiff(fEnd, fMid);
  const endRectMad = computeMeanAbsDiff(rEnd, rMid);
  const { status, issues } = classifyCueDrift(startFrameMad, startRectMad, endFrameMad, endRectMad);

  return {
    id: cue.id,
    startSec: cue.startSec,
    endSec: cue.endSec,
    startFrameMad,
    startRectMad,
    endFrameMad,
    endRectMad,
    status,
    issues,
  };
}

export function runScreenAuditCommand(
  videoPath: string,
  opts: { screenPlan?: string; renderProps?: string; strict?: boolean; json?: boolean },
): CueDriftResult[] {
  const cues = loadAuditCues(opts);
  const results = cues.map((cue) => auditSingleCue(videoPath, cue));
  const drifted = results.filter((r) => r.status === "drift");

  if (opts.json) {
    console.log(JSON.stringify({ total: results.length, drifted: drifted.length, results }, null, 2));
  } else {
    for (const r of results) {
      const icon = r.status === "ok" ? "✓" : "⚠";
      const msg = r.issues.length > 0 ? ` — ${r.issues.join("; ")}` : "";
      console.log(
        `${icon} ${r.id} [${r.startSec.toFixed(2)}s..${r.endSec.toFixed(2)}s] ` +
          `startMad=${r.startRectMad.toFixed(3)} endMad=${r.endRectMad.toFixed(3)}${msg}`,
      );
    }
  }

  if (opts.strict && drifted.length > 0) {
    process.exitCode = 1;
  }
  return results;
}
