import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import {
  captionAnchorOf,
  captionKeyFor,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type CaptionWord,
} from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import { deleteWordsAllPlanFor, deleteWordsPlanFor, type DeleteWordsPlan, type DeleteWordsTarget } from "./deleteWords";
import { findOccurrences } from "./transcriptSelection";
import { downloadTextFile, transcriptText } from "./transcriptExport";
import { handleInlineEditKeyDown } from "./editorApi";
import { peaksForWindow } from "./waveform";
import { ContextMenu } from "./ContextMenu";

import {
  TIMING_CANVAS_W,
  TIMING_CANVAS_H,
  loadSourceAudio,
  menuPlacement,
  timingAudioWindow,
  captionWindowEntries,
  overlappingCaptionWindows,
  clampCaptionSpan,
  dragCaptionSpan,
  postHideLineIndices,
  wordIndexOfNode,
  timingLineAt,
  type TimingLine,
} from "./transcriptPanelUtils";

function measureSelectionBounds(
  loSpan: HTMLElement | null,
  hiSpan: HTMLElement,
): { left: number; width: number } {
  const sameLine = loSpan !== null && loSpan.offsetTop === hiSpan.offsetTop;
  const left = sameLine ? Math.min(loSpan.offsetLeft, hiSpan.offsetLeft) : hiSpan.offsetLeft;
  const right = sameLine
    ? Math.max(loSpan.offsetLeft + loSpan.offsetWidth, hiSpan.offsetLeft + hiSpan.offsetWidth)
    : hiSpan.offsetLeft + hiSpan.offsetWidth;
  return { left, width: right - left };
}

function readMenuDimensions(menuEl: HTMLDivElement | null): { menuW: number; menuH: number } {
  return menuEl ? { menuW: menuEl.offsetWidth, menuH: menuEl.offsetHeight } : { menuW: 0, menuH: 0 };
}

function computeTranscriptMenuPos(
  bodyEl: HTMLDivElement | null,
  menuEl: HTMLDivElement | null,
  selLo: number | null,
  selHi: number | null,
): { top: number; left: number } | null {
  if (selLo === null || selHi === null || !bodyEl) return null;
  const loSpan = bodyEl.querySelector<HTMLElement>(`[data-testid="transcript-word-${selLo}"]`);
  const hiSpan = bodyEl.querySelector<HTMLElement>(`[data-testid="transcript-word-${selHi}"]`);
  if (!hiSpan) return null;
  const { left, width } = measureSelectionBounds(loSpan, hiSpan);
  return menuPlacement({
    anchorTop: hiSpan.offsetTop,
    anchorHeight: hiSpan.offsetHeight,
    anchorLeft: left,
    anchorWidth: width,
    ...readMenuDimensions(menuEl),
    scrollTop: bodyEl.scrollTop,
    clientWidth: bodyEl.clientWidth,
    clientHeight: bodyEl.clientHeight,
  });
}

function syncTranscriptMenuPos(
  bodyEl: HTMLDivElement | null,
  menuEl: HTMLDivElement | null,
  selLo: number | null,
  selHi: number | null,
  setMenuPos: React.Dispatch<React.SetStateAction<{ top: number; left: number } | null>>,
): void {
  const next = computeTranscriptMenuPos(bodyEl, menuEl, selLo, selHi);
  if (next !== null) {
    setMenuPos((prev) =>
      prev !== null && prev.top === next.top && prev.left === next.left ? prev : next,
    );
  }
}

function drawTimingWaveformPeaks(
  ctx: CanvasRenderingContext2D,
  timingWin: { start: number; end: number },
  audio: { channel: Float32Array; sampleRate: number } | null,
): void {
  const bucketCount = Math.floor(TIMING_CANVAS_W / 2);
  const buckets =
    audio === null
      ? new Float32Array(bucketCount)
      : peaksForWindow(audio.channel, audio.sampleRate, timingWin.start, timingWin.end, bucketCount)
          .buckets;
  const mid = TIMING_CANVAS_H / 2;
  ctx.fillStyle = "#3E3E4C";
  for (let i = 0; i < buckets.length; i++) {
    const h = Math.max(1, buckets[i]! * (TIMING_CANVAS_H - 6));
    ctx.fillRect(i * 2, mid - h / 2, 1, h);
  }
}

function drawTimingNeighbors(
  ctx: CanvasRenderingContext2D,
  toX: (srcSec: number) => number,
  dragged: ReadonlySet<string>,
  effectiveWindows: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>,
  overlappingKeys: ReadonlySet<string>,
): void {
  for (const row of effectiveWindows) {
    if (dragged.has(row.key)) continue;
    const x = toX(row.srcStart);
    const w = Math.max(1, toX(row.srcEnd) - x);
    ctx.fillStyle = overlappingKeys.has(row.key)
      ? "rgba(240, 165, 60, 0.28)"
      : "rgba(255, 255, 255, 0.05)";
    ctx.fillRect(x, 0, w, TIMING_CANVAS_H);
  }
}

function drawTimingActiveSpan(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  conflicted: boolean,
): void {
  ctx.fillStyle = conflicted ? "rgba(240, 165, 60, 0.28)" : "rgba(255, 225, 77, 0.22)";
  ctx.fillRect(x0, 0, Math.max(1, x1 - x0), TIMING_CANVAS_H);
  ctx.fillStyle = conflicted ? "#F0A53C" : "#FFE14D";
  ctx.fillRect(x0 - 1, 0, 2, TIMING_CANVAS_H);
  ctx.fillRect(x1 - 1, 0, 2, TIMING_CANVAS_H);
}

function drawTimingCanvas(
  canvas: HTMLCanvasElement | null,
  timing: { newSpan: { start: number; end: number } } | null,
  timingWin: { start: number; end: number } | null,
  timingCaptions: ReadonlyArray<{ key: string }> | null,
  effectiveWindows: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>,
  overlappingKeys: ReadonlySet<string>,
  audio: { channel: Float32Array; sampleRate: number } | null,
): void {
  const ctx = canvas?.getContext?.("2d") ?? null;
  if (!timing || !timingWin || !ctx) return;
  const toX = (srcSec: number): number =>
    ((srcSec - timingWin.start) / (timingWin.end - timingWin.start)) * TIMING_CANVAS_W;
  ctx.fillStyle = "#0F0F14";
  ctx.fillRect(0, 0, TIMING_CANVAS_W, TIMING_CANVAS_H);
  drawTimingWaveformPeaks(ctx, timingWin, audio);
  const captions = timingCaptions ?? [];
  drawTimingNeighbors(ctx, toX, new Set(captions.map((l) => l.key)), effectiveWindows, overlappingKeys);
  const conflicted = captions.some((l) => overlappingKeys.has(l.key));
  drawTimingActiveSpan(ctx, toX(timing.newSpan.start), toX(timing.newSpan.end), conflicted);
}

const IDENTITY_SEC = (sec: number): number => sec;

export interface TranscriptPanelProps {
  /** Pristine pre-edit lines — the truth the retype guard compares against. */
  baseLines: CaptionLine[];
  /** The live merged lines — what the preview shows, edits included. */
  liveLines: CaptionLine[];
  /** The POST-hide lines — the exact track `applyCaptionLineTiming` runs on
   * (App.tsx's layer order). Only the TIMING surfaces read these: the panel
   * still RENDERS `liveLines` so a hidden word stays on screen struck
   * through, but a nudge captured against a pre-hide line can be keyed to a
   * word core will never see (`postHideLineIndices` has the full why). */
  timingLines: CaptionLine[];
  fps: number;
  playerRef: React.RefObject<PlayerRef | null>;
  edits: ReturnType<typeof useEdits>;
  /** Deleting a selection hands App a PLAN, and App owns the modal — the
   * same split as the scene delete (App holds `deletePlan`, this panel only
   * computes what is on the table). Never called with a null plan: a confirm
   * dialog with nothing to offer is worse than the keypress doing nothing
   * (`deletePlanFor`'s rule). */
  onDeleteWords: (plan: DeleteWordsPlan) => void;
  /** Pane width in px — owned by App, dragged via the divider (R16 §65). */
  width: number;
  /** The open project's workdir, or null when none is. Only the waveform
   * cache reads it: `/media/*` resolves against the server's CURRENT
   * workdir, so a decode belongs to the project it was fetched under
   * (`loadSourceAudio`). */
  workdir: string | null;
  /** Caption-line output seconds → the player's ACTUAL clock (cut review
   * step 4 follow-up). These word times are the last render's output clock
   * whenever `liveLines` is the pre-retime `appliedCaptionRanges` stream —
   * but under a live cleanup re-cut the player plays the NEW clock, so an
   * unmapped seek on any word past a revived pause landed exactly the revived
   * seconds early. App threads `previewClockMappers(liveRecut).toLive`; the
   * default is the identity so the no-veto path (and every existing harness)
   * computes bit-identical frames to before — the panel never learns the
   * recut machinery.
   *
   * Since the cut-review rework App can instead hand this panel a track
   * REBUILT on the player's own clock (`rebuildCaptionTrack`), which is what
   * lets words inside revived material be edited at all; both mappers are the
   * identity then, because there is nothing left to convert. Either way the
   * panel only ever applies what it is given. */
  toPlayerSec?: (sec: number) => number;
  /** The reverse — the player's clock → these lines' own output seconds —
   * for READING the playhead against the words (the follow-along highlight).
   * Inside revived material the mapping clamps to the nearest old-clock kept
   * edge (`previewClockMappers.fromLive`), which the hit test below treats
   * like any other between-words instant: the highlight simply holds. */
  fromPlayerSec?: (sec: number) => number;
  onAddOverlayAt?: (playerSec: number) => void;
}

function useTranscriptDraftState() {
  const [query, setQuery] = useState("");
  /**
   * The open retype box. `srcStart` and `base` are CAPTURED when it opens,
   * mirroring `Overlay`'s `captionEdit` (§137): the anchor is validated once,
   * at the double-click, so the commit below cannot be handed an unanchorable
   * word — and THOSE TWO FIELDS cannot shift underneath an open editor if a
   * completed render swaps `liveLines` mid-edit. The claim is about them only:
   * `index` is still positional, so a swap that changes the word COUNT can
   * still draw the box over a different word, or unmount it without firing
   * `onBlur`. Pre-existing and out of §137's scope, recorded here so the
   * capture above is not mistaken for a fix to it.
   */
  const [editing, setEditing] = useState<{
    index: number;
    draft: string;
    srcStart: number;
    base: string;
  } | null>(null);
  /**
   * Multi-word selection over the flat word indices (§59b, revisited
   * 2026-08-18) — always contiguous: `[min(anchor, focus), max(anchor,
   * focus)]` inclusive. The range is in LOGICAL (spoken) order on purpose:
   * per-word bidi isolation (the `word` style below) makes logical order
   * visually coherent per wrapped line, so a logical range reads as the
   * contiguous run the eye sees — a visual-order range would need the
   * browser's bidi resolution re-implemented here to mean anything.
   * Positional like `editing.index`, with the same staleness caveat the
   * `editing` comment above records — the effect below clears it whenever
   * the word count changes rather than letting it drift onto other words.
   */
  const [selRaw, setSelRaw] = useState<{ anchor: number; focus: number; wordsLen: number } | null>(null);
  /**
   * The open RANGE editor (free-text rewrite, 2026-08-18). Everything the
   * commit needs is CAPTURED at open, the `editing` rule above: the endpoint
   * anchors were validated at the gesture (the Edit button refuses an
   * anchorless selection), and a completed render swapping `liveLines`
   * mid-edit cannot shift them under the open box. `was` is the NFC-joined
   * BASE texts of the run — the whole-run stale guard `patchCaptionRange`
   * stores compares against the base run at apply time (the reducer scrubs
   * every per-word retype inside the interval in the same commit), so a
   * live-joined `was` would stale it permanently.
   */
  const [rangeEditingRaw, setRangeEditing] = useState<{
    draft: string;
    fromSrcStart: number;
    toSrcStart: number;
    was: string;
    /**
     * The same base run, UN-normalized — for the one-token route only
     * (`commitRange`), which stores a PER-WORD retype (2026-08-19 review).
     * The two layers guard differently: `applyCaptionRangeEdits` normalizes
     * BOTH sides of its whole-run comparison, but `applyCaptionEdits`
     * compares raw (`w.text !== edit.was`), and a caption word's text is
     * whatever the ASR produced. On decomposed Arabic — the very form this
     * file NFC-normalizes its search box for — an NFC `was` matches no word
     * on the line, so the edit can never apply: the word reverts and the
     * "could not be placed" banner fires on a run the user is looking at.
     */
    rawWas: string;
    /** True when the box was opened over an EXISTING range entry — the
     * commit must then stay a range edit even for a one-token draft, or a
     * `patchCaption` would write a per-word retype inside the live entry's
     * interval (the exact interleaving `openRetype`'s coverage refusal
     * exists to prevent). */
    covered: boolean;
    /** The selection this capture belongs to (2026-08-18 round 3). The
     * editor is ANCHORED to the selection, so a selection that moves while
     * the box is open would re-render it at the NEW words with this stale
     * capture — Apply then rewrites the PREVIOUS run while visually
     * pointing at the new one (the field bug). The click handlers close it
     * explicitly; the effect below is the belt-and-braces sweep for any
     * path they miss. */
    selLo: number;
    selHi: number;
  } | null>(null);
  /**
   * The open TIMING widget (audio-first since 2026-08-26) — "this caption
   * belongs HERE", answered against the waveform instead of against the
   * previous caption's seam.
   *
   * EVERYTHING IN IT IS SOURCE SECONDS, which is the whole rewrite. The
   * waveform is source-time audio (`/media/audio.wav` is the whole recording),
   * the stored record is source-anchored (`captionLineWindows`), and the
   * widget plays that same file — so there is no clock to convert between and
   * the documented source-vs-output shear the old popover's strip carried
   * (the waveform drifting from the overlay past a cut inside the window) is
   * gone rather than accepted. The main player is not involved at all.
   *
   * IT OPERATES ON CAPTIONS, NOT WORDS, unchanged: the selection is SNAPPED to
   * the caption lines its words sit in (`openTiming`), because a caption's
   * on-screen life IS its line's window (one `<Sequence>` per line,
   * CaptionTrack.tsx:387 — word stamps only drive the karaoke highlight inside
   * it).
   *
   * Everything the apply needs is CAPTURED at open, the `rangeEditing` rule:
   * `track` is the whole line array as it stood at the gesture, so a completed
   * render swapping `liveLines` mid-drag cannot shift the group under the open
   * widget.
   *
   * `span` is the group's DERIVED source span (first line's `srcStart`, last
   * line's `srcEnd`); `newSpan` is the LIVE drag target, seeded from the doc's
   * existing windows so reopening resumes where the last Apply left off.
   * The BOUND is the audible window (`timingAudioWindow`), NOT the neighbours:
   * overlap is legal now (`captionLineWindows`), so a neighbour is something
   * to tint, not a wall.
   */
  return { query, setQuery, editing, setEditing, selRaw, setSelRaw, rangeEditingRaw, setRangeEditing };
}

function useTranscriptTimingUiState(workdir: string | null) {
  const [timing, setTiming] = useState<{
    /** The caption track as captured at the open. */
    track: CaptionLine[];
    /** The group: `track` indices, first and last INCLUSIVE. */
    from: number;
    to: number;
    span: { start: number; end: number };
    newSpan: { start: number; end: number };
  } | null>(null);
  /** True between the widget's Play and whatever stops it — the `timeupdate`
   * watcher passing the window's end, the Pause toggle, or the widget
   * closing. */
  const [timingPlaying, setTimingPlaying] = useState(false);
  /** Loop the selection instead of stopping at its end — the gesture for
   * "does this land on the right words?", which is asked by listening to the
   * same two seconds repeatedly rather than by pressing Play again. */
  const [timingLoop, setTimingLoop] = useState(false);

  /** Where the widget's own audio element is, SOURCE seconds — the playhead
   * line, and null when nothing is playing. */
  const [timingPlayhead, setTimingPlayhead] = useState<number | null>(null);
  /**
   * The recording's length in seconds, 0 until something reports it. Either
   * source answers: the decode the strip draws from (channel length over
   * sample rate) or the audio element's own metadata, whichever arrives — and
   * on jsdom neither does, which `timingAudioWindow` handles by not clamping
   * the right edge.
   */
  const [audioState, setAudioState] = useState<{
    workdir: string | null;
    audio: { channel: Float32Array; sampleRate: number } | null;
    duration: number;
  }>({ workdir, audio: null, duration: 0 });
  const audio = audioState.workdir === workdir ? audioState.audio : null;
  const audioDuration = audioState.workdir === workdir ? audioState.duration : 0;
  const setAudioDuration = (d: number): void =>
    setAudioState((prev) => ({
      workdir,
      audio: prev.workdir === workdir ? prev.audio : null,
      duration: d,
    }));
  const timingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timingAudioRef = useRef<HTMLAudioElement | null>(null);
  /**
   * The live handle drag — STATE, not the ref it used to be (field report
   * 2026-08-18 round 5: "dragged and left the mouse button and it was still
   * dragging"). A ref survives every close path silently, so a popover
   * closed mid-drag left `{startX}` behind and the next BARE HOVER over a
   * reopened handle jumped it by `clientX − staleStartX`. As state it is
   * cleared by the close-path effect below like every other popover
   * concern, it cannot be resurrected, and the handle can render an active
   * style from it. The per-move re-render the ref was avoiding is one
   * `setTiming` the drag already caused anyway.
   */
  const [timingDrag, setTimingDrag] = useState<{
    /** Which target took the pointer: either handle, or the BAND between
     * them (a rigid pan of both edges — `dragRunSpan`). */
    edge: "lead" | "tail" | "band";
    startX: number;
    /** `newSpan` as it stood at pointerdown — the drag is always measured
     * from there, never accumulated per move. */
    span: { start: number; end: number };
  } | null>(null);
  /** The decoded source audio, null until the singleton loader resolves —
   * and null forever when it can't (the flat-strip fallback). */

  // The word under the playhead, so reading follows playback. Index only —
  // recomputed on frameupdate but committed to state solely when it changes,
  // or the panel would re-render at the frame rate.
  return { timing, setTiming, timingPlaying, setTimingPlaying, timingLoop, setTimingLoop, timingPlayhead, setTimingPlayhead, audioState, setAudioState, audio, audioDuration, setAudioDuration, timingCanvasRef, timingAudioRef, timingDrag, setTimingDrag };
}

