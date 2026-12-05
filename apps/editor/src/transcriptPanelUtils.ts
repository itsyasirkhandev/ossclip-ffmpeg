import { captionAnchorOf, captionKeyFor, type CaptionLine, type CaptionWord } from "@ossclip/core/browser";

/** The timing widget's waveform strip, in CSS px — also the canvas bitmap
 * size, so the handle-drag px→seconds conversion needs no rect measure.
 * Twice the old popover's 280 since the tool became audio-first (2026-08-26):
 * the window it shows is ±10s rather than ±1s, and at 280px a 20s window put
 * a syllable inside two pixels — unaimable for the gesture the whole tool
 * exists for ("this caption belongs where that word is"). */
export const TIMING_CANVAS_W = 560;
export const TIMING_CANVAS_H = 48;
/**
 * How much audio to show either side of the selection, SOURCE seconds.
 *
 * Ten, not one: the field case is a caption sitting 1.5–3s from the words it
 * belongs to, and a window that stopped at the neighbours' edges could not
 * show the material the caption should be moved ONTO. This is also the drag's
 * bound — you may place a caption anywhere you can hear, and nowhere you
 * cannot (`timingAudioWindow`).
 */
const TIMING_WIN_PAD_SEC = 10;

/**
 * Lazy loader for the SOURCE audio the waveform strip draws.
 * `/media/audio.wav` exists in every produced workdir (produce stages it for
 * the render), and it is SOURCE-time audio — which since the timing tool
 * became audio-first is the ONLY clock the widget speaks, so the strip needs
 * no conversion at all (`timingAudioWindow`). The same file is what the
 * widget's `<audio>` element plays; this decode exists for the PICTURE.
 * Fetched and decoded ONCE per WORKDIR, module-level, because every widget
 * open in one project reads the same file. Purely decorative, the
 * `useTakeThumbs`
 * posture (Timeline.tsx): any failure — jsdom's missing AudioContext, a 404
 * on a hand-built workdir, a codec refusal — resolves null and the popover
 * draws a flat strip; nothing here may throw in a gesture's path.
 *
 * KEYED BY WORKDIR, not a bare singleton (2026-08-19 review): `/media/*`
 * resolves against the server's CURRENT workdir and project switches happen
 * in-page (R17 §83), so a cache that outlived the project aligned project B's
 * captions against project A's waveform — silently, because the strip is
 * decorative and nothing on screen names which audio it drew.
 */
let sourceAudio: {
  /** The workdir this decode belongs to; null is "no project open". */
  key: string | null;
  promise: Promise<{ channel: Float32Array; sampleRate: number } | null>;
} | null = null;
export const loadSourceAudio = (
  workdir: string | null,
): Promise<{ channel: Float32Array; sampleRate: number } | null> => {
  if (sourceAudio === null || sourceAudio.key !== workdir) {
    sourceAudio = {
      key: workdir,
      promise: (async () => {
        if (typeof AudioContext === "undefined" || typeof fetch === "undefined") return null;
        const res = await fetch("/media/audio.wav");
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const ctx = new AudioContext();
        try {
          const decoded = await ctx.decodeAudioData(buf);
          // Channel 0 copied out so the whole AudioBuffer can be collected.
          return { channel: decoded.getChannelData(0).slice(), sampleRate: decoded.sampleRate };
        } finally {
          void ctx.close();
        }
      })().catch(() => null),
    };
  }
  return sourceAudio.promise;
};

/** The gap between the anchor word and the floating surface, px. */
const MENU_GAP = 6;
/** How close the surface may sit to either edge of the pane, px. */
const MENU_MARGIN = 8;

/**
 * Where the anchored surface (bar, range editor, timing popover) sits, in the
 * body's CONTENT coordinates — the PURE half of the layout effect that feeds
 * it, split out for the same reason `openCommand` is split from
 * `openInBrowser`: this is the whole placement decision, and jsdom reports
 * all-zero offsets, so the only way to test the clamp and the flip is to hand
 * them numbers directly.
 *
 * Preference is BELOW the anchor. It flips above only when the surface would
 * extend past the body's visible bottom AND there is room above inside the
 * same visible window — a flip that merely trades one overflow for another
 * (a pane shorter than the surface) keeps the below position, where the
 * content at least scrolls into reach.
 */
