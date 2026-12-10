import {
  COVER_MAX_WORDS,
  COVER_STYLE_IDS,
  coverHeadline,
  TimeMap,
  type CoverStyleId,
  type Segment,
} from "@ossclip/core/browser";

/** The frame's video: the finished render or the original take. */
export type CoverFrom = "final" | "source";

/** Why a project has no cover to show. */
export type CoverReason = "no-destination" | "never-rendered";

/** The slice of `cover.json` the panel reads (packages/core/src/cover.ts). */
export interface CoverProvenanceView {
  text: string;
  textSource: "beatsheet" | "user";
  frame: {
    source: CoverFrom;
    timeSec: number;
    /**
     * The ORIGINAL TAKE, or null when this project has no record of one — a
     * cover that was only ever built from the final render. Read here purely
     * so the panel can tell whether "Original take" is offerable at all
     * (`sourceFrameOption`); the panel never sends a path anywhere.
     */
    sourceVideo: string | null;
  };
  size: { width: number; height: number };
  style?: CoverStyleId;
  out: string;
}

export interface CoverInfo {
  status: "ready" | "unavailable";
  reason?: CoverReason;
  provenance: CoverProvenanceView | null;
  /** Where a regeneration would write — null when there is nowhere to put it. */
  outPath: string | null;
  imageUrl: string | null;
  /**
   * The finished mp4's RESOLVED span set — never the proposal /api/cleanup
   * serves, whose ruler the user's vetoes already changed. What the panel's
   * clock conversions (`playheadAtSeconds`, `atFieldOnFromToggle`) run on;
   * `[]` when the render recorded none, and the helpers then degrade to
   * pass-through with a "couldn't convert" note.
   */
  cutlist: Segment[];
}

/**
 * The plain sentence an unavailable panel shows instead of controls. Pure so
 * the reason table is testable without a mount, matching the server's reason
 * vocabulary (edit.ts's /api/cover) one for one.
 */
export function coverUnavailableMessage(reason: CoverReason | undefined): string {
  switch (reason) {
    case "no-destination":
      return (
        "This workdir has no cover.json and no recorded --out, so there is nowhere to " +
        "write a cover. Run `ossclip produce` once with an output path, or " +
        "`ossclip cover --out <path>` from a terminal."
      );
    default:
      return "The cover is unavailable for this project.";
  }
}

/**
 * The live headline preview: what the render will actually put on the banner,
 * and whether that is shorter than what was typed.
 *
 * `trimmed` is computed against the NORMALIZED input, not the raw one —
 * `coverHeadline` also collapses runs of whitespace, and reporting that as a
 * trim would cry wolf on every headline typed with two spaces. Exactly
 * `resolveCoverText`'s comparison (apps/cli/src/cover.ts), so the panel's
 * warning and the CLI's printed note fire on the same inputs.
 */
export function headlinePreview(typed: string): { preview: string; trimmed: boolean } {
  const normalized = typed.trim().replace(/\s+/g, " ");
  const preview = coverHeadline(normalized);
  return { preview, trimmed: preview !== normalized };
}

/**
 * The seconds field, parsed rather than coerced (CLAUDE.md). Empty means "no
 * timestamp" — the cheap path, where the server re-uses the still already on
 * disk and runs no ffmpeg at all — which is a different answer from 0, and why
 * this returns an explicit union instead of a number-or-NaN.
 */
export function parseAtSeconds(
  raw: string,
): { ok: true; atSec?: number } | { ok: false; message: string } {
  if (raw.trim() === "") return { ok: true };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    return { ok: false, message: `"${raw}" is not a valid timestamp in seconds (enter 0 or greater).` };
  }
  return { ok: true, atSec: n };
}

/** Whether "Original take" is a control worth offering, and the short why
 * when it is not. */
export interface SourceFrameOption {
  enabled: boolean;
  /** Shown under the disabled toggle. Absent when the option works. */
  note?: string;
}