function useTranscriptMenuRefs() {
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  /** The full help text, collapsed behind the `?` toggle (2026-08-18): the
   * old always-on paragraph cost four lines of pane height to restate a
   * contract most sessions already know. */
  const [helpOpen, setHelpOpen] = useState(false);
  /**
   * Where the selection bar (and the edit popover that replaces it) sits —
   * CONTENT coordinates of the selection's LAST word span (offsetTop/Left
   * against the body, which is `position: relative`), captured per
   * selection change by the layout effect below. Content coords, not a
   * viewport rect (2026-08-18 round 3): the bar renders INSIDE the
   * scrollable body and scrolls WITH its anchor, so no scroll/resize close
   * listener is needed — the old fixed-position menu was killed within a
   * frame of appearing whenever the playhead-follow `scrollIntoView` above
   * fired the body's scroll event. Stored pre-clamped to the pane so the
   * render path has no coordinate math.
   */
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  /** The Delete ▾ flyout under the bar — closed on selection change (the
   * effect below), Escape (which clears the selection) and either action. */
  const [deleteOpen, setDeleteOpen] = useState(false);
  /** The flyout's Delete-all accordion (2026-09-26): the two "all" rows sit
   * behind this toggle so the base flyout stays the same two scopes, and the
   * destructive reach is a deliberate second click. Inline rather than a
   * side submenu because the body clips overflow-x (`overflowX: hidden` —
   * a side panel would be cut off at the pane edge). */
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** The panel's outermost element — the outside-click boundary below. */
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** Whichever of the three anchored surfaces is currently mounted — the bar,
   * the range editor or the timing popover. They share one anchor and one
   * `menuPos`, so they share the ref the layout effect measures. */
  const menuRef = useRef<HTMLDivElement | null>(null);

  // The base texts each ANCHOR carries, IN ORDER — positional pairing broke
  // the moment range edits landed: a rewritten run can hold a different word
  // COUNT than the base line (and can even drop a line entirely), so
  // `base.words[wi]` past the run would pair every later word with the wrong
  // neighbour's base — mis-titling and mis-styling words the user never
  // touched. Keyed by the word's own §137 anchor instead — and a LIST per
  // anchor, not first-claimant-wins: `backfillSrcStart` MANUFACTURES shared
  // source instants (captions.ts:44-50 — a seam's two preimages, a word
  // clamped to a kept edge), so two DIFFERENT base words can carry one
  // anchor, and a single-text map paired the second live claimant with the
  // FIRST's base text: wrong edited styling and a wrong `was` capture. The
  // flatten below consumes occurrences by ordinal instead — the k-th live
  // claimant of an anchor pairs with the k-th base text.
  return { currentIndex, setCurrentIndex, helpOpen, setHelpOpen, menuPos, setMenuPos, deleteOpen, setDeleteOpen, deleteAllOpen, setDeleteAllOpen, bodyRef, rootRef, menuRef };
}

function useTranscriptWordData(baseLines: CaptionLine[], liveLines: CaptionLine[], edits: TranscriptPanelProps["edits"]) {
  const baseByAnchor = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const line of baseLines) {
      for (const w of line.words) {
        const anchor = captionAnchorOf(w);
        if (anchor === null) continue;
        const list = map.get(anchor);
        if (list) list.push(w.text);
        else map.set(anchor, [w.text]);
      }
    }
    return map;
  }, [baseLines]);

  // Flatten once per lines change: global word index → texts + timing.
  const words = useMemo(() => {
    const out: Array<{
      index: number;
      base: string;
      live: string;
      /** No base word OCCURRENCE is left at this word's anchor (by ordinal —
       * see `baseByAnchor`): the word was MINTED by a range rewrite (its
       * srcStart is synthetic, interpolated between the run's endpoints).
       * Styled as edited; its title names the run's `was`. */
      synthetic: boolean;
      start: number;
      end: number;
      /** Which CAPTION LINE of `liveLines` this word belongs to. Timing is a
       * per-line record now (`captionLineTiming`), so both the popover's
       * snap-to-captions and the per-word nudge marker need the word's line,
       * and re-deriving it by scanning would be a second definition of
       * "which caption is this word in". */
      lineIndex: number;
      /** The live word itself, carried so a retype can key on its SOURCE
       * time (§137). The panel's own `index` is a scroll/testid handle and
       * nothing more — anchoring an edit to it is the bug this replaced. */
      word: CaptionWord;
    }> = [];
    let index = 0;
    // Per-anchor ordinal cursor — see `baseByAnchor` above: duplicate anchors
    // are real (manufactured, captions.ts:44-50), so the k-th live claimant
    // takes the k-th base text, and running past the list means the word was
    // minted (count changed) — `undefined`, the synthetic flag.
    const claimed = new Map<string, number>();
    for (let li = 0; li < liveLines.length; li++) {
      const live = liveLines[li]!;
      for (let wi = 0; wi < live.words.length; wi++) {
        const w = live.words[wi]!;
        const anchor = captionAnchorOf(w);
        let baseText: string | undefined;
        if (anchor !== null) {
          const k = claimed.get(anchor) ?? 0;
          claimed.set(anchor, k + 1);
          baseText = baseByAnchor.get(anchor)?.[k];
        }
        out.push({
          index: index,
          // Base text falls back to the live text for old workdirs whose
          // words carry no anchor to look up — the reducer's
          // `captionEditWas` keeps re-edits safe either way — and for
          // synthetic minted words, which have no base word at all.
          base: baseText ?? w.text,
          live: w.text,
          synthetic: anchor !== null && baseText === undefined,
          start: w.start,
          end: w.end,
          lineIndex: li,
          word: w,
        });
        index++;
      }
    }
    return out;
  }, [baseByAnchor, liveLines]);

  // Selection indices are positional — the `editing.index` staleness caveat
  // documented at the top of this file, for the same reason: a completed
  // render can swap `liveLines` and a changed word COUNT would leave the
  // range highlighting (or hiding, via Delete) different words than the
  // user selected. Cleared rather than remapped: no anchor survives here to
  // remap through.

  // The hide layer's keys, derived from the doc each render so undo/redo and
  // Restore all reflect immediately. A word is hidden when its own anchor is
  // in the set — the same `captionAnchorOf` verdict every other caption
  // surface keys on (§137).
  const hiddenKeys = useMemo(
    () => new Set(Object.keys(edits.doc.captionWordsHidden)),
    [edits.doc.captionWordsHidden],
  );
  const isHidden = (w: (typeof words)[number]): boolean => {
    const anchor = captionAnchorOf(w.word);
    return anchor !== null && hiddenKeys.has(anchor);
  };

  // Panel-level bidi base, the same first-strong resolution `CaptionTrack`
  // applies per line — at panel granularity, because the transcript is ONE
  // flowing paragraph. Without a bidi base, an Urdu transcript sat in an LTR
  // paragraph: UAX #9 visually reordered each wrapped line's RTL run while
  // DOM order stayed spoken order, so the span under the cursor was not the
  // word the eye targeted — some words were simply unclickable. A
  // code-switched transcript resolves from its leading strong character,
  // exactly like a code-switched caption line.
  const panelDir = useMemo(() => lineDirection(words.map((w) => w.live).join(" ")), [words]);

  // Register the bundled Nastaliq face for RTL transcripts. `produce` stages
  // it into the workdir for any caption set with RTL lines and the edit
  // server serves the workdir under /media/, so by the time an RTL transcript
  // exists the URL resolves; a 404 (hand-built workdir) just leaves the
  // system fallback stack in place — same wrong-font-beats-no-captions call
  // as the render's NastaliqFontLoader, minus delayRender, which only exists
  // for Remotion's seek-and-screenshot renders. Guarded so jsdom (no
  // FontFace/document.fonts) never throws.
  return { baseByAnchor, words, hiddenKeys, isHidden, panelDir };
}