export const menuPlacement = (m: {
  /** The anchor span's own box, in content coords. For a selection whose
   * endpoints share a visual line this is their UNION. */
  anchorTop: number;
  anchorHeight: number;
  anchorLeft: number;
  anchorWidth: number;
  /** Measured after mount; zero on the first pass, before it exists. */
  menuW: number;
  menuH: number;
  /** The body's visible window, in the same content coords. */
  scrollTop: number;
  clientWidth: number;
  clientHeight: number;
}): { top: number; left: number } => {
  const below = m.anchorTop + m.anchorHeight + MENU_GAP;
  const above = m.anchorTop - m.menuH - MENU_GAP;
  const fitsBelow = below + m.menuH <= m.scrollTop + m.clientHeight;
  const top = fitsBelow || above < m.scrollTop ? below : above;
  // Centred on the anchor, then clamped into the pane. `max` LAST on
  // purpose: when the pane is narrower than the surface the clamp's upper
  // bound goes negative, and taking it would push the surface off the left
  // edge — the margin wins instead and the overflow lands on the right,
  // where the buttons that matter are still reachable.
  const wanted = m.anchorLeft + m.anchorWidth / 2 - m.menuW / 2;
  const left = Math.max(MENU_MARGIN, Math.min(wanted, m.clientWidth - m.menuW - MENU_MARGIN));
  return { top, left };
};

/** The prefix every word span's testid carries — also the handle the native
 * selection mapping below walks up to. */
const WORD_TESTID = "transcript-word-";

/**
 * The flat word index a native selection ENDPOINT lands in, or null when the
 * node is not inside a word span. Text nodes carry no `closest`, so a text
 * endpoint (the usual case — a selection's endpoints are offsets into text)
 * resolves through its parent element first.
 */
export const wordIndexOfNode = (node: Node | null): number | null => {
  if (node === null) return null;
  const el = node.nodeType === 3 ? node.parentElement : (node as Partial<Element>);
  const span = el?.closest?.(`[data-testid^="${WORD_TESTID}"]`) ?? null;
  if (span === null) return null;
  const index = Number(span.getAttribute("data-testid")!.slice(WORD_TESTID.length));
  return Number.isInteger(index) ? index : null;
};

/**
 * One caption LINE as the timing widget addresses it: its §137 anchor, its
 * DERIVED SOURCE extent (`srcStart`/`srcEnd` — what the widget drags, stores
 * and draws over the waveform) and its derived OUTPUT window, which the panel
 * still needs for the player seek a word click performs.
 *
 * The source pair is the load-bearing one since the tool became audio-first:
 * it is the same clock `captionLineWindows` stores and the same clock the
 * waveform is in, so a placement needs no conversion and survives a re-cut.
 */
export interface TimingLine {
  /** The line's key: its FIRST word's source anchor (`applyCaptionLineWindows`
   * and `applyCaptionLineTiming` key on the same word). */
  key: string;
  srcStart: number;
  start: number;
  end: number;
  /** The line's SOURCE end — the last word's own extent when it has one
   * (`timingLineAt` has the minted-word fallback). */
  srcEnd: number;
}

/**
 * The stretch of SOURCE audio the widget shows — and, because you may only
 * place a caption where you can hear it, the drag's bounds.
 *
 * The selection's own source span plus `TIMING_WIN_PAD_SEC` either side,
 * clamped into the recording. `duration` is what the decode (or the audio
 * element) reports; a NON-FINITE or non-positive one — jsdom, a 404 on a
 * hand-built workdir, metadata that has not arrived yet — clamps at zero on
 * the left only and leaves the right edge alone, so the widget opens on
 * something usable instead of collapsing to nothing while the file loads.
 *
 * Pure, and separate from the drawing for the openCommand/openInBrowser
 * reason: the window decides what is audible, what is drawn AND how many
 * seconds a pixel is worth, so it must be assertable without a canvas.
 */
