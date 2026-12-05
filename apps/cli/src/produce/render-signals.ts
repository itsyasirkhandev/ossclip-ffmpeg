import { createHash } from "node:crypto";
import { cpus } from "node:os";
import {
  FACE_MIN_DETECTION_RATIO,
  FACE_ONLY_MIN_FRAC,
  segmentIsFaceOnly,
  type FramingSegment,
  type FaceBox,
  type KeptSpan,
  type WindowFace,
} from "@ossclip/core";
import type { RenderPhase } from "@ossclip/renderer";
import { faceSubject } from "./editorial-resolvers";
import type { JumpCutsMode } from "./types";

export function resolveRenderConcurrency(
  flagValue: number | undefined,
  configValue: unknown,
  cpuCount: number,
): { concurrency: number; warning?: string } {
  const fallback = Math.max(2, cpuCount - 2);
  // Typed-beats-config, and typed also beats a MALFORMED config: the user
  // asking for 4 tabs on the command line gets 4, not a warning about a
  // config key they did not touch this run.
  if (flagValue !== undefined) return { concurrency: flagValue };
  if (configValue === undefined) return { concurrency: fallback };
  if (typeof configValue === "number" && Number.isInteger(configValue) && configValue > 0) {
    return { concurrency: configValue };
  }
  return {
    concurrency: fallback,
    warning: "⚠ config renderConcurrency ignored — expected a positive integer",
  };
}

/** What a signal that interrupted the render phase costs the caller. */
export interface RenderCancellation {
  /** Partial render output to delete before exiting. */
  removePaths: string[];
  /** Shell convention: 128 + the signal's number (SIGINT 2, SIGTERM 15). */
  exitCode: number;
  message: string;
}

/**
 * The decision half of Ctrl-C-cancels-the-render (2026-08-19 field report:
 * "Cancelling rerendering doesn't work" — nothing in the CLI handled SIGINT,
 * and no cancelSignal reached Remotion, so the browser and its ffmpeg
 * children kept going after the process was told to stop). The signal wiring
 * itself is I/O and lives at the render call site; what to delete and what to
 * exit with is decided here so it can be tested without a real render.
 *
 * `rawPath` is the workdir's `render-raw.mp4`, which a finished run
 * loudnorms and only THEN moves to the user's --out — so a cancel never has
 * an output file to mistake for a finished render. The raw partial is deleted
 * anyway: it is a truncated mp4 sitting in the workdir under the name the
 * next run reads, and a stale one there is the kind of thing that gets picked
 * up by hand and mailed to someone.
 *
 * Non-zero exit, because a cancelled render did not produce the video the
 * caller asked for — but 130/143 rather than 1, so a script can tell a
 * deliberate stop from a failure (the same distinction the editor's
 * /api/render/cancel draws, R16 §60).
 */
export function renderCancellation(
  signal: "SIGINT" | "SIGTERM",
  rawPath: string,
): RenderCancellation {
  return {
    removePaths: [rawPath],
    exitCode: signal === "SIGINT" ? 130 : 143,
    message: "▸ cancelled — partial output discarded",
  };
}

/**
 * Where the run is when a signal lands, collapsed to the three cases that
 * behave differently. `RenderPhase`'s "bundling" and "selecting" both collapse
 * to "pre-render": neither takes a cancelSignal, so neither can be stopped
 * cooperatively. "post-render" is the window between `renderMedia` resolving
 * and the handlers coming off in the `finally`.
 */
export type RenderSignalPhase = "pre-render" | "rendering" | "post-render";

/** Map the renderer's phase report onto what a signal can do about it. */
export function renderSignalPhaseOf(phase: RenderPhase): RenderSignalPhase {
  return phase === "rendering" ? "rendering" : "pre-render";
}

/** What the SIGINT/SIGTERM handler should do about the signal it just got. */
export interface RenderSignalAction {
  /** Fire the Remotion cancel signal. Free, and only `renderMedia` listens. */
  cancel: boolean;
  /**
   * Tear down and `process.exit` from INSIDE the handler, because nothing
   * downstream is going to stop on its own.
   */
  exitNow: boolean;
  /** Printed above the cancellation message when the exit needs explaining. */
  note?: string;
}