function useTranscriptSearchAndEffects(
  props: TranscriptPanelProps,
  words: ReturnType<typeof useTranscriptWordData>["words"],
  panelDir: "ltr" | "rtl",
  query: string,
  currentIndex: number | null,
  setCurrentIndex: React.Dispatch<React.SetStateAction<number | null>>,
  setAudioState: ReturnType<typeof useTranscriptTimingUiState>["setAudioState"],
  timing: ReturnType<typeof useTranscriptTimingUiState>["timing"],
  bodyRef: React.RefObject<HTMLDivElement | null>,
) {
  const { fps, playerRef, workdir, fromPlayerSec = IDENTITY_SEC } = props;
  useEffect(() => {
    if (panelDir !== "rtl") return;
    if (typeof FontFace === "undefined" || !document.fonts) return;
    let registered = false;
    for (const face of document.fonts) {
      if (face.family === NASTALIQ_FONT_NAME) registered = true;
    }
    if (registered) return;
    try {
      const face = new FontFace(
        NASTALIQ_FONT_NAME,
        `url("/media/${NASTALIQ_FONT_REL}") format("truetype")`,
      );
      face.load().then(
        (loaded) => document.fonts.add(loaded),
        () => {},
      );
    } catch {
      // Fall back silently — see above.
    }
  }, [panelDir]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onFrame = (e: { detail: { frame: number } }) => {
      // The player's frame is on ITS clock; the words are on the lines' own
      // (the `toPlayerSec` prop doc) — map back before the hit test or the
      // follow-along highlight sits the revived seconds behind playback
      // whenever a cleanup veto is live.
      const t = fromPlayerSec(e.detail.frame / fps);
      const hit = words.find((w) => t >= w.start && t < w.end);
      setCurrentIndex((prev) => (hit ? (hit.index === prev ? prev : hit.index) : prev));
    };
    player.addEventListener("frameupdate", onFrame);
    return () => player.removeEventListener("frameupdate", onFrame);
  }, [playerRef, fps, words, fromPlayerSec, setCurrentIndex]);

  // The view follows the cursor (R16 §72): while playback reads through the
  // transcript, the highlighted word stays in view. `nearest` scrolls only
  // when it actually left the pane, so reading elsewhere isn't yanked around
  // unless playback truly moved on.
  useEffect(() => {
    if (currentIndex === null) return;
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-testid="transcript-word-${currentIndex}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [currentIndex, bodyRef]);

  // NFC on both sides before lowercasing: Arabic text arrives in composed OR
  // decomposed form (آ U+0622 vs ا+ٓ U+0627 U+0653 is the same glyph), and a
  // byte-wise `includes` across the two silently finds nothing.
  const q = query.trim().normalize("NFC").toLowerCase();
  const matchList = useMemo(
    () =>
      q
        ? words.filter((w) => w.live.normalize("NFC").toLowerCase().includes(q)).map((w) => w.index)
        : [],
    [q, words],
  );
  const matches = useMemo(() => (q ? new Set(matchList) : null), [q, matchList]);
  // Find NAVIGATION (R17 §81): a cursor over the match list, driven by the
  // chevrons and Enter/⇧Enter, scrolling the hit to view — the usual finder.
  const [cursorState, setCursorState] = useState<{ q: string; idx: number }>({ q: "", idx: 0 });
  const matchCursor = cursorState.q === q ? cursorState.idx : 0;
  const setMatchCursor = (next: number): void => setCursorState({ q, idx: next });
  const scrollToWord = (index: number): void => {
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-testid="transcript-word-${index}"]`)
      ?.scrollIntoView?.({ block: "center" });
  };
  useEffect(() => {
    if (matchList.length > 0) scrollToWord(matchList[0]!);
    // Jump to the first hit as the query narrows — matchList identity tracks q.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchList]);
  const gotoMatch = (dir: 1 | -1): void => {
    if (matchList.length === 0) return;
    const next = (matchCursor + dir + matchList.length) % matchList.length;
    setMatchCursor(next);
    scrollToWord(matchList[next]!);
  };

  return { q, matchList, matches, matchCursor, setMatchCursor, scrollToWord, gotoMatch };
}

function useTranscriptClickAway(args: {
  rootRef: React.RefObject<HTMLDivElement | null>;
  selRaw: ReturnType<typeof useTranscriptDraftState>["selRaw"];
  setSelRaw: ReturnType<typeof useTranscriptDraftState>["setSelRaw"];
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  rangeEditingRaw: ReturnType<typeof useTranscriptDraftState>["rangeEditingRaw"];
  setRangeEditing: ReturnType<typeof useTranscriptDraftState>["setRangeEditing"];
  editing: ReturnType<typeof useTranscriptDraftState>["editing"];
  setEditing: ReturnType<typeof useTranscriptDraftState>["setEditing"];
  timing: ReturnType<typeof useTranscriptTimingUiState>["timing"];
  setTiming: ReturnType<typeof useTranscriptTimingUiState>["setTiming"];
  setTimingDrag: ReturnType<typeof useTranscriptTimingUiState>["setTimingDrag"];
  timingPlaying: boolean;
  timingAudioRef: React.RefObject<HTMLAudioElement | null>;
  setTimingPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setTimingPlayhead: React.Dispatch<React.SetStateAction<number | null>>;
}) {
  const { rootRef, selRaw, setSelRaw, setDeleteOpen, setDeleteAllOpen, rangeEditingRaw, setRangeEditing, editing, setEditing, timing, setTiming, setTimingDrag, timingPlaying, timingAudioRef, setTimingPlaying, setTimingPlayhead } = args;
  // Click-away clears the panel's transient state (field report 2026-08-31,
  // the same gesture that deselects a timeline block): a press anywhere
  // OUTSIDE the panel drops the word selection, the anchored menus (range
  // editor, retype box, timing popover) and the browser's own highlight.
  // Document-level on purpose — the empty stage, the sidebar, the timeline
  // are all "outside" without this file knowing any of them. Guarded so a
  // click with nothing open sets no state (no re-render). `mousedown`, not
  // click, so the close beats whatever the press goes on to do.
  useEffect(() => {
    const clearTiming = (): void => {
      if (timing === null) return;
      setTiming(null);
      setTimingDrag(null);
      if (!timingPlaying) return;
      timingAudioRef.current?.pause();
      setTimingPlaying(false);
      setTimingPlayhead(null);
    };
    const onDown = (e: MouseEvent): void => {
      const root = rootRef.current;
      if (!root || root.contains(e.target as Node)) return;
      if (selRaw !== null) {
        setDeleteOpen(false);
        setDeleteAllOpen(false);
        setSelRaw(null);
      }
      if (rangeEditingRaw !== null) setRangeEditing(null);
      if (editing !== null) setEditing(null);
      clearTiming();
      clearNativeSelectionInRoot(root);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [selRaw, rangeEditingRaw, editing, timing, timingPlaying, rootRef, setDeleteOpen, setDeleteAllOpen, setSelRaw, setRangeEditing, setEditing, setTiming, setTimingDrag, timingAudioRef, setTimingPlaying, setTimingPlayhead]);
}

function deriveTranscriptSelectionState(args: {
  sel: { anchor: number; focus: number } | null;
  words: ReturnType<typeof useTranscriptWordData>["words"];
  isHidden: ReturnType<typeof useTranscriptWordData>["isHidden"];
  rangeEditingRaw: ReturnType<typeof useTranscriptDraftState>["rangeEditingRaw"];
  baseLines: CaptionLine[];
  liveLines: CaptionLine[];
  edits: TranscriptPanelProps["edits"];
  bodyRef: React.RefObject<HTMLDivElement | null>;
  menuRef: React.MutableRefObject<HTMLDivElement | null>;
  setMenuPos: React.Dispatch<React.SetStateAction<{ top: number; left: number } | null>>;
  editing: ReturnType<typeof useTranscriptDraftState>["editing"];
  timing: ReturnType<typeof useTranscriptTimingUiState>["timing"];
  coveringRangeEntry: (word: CaptionLine["words"][number]) => NonNullable<TranscriptPanelProps["edits"]["doc"]["captionRangeEdits"]>[number] | undefined;
  setSel: (next: { anchor: number; focus: number } | null | ((prev: { anchor: number; focus: number } | null) => { anchor: number; focus: number } | null)) => void;
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}) {
  const { sel, words, isHidden, rangeEditingRaw, bodyRef, menuRef, setMenuPos, editing, timing, coveringRangeEntry, setSel } = args;
  const [selLo, selHi] = sel === null ? [null, null] : [Math.min(sel.anchor, sel.focus), Math.max(sel.anchor, sel.focus)];
  const rangeEditing =
    rangeEditingRaw && selLo === rangeEditingRaw.selLo && selHi === rangeEditingRaw.selHi
      ? rangeEditingRaw
      : null;
  const selected = selLo !== null ? words.slice(selLo, selHi! + 1) : [];
  // Restore is offered only when EVERY selected word is hidden — a mixed
  // selection reads as "hide the rest", which is what the hide action does.
  const allSelectedHidden = selected.length > 0 && selected.every(isHidden);
  // The same §137 verdict as `openRetype`: a word with no source anchor
  // cannot carry a hide, and the refusal belongs at the gesture — disabled
  // with a reason, not a hide that silently skips a word mid-selection.
  const anySelectedAnchorless = selected.some((w) => captionAnchorOf(w.word) === null);
  // The live rewrite the selection touches, if any — one value so the
  // toolbar's Edit title and the gesture itself (`openRangeEdit`'s
  // expansion) can never disagree about which run a commit will replace.
  const selectionRangeEntry = selected
    .map((w) => coveringRangeEntry(w.word))
    .find((e) => e !== undefined);

  /**
   * Drag-select across words with the mouse, the way every other text surface
   * on the machine works (2026-08-18 round 5) — shift-click stays, but nobody
   * reaches for it first. The browser does the hard half: it already resolved
   * the drag to a Range through the bidi-reordered layout, so mapping its two
   * ENDPOINTS to word spans gives the run the eye swept without this file
   * re-implementing UAX #9 (the `sel` comment's rule — the range is stored in
   * LOGICAL order, and per-word bidi isolation is what keeps that the run the
   * eye saw).
   *
   * The native highlight is then DROPPED (`removeAllRanges`) so exactly one
   * selection is on screen: the panel's yellow band, which is the thing every
   * gesture below acts on. Leaving both would show two ranges disagreeing at
   * the edges (the band snaps to whole words; the native range does not).
   */
  const onBodyMouseUp = (e: React.MouseEvent<HTMLDivElement>): void => {
    // An open box owns the pointer: a drag inside the retype input or the
    // range editor's textarea is the user selecting TEXT TO RETYPE, and
    // re-selecting words underneath it would close the very box being typed
    // into (the `rangeEditing.selLo` sweep).
    if (editing !== null || rangeEditing !== null || timing !== null) return;
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;
    // Optional-chained end to end: jsdom's Document may expose no
    // `getSelection` at all, and what it returns lacks `removeAllRanges` in
    // older versions — a selection helper must never throw in a gesture's
    // path (the `scrollIntoView` posture above).
    const selection = document.getSelection?.();
    if (!selection || selection.isCollapsed) return;
    const { anchorNode, focusNode } = selection;
    // Both endpoints must resolve inside THIS body — a selection that started
    // in the header or another pane says nothing about which words to mark.
    if (!anchorNode || !focusNode) return;
    if (!bodyEl.contains(anchorNode) || !bodyEl.contains(focusNode)) return;
    // Belt-and-braces behind the state guard above: any future text control
    // rendered inside the body keeps its own native selection.
    const focusEl = focusNode.nodeType === 3 ? focusNode.parentElement : (focusNode as Element);
    if (focusEl?.closest?.("input, textarea")) return;
    const from = wordIndexOfNode(anchorNode);
    const to = wordIndexOfNode(focusNode);
    if (from === null || to === null) return;
    // The browser's own double-click word-select, which lands both endpoints
    // in ONE span: consuming it here would clear the native highlight and
    // steal the gesture from `onDoubleClick`'s retype box.
    if (e.detail >= 2 && from === to) return;
    setSel({ anchor: Math.min(from, to), focus: Math.max(from, to) });
    selection.removeAllRanges?.();
  };

  // Capture the bar's anchor when the selection changes — a LAYOUT effect so
  // the read happens before paint (no one-frame flash at a stale position).
  // Content coords via offsetTop/offsetLeft, whose offsetParent is the body
  // itself now that it is `position: relative` — the bar scrolls WITH the
  // words, which is what RETIRED the old close-on-scroll/resize listeners
  // (2026-08-18 round 3): those existed because a frozen viewport rect
  // drifts on scroll, and the playhead-follow `scrollIntoView` above fires
  // the body's scroll event whenever the followed word left the pane — the
  // menu was destroyed within a frame of appearing. The remaining close
  // paths are Escape, the selection clearing, a word-count change, and the
  // gestures themselves. Everything is optional-chained: jsdom reports
  // all-zero offsets, which clamp to a fine in-pane position — tests mock
  // the offsets they assert on. `width` is a dep because a divider drag
  // reflows the wrap under the anchor word; `rangeEditing`/`timing` are deps
  // because those two surfaces REPLACE the bar at this anchor and are much
  // taller — without a re-measure they inherited the bar's placement and
  // hung off the bottom of the pane. `editing` joined them (2026-08-19
  // review): the retype input replaces its word's SPAN, so the anchor this
  // effect measures is gone while the box is open, and without the dep a
  // stale `menuPos` kept the bar floating over the input — where clicking
  // Delete blurred the box (committing the retype through `onBlur`) and
  // opened the delete confirm in the same gesture. The bar's render gate
  // hides it outright; this keeps the position from surviving the box.
  //
  // Two passes by construction (2026-08-18 round 5, replacing the EST_W
  // guess): pass one has no mounted surface to measure, so it places on a
  // zero-size box; the state change mounts it and `menuPos` — itself a dep —
  // re-runs the effect with a real `offsetWidth/offsetHeight`. Both passes
  // are layout effects, so both land before paint; the functional update
  // returns the PREVIOUS object when nothing moved, which is what lets React
  // bail out instead of looping.
  const attachMenuRef = (el: HTMLDivElement | null): void => {
    menuRef.current = el;
    if (el !== null) {
      syncTranscriptMenuPos(bodyRef.current, el, selLo, selHi, setMenuPos);
    }
  };

  return { selLo, selHi, selected, allSelectedHidden, anySelectedAnchorless, rangeEditing, selectionRangeEntry, onBodyMouseUp, attachMenuRef };
}

function useTranscriptCore(props: TranscriptPanelProps) {
  const { baseLines, liveLines, edits, onDeleteWords, width, workdir } = props;
  const { query, setQuery, editing, setEditing, selRaw, setSelRaw, rangeEditingRaw, setRangeEditing } = useTranscriptDraftState();
  const { timing, setTiming, timingPlaying, setTimingPlaying, timingLoop, setTimingLoop, timingPlayhead, setTimingPlayhead, audioState, setAudioState, audio, audioDuration, setAudioDuration, timingCanvasRef, timingAudioRef, timingDrag, setTimingDrag } = useTranscriptTimingUiState(workdir);
  const { currentIndex, setCurrentIndex, helpOpen, setHelpOpen, menuPos, setMenuPos, deleteOpen, setDeleteOpen, deleteAllOpen, setDeleteAllOpen, bodyRef, rootRef, menuRef } = useTranscriptMenuRefs();
  const { baseByAnchor, words, hiddenKeys, isHidden, panelDir } = useTranscriptWordData(baseLines, liveLines, edits);
  useTranscriptClickAway({ rootRef, selRaw, setSelRaw, setDeleteOpen, setDeleteAllOpen, rangeEditingRaw, setRangeEditing, editing, setEditing, timing, setTiming, setTimingDrag, timingPlaying, timingAudioRef, setTimingPlaying, setTimingPlayhead });
  const { q, matchList, matches, matchCursor, setMatchCursor, scrollToWord, gotoMatch } = useTranscriptSearchAndEffects(props, words, panelDir, query, currentIndex, setCurrentIndex, setAudioState, timing, bodyRef);
  const closeTiming = (): void => {
    setTiming(null);
    setTimingDrag(null);
    if (timingPlaying) {
      timingAudioRef.current?.pause();
      setTimingPlaying(false);
      setTimingPlayhead(null);
    }
  };
  const sel = selRaw !== null && selRaw.wordsLen === words.length ? selRaw : null;
  const setSel = (
    next:
      | { anchor: number; focus: number }
      | null
      | ((prev: { anchor: number; focus: number } | null) => { anchor: number; focus: number } | null),
  ): void => {
    setDeleteOpen(false);
    setDeleteAllOpen(false);
    closeTiming();
    setSelRaw((prev) => {
      const cur =
        prev !== null && prev.wordsLen === words.length
          ? { anchor: prev.anchor, focus: prev.focus }
          : null;
      const resolved = typeof next === "function" ? next(cur) : next;
      return resolved === null ? null : { ...resolved, wordsLen: words.length };
    });
  };

  const commit = (open: NonNullable<typeof editing>): void => {
    const text = open.draft.trim();
    // Empty is a cancel: a word cannot be deleted here — 1:1 is the contract.
    // The anchor needs no re-check: `openRetype` below refuses to open on a
    // word that has none, so nothing unanchorable can reach `patchCaption`
    // (which would throw in `captionKeyFor`).
    if (text) edits.patchCaption(open.srcStart, text, open.base);
    setEditing(null);
  };

  /**
   * Open the retype box — or refuse (§137). A word with no SOURCE anchor
   * cannot carry an edit, and the refusal belongs HERE rather than at the
   * commit: gating at the commit let the user type a correction, press Enter,
   * and watch the word revert with no explanation, which is precisely the
   * silent-discard experience this whole change exists to remove. `Overlay`'s
   * stage double-click already refuses to open; the two paths agree.
   *
   * `captionAnchorOf` is core's single definition of "anchorable" — the same
   * verdict `CaptionTrack` gates its `data-caption-src` on, so the transcript
   * and the stage can never disagree about which words are editable.
   */
  const openRetype = (w: (typeof words)[number]): void => {
    if (captionAnchorOf(w.word) === null) return;
    // A word covered by a LIVE range rewrite refuses the 1:1 retype too —
    // neither outcome of committing one is the edit the user meant. Equal
    // count: the retype changes the run's live text, so the range entry's
    // whole-run `was` guard stales and the ENTIRE rewrite drops. Count
    // changed: the retype keys to a minted anchor, and the edits layer runs
    // BEFORE ranges (`applyCaptionLayers`), so no word ever carries that
    // anchor when it looks — the edit never applies. The gesture for a
    // covered word is the range editor; its title says so.
    if (coveringRangeEntry(w.word) !== undefined) return;
    setEditing({ index: w.index, draft: w.live, srcStart: w.word.srcStart, base: w.base });
  };

  // The LIVE range entry COVERING a word, if any. Coverage is by interval —
  // the word's anchor ms inside the entry's `[fromMs, toMs]` — because that
  // is the one test that catches every word of a rewritten run: verbatim
  // endpoint anchors sit ON the interval's edges, and minted anchors were
  // interpolated strictly inside it by construction. One helper feeds the
  // title, the retype refusal (a covered word cannot carry a per-word edit)
  // and the Edit expansion (a covered selection re-edits the ENTRY's run).
  const coveringRangeEntry = (
    w: CaptionWord,
  ): (typeof edits.doc.captionRangeEdits)[number] | undefined => {
    const anchor = captionAnchorOf(w);
    if (anchor === null) return undefined;
    const ms = Number(anchor.slice(1));
    return edits.doc.captionRangeEdits.find((e) => {
      const lo = Number(e.fromKey.slice(1));
      const hi = Number(e.toKey.slice(1));
      return ms >= Math.min(lo, hi) && ms <= Math.max(lo, hi);
    });
  };

  const {
    selLo, selHi, selected, allSelectedHidden, anySelectedAnchorless, rangeEditing,
    selectionRangeEntry, onBodyMouseUp, attachMenuRef,
  } = deriveTranscriptSelectionState({
    sel, words, isHidden, rangeEditingRaw, baseLines, liveLines, edits, bodyRef, menuRef, setMenuPos,
    editing, timing, coveringRangeEntry, setSel, onDeleteWords,
  });
  useLayoutEffect(() => {
    syncTranscriptMenuPos(bodyRef.current, menuRef.current, selLo, selHi, setMenuPos);
  }, [selLo, selHi, width, editing, rangeEditing, timing, bodyRef, menuRef, setMenuPos]);

  // The Delete ▾ flyout never outlives the selection it was opened for — a
  // flyout that survived a selection change would offer its rows for words
  // the user is no longer looking at. The timing popover closes on the same
  // sweep and for the same reason: it is anchored to the selection, and its
  // capture describes the word that WAS selected — a selection that moved
  // (including the null a word-count change forces via the `sel` effect
  // above) must drop it rather than let Apply nudge the previous word.


  // Belt-and-braces behind the word click handlers' explicit close (the
  // `rangeEditing.selLo/selHi` comment above): if the selection moved by ANY
  // path while the editor is open, the capture no longer describes what is
  // on screen — drop it rather than let Apply rewrite the previous run.


  // "Apply to all (n)" candidates, recomputed while the popover is open so
  // the count tracks the doc (an occurrence just rewritten by another entry
  // stops being offered). The search itself is pure — transcriptSelection.ts
  // owns the window sweep and its exclusion rules.
  const occurrences = useMemo(
    () =>
      rangeEditing !== null && selLo !== null && selHi !== null
        ? findOccurrences(words, selLo, selHi, coveringRangeEntry)
        : [],
    // coveringRangeEntry is remade per render; its only input that matters
    // here is the doc's range entries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeEditing, selLo, selHi, words, edits.doc.captionRangeEdits],
  );

  // The Delete ▾ flyout's "Delete all" section — computed while the flyout is
  // open, the `occurrences` memo's rule. The same `findOccurrences` sweep
  // feeds the same "every other place" semantics as Apply to all; the
  // planner (deleteWords.ts) owns every target guard, so the flyout only
  // renders what is on the table. `others` is the sweep's count — the
  // flyout's "(n)" and the one number a collapsed run cannot shrink the way
  // `plan.windows` can. Null hides the whole section.
  const deleteAll = useMemo(() => {
    if (!deleteOpen || selLo === null || selHi === null) return null;
    if (selected.length === 0 || anySelectedAnchorless) return null;
    const found = findOccurrences(words, selLo, selHi, coveringRangeEntry);
    if (found.length === 0) return null;
    const plan = deleteWordsAllPlanFor(
      // The selection entry, exactly as `requestDelete` builds it.
      selected.map((w) => ({ word: w.word, live: w.live, synthetic: w.synthetic })),
      selLo > 0 ? words[selLo - 1]!.end : null,
      found.map((o) => ({
        // The flat window, not `Occurrence.was`: each word needs its own LIVE
        // text (the hide guard `applyCaptionWordHides` compares) and its own
        // stamps (the cut window), and the occurrence's `was` is the BASE
        // join.
        words: words
          .slice(o.fromIndex, o.toIndex + 1)
          .map((w) => ({ word: w.word, live: w.live, synthetic: w.synthetic })),
        prevEnd: o.fromIndex > 0 ? words[o.fromIndex - 1]!.end : null,
      })),
      edits.doc,
    );
    return plan === null ? null : { plan, others: found.length };
    // coveringRangeEntry is remade per render; its only input that matters
    // here is the doc's range entries. `edits.doc` also carries the hides and
    // cuts the planner reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteOpen, selLo, selHi, words, selected, anySelectedAnchorless, edits.doc]);

  return {
    query,
    setQuery,
    editing,
    setEditing,
    selRaw,
    setSelRaw,
    rangeEditingRaw,
    setRangeEditing,
    timing,
    setTiming,
    timingPlaying,
    setTimingPlaying,
    timingLoop,
    setTimingLoop,
    timingPlayhead,
    setTimingPlayhead,
    audioState,
    setAudioState,
    audio,
    audioDuration,
    setAudioDuration,
    timingCanvasRef,
    timingAudioRef,
    timingDrag,
    setTimingDrag,
    currentIndex,
    setCurrentIndex,
    helpOpen,
    setHelpOpen,
    menuPos,
    setMenuPos,
    deleteOpen,
    setDeleteOpen,
    deleteAllOpen,
    setDeleteAllOpen,
    bodyRef,
    rootRef,
    menuRef,
    baseByAnchor,
    words,
    closeTiming,
    sel,
    setSel,
    hiddenKeys,
    isHidden,
    panelDir,
    q,
    matchList,
    matches,
    matchCursor,
    setMatchCursor,
    scrollToWord,
    gotoMatch,
    commit,
    openRetype,
    coveringRangeEntry,
    selLo,
    selHi,
    rangeEditing,
    selected,
    allSelectedHidden,
    anySelectedAnchorless,
    selectionRangeEntry,
    onBodyMouseUp,
    attachMenuRef,
    occurrences,
    deleteAll,
  };
}

type TranscriptCore = ReturnType<typeof useTranscriptCore>;

function createTranscriptEditActions(props: TranscriptPanelProps, core: TranscriptCore) {
  const { liveLines, edits, onDeleteWords } = props;
  const { editing, setRangeEditing, timing, words, sel, setSel, isHidden, commit, openRetype, selLo, selHi, rangeEditing, selected, anySelectedAnchorless, selectionRangeEntry, occurrences, deleteAll } = core;
  const requestDelete = (preferred?: DeleteWordsTarget): void => {
    // The §137 refusal stays at the gesture, unchanged from the old direct
    // hide: a selection with an anchorless word is refused whole (disabled
    // with a reason below), never a delete that silently skips part of it.
    if (selected.length === 0 || anySelectedAnchorless) return;
    const plan = deleteWordsPlanFor(
      // `synthetic` rides along so the plan can withhold the video cut: a
      // minted word's stamps are interpolations, not measured ASR boundaries
      // (`deleteWordsPlanFor` has the full why).
      selected.map((w) => ({ word: w.word, live: w.live, synthetic: w.synthetic })),
      // The flat word BEFORE the selection — its output end is the near cut
      // edge `deleteWordsPlanFor` clamps to; null when the selection starts
      // the transcript.
      selLo !== null && selLo > 0 ? words[selLo - 1]!.end : null,
      edits.doc,
      // The flyout's "Delete + video…" names its target so the modal opens on
      // it; the keyboard path passes none and keeps the safe default.
      preferred,
    );
    // null = nothing left to offer — no empty dialog (`deletePlanFor`).
    if (plan === null) return;
    onDeleteWords(plan);
    // Cleared at the gesture, like the direct hide before it, not on the
    // modal's confirm: the plan already captures everything the confirm
    // needs, and a selection left live under the modal is the same
    // positional-staleness liability the `sel` comment documents — a
    // completed render swapping `liveLines` would clear it mid-dialog
    // anyway. A cancelled modal costs a re-select, which is cheap.
    setSel(null);
  };

  /**
   * Open the free-text range editor — for ANY selection size. A single word
   * opens it too, because splitting a whisper-merged word ("ہوں۔اس") needs a
   * count-changing edit the 1:1 retype box refuses by contract; a one-token
   * commit on one word still routes back to `patchCaption` (`commitRange`),
   * so the stricter path survives untouched. The §137 refusal stays at the
   * gesture, like `openRetype`/`requestDelete`: an anchorless selection is
   * refused whole via the disabled button.
   * Re-editing a REWRITTEN run goes through the covering entry's own pair —
   * see the expansion below for why a partial overlap can never be re-keyed.
   */
  const openRangeEdit = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    // A selection touching an ALREADY-REWRITTEN run expands to that entry's
    // WHOLE run and re-edits it under the entry's OWN pair. Re-keying a
    // partial overlap cannot work: minted anchors exist only while their
    // entry does — the reducer's overlap scrub would delete the old entry in
    // the same commit that stores the new one, the minted words (which only
    // `applyCaptionRangeEdits` of that entry ever produces) then never
    // appear again, and the new entry's endpoints resolve `found: null`
    // forever — BOTH rewrites lost. Committing the entry's own pair instead
    // hits the reducer's equal-pair path: the overlap filter REPLACES the
    // entry and `captionRangeEditWas` inherits the original base `was`. The
    // reducer's overlap scrub stays as a backstop for hand-edited docs.
    const covering = selectionRangeEntry;
    if (covering !== undefined) {
      const lo = Math.min(Number(covering.fromKey.slice(1)), Number(covering.toKey.slice(1)));
      const hi = Math.max(Number(covering.fromKey.slice(1)), Number(covering.toKey.slice(1)));
      const run = words.filter((w) => {
        const anchor = captionAnchorOf(w.word);
        if (anchor === null) return false;
        const ms = Number(anchor.slice(1));
        return ms >= lo && ms <= hi;
      });
      // The entry addresses nothing on screen (its apply already reported a
      // drop) — nothing honest to prefill, so refuse the gesture.
      if (run.length === 0) return;
      setSel({ anchor: run[0]!.index, focus: run[run.length - 1]!.index });
      setRangeEditing({
        draft: run
          .map((w) => w.live)
          .join(" ")
          .normalize("NFC"),
        // The ENTRY's own endpoints, not the run words' srcStarts — the pair
        // is the entry's identity, and its endpoint anchors are re-minted
        // verbatim on every apply, so `w<ms>` inverts to the exact srcStart
        // `captionKeyFor` will re-derive.
        fromSrcStart: Number(covering.fromKey.slice(1)) / 1000,
        toSrcStart: Number(covering.toKey.slice(1)) / 1000,
        // Best-effort base join (minted words have no base text to name and
        // fall back to live) — the reducer's `captionRangeEditWas` inherits
        // the entry's stored base `was` for this same pair anyway, so this
        // value only matters if the entry vanished mid-gesture.
        was: run
          .map((w) => w.base)
          .join(" ")
          .normalize("NFC"),
        // Unused on this branch (`covered` always routes to the range layer,
        // which normalizes both sides) — carried so the capture has one
        // shape and the one-token route can never read an undefined field.
        rawWas: run.map((w) => w.base).join(" "),
        covered: true,
        // The EXPANDED selection just set above — the staleness sweep
        // compares against what the next render derives from it.
        selLo: run[0]!.index,
        selHi: run[run.length - 1]!.index,
      });
      return;
    }
    // NFC before storing: the same composed/decomposed trap the search box
    // normalizes for — the guard is a byte comparison on the other side.
    // A SINGLE word opens this editor too (field case 2026-08-18): whisper
    // merges a terminal `۔` and the next token into one word ("ہوں۔اس"), and
    // splitting it IS a one-word range edit (1 → N tokens; the core's
    // single-word run, `fromKey === toKey`). A one-token draft commits as a
    // plain 1:1 retype instead — see `commitRange`.
    setRangeEditing({
      draft: selected
        .map((w) => w.live)
        .join(" ")
        .normalize("NFC"),
      fromSrcStart: selected[0]!.word.srcStart,
      toSrcStart: selected[selected.length - 1]!.word.srcStart,
      // The BASE texts, never the live join: the commit scrubs every
      // per-word retype inside the interval, so the run the apply-time
      // whole-run guard reads is the base run — a live `was` carrying a
      // retype would drop the rewrite permanently (the `captionEditWas`
      // base-truth rule, run-wide; the action docstring is the contract).
      was: selected
        .map((w) => w.base)
        .join(" ")
        .normalize("NFC"),
      // The RAW base run for the one-token route — the per-word layer
      // compares bytes (see `rawWas`).
      rawWas: selected.map((w) => w.base).join(" "),
      covered: false,
      selLo: selLo!,
      selHi: selHi!,
    });
  };

  const commitRange = (open: NonNullable<typeof rangeEditing>): void => {
    const text = open.draft.trim();
    // Empty is a cancel — deleting the run is the Delete… gesture, with its
    // own confirm; the reducer refuses an empty text anyway.
    if (text) {
      const tokens = text.split(/\s+/).filter(Boolean);
      if (!open.covered && open.fromSrcStart === open.toSrcStart && tokens.length === 1) {
        // One uncovered word rewritten to one token is a plain 1:1 retype —
        // routing it to `patchCaption` keeps the stricter contract (and its
        // clear-on-retype-back rule) instead of minting a degenerate range
        // entry for what never stopped being a retype. The RAW base text
        // goes with it: the per-word layer's guard is a byte comparison
        // (`rawWas`), unlike the range layer's normalized one.
        edits.patchCaption(open.fromSrcStart, text, open.rawWas);
      } else {
        edits.patchCaptionRange(open.fromSrcStart, open.toSrcStart, text, open.was);
      }
      setSel(null);
    }
    setRangeEditing(null);
  };

  /**
   * "Apply to all (n)": the selection's own rewrite PLUS every found
   * occurrence, through ONE bulk action — one gesture, one undo step (the
   * reducer's `patchCaptionStyleAll` rule). Routing mirrors `commitRange`:
   * an uncovered single word rewritten to a single token is a 1:1 retype
   * everywhere (the per-word occurrences are single words by construction),
   * anything else is a range entry per occurrence. The selection's entry
   * leads with its own captured base `was`; each occurrence carries its own.
   */
  const commitRangeAll = (open: NonNullable<typeof rangeEditing>): void => {
    const text = open.draft.trim();
    // Empty is a cancel, same as commitRange.
    if (text) {
      const tokens = text.split(/\s+/).filter(Boolean);
      if (!open.covered && open.fromSrcStart === open.toSrcStart && tokens.length === 1) {
        edits.patchCaptionAllOccurrences(
          [
            // RAW base texts on this route, the `commitRange` rule: every
            // one of these becomes a per-word entry whose guard compares
            // bytes against the caption word (`rawWas`).
            { srcStart: open.fromSrcStart, was: open.rawWas },
            ...occurrences.map((o) => ({ srcStart: o.fromSrcStart, was: o.rawWas })),
          ],
          text,
        );
      } else {
        edits.patchCaptionRangeAllOccurrences(
          [
            { fromSrcStart: open.fromSrcStart, toSrcStart: open.toSrcStart, was: open.was },
            ...occurrences,
          ],
          text,
        );
      }
      setSel(null);
    }
    setRangeEditing(null);
  };

  /** Direct caption-only delete from the menu — the same payload the delete
   * modal's caption arm applies (`hideCaptionWords`, LIVE text as `was`:
   * hides apply after retypes), without the modal, because the menu names
   * the caption-only scope right on the item. Anchorable non-hidden words
   * only: the anchorless refusal already disabled the item (§137), and
   * re-hiding a hidden word would be a no-op the reducer guards anyway. */
  const hideSelection = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    edits.hideCaptionWords(
      selected.filter((w) => !isHidden(w)).map((w) => ({ srcStart: w.word.srcStart, was: w.live })),
    );
    setSel(null);
  };

  /** "Delete all captions" — the flyout's direct arm for every occurrence
   * (selection + the sweep's runs). `plan.words` already carries each word's
   * own live text and skips the anchorless (the sweep's exclusion rules), so
   * this is the `hideSelection` payload, just wider. ONE `hideCaptionWords`
   * dispatch, so the whole gesture is one undo step. */
  const hideAllOccurrences = (): void => {
    if (deleteAll === null) return;
    edits.hideCaptionWords(deleteAll.plan.words);
    setSel(null);
  };

  const restoreSelection = (): void => {
    if (selected.length === 0) return;
    edits.restoreCaptionWords(
      // Only hidden words carry a key to delete; a hidden word's anchor is
      // by construction finite (it is a Set member), so this cannot throw.
      selected.filter(isHidden).map((w) => w.word.srcStart),
    );
    setSel(null);
  };

  /** Each RENDERED line's index in the timed (post-hide) track — the one
   * translation every timing surface goes through (`postHideLineIndices`). */
  return {
    requestDelete,
    openRangeEdit,
    commitRange,
    commitRangeAll,
    hideSelection,
    hideAllOccurrences,
    restoreSelection,
  };
}

type TranscriptEditActions = ReturnType<typeof createTranscriptEditActions>;

function useTranscriptTimingEffects(args: {
  timingCanvasRef: TranscriptCore["timingCanvasRef"];
  timing: TranscriptCore["timing"];
  timingWin: { start: number; end: number } | null;
  timingCaptions: ReadonlyArray<{ key: string }> | null;
  effectiveWindows: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>;
  overlappingKeys: ReadonlySet<string>;
  audio: { channel: Float32Array; sampleRate: number } | null;
  timingDrag: TranscriptCore["timingDrag"];
  setTiming: TranscriptCore["setTiming"];
  setTimingDrag: TranscriptCore["setTimingDrag"];
  timingToX: (srcSec: number) => number;
}) {
  const { timingCanvasRef, timing, timingWin, timingCaptions, effectiveWindows, overlappingKeys, audio, timingDrag, setTiming, setTimingDrag, timingToX } = args;
  useEffect(() => {
    drawTimingCanvas(
      timingCanvasRef.current,
      timing,
      timingWin,
      timingCaptions,
      effectiveWindows,
      overlappingKeys,
      audio,
    );
  }, [timingCanvasRef, timing, timingWin, timingCaptions, effectiveWindows, overlappingKeys, audio]);

  /** px → seconds for the drag: the canvas bitmap IS its CSS size
   * (TIMING_CANVAS_W), so no rect measure — jsdom-testable for free. */
  const timingSecPerPx =
    timingWin === null ? 0 : (timingWin.end - timingWin.start) / TIMING_CANVAS_W;

  /** The handles' x positions over the canvas, same mapping as the draw. */
  const timingHandleX =
    timing === null || timingWin === null
      ? null
      : { lead: timingToX(timing.newSpan.start), tail: timingToX(timing.newSpan.end) };

  const onTimingHandleDown =
    (edge: "lead" | "tail" | "band") =>
    (e: React.PointerEvent<HTMLElement>): void => {
      if (timing === null) return;
      // Suppress the text selection a drag over the widget would otherwise
      // start (and, with it, the body's own drag-select mapping above).
      e.preventDefault();
      // No `setPointerCapture` (2026-08-18 round 5): capture was the ONLY
      // thing routing moves back to a 10px element the pointer leaves within
      // the first few px of any real drag — and it was try/caught, so every
      // failure (jsdom, a synthetic event with no pointerId, a browser that
      // refuses) silently produced a drag that received neither the moves nor
      // the UP. The window listeners below need no routing to begin with.
      setTimingDrag({ edge, startX: e.clientX, span: timing.newSpan });
    };

  /**
   * The live handle drag lives on WINDOW, not on the handle (the Timeline /
   * Overlay drag idiom, and the fix for "left the mouse button and it was
   * still dragging"): a pointer that leaves the 12px strip — which every
   * real drag does immediately — kept firing at the window while the element
   * heard nothing, so the release was missed and the next move re-entered the
   * drag. EVERY terminator ends it: pointerup, pointercancel (a touch turned
   * into a scroll, a palm rejection) and the window losing focus (an OS drag
   * away, a cmd-tab — no pointerup is ever delivered for those).
   *
   * Keyed on `timingDrag` AND `timing`, so the move closure below always
   * reads the current capture: the alternative is a ref the effect never
   * refreshes, which is the class of bug this whole rewrite is about.
   */
  useEffect(() => {
    if (timingDrag === null || timing === null || timingWin === null) return;
    const onMove = (e: PointerEvent): void => {
      // Clamped into the AUDIBLE window, which is the only bound left: a
      // caption may be placed anywhere the user can hear (`timingAudioWindow`)
      // and nowhere they cannot, and neighbours are tinted rather than
      // enforced (`captionLineWindows`).
      setTiming((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              newSpan: dragCaptionSpan({
                edge: timingDrag.edge,
                span: timingDrag.span,
                dSec: (e.clientX - timingDrag.startX) * timingSecPerPx,
                lo: timingWin.start,
                hi: timingWin.end,
              }),
            },
      );
    };
    const onEnd = (): void => setTimingDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
    };
  }, [timingDrag, timing, timingWin, timingSecPerPx, setTiming, setTimingDrag]);

  // EVERY close path drops a live drag — Apply, Cancel, Escape, the
  // selection-change sweep and the word-click handler all just
  // `closeTiming()`, so the clear lives here rather than at each of them
  // (the playback stop below is the same shape, for the same reason). This
  // is what the old ref could not have: a drag that outlived its widget made
  // the next BARE HOVER over a reopened handle jump by the stale startX.
  // Unmount needs nothing — the effect above removes its window listeners.


  /**
   * Play the selection — the widget's OWN audio element over the source file,
   * not the main player (2026-08-26). The whole point of the tool is to hear
   * the words the caption should sit on, and the player speaks OUTPUT time
   * over a video that may not even contain them any more; `/media/audio.wav`
   * is the whole recording, in the same source seconds everything else here
   * uses. That also deletes the four coupling blocks this used to need (a
   * seek+play, a frameupdate watcher to stop at the far edge, a mirror of the
   * player's own pause events, and a close-path pause) — an element that
   * plays a range is one `currentTime` write and one `timeupdate` test.
   */
  return { timingSecPerPx, timingHandleX, onTimingHandleDown };
}

function useTranscriptTiming(props: TranscriptPanelProps, core: TranscriptCore) {
  const { liveLines, timingLines, edits, workdir } = props;
  const { timing, setTiming, timingPlaying, setTimingPlaying, timingLoop, setTimingPlayhead, setAudioState, audio, audioDuration, timingCanvasRef, timingAudioRef, timingDrag, setTimingDrag, words, closeTiming, openRetype, rangeEditing, selected, anySelectedAnchorless } = core;
  const timedLineIndex = useMemo(
    () => postHideLineIndices(liveLines, timingLines),
    [liveLines, timingLines],
  );

  /** A RENDERED line's caption KEY — its post-hide line's first word's source
   * anchor, which is what every per-line caption record is keyed by. The one
   * translation each timing surface goes through (`postHideLineIndices`), so
   * the marker, the tint and the widget agree with the doc even when a hide
   * re-keyed the caption. */
  const lineKeyOf = (lineIndex: number): string | null => {
    const timed = timedLineIndex[lineIndex] ?? null;
    if (timed === null) return null;
    return captionAnchorOf(timingLines[timed]?.words[0]);
  };

  /**
   * What a CAPTION's stored timing record says, as the title suffix the words
   * of that caption carry — `undefined` when it carries none, which is also
   * the dotted-marker gate.
   *
   * A WINDOW WINS OVER A NUDGE when a line carries both, because that is the
   * order the render resolves them in (`applyCaptionLayers`: windows run last
   * and state an absolute answer). Saying "nudged by 120ms" over a caption
   * whose window has since been placed would describe a record that no longer
   * decides anything.
   */
  const timingMarkOfLine = (lineIndex: number): string | undefined => {
    const key = lineKeyOf(lineIndex);
    if (key === null) return undefined;
    const win = edits.doc.captionLineWindows[key];
    if (win !== undefined) {
      return `caption placed at ${win.srcStart.toFixed(2)}s–${win.srcEnd.toFixed(2)}s of the source (use Timing to change)`;
    }
    const nudge = edits.doc.captionLineTiming[key];
    return nudge === undefined
      ? undefined
      : // ms readout, the doc's own unit rounded for humans — `in` is the
        // caption's opening seam, `out` its closing one.
        `caption timing adjusted (${Math.round(nudge.lead * 1000)}ms in / ${Math.round(nudge.tail * 1000)}ms out, use Timing to change)`;
  };

  /** How many CAPTIONS the current selection covers — the gesture snaps to
   * whole lines, so the toolbar has to say so before the widget opens. */
  const selectedCaptionCount =
    selected.length === 0
      ? 0
      : selected[selected.length - 1]!.lineIndex - selected[0]!.lineIndex + 1;

  /**
   * Open the timing widget over the selected words' CAPTIONS. The §137
   * refusal stays at the gesture like every sibling
   * (`openRetype`/`openRangeEdit`): the button is disabled for anchorless
   * words, and the per-line guard below backstops it. The capture is the
   * `rangeEditing` idiom — the whole track frozen at the open, the drag target
   * resumed from the doc's existing windows so a second visit continues where
   * Apply left off.
   */
  const openTiming = (): void => {
    if (selected.length === 0 || anySelectedAnchorless) return;
    // SNAP TO CAPTIONS: a window places a LINE, so the word selection is
    // widened to the lines its words sit in. The selection is a contiguous
    // flat-index range, so its lines are a contiguous line range.
    //
    // The track is the POST-HIDE one — the lines core will actually place
    // (`postHideLineIndices`) — so the selection's RENDERED line indices are
    // translated into it. A caption the hide layer removed entirely maps to
    // null and the gesture is REFUSED, the §137 posture every sibling takes:
    // there is no line left to place, and an Apply keyed to a word core never
    // sees is the silent no-op this translation exists to remove.
    const track = timingLines;
    const from = timedLineIndex[selected[0]!.lineIndex] ?? null;
    const to = timedLineIndex[selected[selected.length - 1]!.lineIndex] ?? null;
    if (from === null || to === null) return;
    const lines: TimingLine[] = [];
    for (let i = from; i <= to; i++) {
      const line = timingLineAt(track, i);
      // A line whose FIRST word carries no source anchor cannot be keyed at
      // all, and the §137 refusal belongs at the gesture rather than at a
      // silently-skipped Apply. The button's own `anySelectedAnchorless` only
      // sees the SELECTED words; snapping to captions can pull in a
      // line-leading word the selection never touched.
      if (line === null) return;
      lines.push(line);
    }
    const first = lines[0]!;
    const last = lines[lines.length - 1]!;
    // The DERIVED span in SOURCE seconds — the words' own extent, which is
    // exactly what the waveform underneath is showing.
    const span = { start: first.srcStart, end: last.srcEnd };
    if (audio === null) {
      const targetWorkdir = workdir;
      void loadSourceAudio(targetWorkdir).then((a) => {
        if (a !== null) {
          setAudioState((prev) => ({
            workdir: targetWorkdir,
            audio: a,
            duration:
              a.sampleRate > 0
                ? a.channel.length / a.sampleRate
                : prev.workdir === targetWorkdir
                  ? prev.duration
                  : 0,
          }));
        }
      });
    }
    setTiming({
      track,
      from,
      to,
      span,
      // Seeded from the OUTER lines' stored windows: the interior entries are
      // `captionWindowEntries`' own output for this same span, so replaying
      // the outer two reproduces them (a fixpoint) — reopening resumes the
      // group exactly where Apply left it. Clamped into the audible window so
      // a hand-edited doc can never open the widget on a span its own drag
      // could not reach.
      newSpan: ((): { start: number; end: number } => {
        const win = timingAudioWindow(span, audioDuration);
        const stored = edits.doc.captionLineWindows;
        return clampCaptionSpan(
          {
            start: stored[first.key]?.srcStart ?? span.start,
            end: stored[last.key]?.srcEnd ?? span.end,
          },
          win.start,
          win.end,
        );
      })(),
    });
  };

  /** The open widget's captions, derived from the CAPTURE so a completed
   * render cannot move them mid-drag. No neighbours: an absolute window shares
   * no seam with anything (`captionLineWindows`), so the group is the whole
   * subject of the gesture. */
  const timingCaptions = useMemo(() => {
    if (timing === null) return null;
    const lines: TimingLine[] = [];
    for (let i = timing.from; i <= timing.to; i++) {
      const line = timingLineAt(timing.track, i);
      // Unreachable — `openTiming` refuses an unanchorable group — but this
      // memo must not hand the entry builder a hole.
      if (line === null) return null;
      lines.push(line);
    }
    return lines;
  }, [timing]);

  /**
   * The entries this drag implies — derived ONCE and reused by the strip, the
   * readout, the overlap tint and Apply (`captionWindowEntries`' contract), so
   * the widget can never draw a placement the doc would not store.
   */
  const windowEntries = useMemo(() => {
    if (timing === null || timingCaptions === null) return null;
    return captionWindowEntries({
      lines: timingCaptions,
      span: timing.span,
      newSpan: timing.newSpan,
    });
  }, [timing, timingCaptions]);

  /**
   * Every caption line's EFFECTIVE source window: what the open drag proposes,
   * else what the doc stores, else the line's own derived extent. The one
   * table the strip's context ticks and the overlap tint both read — two
   * derivations is how the strip and the words would disagree about which
   * captions are in conflict.
   */
  const effectiveWindows = useMemo(() => {
    const proposed = new Map<string, { srcStart: number; srcEnd: number }>();
    for (const e of windowEntries ?? []) {
      // `captionKeyFor` is safe on these — every `srcStart` came through a
      // `captionAnchorOf` that already vouched for it (`timingLineAt`). A null
      // window is the DELETE, i.e. back on the derived extent, which the
      // fallback below already supplies.
      if (e.window !== null) proposed.set(captionKeyFor(e.srcStart), e.window);
    }
    const rows: Array<{ key: string; srcStart: number; srcEnd: number }> = [];
    for (let i = 0; i < timingLines.length; i++) {
      const line = timingLineAt(timingLines, i);
      if (line === null) continue;
      const win = proposed.get(line.key) ?? edits.doc.captionLineWindows[line.key];
      rows.push({
        key: line.key,
        srcStart: win?.srcStart ?? line.srcStart,
        srcEnd: win?.srcEnd ?? line.srcEnd,
      });
    }
    return rows;
  }, [timingLines, edits.doc.captionLineWindows, windowEntries]);

  /** The captions sharing a moment with another one — amber in the strip AND
   * on their transcript words (`overlappingCaptionWindows`: reported, never
   * resolved; the neighbour is the user's to move). */
  const overlappingKeys = useMemo(
    () => overlappingCaptionWindows(effectiveWindows),
    [effectiveWindows],
  );

  /** How many captions the OPEN widget is placing — the readout's count and
   * every one of its titles' singular/plural, from the capture rather than
   * from the live selection (which a render could change under it). */
  const timedCaptionCount = timing === null ? 0 : timing.to - timing.from + 1;

  /** The audible stretch: the selection's source span ±10s, clamped into the
   * recording (`timingAudioWindow`). Taken from the CAPTURED span, never from
   * the live drag target, so the window does not creep away under a pan. */
  const timingWin = useMemo(
    () => (timing === null ? null : timingAudioWindow(timing.span, audioDuration)),
    [timing, audioDuration],
  );

  // A decoded waveform belongs to the project it was fetched under: a switch
  // (R17 §83, in-page) drops it, or the next widget would draw project A's
  // audio under project B's captions. The module cache is keyed the same way
  // (`loadSourceAudio`); this is the panel's own copy of it.


  // Kick the audio decode the first time the widget opens — not at mount,
  // because most sessions never open it and the decode holds the whole
  // channel in memory. The `<audio>` element streams the same file with Range
  // requests (edit.ts's `/media/` handler) and needs no decode at all; this is
  // for the PICTURE.


  /**
   * SOURCE seconds → x over the strip, the ONE mapping the draw, the handles,
   * the playhead and (inverted) the drag all use. No output-time conversion
   * anywhere in it: the waveform and the record speak the same clock now, so
   * the old strip's drift past a cut inside the window cannot happen.
   */
  const timingToX = (srcSec: number): number =>
    timingWin === null
      ? 0
      : ((srcSec - timingWin.start) / (timingWin.end - timingWin.start)) * TIMING_CANVAS_W;

  // Redraw the strip whenever the drag, the window or the decode changes. The
  // PLAYHEAD is deliberately not drawn here — it moves several times a second
  // and lives in its own absolutely-positioned element, so following it costs
  // no waveform redraw.
  const { timingSecPerPx, timingHandleX, onTimingHandleDown } = useTranscriptTimingEffects({
    timingCanvasRef, timing, timingWin, timingCaptions, effectiveWindows, overlappingKeys, audio,
    timingDrag, setTiming, setTimingDrag, timingToX,
  });
  const toggleTimingPlay = (): void => {
    const el = timingAudioRef.current;
    if (el === null || timing === null) return;
    if (timingPlaying) {
      el.pause();
      setTimingPlaying(false);
      setTimingPlayhead(null);
      return;
    }
    el.currentTime = timing.newSpan.start;
    // `play()` is a promise in browsers and can reject (an autoplay policy, a
    // 404 on the media) — and is a bare stub under jsdom, which implements no
    // playback at all. Neither may throw into a click handler with no error
    // boundary above it (`loadSourceAudio`'s posture: the audio is a help, not
    // a dependency).
    try {
      const started = el.play?.();
      if (started && typeof started.catch === "function") started.catch(() => {});
    } catch {
      /* nothing plays; the strip and the drag still work */
    }
    setTimingPlaying(true);
    setTimingPlayhead(timing.newSpan.start);
  };

  /**
   * The far edge, tested on the element's own clock: `timeupdate` fires a few
   * times a second, so the stop lands within a frame or two of the selection's
   * end — which is what the old frameupdate watcher did against the player,
   * minus the clock conversion. LOOP re-seeks instead of stopping, the "does
   * this land on the right words?" gesture.
   */
  const onTimingTimeUpdate = (): void => {
    const el = timingAudioRef.current;
    if (el === null || timing === null || !timingPlaying) return;
    if (el.currentTime < timing.newSpan.end) {
      setTimingPlayhead(el.currentTime);
      return;
    }
    if (timingLoop) {
      el.currentTime = timing.newSpan.start;
      setTimingPlayhead(timing.newSpan.start);
      return;
    }
    el.pause();
    setTimingPlaying(false);
    setTimingPlayhead(null);
  };

  // EVERY close path stops playback — Apply, Cancel, Escape and the
  // selection-change sweep all just `closeTiming()`, so the stop lives here
  // rather than being repeated at each of them. The element is left mounted
  // (it is cheap and streams on demand), so this is a pause, not an unmount.


  const applyWindows = (entries: NonNullable<typeof windowEntries>): void => {
    // The SAME entries the strip drew with (`windowEntries` feeds both), so
    // nothing can be persisted that the user was not shown. ONE bulk action,
    // however many captions: a placement is one gesture and must be one undo
    // step. A line back on its derived position comes through as `null` — the
    // reducer's DELETE, which is how a group dragged back to base clears
    // itself.
    edits.patchCaptionLineWindows(entries);
    // Close the widget but KEEP the selection — unlike the rewrite/delete
    // gestures, timing is often iterated on, and re-selecting the same words
    // to try again would be pure friction.
    closeTiming();
  };

  return {
    timedLineIndex,
    lineKeyOf,
    timingMarkOfLine,
    selectedCaptionCount,
    openTiming,
    timingCaptions,
    windowEntries,
    effectiveWindows,
    overlappingKeys,
    timedCaptionCount,
    timingWin,
    timingToX,
    timingSecPerPx,
    timingHandleX,
    onTimingHandleDown,
    toggleTimingPlay,
    onTimingTimeUpdate,
    applyWindows,
  };
}

type TranscriptTiming = ReturnType<typeof useTranscriptTiming>;

const TranscriptHeader: React.FC<{
  props: TranscriptPanelProps;
  core: TranscriptCore;
}> = ({ props, core }) => {
  const {
  baseLines,
  liveLines,
  timingLines,
  fps,
  playerRef,
  edits,
  onDeleteWords,
  width,
  workdir,
  toPlayerSec = IDENTITY_SEC,
  fromPlayerSec = IDENTITY_SEC,
  } = props;
  const {
    query,
    setQuery,
    helpOpen,
    setHelpOpen,
    matches,
    matchList,
    matchCursor,
    gotoMatch,
    words,
    isHidden,
    panelDir,
  } = core;
  return (
      <div style={header}>
        <span style={title}>Transcript</span>
        {/* ONE hint line (2026-08-18): the old four-line scope paragraph is
            behind the `?` toggle now — the pane's height belongs to words,
            and the selection gestures announce themselves via the floating
            menu below. */}
        <div style={hintRow}>
          <span style={scopeNote}>
            Click to jump · double-click to retype · drag to select
          </span>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button
              data-testid="transcript-download"
              style={helpToggle}
              onClick={() => downloadTextFile("transcript.txt", transcriptText(liveLines))}
              title="Download the transcript as a .txt file"
              aria-label="Download transcript as text"
            >
              ⤓
            </button>
            <button
              data-testid="transcript-help-toggle"
              style={helpToggle}
              onClick={() => setHelpOpen((v) => !v)}
              title="What each gesture does"
              aria-label="Transcript help"
              aria-expanded={helpOpen}
            >
              ?
            </button>
          </div>
        </div>
        {helpOpen ? (
          <div data-testid="transcript-help" style={scopeNote}>
            Drag across words (or shift-click) to mark a run. Its toolbar
            offers Edit (rewrite freely; word count may change, captions
            only; works on a single word too, the way to split a merged one),
            Timing (whole captions: drag the waveform handles to move when
            they come in and go out, or drag between them to shift them all,
            taking the time from the captions either side), and Delete
            from the captions only (restorable: the word stays here and in
            the audio) or from the video too, on the next Render. Double-click
            retype stays 1:1 with word count and timing fixed so scene anchors
            and the caption highlight keep working.
          </div>
        ) : null}
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            aria-label="Find a word in transcript"
            data-testid="transcript-search"
            style={{ ...search, flex: 1 }}
            placeholder="Find a word…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter walks the hits, ⇧Enter walks them backwards — the
              // universal finder contract.
              if (e.key === "Enter") {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                gotoMatch(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <button
            data-testid="transcript-prev"
            style={chevron}
            onClick={() => gotoMatch(-1)}
            disabled={matchList.length === 0}
            title="Previous match (⇧Enter)"
            aria-label="Previous match"
          >
            ‹
          </button>
          <button
            data-testid="transcript-next"
            style={chevron}
            onClick={() => gotoMatch(1)}
            disabled={matchList.length === 0}
            title="Next match (Enter)"
            aria-label="Next match"
          >
            ›
          </button>
        </div>
        {matches ? (
          <div data-testid="transcript-match-count" style={{ fontSize: 11, color: "#9A9AA3" }}>
            {matchList.length === 0
              ? "0 matches"
              : `${matchCursor + 1}/${matchList.length} match${matchList.length === 1 ? "" : "es"}`}
          </div>
        ) : null}
      </div>
  );
};

function wordBaseTitle(
  w: { live: string; base: string; synthetic: boolean },
  hidden: boolean,
  rangeEntry: { was: string } | undefined,
): string {
  if (hidden) return "hidden from captions (select and Restore)";
  if (rangeEntry !== undefined) {
    return `part of a rewritten range (was “${rangeEntry.was}”), select it and use Edit`;
  }
  if (w.synthetic) return `rewritten (was “${w.base}”), select and Edit to change`;
  if (w.live !== w.base) return `edited (was “${w.base}”), double-click to retype`;
  return "click to jump · double-click to retype";
}

function wordStateStyle(args: {
  edited: boolean;
  hidden: boolean;
  timed: boolean;
  overlapping: boolean;
  isCurrent: boolean;
  isSelected: boolean;
  isMatch: boolean;
  isCurrentMatch: boolean;
}): React.CSSProperties {
  const layers: Array<[boolean, React.CSSProperties]> = [
    [args.timed, timedWordStyle],
    [args.hidden, hiddenStyle],
    [args.edited, editedStyle],
    [args.overlapping, overlappingWordStyle],
    [args.isCurrent, currentStyle],
    [args.isSelected, selectedStyle],
    [args.isMatch, matchStyle],
    [args.isCurrentMatch, currentMatchStyle],
  ];
  const out: React.CSSProperties = { ...word };
  for (const [on, style] of layers) {
    if (on) Object.assign(out, style);
  }
  return out;
}

function computeWordPresentation(args: {
  w: { live: string; base: string; synthetic: boolean };
  hidden: boolean;
  rangeEntry: { was: string } | undefined;
  timedEntry: string | undefined;
  overlapping: boolean;
  isCurrent: boolean;
  isSelected: boolean;
  isMatch: boolean;
  isCurrentMatch: boolean;
}): { title: string; style: React.CSSProperties } {
  const { w, hidden, rangeEntry, timedEntry, overlapping } = args;
  const baseTitle = wordBaseTitle(w, hidden, rangeEntry);
  const timedSuffix = timedEntry === undefined ? "" : ` · ${timedEntry}`;
  const overlapSuffix = overlapping ? " · overlaps another caption" : "";
  return {
    title: `${baseTitle}${timedSuffix}${overlapSuffix}`,
    style: wordStateStyle({
      edited: w.live !== w.base || w.synthetic,
      hidden,
      timed: timedEntry !== undefined,
      overlapping,
      isCurrent: args.isCurrent,
      isSelected: args.isSelected,
      isMatch: args.isMatch,
      isCurrentMatch: args.isCurrentMatch,
    }),
  };
}

function handleTranscriptWordClick(
  e: React.MouseEvent,
  w: TranscriptCore["words"][number],
  props: TranscriptPanelProps,
  core: TranscriptCore,
): void {
  const toPlayerSec = props.toPlayerSec ?? IDENTITY_SEC;
  if (core.rangeEditing !== null) core.setRangeEditing(null);
  if (core.timing !== null) core.closeTiming();
  if (e.shiftKey) {
    core.setSel((prev) =>
      prev === null ? { anchor: w.index, focus: w.index } : { ...prev, focus: w.index },
    );
    return;
  }
  props.playerRef.current?.seekTo(Math.ceil(toPlayerSec(w.start) * props.fps));
  core.setSel({ anchor: w.index, focus: w.index });
}

const TranscriptWordItem: React.FC<{
  w: TranscriptCore["words"][number];
  i: number;
  props: TranscriptPanelProps;
  core: TranscriptCore;
  timingState: TranscriptTiming;
  onWordContextMenu?: (e: React.MouseEvent, sec: number) => void;
}> = ({ w, i, props, core, timingState, onWordContextMenu }) => {
  const { editing, setEditing, selLo, selHi, currentIndex, matches, matchList, matchCursor, commit, openRetype } = core;
  const lineKey = timingState.lineKeyOf(w.lineIndex);
  const isSelected = selLo !== null && selHi !== null && w.index >= selLo && w.index <= selHi;
  const { title: wordTitle, style: computedWordStyle } = computeWordPresentation({
    w,
    hidden: core.isHidden(w),
    rangeEntry: core.coveringRangeEntry(w.word),
    timedEntry: timingState.timingMarkOfLine(w.lineIndex),
    overlapping: lineKey !== null && timingState.overlappingKeys.has(lineKey),
    isCurrent: currentIndex === w.index,
    isSelected,
    isMatch: Boolean(matches?.has(w.index)),
    isCurrentMatch: matchList[matchCursor] === w.index,
  });
  return (
    <React.Fragment key={w.index}>
      {i > 0 ? " " : null}
      {editing?.index === w.index ? (
        <input
          autoFocus
          aria-label="Edit word"
          data-testid="transcript-edit"
          style={editInput}
          value={editing.draft}
          onChange={(e) => setEditing({ ...editing, draft: e.target.value })}
          onBlur={() => commit(editing)}
          onKeyDown={(e) => handleInlineEditKeyDown(e, () => setEditing(null))}
        />
      ) : (
        <span
          role="option"
          aria-selected={isSelected}
          tabIndex={-1}
          data-testid={`transcript-word-${w.index}`}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.currentTarget.click();
            }
          }}
          onClick={(e) => handleTranscriptWordClick(e, w, props, core)}
          onDoubleClick={() => openRetype(w)}
          {...(onWordContextMenu
            ? {
                onContextMenu: (e: React.MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const toPlayerSec = props.toPlayerSec ?? IDENTITY_SEC;
                  onWordContextMenu(e, toPlayerSec(w.start));
                },
              }
            : {})}
          title={wordTitle}
          style={computedWordStyle}
        >
          {w.live}
        </span>
      )}
    </React.Fragment>
  );
};

const TranscriptDeleteAllOptions: React.FC<{
  deleteAll: NonNullable<TranscriptCore["deleteAll"]>;
  closeMenus: () => void;
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  setSel: TranscriptCore["setSel"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = ({ deleteAll, closeMenus, hideAllOccurrences, setSel, onDeleteWords }) => {
  const canCap = deleteAll.plan.targets.includes("caption");
  const canVid = deleteAll.plan.targets.includes("caption-video");
  return (
    <>
      <MenuItem
        data-testid="transcript-delete-all"
        onClick={() => {
          closeMenus();
          hideAllOccurrences();
        }}
        disabled={!canCap}
        title={
          canCap
            ? "Hide every occurrence from the captions (restorable; words stay here and in the audio)"
            : "Every occurrence is already hidden from the captions"
        }
      >
        Delete all captions
      </MenuItem>
      <MenuItem
        data-testid="transcript-delete-all-video"
        onClick={() => {
          closeMenus();
          onDeleteWords({ ...deleteAll.plan, defaultTarget: "caption-video" });
          setSel(null);
        }}
        disabled={!canVid}
        title={
          canVid
            ? "Cut every occurrence out of the video on the next Render (captions disappear now)"
            : "Can't cut these occurrences from the video: a rewritten word has interpolated timestamps, or every range is already cut"
        }
      >
        Delete all + video…
      </MenuItem>
    </>
  );
};

const TranscriptDeleteAllFlyout: React.FC<{
  selected: TranscriptCore["selected"];
  deleteAll: TranscriptCore["deleteAll"];
  deleteAllOpen: boolean;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  setSel: TranscriptCore["setSel"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = (props) => {
  const { selected, deleteAll, deleteAllOpen, setDeleteAllOpen, setDeleteOpen } = props;
  if (deleteAll === null) return null;
  const closeMenus = () => {
    setDeleteOpen(false);
    setDeleteAllOpen(false);
  };
  const unit = selected.length === 1 ? "word" : "phrase";
  const places = `${deleteAll.others} other place${deleteAll.others === 1 ? "" : "s"}`;
  return (
    <>
      <MenuItem
        data-testid="transcript-delete-all-menu"
        onClick={() => setDeleteAllOpen((v) => !v)}
        title={`This ${unit} occurs in ${places} (delete every occurrence)`}
      >
        {`Delete all (${deleteAll.others}) ${deleteAllOpen ? "▴" : "▾"}`}
      </MenuItem>
      {deleteAllOpen ? (
        <TranscriptDeleteAllOptions
          deleteAll={deleteAll}
          closeMenus={closeMenus}
          hideAllOccurrences={props.hideAllOccurrences}
          setSel={props.setSel}
          onDeleteWords={props.onDeleteWords}
        />
      ) : null}
    </>
  );
};

const TranscriptDeleteFlyoutMenu: React.FC<{
  anySelectedAnchorless: boolean;
  deleteAllOpen: boolean;
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deleteAll: TranscriptCore["deleteAll"];
  requestDelete: TranscriptEditActions["requestDelete"];
  hideSelection: TranscriptEditActions["hideSelection"];
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  setSel: TranscriptCore["setSel"];
  selected: TranscriptCore["selected"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = (props) => {
  const { anySelectedAnchorless, setDeleteOpen, setDeleteAllOpen, hideSelection, requestDelete } = props;
  const anchorlessMsg =
    "A selected word has no source anchor (this project predates them). Re-run produce first.";
  const close = () => {
    setDeleteOpen(false);
    setDeleteAllOpen(false);
  };
  return (
    <div data-testid="transcript-delete-flyout" dir="ltr" style={deleteFlyout}>
      <MenuItem
        data-testid="transcript-hide"
        onClick={() => {
          close();
          hideSelection();
        }}
        disabled={anySelectedAnchorless}
        title={
          anySelectedAnchorless
            ? anchorlessMsg
            : "Hide these words from the captions (restorable; words stay here and in the audio)"
        }
      >
        Delete captions
      </MenuItem>
      <MenuItem
        data-testid="transcript-delete"
        onClick={() => {
          close();
          requestDelete("caption-video");
        }}
        disabled={anySelectedAnchorless}
        title={
          anySelectedAnchorless
            ? anchorlessMsg
            : "Delete these words from the captions only, or from the video too"
        }
      >
        Delete + video…
      </MenuItem>
      <TranscriptDeleteAllFlyout
        selected={props.selected}
        deleteAll={props.deleteAll}
        deleteAllOpen={props.deleteAllOpen}
        setDeleteAllOpen={setDeleteAllOpen}
        setDeleteOpen={setDeleteOpen}
        hideAllOccurrences={props.hideAllOccurrences}
        setSel={props.setSel}
        onDeleteWords={props.onDeleteWords}
      />
    </div>
  );
};

const TranscriptDeleteActionGroup: React.FC<{
  allSelectedHidden: boolean;
  anySelectedAnchorless: boolean;
  deleteOpen: boolean;
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deleteAllOpen: boolean;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deleteAll: TranscriptCore["deleteAll"];
  requestDelete: TranscriptEditActions["requestDelete"];
  hideSelection: TranscriptEditActions["hideSelection"];
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  restoreSelection: TranscriptEditActions["restoreSelection"];
  setSel: TranscriptCore["setSel"];
  selected: TranscriptCore["selected"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = (props) => {
  if (props.allSelectedHidden) {
    return (
      <MenuItem
        data-testid="transcript-restore"
        onClick={props.restoreSelection}
        title="Show these words in the captions again"
      >
        Restore
      </MenuItem>
    );
  }
  return (
    <span style={{ position: "relative" }}>
      <MenuItem
        data-testid="transcript-delete-menu"
        onClick={() => {
          props.setDeleteOpen((v) => !v);
          props.setDeleteAllOpen(false);
        }}
        title="Delete these words from the captions only, or from the video too"
      >
        Delete ▾
      </MenuItem>
      {props.deleteOpen ? (
        <TranscriptDeleteFlyoutMenu
          anySelectedAnchorless={props.anySelectedAnchorless}
          deleteAllOpen={props.deleteAllOpen}
          setDeleteOpen={props.setDeleteOpen}
          setDeleteAllOpen={props.setDeleteAllOpen}
          deleteAll={props.deleteAll}
          requestDelete={props.requestDelete}
          hideSelection={props.hideSelection}
          hideAllOccurrences={props.hideAllOccurrences}
          setSel={props.setSel}
          selected={props.selected}
          onDeleteWords={props.onDeleteWords}
        />
      ) : null}
    </span>
  );
};

const TranscriptEditTimingButtons: React.FC<{
  selected: TranscriptCore["selected"];
  anySelectedAnchorless: boolean;
  selectionRangeEntry: TranscriptCore["selectionRangeEntry"];
  selectedCaptionCount: number;
  openRangeEdit: TranscriptEditActions["openRangeEdit"];
  openTiming: TranscriptTiming["openTiming"];
}> = ({
  selected,
  anySelectedAnchorless,
  selectionRangeEntry,
  selectedCaptionCount,
  openRangeEdit,
  openTiming,
}) => (
  <>
            <MenuItem
              data-testid="transcript-edit-range"
              onClick={openRangeEdit}
              disabled={anySelectedAnchorless}
              title={
                anySelectedAnchorless
                  ? // The §137 refusal, same wording as the delete items: a
                    // word with no source anchor cannot carry an edit.
                    "A selected word has no source anchor (this project predates them). Re-run produce first."
                  : selectionRangeEntry !== undefined
                    ? // The gesture expands to the covered entry's whole run
                      // (`openRangeEdit`) — say so, instead of promising a
                      // 1:1 retype a covered word cannot carry.
                      "Re-edit the rewritten range this selection touches"
                    : selected.length === 1
                      ? "Retype this word (1:1, same as double-click)"
                      : "Rewrite these words as free text (word count may change)"
              }
            >
              Edit
            </MenuItem>
            <MenuItem
              data-testid="transcript-timing"
              onClick={openTiming}
              // ANY selection size: the gesture snaps to the CAPTIONS the
              // selected words sit in, so one word and a whole paragraph are
              // the same code path — and the title names the captions rather
              // than the words, because that is what a nudge moves.
              disabled={selected.length === 0 || anySelectedAnchorless}
              title={
                anySelectedAnchorless
                  ? // The §137 refusal — a timing nudge is keyed by the
                    // caption's first word's source anchor like every other
                    // caption edit.
                    "A selected word has no source anchor (this project predates them). Re-run produce first."
                  : selectedCaptionCount === 1
                    ? "Adjust when this caption appears and leaves"
                    : `Adjust when these ${selectedCaptionCount} captions appear and leave`
              }
            >
              Timing
            </MenuItem>
  </>
);

const TranscriptSelectionMenu: React.FC<{
  props: TranscriptPanelProps;
  core: TranscriptCore;
  editActions: TranscriptEditActions;
  timingState: TranscriptTiming;
}> = ({ props, core, editActions, timingState }) => {
  const {
  baseLines,
  liveLines,
  timingLines,
  fps,
  playerRef,
  edits,
  onDeleteWords,
  width,
  workdir,
  toPlayerSec = IDENTITY_SEC,
  fromPlayerSec = IDENTITY_SEC,
  } = props;
  const {
    sel,
    setSel,
    selectionRangeEntry,
    menuPos,
    editing,
    rangeEditing,
    timing,
    attachMenuRef,
    selected,
    allSelectedHidden,
    anySelectedAnchorless,
    deleteOpen,
    setDeleteOpen,
    deleteAllOpen,
    setDeleteAllOpen,
    deleteAll,
  } = core;
  const {
    openRangeEdit,
    requestDelete,
    hideSelection,
    hideAllOccurrences,
    restoreSelection,
  } = editActions;
  const { selectedCaptionCount, openTiming } = timingState;
  return (
    <>
        {sel !== null &&
        menuPos !== null &&
        editing === null &&
        rangeEditing === null &&
        timing === null ? (
          <div
            data-testid="transcript-selection-menu"
            role="menu"
            ref={attachMenuRef}
            // CHROME, not content (field screenshot 2026-08-18 round 5): the
            // bar inherits the body's `dir="rtl"` on an Urdu transcript,
            // which reversed the whole button row — `word 1 · Delete ·
            // Timing · Edit`, with the count reading as the leading label.
            // Its labels are English UI strings whose order is a designed
            // sequence, so it is pinned LTR like every other menu in the app.
            dir="ltr"
            style={{ ...floatingMenu, top: menuPos.top, left: menuPos.left }}
          >
            <TranscriptEditTimingButtons
              selected={selected}
              anySelectedAnchorless={anySelectedAnchorless}
              selectionRangeEntry={selectionRangeEntry}
              selectedCaptionCount={selectedCaptionCount}
              openRangeEdit={openRangeEdit}
              openTiming={openTiming}
            />
            <TranscriptDeleteActionGroup
              allSelectedHidden={allSelectedHidden}
              anySelectedAnchorless={anySelectedAnchorless}
              deleteOpen={deleteOpen}
              setDeleteOpen={setDeleteOpen}
              deleteAllOpen={deleteAllOpen}
              setDeleteAllOpen={setDeleteAllOpen}
              deleteAll={deleteAll}
              requestDelete={requestDelete}
              hideSelection={hideSelection}
              hideAllOccurrences={hideAllOccurrences}
              restoreSelection={restoreSelection}
              setSel={setSel}
              selected={selected}
              onDeleteWords={onDeleteWords}
            />
            <span style={menuLabel}>
              {selected.length} word{selected.length === 1 ? "" : "s"}
            </span>
          </div>
        ) : null}
    </>
  );
};