export const timingAudioWindow = (
  span: { start: number; end: number },
  duration: number,
): { start: number; end: number } => {
  const start = Math.max(0, span.start - TIMING_WIN_PAD_SEC);
  const end = span.end + TIMING_WIN_PAD_SEC;
  return {
    start,
    end: Number.isFinite(duration) && duration > 0 ? Math.min(end, Math.max(duration, start)) : end,
  };
};

/**
 * The `captionLineWindows` entries a drag implies — ONE pure decision the
 * strip, the readout and Apply all read (the openCommand/openInBrowser split),
 * so what the user heard is exactly what is stored.
 *
 * SOURCE SECONDS THROUGHOUT. This is `captionTimingEntries`' ratio math (which
 * it replaces) moved onto the waveform's own clock: the group's lines are
 * mapped PROPORTIONALLY from the captured span onto the drag target, so a
 * rigid pan (ratio 1) shifts every line by the same delta and a handle stretch
 * scales the interior with it, keeping a multi-caption group's rhythm. The
 * divergence from the old output-space version is that there is nothing else
 * to write: an absolute window has no seam to share, so NO NEIGHBOUR ENTRY IS
 * PRODUCED and no coincidence test is needed (`captionLineWindows`: overlap is
 * legal, and the neighbour is the user's to move if they want it moved).
 *
 * A line that comes back onto its DERIVED window — within `DERIVED_EPS`, which
 * is the reducer's own sub-millisecond rule in source seconds — yields `null`,
 * the delete: a window that restates the derivation is still an override.
 *
 * Identity when the captured span is degenerate (a hand-edited doc, a line the
 * hides collapsed): `0/0` would store NaN windows, so the group moves RIGIDLY
 * with its opening edge instead — `scaleWordsIntoWindow` takes the same escape
 * for the same reason.
 */
const DERIVED_EPS = 0.001;
export const captionWindowEntries = (m: {
  /** The dragged caption lines, in order, with their DERIVED source extents. */
  lines: ReadonlyArray<{ srcStart: number; srcEnd: number }>;
  /** The group's DERIVED source span — what the drag started from. */
  span: { start: number; end: number };
  /** The drag target, source seconds. */
  newSpan: { start: number; end: number };
}): Array<{ srcStart: number; window: { srcStart: number; srcEnd: number } | null }> => {
  const width = m.span.end - m.span.start;
  const ratio = width > 0 ? (m.newSpan.end - m.newSpan.start) / width : 1;
  const at = (t: number): number => m.newSpan.start + (t - m.span.start) * ratio;
  return m.lines.map((l) => {
    const srcStart = at(l.srcStart);
    const srcEnd = at(l.srcEnd);
    const derived =
      Math.abs(srcStart - l.srcStart) < DERIVED_EPS && Math.abs(srcEnd - l.srcEnd) < DERIVED_EPS;
    return { srcStart: l.srcStart, window: derived ? null : { srcStart, srcEnd } };
  });
};

/**
 * Which caption lines share a moment with another one — the OVERLAP TINT's
 * whole decision, pure so the strip and the transcript words tint from one
 * verdict rather than two.
 *
 * Overlap is LEGAL (`captionLineWindows`: an absolute window is not a seam
 * edit, and the renderer stacks overlapping Sequences), so this reports rather
 * than resolves: the user placed both windows and only they can say which one
 * should move. Touching edges are NOT an overlap — the packed stream is
 * gap-free by construction (`captionLineTiming`'s docstring: 116/116 seams
 * measured exactly 0.0), so a strict test would tint every caption in the
 * project amber the moment the widget opened.
 *
 * O(n²) deliberately: `n` is the lines of one caption track and the windows
 * are not sorted once they may overlap, so a sweep would have to sort first to
 * say the same thing about a few hundred entries.
 */
export const overlappingCaptionWindows = (
  lines: ReadonlyArray<{ key: string; srcStart: number; srcEnd: number }>,
): Set<string> => {
  const out = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      if (a.srcStart < b.srcEnd && b.srcStart < a.srcEnd) {
        out.add(a.key);
        out.add(b.key);
      }
    }
  }
  return out;
};