/**
 * The decision half of "Ctrl-C must never be a no-op" (2026-08-19 review of
 * the cancel feature). Registering a SIGINT listener SUPPRESSES node's default
 * terminate, so the cancel feature as first written made Ctrl-C *worse* than
 * before it existed in every phase the cancelSignal does not reach:
 *
 *  - "pre-render" — `bundle()` and `selectComposition()` take no cancelSignal
 *    in @remotion/renderer 4.0.499 (verified against the installed types; see
 *    RenderPhase in @ossclip/renderer). A cold bundle is tens of seconds, and
 *    minutes when Chrome is downloaded on first run, and for all of it Ctrl-C
 *    did NOTHING while the terminal looked hung. The handler must exit itself.
 *    That can orphan the Chrome `selectComposition` opened — but a bare Ctrl-C
 *    before the cancel feature did exactly the same, so it is not a
 *    regression, and a terminal that ignores Ctrl-C is worse than a stray
 *    browser process.
 *  - "rendering" — the one phase that IS cooperative: fire the signal and let
 *    Remotion tear the browser and its ffmpeg children down.
 *  - "post-render" — HONORED, not ignored: the caller stops before mastering
 *    and discards the raw render (see the tail check at the render call site).
 *
 * SECOND SIGNAL ALWAYS EXITS, in every phase. If Remotion's teardown wedges,
 * the user's only remaining move must not be `kill -9` from another terminal.
 */
export function renderSignalAction(
  phase: RenderSignalPhase,
  signalCount: number,
): RenderSignalAction {
  if (signalCount >= 2) {
    return {
      cancel: true,
      exitNow: true,
      note: "▸ second signal — exiting without waiting for the render to shut down",
    };
  }
  if (phase === "pre-render") {
    return {
      cancel: true,
      exitNow: true,
      note:
        "▸ cancelled while preparing the render — that phase cannot be interrupted " +
        "cleanly, so stopping the process",
    };
  }
  return { cancel: true, exitNow: false };
}

// Moved to paths.ts (2026-08-17, editor thumbnail panel): the edit server
// derives `<out>.thumbnail.png` from command.json's recorded out and must not
// import this module — produce.ts imports edit.ts (recordRecentProject), so
// the reverse edge would be a cycle, and this module's import graph drags the
// whole renderer into a server that is deliberately dependency-free.
// Re-exported so existing importers (tests) keep their path.

export const AGY_SLOW_NOTICE_MS = 30_000;

export const FACE_PUNCH_SCALE = 1.015;

/**
 * The framing subject at a SOURCE time — which of the plan's segments owns
 * `srcSec`, with the same edge clamping as scenes' `framingWindowAtOutput`:
 * a time before the first segment reads as the first, after the last as the
 * last, so a span whose in-point rounds a hair past a boundary still gets a
 * segment's verdict rather than a hole. An empty timeline reads as "screen"
 * — no punch — because with no plan there is no evidence the frame is just
 * a face, and the guard's failure mode (sliding a screen share) is the
 * worse of the two. Pure so the lookup is testable against a fixture.
 */
export function framingSubjectAt(
  timeline: readonly FramingSegment[],
  srcSec: number,
): "face" | "screen" {
  if (timeline.length === 0) return "screen";
  if (srcSec < timeline[0]!.startSec) return timeline[0]!.subject;
  for (const seg of timeline) {
    if (srcSec >= seg.startSec && srcSec < seg.endSec) return seg.subject;
  }
  return timeline[timeline.length - 1]!.subject;
}

/**
 * The per-span jump-cut punch plan `render-props.punch` carries. THE
 * FACE-ONLY GUARD HOLDS IN EVERY MODE, "force" included: punching a screen
 * share slides its content — text visibly drifting is WORSE than the jump
 * the punch would conceal — so `--add-jump-cuts` overrides a (future)
 * config-off, never the guard. `spanIsFaceOnly` comes per span from the
 * framing timeline's subject at the span's source in-point, or from the
 * global `faceSubject` verdict when no plan exists. Mode "off" still emits
 * a full all-false mask rather than nothing: an ABSENT `punch` key is the
 * legacy 1.07-everywhere contract, the opposite of off. Pure so the
 * mode × subject matrix is testable without a produce run.
 */
export function punchPlanFor(
  spans: readonly KeptSpan[],
  mode: JumpCutsMode,
  spanIsFaceOnly: readonly boolean[],
): { scale: number; allowed: boolean[] } {
  if (mode === "off") return { scale: 1, allowed: spans.map(() => false) };
  return {
    scale: FACE_PUNCH_SCALE,
    allowed: spans.map((_, i) => spanIsFaceOnly[i] === true),
  };
}