const TranscriptRangePopover: React.FC<{
  core: TranscriptCore;
  editActions: TranscriptEditActions;
}> = ({ core, editActions }) => {
  const {
    rangeEditing,
    setRangeEditing,
    menuPos,
    attachMenuRef,
    occurrences,
  } = core;
  const { commitRange, commitRangeAll } = editActions;
  return (
    <>
        {rangeEditing !== null && menuPos !== null ? (
        <div
          data-testid="transcript-range-popover"
          ref={attachMenuRef}
          // The popover's CHROME is LTR (the bar's rule) — its Apply/Cancel
          // row is a designed sequence. The textarea inside carries its own
          // `dir="auto"`, so an Urdu rewrite still types right-to-left.
          dir="ltr"
          style={{
            ...floatingMenu,
            top: menuPos.top,
            left: menuPos.left,
            // The bar is a row now; the popover stacks its textarea over
            // the button row.
            flexDirection: "column",
            alignItems: "stretch",
            gap: 6,
          }}
        >
          <textarea
            autoFocus
            aria-label="Edit selected words"
            data-testid="transcript-range-edit"
            rows={3}
            // The box holds TRANSCRIPT text, so it keeps a first-strong base
            // even though its container is pinned LTR chrome — `auto` is the
            // per-value resolution `panelDir` does for the body, delegated to
            // the browser because the value changes as the user types.
            dir="auto"
            style={rangeTextarea}
            value={rangeEditing.draft}
            onChange={(e) => setRangeEditing({ ...rangeEditing, draft: e.target.value })}
            onKeyDown={(e) => {
              // Plain Enter commits (the retype box's contract); shift-Enter
              // stays a newline for a long rewrite being drafted.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                commitRange(rangeEditing);
              }
              if (e.key === "Escape") setRangeEditing(null);
            }}
          />
          <div style={{ display: "flex", gap: 6 }}>
            <button
              data-testid="transcript-apply"
              style={toolbarButton}
              onClick={() => commitRange(rangeEditing)}
              title="Rewrite this selection (Enter)"
            >
              Apply
            </button>
            {occurrences.length > 0 ? (
              <button
                data-testid="transcript-apply-all"
                style={toolbarButton}
                onClick={() => commitRangeAll(rangeEditing)}
                title="Rewrite this selection and every other place the same words occur (one undo step)"
              >
                Apply to all ({occurrences.length})
              </button>
            ) : null}
            <button
              style={toolbarButton}
              onClick={() => setRangeEditing(null)}
              title="Discard the rewrite (Esc)"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
};

function formatTimingSpanLabel(
  start: number,
  end: number,
  count: number,
  overlaps: boolean,
): string {
  const plural = count === 1 ? "" : "s";
  return `${start.toFixed(2)}s – ${end.toFixed(2)}s · ${count} caption${plural}${overlaps ? " · overlaps" : ""}`;
}

const TranscriptTimingControls: React.FC<{
  timing: NonNullable<TranscriptCore["timing"]>;
  timingPlaying: boolean;
  timingLoop: boolean;
  setTimingLoop: React.Dispatch<React.SetStateAction<boolean>>;
  toggleTimingPlay: () => void;
  windowEntries: TranscriptTiming["windowEntries"];
  overlappingKeys: TranscriptTiming["overlappingKeys"];
  timingCaptions: TranscriptTiming["timingCaptions"];
  timedCaptionCount: number;
  applyWindows: TranscriptTiming["applyWindows"];
  closeTiming: () => void;
}> = (props) => {
  const { timing, timingPlaying, timingLoop, timedCaptionCount } = props;
  const single = timedCaptionCount === 1;
  const overlaps = (props.timingCaptions ?? []).some((l) => props.overlappingKeys.has(l.key));
  const playTitle = timingPlaying
    ? "Pause"
    : single
      ? "Play the audio under this caption's window"
      : "Play the audio under these captions' window";
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <button
        data-testid="transcript-timing-play"
        style={toolbarButton}
        onClick={props.toggleTimingPlay}
        title={playTitle}
      >
        {timingPlaying ? "Pause" : "Play"}
      </button>
      <button
        data-testid="transcript-timing-loop"
        style={timingLoop ? { ...toolbarButton, ...toolbarButtonOn } : toolbarButton}
        aria-pressed={timingLoop}
        onClick={() => props.setTimingLoop((on) => !on)}
        title={
          timingLoop
            ? "Stop at the end of the selection instead of repeating it"
            : "Repeat the selection so the same seconds can be checked against the words"
        }
      >
        Loop
      </button>
      <span data-testid="transcript-timing-span" style={menuLabel}>
        {formatTimingSpanLabel(timing.newSpan.start, timing.newSpan.end, timedCaptionCount, overlaps)}
      </span>
      <button
        data-testid="transcript-timing-apply"
        style={toolbarButton}
        onClick={() => {
          if (props.windowEntries !== null) props.applyWindows(props.windowEntries);
        }}
        title={
          single
            ? "Store where this caption sits in the source audio"
            : "Store where these captions sit in the source audio (one undo step for the whole gesture)"
        }
      >
        Apply
      </button>
      <button
        data-testid="transcript-timing-cancel"
        style={toolbarButton}
        onClick={() => props.closeTiming()}
        title="Discard the placement (Esc)"
      >
        Cancel
      </button>
    </div>
  );
};

function timingOverlayTitles(single: boolean) {
  return single
    ? {
        band: "Drag to move this caption onto the audio it belongs to, its duration intact",
        lead: "Drag to move when this caption comes in",
        tail: "Drag to move when this caption goes out",
      }
    : {
        band: "Drag to move these captions onto the audio they belong to, every duration intact",
        lead: "Drag to move when the first caption comes in",
        tail: "Drag to move when the last caption goes out",
      };
}

const TranscriptTimingHandlesOverlay: React.FC<{
  single: boolean;
  timingDrag: TranscriptCore["timingDrag"];
  timingHandleX: NonNullable<TranscriptTiming["timingHandleX"]>;
  timingPlayhead: TranscriptCore["timingPlayhead"];
  timingToX: TranscriptTiming["timingToX"];
  onTimingHandleDown: TranscriptTiming["onTimingHandleDown"];
}> = ({ single, timingDrag, timingHandleX, timingPlayhead, timingToX, onTimingHandleDown }) => {
  const titles = timingOverlayTitles(single);
  const activeEdge = timingDrag?.edge ?? null;
  return (
    <>
      <div
        data-testid="transcript-timing-band"
        title={titles.band}
        onPointerDown={onTimingHandleDown("band")}
        style={{
          ...timingBand,
          left: timingHandleX.lead,
          width: Math.max(0, timingHandleX.tail - timingHandleX.lead),
          cursor: activeEdge === "band" ? "grabbing" : "grab",
        }}
      />
      <TimingHandle
        data-testid="transcript-timing-handle-lead"
        title={titles.lead}
        x={timingHandleX.lead}
        active={activeEdge === "lead"}
        onPointerDown={onTimingHandleDown("lead")}
      />
      <TimingHandle
        data-testid="transcript-timing-handle-tail"
        title={titles.tail}
        x={timingHandleX.tail}
        active={activeEdge === "tail"}
        onPointerDown={onTimingHandleDown("tail")}
      />
      {timingPlayhead !== null ? (
        <div
          data-testid="transcript-timing-playhead"
          style={{ ...timingPlayheadLine, left: timingToX(timingPlayhead) }}
        />
      ) : null}
    </>
  );
};

const TranscriptTimingWaveform: React.FC<{
  timedCaptionCount: number;
  timingDrag: TranscriptCore["timingDrag"];
  timingCanvasRef: TranscriptCore["timingCanvasRef"];
  timingHandleX: TranscriptTiming["timingHandleX"];
  timingPlayhead: TranscriptCore["timingPlayhead"];
  timingToX: TranscriptTiming["timingToX"];
  onTimingHandleDown: TranscriptTiming["onTimingHandleDown"];
}> = (props) => (
  <div style={{ position: "relative", width: TIMING_CANVAS_W, height: TIMING_CANVAS_H }}>
    <canvas
      data-testid="transcript-timing-canvas"
      ref={props.timingCanvasRef}
      width={TIMING_CANVAS_W}
      height={TIMING_CANVAS_H}
      style={{ display: "block", borderRadius: 4 }}
    />
    {props.timingHandleX !== null ? (
      <TranscriptTimingHandlesOverlay
        single={props.timedCaptionCount === 1}
        timingDrag={props.timingDrag}
        timingHandleX={props.timingHandleX}
        timingPlayhead={props.timingPlayhead}
        timingToX={props.timingToX}
        onTimingHandleDown={props.onTimingHandleDown}
      />
    ) : null}
  </div>
);

const TranscriptTimingSection: React.FC<{
  core: TranscriptCore;
  timingState: TranscriptTiming;
}> = ({ core, timingState }) => {
  const {
    timing,
    timingDrag,
    closeTiming,
    menuPos,
    attachMenuRef,
    timingAudioRef,
    timingCanvasRef,
    timingPlaying,
    timingPlayhead,
    timingLoop,
    setTimingLoop,
    setAudioDuration,
  } = core;
  const {
    timingWin,
    timingCaptions,
    windowEntries,
    overlappingKeys,
    timedCaptionCount,
    timingToX,
    timingHandleX,
    onTimingHandleDown,
    toggleTimingPlay,
    onTimingTimeUpdate,
    applyWindows,
  } = timingState;
  return (
    <>
        <audio
          data-testid="transcript-timing-audio"
          ref={timingAudioRef}
          src="/media/audio.wav"
          preload="none"
          onTimeUpdate={onTimingTimeUpdate}
          // The element's own metadata is the second duration source
          // (`audioDuration`): whichever of it and the decode arrives first
          // clamps the window to the end of the recording.
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setAudioDuration(d);
          }}
        >
          <track kind="captions" />
        </audio>
        {/* The TIMING widget (audio-first since 2026-08-26), in the bar's
            place at the same anchor — the range editor's swap idiom. A
            waveform strip of the SOURCE audio ±10s around the selected
            CAPTIONS, the selection region overlaid with a drag handle at each
            edge and a grabbable band between them, a playhead line while it
            plays, and a row: Play/Pause · Loop · span readout · Apply ·
            Cancel. Escape cancels (the body keydown); selection moves and
            word-count changes close it (the sweep). */}
        {timing !== null && timingWin !== null && menuPos !== null ? (
          <div
            data-testid="transcript-timing-popover"
            ref={attachMenuRef}
            // Chrome, pinned LTR (the bar's rule) — and here the direction is
            // load-bearing beyond label order: the waveform strip and its two
            // handles are positioned in `left` px over a time axis that runs
            // left→right, which an rtl base would mirror against the drag.
            dir="ltr"
            style={{
              ...floatingMenu,
              top: menuPos.top,
              left: menuPos.left,
              flexDirection: "column",
              alignItems: "stretch",
              gap: 6,
            }}
          >
            <TranscriptTimingWaveform
              timedCaptionCount={timedCaptionCount}
              timingDrag={timingDrag}
              timingCanvasRef={timingCanvasRef}
              timingHandleX={timingHandleX}
              timingPlayhead={timingPlayhead}
              timingToX={timingToX}
              onTimingHandleDown={onTimingHandleDown}
            />
            <TranscriptTimingControls
              timing={timing}
              timingPlaying={timingPlaying}
              timingLoop={timingLoop}
              setTimingLoop={setTimingLoop}
              toggleTimingPlay={toggleTimingPlay}
              windowEntries={windowEntries}
              overlappingKeys={overlappingKeys}
              timingCaptions={timingCaptions}
              timedCaptionCount={timedCaptionCount}
              applyWindows={applyWindows}
              closeTiming={closeTiming}
            />
          </div>
        ) : null}
    </>
  );
};