/** A span forced inside `[lo, hi]`, end never before start. Used for the SEED
 * (reopening over a STORED window — a hand-edited doc can hold anything) so
 * the widget can never open on a span its own drag would refuse to reach. */
export const clampCaptionSpan = (
  span: { start: number; end: number },
  lo: number,
  hi: number,
): { start: number; end: number } => {
  const start = Math.min(Math.max(span.start, lo), hi);
  return { start, end: Math.min(Math.max(span.end, start), hi) };
};

/**
 * Where a drag target lands: the span captured at pointerdown moved by
 * `dSec`, clamped into `[lo, hi]`. Pure — the drag is one arithmetic decision
 * the window listener merely feeds pixels to, the openCommand/openInBrowser
 * split the widget already follows.
 *
 * Unchanged through two rewrites (per-word deltas → caption deltas → absolute
 * source windows): the band rigidity and the no-invert rule were always right,
 * and only what BOUNDS it has moved — today it is the AUDIBLE window
 * (`timingAudioWindow`), since a caption may be placed anywhere the user can
 * hear and nowhere they cannot. The BAND is the reason this is not three
 * inline expressions: a
 * pan must stay RIGID. Clamping its two edges independently would let one hit
 * a bound while the other kept moving — a pan that silently SQUASHES the
 * group, which is the stretch gesture the user did not ask for. So the DELTA
 * is reduced until both edges fit, and the span keeps its width.
 *
 * The handles clamp against the opposite edge as well as the window, so a
 * drag can collapse the span to zero width but never INVERT it: a negative
 * ratio in `captionWindowEntries` would mirror the group's caption order, and
 * a collapsed span is pushed back apart to `MIN_CAPTION_SEC` — by the schema
 * before it can be stored, and by `applyCaptionLineWindows` before it can be
 * rendered.
 */
export const dragCaptionSpan = (m: {
  edge: "lead" | "tail" | "band";
  /** The `newSpan` as it stood when the pointer went down. */
  span: { start: number; end: number };
  dSec: number;
  lo: number;
  hi: number;
}): { start: number; end: number } => {
  if (m.edge === "band") {
    const d = Math.min(Math.max(m.dSec, m.lo - m.span.start), m.hi - m.span.end);
    return { start: m.span.start + d, end: m.span.end + d };
  }
  if (m.edge === "lead") {
    return {
      start: Math.min(Math.max(m.span.start + m.dSec, m.lo), Math.min(m.hi, m.span.end)),
      end: m.span.end,
    };
  }
  return {
    start: m.span.start,
    end: Math.max(Math.min(m.span.end + m.dSec, m.hi), Math.max(m.lo, m.span.start)),
  };
};

/**
 * One line of a captured track as the popover addresses it, or null when it
 * carries no §137 anchor to key on (a pre-§137 workdir) — `captionAnchorOf`'s
 * DATA verdict, never a throw: this runs inside a memo with no error boundary
 * above it.
 */
export const timingLineAt = (lines: readonly CaptionLine[], i: number): TimingLine | null => {
  const line = lines[i];
  const first = line?.words[0];
  const key = captionAnchorOf(first);
  if (!line || !first || key === null) return null;
  const last = line.words[line.words.length - 1]!;
  return {
    key,
    srcStart: first.srcStart,
    start: line.start,
    end: line.end,
    // The last word's own source extent when it has one; a minted word (a
    // range rewrite interpolates `srcStart`, and `captionAnchorOf` only
    // vouches for the FIRST word) falls back to the line's output duration,
    // which is the right order of magnitude for a decorative strip.
    srcEnd: Number.isFinite(last.srcStart)
      ? last.srcStart + (last.end - last.start)
      : first.srcStart + (line.end - line.start),
  };
};