/**
 * One face-only verdict per kept span, read where that span BEGINS — the
 * frame at the cut is what any motion driver scales. With a framing plan the
 * verdict is the plan's per-segment subject at the span's source in-point;
 * without one every span shares the global `faceSubject` verdict. Hoisted to
 * ONE mask because TWO motion drivers consume it — the jump-cut punch
 * (`punchPlanFor.allowed`) and the idle zoom (`buildZoomPlan.allowedClips`,
 * user decision 2026-08-16: "Face-only. If there's anything else, then no
 * zoom" — the idle push visibly SLID screen-recording content) — and they
 * must never disagree about who the subject is: a span the punch holds still
 * but the idle zoom pushes would slide the very content the guard exists to
 * protect. Pure so the timeline × subject matrix is testable without a
 * produce run.
 */
export function spanFaceMask(
  spans: readonly KeptSpan[],
  framingTimeline: readonly FramingSegment[] | null,
  globalSubject: "face" | "screen",
): boolean[] {
  return spans.map(
    (sp) =>
      (framingTimeline ? framingSubjectAt(framingTimeline, sp.srcIn) : globalSubject) === "face",
  );
}

/**
 * The measurement windows for a MEASURED per-span mask — each kept span's
 * SOURCE range over the full frame (`cropVf: ""`, the shape
 * `measureFaceInWindows` takes). This path only runs when no framing plan
 * exists, i.e. the content rects are uniform, so there is no per-segment
 * rect to crop to first. Pure so the span→window mapping is testable
 * without ffmpeg.
 */
export function spanFaceWindows(
  spans: readonly KeptSpan[],
): Array<{ startSec: number; endSec: number; cropVf: string }> {
  return spans.map((sp) => ({ startSec: sp.srcIn, endSec: sp.srcOut, cropVf: "" }));
}

/**
 * `spanFaceMask`'s sibling for the no-plan path, from MEASURED faces
 * (2026-08-16 v2 review): a screen recording with full-frame webcam
 * stretches has uniform content rects, so no framing plan exists and the
 * old fallback let the GLOBAL `faceSubject` verdict — "screen", because the
 * whole-take median landed on the 0.119 PiP — speak for every span. The
 * face-only stretches therefore got no punch concealment (raw jump cuts
 * visible on the face) and no idle zoom. With no plan to supply subjects,
 * the mask must be measured per span; the verdict rule is core's own
 * `segmentIsFaceOnly`, the same one the framing plan applies per segment.
 * `faces` is parallel to the spans that produced the windows. Pure so the
 * wiring is testable without spawning ffmpeg.
 */
export function spanFaceMaskFromFaces(faces: ReadonlyArray<WindowFace | null>): boolean[] {
  return faces.map((f) => segmentIsFaceOnly(f));
}

/**
 * Cache key for the measured per-span mask: the spans' SOURCE ranges plus
 * the source content hash. `measureFaceInWindows` itself does not cache
 * (its other caller feeds a bake output that is cached downstream), and a
 * ~55-span take is a few hundred single-frame ffmpeg spawns — too much to
 * repeat on every warm re-run. Keyed on source ranges so a re-cut
 * re-measures, and on the source identity so a same-shape cut of a
 * different take cannot borrow verdicts. Pure so the key's inputs are
 * pinned by a test.
 */
export function spanFaceCacheKey(spans: readonly KeptSpan[], sourceHash: string): string {
  return createHash("sha1")
    .update(JSON.stringify([sourceHash, spans.map((sp) => [sp.srcIn, sp.srcOut])]))
    .digest("hex")
    .slice(0, 12);
}

/**
 * Whether captions are hidden this run: the flag saying OFF, or the editor's
 * doc-global `captionsHidden` override saying hidden. An OR, deliberately
 * NOT resolveWatermark's flag-beats-config precedence: the override is the
 * user's own saved edit, not a machine-supplied default a typed flag should
 * outrank — un-hiding belongs to the editor that wrote the override, so a
 * typed `--captions` cannot force captions back on over it. Strict
 * `=== false`/`=== true` on both sides: the override arrives zod-parsed,
 * but the flag is a tri-state where undefined means "not typed" — and
 * captions defaulting ON means anything short of an explicit off must read
 * as visible. Pure so the whole flag × override matrix is testable without
 * a workdir or an overrides.json on disk.
 */