function clearNativeSelectionInRoot(root: HTMLElement): void {
  const native = window.getSelection();
  if (native?.anchorNode && root.contains(native.anchorNode)) {
    native.removeAllRanges();
  }
}

function handleTranscriptSelectionKey(
  e: React.KeyboardEvent,
  args: {
    allSelectedHidden: boolean;
    clearSelection: () => void;
    restoreSelection: () => void;
    requestDelete: () => void;
  },
): void {
  if (e.key === "Escape") {
    e.stopPropagation();
    args.clearSelection();
    return;
  }
  if (e.key !== "Delete" && e.key !== "Backspace") return;
  e.preventDefault();
  e.stopPropagation();
  if (args.allSelectedHidden) args.restoreSelection();
  else args.requestDelete();
}

function handleTranscriptBodyKeyDown(
  e: React.KeyboardEvent,
  args: {
    editing: unknown;
    rangeEditing: unknown;
    timing: unknown;
    sel: unknown;
    allSelectedHidden: boolean;
    closeTiming: () => void;
    clearSelection: () => void;
    restoreSelection: () => void;
    requestDelete: () => void;
  },
): void {
  if (args.editing !== null || args.rangeEditing !== null) return;
  if (args.timing !== null) {
    if (e.key === "Escape") {
      e.stopPropagation();
      args.closeTiming();
    }
    return;
  }
  if (args.sel !== null) handleTranscriptSelectionKey(e, args);
}