/**
 * For each PRE-hide line (`liveLines`, what the panel renders), the index of
 * the POST-hide line (`timingLines`, what core times) it became — or null
 * when the hide layer removed the line outright.
 *
 * The panel renders pre-hide lines on purpose (hidden words stay on screen,
 * struck through, so they can be selected and restored), but
 * `applyCaptionLineTiming` runs on the POST-hide lines and keys every entry
 * by the surviving line's FIRST word (App.tsx's layer order). Hiding a
 * caption's first word therefore re-keys the caption: a nudge captured
 * against the pre-hide line stored the HIDDEN word's anchor, no line began on
 * it, core reported `found: null`, and the caption never moved — while the
 * panel still painted the "timing adjusted" marker and resumed the next drag
 * from that orphaned entry (2026-08-19 review, the HIGH finding).
 *
 * Matched by ANCHOR, in ORDER, never positionally: hides only remove words
 * (and lines that lost all of them), so the post-hide lines are a SUBSEQUENCE
 * of the pre-hide ones, and a shared anchor between two lines is enough to
 * pair them. The ordered walk is what keeps MANUFACTURED duplicate anchors
 * (`backfillSrcStart`, captions.ts:44-50 — two words, one instant) from
 * pairing a line with a namesake elsewhere in the track.
 */
export const postHideLineIndices = (
  liveLines: readonly CaptionLine[],
  timingLines: readonly CaptionLine[],
): Array<number | null> => {
  const out: Array<number | null> = [];
  let j = 0;
  for (const line of liveLines) {
    const anchors = new Set(
      line.words.map((w) => captionAnchorOf(w)).filter((a): a is string => a !== null),
    );
    const post = timingLines[j];
    // A line whose words are ALL anchorless (a pre-§137 workdir) matches
    // nothing and maps to null — `openTiming` refuses such a group anyway,
    // for the same §137 reason.
    const shared = (w: CaptionWord): boolean => {
      const anchor = captionAnchorOf(w);
      return anchor !== null && anchors.has(anchor);
    };
    if (post !== undefined && post.words.some(shared)) {
      out.push(j);
      j++;
    } else {
      out.push(null);
    }
  }
  return out;
};

/**
 * The transcript view (R15 §59): every caption word in one scrollable,
 * searchable list — find a word, fix it, jump the preview to it.
 *
 * Deliberately thin, because the hard half already exists: edits write
 * through `OverrideDoc.captions` (the R11 retype layer), which the live memo
 * merges into the preview and `produce` applies on re-render. The scope is
 * the layer's own contract — 1:1 retype, stated in the header: cues anchor
 * to word INDICES and word timings drive the kinetic highlight, so
 * inserting, splitting or merging words is a re-timing project, not a text
 * box (§59b). DELETION is the one part of §59b since revisited (2026-08-18):
 * words can be hidden from the CAPTIONS via `OverrideDoc.captionWordsHidden`
 * — non-destructive and restorable, applied after retypes by
 * `applyCaptionLayers`, never touching the transcript, the timing, or the
 * audio — so the anchors §59b protects stay intact. Cutting the VIDEO from
 * the transcript rides the EXISTING cuts machinery, not a new one (§59c's
 * refusal was about inventing a second EDL): Delete builds a
 * `deleteWordsPlanFor` plan and App's modal offers captions-only (the hide
 * above) or captions + video (`cutWords` — a `doc.cuts` entry, applied on
 * the next produce like every other cut). DELETE ALL (2026-09-26) is the
 * Apply-to-all reach for deletion: the same `findOccurrences` sweep finds
 * every other place the word/phrase occurs, and `deleteWordsAllPlanFor`
 * turns selection + occurrences into ONE plan — one hide commit, or one
 * multi-window cut commit, so the gesture stays one undo step.
 * RANGE EDITS (2026-08-18) are the
 * one deliberate relaxation of §59b's 1:1 rule: a multi-word selection's
 * Edit button rewrites the run as free text (word count may change) via
 * `OverrideDoc.captionRangeEdits` — the re-timing §59b called a project
 * lives in core (`applyCaptionRangeEdits`), on the derived lines only, so
 * `transcript.words` and the scene anchors into it stay untouched.
 */
