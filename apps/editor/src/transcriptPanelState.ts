import { useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import type { CaptionLine } from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import type { DeleteWordsPlan } from "./deleteWords";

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

export function useTranscriptDraftState() {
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

export function useTranscriptTimingUiState(workdir: string | null) {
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

export function useTranscriptMenuRefs() {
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