export const TranscriptPanel: React.FC<TranscriptPanelProps> = (props) => {
  const { width } = props;
  const core = useTranscriptCore(props);
  const editActions = createTranscriptEditActions(props, core);
  const timingState = useTranscriptTiming(props, core);
  const {
    rootRef,
    bodyRef,
    panelDir,
    onBodyMouseUp,
    words,
    sel,
    setSel,
    editing,
    setEditing,
    rangeEditing,
    setRangeEditing,
    timing,
    closeTiming,
    allSelectedHidden,
    anySelectedAnchorless,
  } = core;
  const { requestDelete, restoreSelection } = editActions;

  const [wordMenu, setWordMenu] = useState<{ x: number; y: number; sec: number } | null>(null);
  return (
    <div data-testid="transcript-panel" ref={rootRef} style={{ ...panel, width }}>
      {wordMenu !== null && props.onAddOverlayAt ? (
        <ContextMenu
          x={wordMenu.x}
          y={wordMenu.y}
          onClose={() => setWordMenu(null)}
          items={[{ label: "Add logo/image here…", onPick: () => props.onAddOverlayAt?.(wordMenu.sec) }]}
        />
      ) : null}
      <TranscriptHeader props={props} core={core} />
      <div
        style={body}
        role="region"
        aria-label="Transcript"
        data-testid="transcript-body"
        dir={panelDir}
        ref={bodyRef}
        // Drag-select maps to the word range on RELEASE, never per-move: the
        // browser owns the in-flight highlight (that is what makes the drag
        // feel native), and this handler converts its answer once, at the end
        // — see `onBodyMouseUp`. `mouseup`, not `pointerup`: the native
        // selection is only final by the time the mouse event fires.
        onMouseUp={onBodyMouseUp}
        // Panel-scoped keyboard handling, NEVER a window listener — but the
        // scoping alone is NOT what keeps Overlay's global Delete (delete-
        // scene) and Escape (deselect) from double-firing: the keydown still
        // BUBBLES from this div to Overlay's window listener, so one Delete
        // opened the word modal AND the scene modal at once. Every key the
        // handler below actually HANDLES calls stopPropagation — and only
        // those, so an Escape with nothing selected here still reaches
        // Overlay's deselect. `tabIndex` makes the pane focusable so
        // clicking into it scopes the keys here.
        tabIndex={0}
        onKeyDown={(e) =>
          handleTranscriptBodyKeyDown(e, {
            editing,
            rangeEditing,
            timing,
            sel,
            allSelectedHidden,
            closeTiming,
            clearSelection: () => {
              setSel(null);
              setRangeEditing(null);
            },
            restoreSelection,
            requestDelete,
          })
        }
      >
        {words.length === 0 ? (
          // R-27: a blank body read as a broken panel. Name the gap and the
          // action that fills it — not "No data".
          <div
            data-testid="transcript-empty"
            style={{
              padding: "16px 12px",
              fontSize: 12,
              lineHeight: 1.5,
              color: "var(--text-muted)",
            }}
          >
            No captions to edit yet. Run <code style={{ color: "var(--text-secondary)" }}>ossclip produce</code>{" "}
            with captions enabled, then reopen this panel.
          </div>
        ) : null}
        {words.map((w, i) => (
          <TranscriptWordItem
            key={w.index}
            w={w}
            i={i}
            props={props}
            core={core}
            timingState={timingState}
            onWordContextMenu={
              props.onAddOverlayAt
                ? (e, sec) => setWordMenu({ x: e.clientX, y: e.clientY, sec })
                : undefined
            }
          />
        ))}
        <TranscriptSelectionMenu
          props={props}
          core={core}
          editActions={editActions}
          timingState={timingState}
        />
        <TranscriptRangePopover core={core} editActions={editActions} />
        <TranscriptTimingSection core={core} timingState={timingState} />
      </div>
    </div>
  );
};