/**
 * Whether this project has an original take to re-cut from (2026-08-19).
 *
 * `--from source` needs `cover.json` to NAME the take, and a null
 * `frame.sourceVideo` is that file saying the take is genuinely unknown — a
 * pre-feature workdir, or one whose cover was only ever built from the final
 * render. The server refuses such a request, correctly and by design
 * (`coverFrameSource` in apps/cli/src/cover.ts), and it must keep refusing:
 * this is not the check moving to the client. It is the panel not offering a
 * control it already knows is dead, instead of letting the user find out from
 * an error after Apply.
 *
 * Pure, so the two dead cases are testable without a mount — the same split
 * as `coverUnavailableMessage`.
 */
export function sourceFrameOption(provenance: CoverProvenanceView | null): SourceFrameOption {
  if (provenance !== null && provenance.frame.sourceVideo !== null) return { enabled: true };
  return {
    enabled: false,
    note:
      "There is no record of the original take for this project, so only the finished " +
      "video can be read. The next `ossclip produce` records one.",
  };
}

/** The caveat, stated in the UI rather than discovered in the image. */
export function frameSourceNote(from: CoverFrom): string {
  return from === "final"
    ? "A frame from the finished video carries the burned-in captions, graphics and watermark."
    : "The original take: clean, framed the way produce framed it. Requires a cover.json.";
}

/**
 * The POST body, pure so the one rule that matters is testable without a
 * mount: it carries text, timestamp and which video, and NEVER a path. The
 * server derives every path from command.json + cover.json + render-props.json
 * and would strip one anyway; not building one here means the panel and the
 * server agree about what the body is for.
 *
 * `text` is omitted when it still matches what is persisted, mirroring
 * `ossclip cover --at <t>` with no `--text`: that reuses the stored headline
 * AND its `textSource`. Sending it back unchanged would flip `textSource` to
 * "user" and quietly pin the generated headline against every future produce
 * — for someone who only wanted a different frame.
 */
export function coverRegenerateBody(args: {
  typed: string;
  persistedText: string | null;
  atSec?: number;
  from: CoverFrom;
  style?: CoverStyleId;
}): { text?: string; atSec?: number; from: CoverFrom; style?: CoverStyleId } {
  return {
    ...(args.typed === (args.persistedText ?? "") ? {} : { text: args.typed }),
    ...(args.atSec === undefined ? {} : { atSec: args.atSec }),
    from: args.from,
    ...(args.style ? { style: args.style } : {}),
  };
}

/*
 * The two clock-crossing gestures (handoff-cover-panel §1). The seconds field
 * has exactly ONE meaning: seconds on the SELECTED video's own clock — the
 * same thing `ossclip cover --at` means, so the server keeps re-mapping
 * nothing. The clocks only ever meet inside the panel: the playhead arrives
 * in the finished mp4's output time (the `playheadSec` prop contract below),
 * and the from-toggle changes which clock the field is denominated in. Both
 * helpers are pure so the span math is testable without a mount, and both
 * build `new TimeMap(cutlist)` per call — cheap for a handful of spans;
 * memoization is the component's business, not these functions'.
 */

/**
 * The playhead button's value for the CURRENT frame source, plus the sentence
 * explaining a crossed clock (null when no conversion happened).
 *
 * With no cutlist to convert through, `toSource` would degenerate to 0 and
 * silently discard the playhead — so this refuses to pretend: the output
 * seconds pass through unchanged, under a note that says so.
 */
export function playheadAtSeconds(args: {
  playheadOutSec: number;
  from: CoverFrom;
  cutlist: readonly Segment[];
}): { atSec: number; note: string | null } {
  if (args.from === "final") return { atSec: args.playheadOutSec, note: null };
  const map = new TimeMap(args.cutlist);
  if (map.spans.length === 0) {
    return {
      atSec: args.playheadOutSec,
      note:
        "Couldn't convert to the original take's clock because this render recorded no cutlist, so " +
        `${args.playheadOutSec.toFixed(1)}s of the finished video is being used as-is.`,
    };
  }
  const atSec = map.toSource(args.playheadOutSec);
  return {
    atSec,
    note:
      `${args.playheadOutSec.toFixed(1)}s of the finished video is ` +
      `${atSec.toFixed(1)}s of the original take.`,
  };
}