/** A menu row: full-width ghost button with a hover highlight. Hover via
 * local state rather than a stylesheet class (§138 put the picker rows'
 * states in index.css because inline styles cannot express `:hover`) — these
 * rows are the panel's only hover consumers, and the state keeps the menu
 * self-contained. */
const MenuItem: React.FC<
  {
    children: React.ReactNode;
  } & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "disabled" | "title"> & {
      "data-testid": string;
    }
> = ({ children, ...rest }) => {
  const [hover, setHover] = useState(false);
  return (
    <button
      role="menuitem"
      {...rest}
      style={{
        ...menuItem,
        // One step LIGHTER than the surface it sits on (#262630) — the old
        // #23232E was a step DARKER, so hover read as a hole in the bar.
        ...(hover && !rest.disabled ? { background: "#34343F" } : {}),
        ...(rest.disabled ? { opacity: 0.5, cursor: "default" } : {}),
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {children}
    </button>
  );
};

/**
 * One edge of the nudged span: a 12px transparent hit zone with a 2px grip
 * line down its middle. The zone is deliberately six times the grip — the
 * strip is 48px tall and the two handles can sit a few px apart on a short
 * word, so the pointer needs slack the eye does not. Hover state is local
 * (the `MenuItem` rule: inline styles cannot express `:hover`, and these are
 * the popover's only hover consumers).
 */
const TimingHandle: React.FC<{
  /** The grip's CENTRE over the canvas, px — the zone is laid out around it. */
  x: number;
  /** True while THIS edge is the one being dragged (`timingDrag`). */
  active: boolean;
  title: string;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  "data-testid": string;
}> = ({ x, active, ...rest }) => {
  const [hover, setHover] = useState(false);
  return (
    <div
      {...rest}
      style={{ ...timingHandle, left: x - TIMING_HANDLE_W / 2 }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      {/* pointerEvents none so the grip never becomes the event target — the
          zone around it is the whole point. */}
      <div
        style={{
          ...timingGrip,
          background: active ? "#fff" : hover ? "#FFF0A0" : "#FFE14D",
          // A drag is a coarse gesture; the grip thickens under it so the
          // edge stays visible past the cursor.
          width: active ? 4 : 2,
        }}
      />
    </div>
  );
};

const panel: React.CSSProperties = {
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  background: "#111116",
  minHeight: 0,
};

const header: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "14px 14px 10px",
  borderBottom: "1px solid #1E1E24",
};

const title: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "#9A9AA3",
};

const scopeNote: React.CSSProperties = {
  fontSize: 11,
  lineHeight: 1.45,
  color: "#85858F",
};

const search: React.CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontSize: 13,
  background: "#0F0F14",
  border: "1px solid #2A2A33",
  borderRadius: 6,
  color: "#fff",
  padding: "6px 8px",
};