/**
 * The sentence for a playhead that has no frame in the rendered mp4 at all
 * (§156, and the live-cut half of it): the user parked inside material a
 * cleanup removal proposed and they kept, so the last render's clock has no
 * preimage for that instant and `fromLive` clamped to the nearest kept edge.
 * Before this, that clamp was SILENT — the same "nothing happened" disguise
 * §156 is about, one clock further in.
 *
 * The seconds quoted are on the RENDERED video's clock, which is where the
 * snap happened; with "Original take" selected, `playheadAtSeconds`' own
 * sentence rides after this one and explains what the field ended up holding.
 *
 * The limit is fundamental until the next render, not a panel bug, so the
 * copy says so rather than offering a fix that does not exist: the take is
 * only reachable by typing its OWN seconds, because the value that reached
 * the panel was already clamped (App owns that hop — the `playheadSec`
 * contract) and the source instant the user was watching is not recoverable
 * from it.
 */
export function snappedPlayheadNote(playheadOutSec: number): string {
  return (
    `That moment isn't in the rendered video yet. Snapped to the nearest rendered moment, ` +
    `${playheadOutSec.toFixed(2)}s. The mp4 genuinely lacks the frame until the next render; ` +
    `render once to take a cover from it, or read it off the original take by typing that ` +
    `take's own seconds.`
  );
}

/**
 * Re-express a filled field when the frame-source toggle crosses clocks.
 * Returns null when the field should be left alone: blank or invalid input
 * (`parseAtSeconds`'s rule, reused rather than restated — blank means "no
 * timestamp", and an invalid field stays visibly wrong under its own error
 * message instead of being "fixed" by a toggle), or no clock change.
 *
 * source → final uses the exact lookup first: an instant that was cut from
 * the finished video has no exact answer, so it snaps to the nearest kept
 * edge and the note says a snap happened rather than passing it off as a
 * conversion.
 */
export function atFieldOnFromToggle(args: {
  atRaw: string;
  prevFrom: CoverFrom;
  nextFrom: CoverFrom;
  cutlist: readonly Segment[];
}): { atRaw: string; note: string } | null {
  if (args.prevFrom === args.nextFrom) return null;
  const at = parseAtSeconds(args.atRaw);
  if (!at.ok || at.atSec === undefined) return null;
  const map = new TimeMap(args.cutlist);
  if (map.spans.length === 0) {
    // playheadAtSeconds' refusal, on the toggle: rewriting through zero spans
    // would destroy the number. Keep it, and own up that it now sits on a
    // clock nobody converted.
    return {
      atRaw: args.atRaw,
      note:
        "Couldn't convert between clocks because this render recorded no cutlist; " +
        "the seconds are unchanged.",
    };
  }
  if (args.nextFrom === "source") {
    const src = map.toSource(at.atSec);
    return {
      atRaw: src.toFixed(2),
      note: `${at.atSec.toFixed(1)}s of the finished video is ${src.toFixed(1)}s of the original take.`,
    };
  }
  const exact = map.toOutput(at.atSec);
  if (exact !== null) {
    return {
      atRaw: exact.toFixed(2),
      note: `${at.atSec.toFixed(1)}s of the original take is ${exact.toFixed(1)}s of the finished video.`,
    };
  }
  const clamped = map.toOutputClamped(at.atSec);
  return {
    atRaw: clamped.toFixed(2),
    note:
      `${at.atSec.toFixed(1)}s of the original take was cut from the finished video, ` +
      `snapped to the nearest kept moment, ${clamped.toFixed(1)}s.`,
  };
}

/**
 * What the playhead getter answers: the instant, plus whether getting it onto
 * the rendered mp4's clock required a SNAP (§156). `snapped` is true exactly
 * when the live playhead sits in material the last render does not contain —
 * revived material, a kept cleanup removal — and `sec` is then the nearest
 * kept edge rather than where the user was looking. The panel still spends
 * `sec`; it just stops doing it silently (`snappedPlayheadNote`).
 */
export interface PlayheadReading {
  sec: number;
  snapped: boolean;
}