const body: React.CSSProperties = {
  flex: 1,
  // The offsetParent for the selection bar's anchor math (2026-08-18 round
  // 3): the bar is absolutely positioned INSIDE this div at the anchor
  // word's offsetTop/offsetLeft, so it scrolls with the content.
  position: "relative",
  // Inter has no Arabic coverage; without an explicit Arabic-capable stack
  // an Urdu transcript rendered in whatever the OS picked. Nastaliq first
  // (registered by the effect above when the bundled font is served), then
  // the platforms' own Arabic faces.
  fontFamily: "var(--font-sans-arabic)",
  overflowY: "auto",
  // Never a horizontal scrollbar (overflow-y: auto alone computes the x
  // axis to auto too); a pathological unbreakable token breaks mid-word
  // rather than widening the pane.
  overflowX: "hidden",
  overflowWrap: "break-word",
  padding: "10px 14px 16px",
  fontSize: 13,
  lineHeight: 2,
  color: "#C9C9D4",
};

const word: React.CSSProperties = {
  cursor: "pointer",
  borderRadius: 3,
  // Wider than the original 1px 2px: short Urdu words made tiny hit targets.
  // The HORIZONTAL 4px is load-bearing beyond the hit target: `selectedStyle`
  // sizes its band-bridging box-shadow to it, so changing it here restripes
  // the selection band unless the shadow moves with it.
  padding: "2px 4px",
  // Each word is its own bidi run, so an embedded Latin loanword or digit
  // run cannot visually reorder its neighbors — visual word order per
  // wrapped line equals logical (DOM) order, mirrored under rtl, and the
  // click lands on the word the eye targets. The literal spaces (the §65
  // wrap fix — bare text nodes BETWEEN the spans) sit outside the isolates
  // and remain line-break opportunities.
  unicodeBidi: "isolate",
};

const matchStyle: React.CSSProperties = {
  background: "#2b2b1a",
  outline: "1px solid #6b6432",
};

/** The match the cursor is ON — brighter than its siblings, like any finder. */
const currentMatchStyle: React.CSSProperties = {
  background: "#3d3a17",
  outline: "2px solid #FFE14D",
  color: "#fff",
};

const chevron: React.CSSProperties = {
  width: 26,
  height: 30,
  fontSize: 16,
  lineHeight: 1,
  color: "#EDEDF2",
  background: "#1A1A21",
  border: "1px solid #2A2A33",
  borderRadius: 6,
  cursor: "pointer",
  padding: 0,
};

const editedStyle: React.CSSProperties = {
  color: "#FFE14D",
};

/**
 * The word under the playhead — a ROUNDED-RECT background (2026-08-26), which
 * is the shape the reference screenshot asks for and the differentiation from
 * the selection band: same idea, different hue, and radius 4 against the
 * band's deliberate square corners.
 *
 * Prior art, and why this is not a repeat of it: round 3 replaced a dark box
 * + blue outline with an underline because that box "fought the band" — it
 * was the same near-black fill the band's neighbours had, so the eye could not
 * tell playhead from selection. A DISTINCT hue plus the corner difference is
 * what settles that now. NO box-shadow bridge: that trick is selection-only
 * (`selectedStyle`), where the point is one continuous band — bridging here
 * would fuse the playing word into its neighbours and light up three.
 *
 * It also RESTORES strike-through on hidden words: `textDecoration` is a
 * single property, so the old underline clobbered `hiddenStyle`'s line-through
 * for exactly as long as the playhead sat on a hidden word. A background
 * composes with it instead.
 */
const currentStyle: React.CSSProperties = {
  background: "#2E5CFF30",
  color: "#F2F4FF",
  borderRadius: 4,
};

/** A caption whose window overlaps another caption's (`captionLineWindows`:
 * legal, tinted, never resolved). Amber TEXT rather than a background — the
 * word may already be carrying the selection band or a search hit, and a
 * fourth background would be the one that wins and hides them. */
const overlappingWordStyle: React.CSSProperties = {
  color: "#F0A53C",
};

/** Selected range — ONE continuous yellow band (2026-08-18 round 3, the
 * Opus look). Deliberately NO outline and radius 0 (restated explicitly
 * 2026-08-26, when the playhead marker became a ROUNDED rect: square corners
 * are now half of what tells the two apart, so this zero is load-bearing and
 * not a default): per-word outlines plus
 * unstyled gaps at lineHeight 2 read as a checkerboard field, not a
 * selection, and rounded corners re-stripe the band at every span edge.
 *
 * The band bridges the BARE inter-word space (§65) with a box-shadow rather
 * than by swallowing the space into the span, which is what the round-3
 * version did and what broke §65's wrap guard — a trailing space inside a
 * padded inline box no longer hangs, and the body scrolled sideways by
 * exactly one space width (CI run 32195920547; the word map has the
 * measurement). A box-shadow paints OUTSIDE the border box and contributes
 * nothing to `scrollWidth`, so it satisfies both. The 4px offsets are the
 * `word` style's own horizontal padding: each span's bridge reaches from its
 * padding edge to where its neighbour's begins, so consecutive selected
 * words meet exactly. On the word that ENDS a visual line the right-hand
 * bridge paints past the pane edge, where the body's `overflowX: "hidden"`
 * clips it — clipped ink, never a scrollbar. */
const selectedStyle: React.CSSProperties = {
  background: "#FFE14D",
  color: "#111",
  borderRadius: 0,
  boxShadow: "-4px 0 0 0 #FFE14D, 4px 0 0 0 #FFE14D",
};

/** Hidden from the captions (§59b, revisited 2026-08-18): struck-through and
 * dimmed but still rendered — the transcript keeps the word (it is still in
 * the audio), only the caption stream loses it. */
const hiddenStyle: React.CSSProperties = {
  textDecoration: "line-through",
  color: "#85858F",
};

/** A word carrying a stored timing nudge — a dotted BORDER, deliberately not
 * textDecoration: underline is the playhead marker (`currentStyle`) and
 * line-through the hide marker (`hiddenStyle`), and textDecoration is a
 * single property — a second consumer would clobber whichever got there
 * first. A border composes with both. */
const timedWordStyle: React.CSSProperties = {
  borderBottom: "1px dotted #9A9AA3",
};

/** The handle's hit zone width, px — the grip inside it is 2px. */
const TIMING_HANDLE_W = 12;

/** A timing drag handle over the canvas: a transparent hit zone centring its
 * grip. `touchAction: none` so a touch drag nudges the handle instead of
 * scrolling the transcript body under it. */
const timingHandle: React.CSSProperties = {
  position: "absolute",
  top: 0,
  width: TIMING_HANDLE_W,
  height: TIMING_CANVAS_H,
  cursor: "ew-resize",
  touchAction: "none",
  display: "flex",
  justifyContent: "center",
};

/** The pan target: the whole area BETWEEN the two handles. Transparent — the
 * canvas already paints the highlighted span under it, and a second fill
 * would double the tint. `touchAction: none` for the same reason the handles
 * set it: a touch pan must move the run, not scroll the transcript body. */
const timingBand: React.CSSProperties = {
  position: "absolute",
  top: 0,
  height: TIMING_CANVAS_H,
  touchAction: "none",
};

/** The widget's playhead while its audio plays — 1px, in the band's own
 * yellow, `pointerEvents: none` so it never intercepts a drag it sits over. */
const timingPlayheadLine: React.CSSProperties = {
  position: "absolute",
  top: 0,
  width: 1,
  height: TIMING_CANVAS_H,
  background: "#FFFFFF",
  pointerEvents: "none",
};

/** The VISIBLE part of a handle — the line the canvas draw already paints at
 * the span's edge, redrawn here so hover and drag can light it up. */
const timingGrip: React.CSSProperties = {
  height: "100%",
  borderRadius: 1,
  pointerEvents: "none",
};

const hintRow: React.CSSProperties = {
  display: "flex",
  gap: 6,
  alignItems: "center",
  justifyContent: "space-between",
};

/** The `?` toggle — deliberately smaller than the search chevrons: it is a
 * footnote marker, not a control anyone reaches for twice. */
const helpToggle: React.CSSProperties = {
  width: 20,
  height: 20,
  fontSize: 11,
  lineHeight: 1,
  color: "#9A9AA3",
  background: "#1A1A21",
  border: "1px solid #2A2A33",
  borderRadius: 6,
  cursor: "pointer",
  padding: 0,
  flexShrink: 0,
};

/**
 * The shared surface of every anchored thing: the bar, the delete flyout,
 * the range editor and the timing popover all spread this and override only
 * layout, so one edit moves the whole family together.
 *
 * ABSOLUTE, not fixed (2026-08-18 round 3): the anchor is a positioned parent
 * (the body is `position: relative`), so the bar scrolls with the content.
 * zIndex above the word spans, below the modal backdrops (40) — same ordering
 * argument as App's menu.
 *
 * Lifted off the panel in round 5: at #1A1A21 on the panel's #111116 the bar
 * read as a patch of background with buttons on it, and it sits beside a
 * SATURATED yellow selection band that out-shouts everything. A lighter
 * surface (#262630) with a visible edge (#3A3A47) and a real drop shadow puts
 * it convincingly ABOVE the page without adding a second bright element —
 * the depth does the work the colour must not.
 */
const floatingMenu: React.CSSProperties = {
  position: "absolute",
  zIndex: 31,
  background: "#262630",
  border: "1px solid #3A3A47",
  borderRadius: 10,
  padding: "4px 6px",
  // Two shadows: a long soft one for the lift off the page, a tight one to
  // seat the edge — a single large blur alone reads as a smudge on a dark UI.
  boxShadow: "0 14px 34px rgba(0,0,0,0.66), 0 2px 6px rgba(0,0,0,0.4)",
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  gap: 2,
};

/** The Delete ▾ options — two rows under the bar's Delete slot. The bar's own
 * surface, a level above it so it paints over the words below the bar. */
const deleteFlyout: React.CSSProperties = {
  ...floatingMenu,
  top: "100%",
  left: 0,
  marginTop: 4,
  zIndex: 32,
  minWidth: 170,
  flexDirection: "column",
  alignItems: "stretch",
};

const menuLabel: React.CSSProperties = {
  fontSize: 11,
  color: "#9A9AA3",
  // LOGICAL, not the physical `0 8px 0 6px` it was: the count sits at the
  // END of the row, and under an rtl base the physical padding put its
  // breathing room on the wrong side of the label.
  paddingInline: "6px 8px",
  whiteSpace: "nowrap",
};

/** App.tsx's menuItem, compacted into a bar chip — nowrap so the row never
 * folds mid-label. Roomier than round 3's `6px 8px`: on the lifted surface
 * the labels sat tight against each other with nothing to separate them, and
 * padding is the separator that costs no ink. */
const menuItem: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "#EDEDF2",
  background: "transparent",
  border: "none",
  borderRadius: 6,
  padding: "6px 10px",
  cursor: "pointer",
  textAlign: "left",
  whiteSpace: "nowrap",
};

const rangeTextarea: React.CSSProperties = {
  // Same Arabic-capable stack as `editInput` — the rewrite box for an Urdu
  // run must render in the face the words wore.
  fontFamily: "var(--font-sans-arabic)",
  fontSize: 13,
  width: 280,
  background: "#0F0F14",
  border: "1px solid #FFE14D",
  borderRadius: 4,
  color: "#fff",
  padding: "4px 6px",
  resize: "vertical",
};

/** The popovers' Apply/Cancel/Play row. Its fill and border are a step
 * LIGHTER than the surface (`floatingMenu`) — at the old #1A1A21/#2A2A33 the
 * buttons matched the popover they sat on and read as flat labels, which on
 * the Apply of a destructive-ish edit is the wrong thing to be invisible. */
const toolbarButton: React.CSSProperties = {
  fontSize: 11,
  color: "#EDEDF2",
  background: "#34343F",
  border: "1px solid #45454F",
  borderRadius: 6,
  cursor: "pointer",
  padding: "4px 8px",
};

/** A toolbar button that is ON — the Loop toggle. Spread OVER `toolbarButton`
 * rather than replacing it, so the only difference between the two states is
 * the thing that changed (`aria-pressed` carries the same fact for anyone not
 * looking at the colour). */
const toolbarButtonOn: React.CSSProperties = {
  color: "#111",
  background: "#FFE14D",
  borderColor: "#FFE14D",
};

const editInput: React.CSSProperties = {
  // Same Arabic-capable stack as the body: Inter has no Arabic coverage, so
  // the retype box for an Urdu word rendered in whatever fallback face the
  // OS picked — different from the word it sat in place of.
  fontFamily: "var(--font-sans-arabic)",
  fontSize: 13,
  width: 110,
  background: "#0F0F14",
  border: "1px solid #FFE14D",
  borderRadius: 4,
  color: "#fff",
  padding: "1px 4px",
};
